import type { DataClassification, Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  hasPermission,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  aggregateMonthlyTrend,
  assertM1DateRange,
  buildGovernanceCsvDocument,
  computeSafeRatePercentage,
  parseM1StrictDateParam,
  resolveEffectiveClassification,
} from "@/server/domain/m1/dashboard-rules";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";

const FRAMEWORK_DISCLAIMER =
  "Evaluasi dan ringkasan tata kelola internal berbasis bukti (STRUCTURED_CONTROL_EVIDENCE_REVIEW, is_official_isaca_assessment=false); bukan sertifikasi atau penilaian resmi ISACA/COBIT 7 (DEC-008 OPEN).";

function isRequesterOnly(ctx: AuthenticatedContext): boolean {
  return ctx.roleCodes.length === 1 && ctx.roleCodes[0] === "REQUESTER";
}

function getScopedUnitIds(ctx: AuthenticatedContext): string[] {
  return Array.from(
    new Set([
      ...ctx.roles.map((r) => r.unitId).filter((id): id is string => Boolean(id)),
      ...(ctx.defaultUnitId ? [ctx.defaultUnitId] : []),
    ]),
  );
}

export interface ExecutiveDashboardQuery {
  readonly orgUnitId?: string;
  readonly dateFrom?: string;
  readonly dateTo?: string;
  readonly dataClassification?: DataClassification;
}

export async function getExecutiveDashboardSummary(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: ExecutiveDashboardQuery = {},
) {
  const org = await prisma.organization.findUnique({
    where: { id: ctx.organizationId },
    select: { id: true, code: true, name: true, timezone: true, caseStudyMode: true },
  });
  if (!org) {
    throw new AppError({
      statusCode: 404,
      code: "ORGANIZATION_NOT_FOUND",
      message: "Organisasi tidak ditemukan.",
    });
  }

  if (query.orgUnitId) {
    assertUnitScope(ctx, query.orgUnitId);
  }

  const dateFrom = parseM1StrictDateParam(query.dateFrom, "dateFrom", false);
  const dateTo = parseM1StrictDateParam(query.dateTo, "dateTo", true);
  assertM1DateRange(dateFrom, dateTo);

  const { classification, containsSimulatedData } = resolveEffectiveClassification({
    requested: query.dataClassification,
    organizationMode: org.caseStudyMode,
  });

  const requesterScoped = isRequesterOnly(ctx);
  const unitFilter: Prisma.StringFilter | string | undefined = query.orgUnitId
    ? query.orgUnitId
    : hasCrossUnitAccess(ctx)
      ? undefined
      : { in: getScopedUnitIds(ctx) };

  const openedDateFilter =
    dateFrom || dateTo
      ? {
          openedAt: {
            ...(dateFrom ? { gte: dateFrom } : {}),
            ...(dateTo ? { lte: dateTo } : {}),
          },
        }
      : {};

  const createdDateFilter =
    dateFrom || dateTo
      ? {
          createdAt: {
            ...(dateFrom ? { gte: dateFrom } : {}),
            ...(dateTo ? { lte: dateTo } : {}),
          },
        }
      : {};

  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  // Scoped base filter for tickets (REQUESTER sees strictly own tickets — BR-RULE-12)
  const incidentWhere: Prisma.IncidentWhereInput = {
    organizationId: ctx.organizationId,
    dataClassification: classification,
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(requesterScoped ? { requesterId: ctx.userId } : {}),
    ...openedDateFilter,
  };

  const requestWhere: Prisma.ServiceRequestWhereInput = {
    organizationId: ctx.organizationId,
    dataClassification: classification,
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(requesterScoped ? { requesterId: ctx.userId } : {}),
    ...openedDateFilter,
  };

  const [
    totalIncidents,
    openIncidents,
    overdueIncidents,
    resolvedIncidents,
    resolvedWithinSlaIncidents,
    totalRequests,
    openRequests,
    recentIncidentsForTrend,
    activeServices,
    publishedDocuments,
    unreadNotifications,
  ] = await Promise.all([
    prisma.incident.count({ where: incidentWhere }),
    prisma.incident.count({
      where: { ...incidentWhere, status: { notIn: ["RESOLVED", "CLOSED"] } },
    }),
    prisma.incident.count({
      where: {
        ...incidentWhere,
        status: { notIn: ["RESOLVED", "CLOSED"] },
        slaResolutionDue: { lt: now },
      },
    }),
    prisma.incident.count({
      where: { ...incidentWhere, resolvedAt: { not: null } },
    }),
    prisma.incident.findMany({
      where: { ...incidentWhere, resolvedAt: { not: null } },
      select: { resolvedAt: true, slaResolutionDue: true },
    }),
    prisma.serviceRequest.count({ where: requestWhere }),
    prisma.serviceRequest.count({
      where: { ...requestWhere, status: { notIn: ["RESOLVED", "CLOSED"] } },
    }),
    prisma.incident.findMany({
      where: incidentWhere,
      select: { openedAt: true, resolvedAt: true },
      orderBy: { openedAt: "asc" },
      take: 2000,
    }),
    prisma.service.count({
      where: {
        organizationId: ctx.organizationId,
        status: "ACTIVE",
        dataClassification: classification,
        ...(unitFilter ? { orgUnitId: unitFilter } : {}),
      },
    }),
    prisma.documentVersion.count({
      where: {
        status: "PUBLISHED",
        document: {
          organizationId: ctx.organizationId,
          deletedAt: null,
          dataClassification: classification,
        },
      },
    }),
    prisma.notification.count({
      where: {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        readAt: null,
      },
    }),
  ]);

  const metSlaCount = resolvedWithinSlaIncidents.filter(
    (inc) => inc.resolvedAt !== null && inc.resolvedAt.getTime() <= inc.slaResolutionDue.getTime(),
  ).length;
  const slaCompliance = computeSafeRatePercentage(metSlaCount, resolvedIncidents);
  const incidentTrend = aggregateMonthlyTrend(recentIncidentsForTrend);

  // Governance / Operational cross-module panels (hidden / nulled for REQUESTER-only accounts!)
  const canReadAssets = hasPermission(ctx, "m2.assets.read") && !requesterScoped;
  const canReadRisks = hasPermission(ctx, "m4.risks.read");
  const canReadChanges = hasPermission(ctx, "m5.change.read");
  const canReadPolicies = hasPermission(ctx, "m6.policy.read") && !requesterScoped;
  const canReadAssessments = hasPermission(ctx, "m7.assessments.read");
  const canReadKpis = hasPermission(ctx, "m8.kpis.read");
  const canReadAudit = hasPermission(ctx, "m9.findings.read");

  const [
    assetsSummary,
    risksSummary,
    changesSummary,
    policiesSummary,
    assessmentsSummary,
    kpisSummary,
    auditSummary,
  ] = await Promise.all([
    canReadAssets
      ? Promise.all([
          prisma.asset.count({
            where: {
              organizationId: ctx.organizationId,
              deletedAt: null,
              dataClassification: classification,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
            },
          }),
          prisma.asset.count({
            where: {
              organizationId: ctx.organizationId,
              deletedAt: null,
              status: "ACTIVE",
              dataClassification: classification,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
            },
          }),
          prisma.asset.count({
            where: {
              organizationId: ctx.organizationId,
              deletedAt: null,
              status: "IN_REPAIR",
              dataClassification: classification,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
            },
          }),
        ]).then(([total, active, inRepair]) => ({ total, active, inRepair }))
      : Promise.resolve(null),

    canReadRisks
      ? Promise.all([
          prisma.risk.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.risk.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: { not: "CLOSED" },
              inherentLevel: { in: ["HIGH", "CRITICAL"] },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.risk.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              isGovernanceGap: true,
              status: { not: "CLOSED" },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.risk.findMany({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              isGovernanceGap: true,
              status: { not: "CLOSED" },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
            orderBy: [{ inherentScore: "desc" }, { createdAt: "desc" }],
            take: 5,
            select: {
              id: true,
              riskCode: true,
              title: true,
              inherentLevel: true,
              inherentScore: true,
              orgUnit: { select: { code: true, name: true } },
            },
          }),
        ]).then(([total, highOrCritical, governanceGapCount, topGapRisks]) => ({
          total,
          highOrCritical,
          governanceGapCount,
          topGapRisks,
        }))
      : Promise.resolve(null),

    canReadChanges
      ? Promise.all([
          prisma.changeRequest.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.changeRequest.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: { in: ["SUBMITTED", "UNDER_REVIEW"] },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.changeRequest.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: { in: ["IMPLEMENTED", "CLOSED"] },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
        ]).then(([total, pendingApproval, implementedOrClosed]) => ({
          total,
          pendingApproval,
          implementedOrClosed,
        }))
      : Promise.resolve(null),

    canReadPolicies
      ? prisma.policy
          .count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
            },
          })
          .then((totalPolicies) => ({ totalPolicies, publishedDocuments }))
      : Promise.resolve({ totalPolicies: null, publishedDocuments }),

    canReadAssessments
      ? Promise.all([
          prisma.assessmentRecord.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.assessmentRecord.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: "FINALIZED",
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.assessmentGap.count({
            where: {
              dataClassification: classification,
              status: "OPEN",
              assessment: {
                organizationId: ctx.organizationId,
                ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              },
            },
          }),
        ]).then(([total, finalized, openGaps]) => ({
          total,
          finalized,
          openGaps,
          reviewType: "STRUCTURED_CONTROL_EVIDENCE_REVIEW" as const,
          isOfficialIsacaAssessment: false as const,
        }))
      : Promise.resolve(null),

    canReadKpis
      ? Promise.all([
          prisma.performanceIndicator.count({
            where: {
              organizationId: ctx.organizationId,
              isActive: true,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
            },
          }),
          prisma.kpiCalculation.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
        ]).then(([activeKpis, calculationSnapshots]) => ({
          activeKpis,
          calculationSnapshots,
        }))
      : Promise.resolve(null),

    canReadAudit
      ? Promise.all([
          prisma.auditSession.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: { in: ["PLANNED", "IN_PROGRESS", "REVIEW", "REOPENED"] },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.auditFinding.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: { notIn: ["CLOSED", "DRAFT"] },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.auditFinding.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: { notIn: ["CLOSED", "DRAFT"] },
              dueDate: { lt: todayUtc },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.correctiveAction.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: "SUBMITTED_FOR_VERIFICATION",
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.correctiveAction.count({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: { notIn: ["VERIFIED_EFFECTIVE", "CANCELLED"] },
              dueDate: { lt: todayUtc },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
          }),
          prisma.auditFinding.findMany({
            where: {
              organizationId: ctx.organizationId,
              dataClassification: classification,
              status: { notIn: ["CLOSED", "DRAFT"] },
              dueDate: { lt: todayUtc },
              ...(unitFilter ? { orgUnitId: unitFilter } : {}),
              ...createdDateFilter,
            },
            orderBy: { dueDate: "asc" },
            take: 5,
            select: {
              id: true,
              findingCode: true,
              title: true,
              severity: true,
              status: true,
              dueDate: true,
              orgUnit: { select: { code: true, name: true } },
            },
          }),
        ]).then(
          ([
            activeSessions,
            openFindings,
            overdueFindings,
            pendingVerificationActions,
            overdueActions,
            topOverdueFindings,
          ]) => ({
            activeSessions,
            openFindings,
            overdueFindings,
            pendingVerificationActions,
            overdueActions,
            topOverdueFindings,
          }),
        )
      : Promise.resolve(null),
  ]);

  return {
    organization: {
      id: org.id,
      code: org.code,
      name: org.name,
      timezone: org.timezone,
      caseStudyMode: org.caseStudyMode,
    },
    scope: {
      roleCodes: ctx.roleCodes,
      requesterOnly: requesterScoped,
      orgUnitId: query.orgUnitId ?? null,
      dateFrom: query.dateFrom ?? null,
      dateTo: query.dateTo ?? null,
      dataClassification: classification,
      containsSimulatedData,
    },
    frameworkDisclaimer: FRAMEWORK_DISCLAIMER,
    serviceDesk: {
      totalIncidents,
      openIncidents,
      overdueIncidents,
      resolvedIncidents,
      slaCompliancePct: slaCompliance.valuePct,
      slaDataQualityStatus: slaCompliance.dataQualityStatus,
      totalRequests,
      openRequests,
      activeServices,
      unreadNotifications,
      incidentTrend,
    },
    assets: assetsSummary,
    risks: risksSummary,
    changes: changesSummary,
    policies: policiesSummary,
    assessments: assessmentsSummary,
    kpis: kpisSummary,
    audit: auditSummary,
  };
}

export async function exportGovernanceModuleReport(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly module: "executive_summary" | "audit_findings";
    readonly format: "csv" | "json";
    readonly orgUnitId?: string;
    readonly dateFrom?: string;
    readonly dateTo?: string;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  requirePermission(ctx, "m8.reports.export");
  if (query.orgUnitId) {
    assertUnitScope(ctx, query.orgUnitId);
  }

  const summary = await getExecutiveDashboardSummary(prisma, ctx, {
    orgUnitId: query.orgUnitId,
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    dataClassification: query.dataClassification,
  });

  const generatedAtUtc = new Date().toISOString();
  const periodFilter =
    query.dateFrom || query.dateTo
      ? `${query.dateFrom ?? "*"} .. ${query.dateTo ?? "*"}`
      : "ALL_PERIODS";

  let unitFilterLabel = "ALL_AUTHORIZED_UNITS";
  if (query.orgUnitId) {
    const unit = await prisma.organizationalUnit.findFirst({
      where: { id: query.orgUnitId, organizationId: ctx.organizationId },
      select: { code: true, name: true },
    });
    unitFilterLabel = unit ? `${unit.code} - ${unit.name}` : query.orgUnitId;
  }

  let headers: string[] = [];
  let rows: Array<Array<unknown>> = [];
  let filename = "";
  let reportTitle = "";

  if (query.module === "executive_summary") {
    reportTitle = "GOVLAB Executive Governance Summary";
    filename = `govlab-executive-summary-${summary.scope.dataClassification.toLowerCase()}-${generatedAtUtc.slice(0, 10)}.csv`;
    headers = ["Domain", "Metric", "Value", "Notes"];
    rows = [
      ["M2/M3 Service Desk", "Active Services", summary.serviceDesk.activeServices, ""],
      ["M3 Service Desk", "Total Incidents", summary.serviceDesk.totalIncidents, ""],
      ["M3 Service Desk", "Open Incidents", summary.serviceDesk.openIncidents, ""],
      ["M3 Service Desk", "Overdue Incidents", summary.serviceDesk.overdueIncidents, ""],
      [
        "M3/M8 SLA",
        "Incident SLA Compliance (%)",
        summary.serviceDesk.slaCompliancePct ?? "N/A (INSUFFICIENT_DATA)",
        summary.serviceDesk.slaDataQualityStatus,
      ],
      ["M3 Service Desk", "Total Service Requests", summary.serviceDesk.totalRequests, ""],
      ["M2 Assets", "Total Assets", summary.assets?.total ?? "RESTRICTED", ""],
      ["M4 Risk", "High/Critical Active Risks", summary.risks?.highOrCritical ?? "RESTRICTED", ""],
      ["M4 Risk", "Governance Gap Risks", summary.risks?.governanceGapCount ?? "RESTRICTED", ""],
      ["M5 Change", "Pending Approval Changes", summary.changes?.pendingApproval ?? "RESTRICTED", ""],
      ["M6 Policy", "Published Document Versions", summary.policies?.publishedDocuments ?? 0, ""],
      [
        "M7 Assessment",
        "Finalized Control Reviews",
        summary.assessments?.finalized ?? "RESTRICTED",
        "STRUCTURED_CONTROL_EVIDENCE_REVIEW (non-ISACA)",
      ],
      ["M8 KPI", "Active KPIs", summary.kpis?.activeKpis ?? "RESTRICTED", ""],
      ["M9 Audit", "Open Audit Findings", summary.audit?.openFindings ?? "RESTRICTED", ""],
      ["M9 Audit", "Overdue Audit Findings", summary.audit?.overdueFindings ?? "RESTRICTED", ""],
      [
        "M9 Audit",
        "CAPA Pending Verification",
        summary.audit?.pendingVerificationActions ?? "RESTRICTED",
        "",
      ],
    ];
  } else {
    requirePermission(ctx, "m9.findings.read");
    reportTitle = "GOVLAB Audit Findings & Corrective Actions Report";
    filename = `govlab-audit-findings-${summary.scope.dataClassification.toLowerCase()}-${generatedAtUtc.slice(0, 10)}.csv`;
    const dateFrom = parseM1StrictDateParam(query.dateFrom, "dateFrom", false);
    const dateTo = parseM1StrictDateParam(query.dateTo, "dateTo", true);
    const unitFilter = query.orgUnitId
      ? query.orgUnitId
      : hasCrossUnitAccess(ctx)
        ? undefined
        : { in: getScopedUnitIds(ctx) };

    const findings = await prisma.auditFinding.findMany({
      where: {
        organizationId: ctx.organizationId,
        dataClassification: summary.scope.dataClassification,
        ...(unitFilter ? { orgUnitId: unitFilter } : {}),
        ...(dateFrom || dateTo
          ? {
              createdAt: {
                ...(dateFrom ? { gte: dateFrom } : {}),
                ...(dateTo ? { lte: dateTo } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
      take: 1000,
      include: {
        orgUnit: { select: { code: true } },
        auditSession: { select: { sessionCode: true } },
        owner: { select: { fullName: true } },
        _count: { select: { correctiveActions: true } },
      },
    });

    headers = [
      "Finding Code",
      "Session Code",
      "Unit",
      "Title",
      "Classification",
      "Severity",
      "Status",
      "Owner",
      "Due Date",
      "CAPA Count",
      "Data Classification",
    ];
    rows = findings.map((f) => [
      f.findingCode,
      f.auditSession.sessionCode,
      f.orgUnit.code,
      f.title,
      f.classification,
      f.severity,
      f.status,
      f.owner?.fullName ?? "Unassigned",
      f.dueDate.toISOString().slice(0, 10),
      f._count.correctiveActions,
      f.dataClassification,
    ]);
  }

  const metadata = {
    reportTitle,
    moduleScope: query.module,
    generatedAtUtc,
    generatedByEmail: ctx.email,
    generatedByRoles: ctx.roleCodes,
    organizationName: summary.organization.name,
    orgUnitFilter: unitFilterLabel,
    periodFilter,
    dataClassification: summary.scope.dataClassification,
    containsSimulatedData: summary.scope.containsSimulatedData,
    frameworkNote: FRAMEWORK_DISCLAIMER,
  };

  const csv = buildGovernanceCsvDocument(metadata, headers, rows);

  await recordAuditEvent(prisma, {
    actorId: ctx.userId,
    actorRoleContext: ctx.roleCodes.join(","),
    action: "REPORT_EXPORTED",
    entityType: "governance_report",
    entityId: summary.organization.id,
    orgUnitId: query.orgUnitId ?? undefined,
    metadata: {
      module: query.module,
      format: query.format,
      rowCount: rows.length,
      dataClassification: summary.scope.dataClassification,
      periodFilter,
    },
    correlationId,
    dataClassification: summary.scope.dataClassification,
  });

  return {
    format: query.format,
    filename,
    metadata,
    headers,
    rowCount: rows.length,
    rows,
    csv,
  };
}
