import { Prisma, type DataClassification, type KpiCategory, type KpiFormulaKey, type PrismaClient } from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import type {
  CalendarException,
  CalendarHoliday,
  WorkingHourSlot,
} from "@/server/domain/m2/service-rules";
import type { OperationalCalendarInput } from "@/server/domain/m3/sla-calendar-engine";
import {
  assertKpiValidityGate,
  assertM8AuditorReadOnly,
  assertM8GovernanceAuthority,
  computeDeterministicKpi,
  computeServiceMetricAggregate,
  formatM8Code,
  isPointInTimeStockKpi,
  KPI_ENGINE_FORMULA_VERSION,
  KPI_FORMULA_SPECS,
  sanitizeCsvCell,
} from "@/server/domain/m8/kpi-engine";
import {
  evaluateTicketSla,
  resolveEffectiveSlaCalendar,
  SLA_MONITORING_FORMULA_VERSION,
  type SlaCalendarOverrideRecord,
  type SlaMonitoringStatus,
  type TicketSlaEvaluationResult,
} from "@/server/domain/m8/sla-monitoring-engine";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";

function getAccessibleUnitIds(ctx: AuthenticatedContext): string[] {
  const units = new Set<string>();
  for (const r of ctx.roles) {
    if (r.unitId) units.add(r.unitId);
  }
  if (ctx.defaultUnitId) units.add(ctx.defaultUnitId);
  return [...units];
}

const STRICT_ISO_DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?$/;

/**
 * Validates ISO-8601 date or datetime query/body parameters before any DB query
 * and raises a safe HTTP 422 AppError without leaking internal database details.
 */
export function parseStrictIsoDate(raw: string, fieldName: string): Date {
  const trimmed = raw.trim();
  const match = STRICT_ISO_DATE_RE.exec(trimmed);
  if (!match) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE_PARAMETER",
      message: `Parameter tanggal ${fieldName} tidak valid. Gunakan format ISO 8601 (YYYY-MM-DD atau ISO datetime).`,
      details: [{ field: fieldName, issue: "Format tanggal ISO 8601 tidak valid." }],
    });
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const normalized = trimmed.includes("T") ? trimmed : `${trimmed}T00:00:00.000Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE_PARAMETER",
      message: `Parameter tanggal ${fieldName} tidak valid.`,
      details: [{ field: fieldName, issue: "Nilai tanggal tidak valid." }],
    });
  }
  // Verify calendar date round-trip for date-only strings (blocks e.g. 2026-02-31)
  if (
    !trimmed.includes("T") &&
    (parsed.getUTCFullYear() !== year ||
      parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day)
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE_PARAMETER",
      message: `Parameter tanggal ${fieldName} bukan tanggal kalender yang sah.`,
      details: [{ field: fieldName, issue: "Tanggal kalender tidak valid." }],
    });
  }
  return parsed;
}

function parseOptionalStrictIsoDate(
  raw: string | undefined,
  fieldName: string,
): Date | undefined {
  if (raw === undefined) return undefined;
  return parseStrictIsoDate(raw, fieldName);
}

function toOperationalCalendar(cal: {
  readonly timezone: string;
  readonly workingHoursJson: unknown;
  readonly holidaysJson: unknown;
  readonly exceptionsJson: unknown;
}): OperationalCalendarInput {
  return {
    timezone: cal.timezone,
    workingHours: (cal.workingHoursJson as WorkingHourSlot[]) ?? [],
    holidays: (cal.holidaysJson as CalendarHoliday[]) ?? [],
    exceptions: (cal.exceptionsJson as CalendarException[]) ?? [],
  };
}

async function nextM8Sequence(
  tx: Prisma.TransactionClient,
  prefix: "MET" | "KCL",
  now: Date,
): Promise<string> {
  const year = now.getUTCFullYear();
  const key = `${prefix}-${year}`;
  const seq = await tx.ticketSequence.upsert({
    where: { prefix: key },
    create: { prefix: key, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
  });
  return formatM8Code(prefix, year, seq.lastNumber);
}

function toNumberOrNull(v: Prisma.Decimal | number | null | undefined): number | null {
  if (v === null || v === undefined) return null;
  return Number(v);
}

async function resolveDefaultClassification(
  prisma: PrismaClient,
  organizationId: string,
  requested?: DataClassification,
): Promise<DataClassification> {
  if (requested) return requested;
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { caseStudyMode: true },
  });
  return org?.caseStudyMode ?? getEnv().DEFAULT_DATA_CLASSIFICATION;
}

/**
 * Helper to create an idempotent, duplicate-suppressed in-app notification
 * without failing the primary transactional flow if dedupKey already exists.
 */
async function emitNotificationSafe(
  tx: Prisma.TransactionClient,
  params: {
    readonly organizationId: string;
    readonly orgUnitId?: string | null;
    readonly userId: string;
    readonly type: string;
    readonly title: string;
    readonly message: string;
    readonly entityType?: string | null;
    readonly entityId?: string | null;
    readonly dedupKey: string;
    readonly dataClassification: DataClassification;
  },
): Promise<void> {
  const existing = await tx.notification.findUnique({
    where: {
      userId_dedupKey: {
        userId: params.userId,
        dedupKey: params.dedupKey,
      },
    },
    select: { id: true },
  });
  if (existing) return;

  await tx.notification.create({
    data: {
      organizationId: params.organizationId,
      orgUnitId: params.orgUnitId ?? null,
      userId: params.userId,
      type: params.type,
      title: params.title.slice(0, 160),
      message: params.message,
      entityType: params.entityType ?? null,
      entityId: params.entityId ?? null,
      dedupKey: params.dedupKey.slice(0, 160),
      dataClassification: params.dataClassification,
    },
  });
}

// ============================================================================
// 1. M8.1 — SLA Calendar Overrides (sla_calendars)
// ============================================================================

export async function listSlaCalendarOverrides(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly slaDefinitionId?: string;
    readonly includeInactive?: boolean;
  } = {},
) {
  requirePermission(ctx, "m8.sla.read");

  const unitFilter = hasCrossUnitAccess(ctx)
    ? {}
    : { slaDefinition: { service: { orgUnitId: { in: getAccessibleUnitIds(ctx) } } } };

  return prisma.slaCalendarOverride.findMany({
    where: {
      slaDefinition: {
        service: { organizationId: ctx.organizationId },
      },
      ...unitFilter,
      ...(query.slaDefinitionId ? { slaDefinitionId: query.slaDefinitionId } : {}),
      ...(query.includeInactive ? {} : { isActive: true }),
    },
    orderBy: [{ effectiveFrom: "desc" }],
    include: {
      slaDefinition: {
        select: {
          id: true,
          slaCode: true,
          name: true,
          priority: true,
          service: { select: { id: true, code: true, name: true, orgUnitId: true } },
        },
      },
      serviceCalendar: {
        select: { id: true, name: true, timezone: true },
      },
      createdBy: { select: { id: true, fullName: true } },
    },
  });
}

export async function createSlaCalendarOverride(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly slaDefinitionId: string;
    readonly serviceCalendarId: string;
    readonly effectiveFrom: string;
    readonly effectiveUntil?: string | null;
    readonly reason: string;
  },
  correlationId: string,
) {
  assertM8AuditorReadOnly(ctx.roleCodes);
  assertM8GovernanceAuthority(ctx.roleCodes, "mengelola kalender override SLA");
  requirePermission(ctx, "m8.sla.manage");

  const effectiveFrom = new Date(`${input.effectiveFrom}T00:00:00.000Z`);
  const effectiveUntil = input.effectiveUntil
    ? new Date(`${input.effectiveUntil}T00:00:00.000Z`)
    : null;

  if (effectiveUntil && effectiveUntil.getTime() < effectiveFrom.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_OVERRIDE_PERIOD",
      message: "Tanggal selesai override tidak boleh lebih awal dari tanggal mulai.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const sla = await tx.slaDefinition.findFirst({
      where: {
        id: input.slaDefinitionId,
        service: { organizationId: ctx.organizationId },
      },
      include: { service: true },
    });
    if (!sla) {
      throw new AppError({
        statusCode: 404,
        code: "SLA_DEFINITION_NOT_FOUND",
        message: "Definisi SLA tidak ditemukan.",
      });
    }
    assertUnitScope(ctx, sla.service.orgUnitId);

    const cal = await tx.serviceCalendar.findFirst({
      where: {
        id: input.serviceCalendarId,
        organizationId: ctx.organizationId,
        isActive: true,
        deletedAt: null,
      },
    });
    if (!cal) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_SERVICE_CALENDAR",
        message: "Kalender layanan override tidak ditemukan atau tidak aktif.",
      });
    }

    const dup = await tx.slaCalendarOverride.findUnique({
      where: {
        slaDefinitionId_effectiveFrom: {
          slaDefinitionId: sla.id,
          effectiveFrom,
        },
      },
      select: { id: true },
    });
    if (dup) {
      throw new AppError({
        statusCode: 409,
        code: "DUPLICATE_SLA_CALENDAR_OVERRIDE",
        message: "Override kalender untuk definisi SLA dan tanggal mulai tersebut sudah terdaftar.",
      });
    }

    const created = await tx.slaCalendarOverride.create({
      data: {
        slaDefinitionId: sla.id,
        serviceCalendarId: cal.id,
        effectiveFrom,
        effectiveUntil,
        reason: input.reason.trim(),
        isActive: true,
        createdById: ctx.userId,
      },
      include: {
        slaDefinition: { select: { id: true, slaCode: true, name: true } },
        serviceCalendar: { select: { id: true, name: true, timezone: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "SLA_CALENDAR_OVERRIDE_CREATED",
      entityType: "sla_calendar_override",
      entityId: created.id,
      orgUnitId: sla.service.orgUnitId,
      correlationId,
      metadata: {
        slaCode: sla.slaCode,
        serviceCalendarName: cal.name,
        effectiveFrom: input.effectiveFrom,
        effectiveUntil: input.effectiveUntil ?? null,
      },
      dataClassification: sla.service.dataClassification,
    });

    return created;
  });
}

// ============================================================================
// 2. M8.2 — Live Deterministic SLA Monitoring Loader & Evaluator
// ============================================================================

async function loadEvaluatedTicketsForScope(
  prisma: PrismaClient,
  params: {
    readonly organizationId: string;
    readonly unitIds?: ReadonlyArray<string>;
    readonly serviceId?: string;
    readonly ticketKind?: "INCIDENT" | "SERVICE_REQUEST" | "ALL";
    readonly periodStart?: Date;
    readonly periodEnd?: Date;
    readonly dataClassification: DataClassification;
    readonly referenceTimestamp: Date;
  },
): Promise<Array<TicketSlaEvaluationResult>> {
  const kind = params.ticketKind ?? "ALL";
  const openedAtFilter =
    params.periodStart || params.periodEnd
      ? {
          ...(params.periodStart ? { gte: params.periodStart } : {}),
          ...(params.periodEnd ? { lte: params.periodEnd } : {}),
        }
      : undefined;

  const baseWhere = {
    organizationId: params.organizationId,
    dataClassification: params.dataClassification,
    ...(params.unitIds ? { orgUnitId: { in: [...params.unitIds] } } : {}),
    ...(params.serviceId ? { serviceId: params.serviceId } : {}),
    ...(openedAtFilter ? { openedAt: openedAtFilter } : {}),
  };

  const results: TicketSlaEvaluationResult[] = [];

  if (kind === "ALL" || kind === "INCIDENT") {
    const incidents = await prisma.incident.findMany({
      where: baseWhere,
      orderBy: [{ openedAt: "desc" }],
      include: {
        slaDefinition: {
          include: {
            calendar: true,
            calendarOverrides: {
              where: { isActive: true },
              include: { serviceCalendar: true },
            },
          },
        },
        statusHistory: {
          orderBy: [{ changedAt: "asc" }],
          select: { fromStatus: true, toStatus: true, changedAt: true },
        },
      },
    });

    for (const inc of incidents) {
      const overrides: SlaCalendarOverrideRecord[] = inc.slaDefinition.calendarOverrides.map(
        (o) => ({
          effectiveFrom: o.effectiveFrom,
          effectiveUntil: o.effectiveUntil,
          isActive: o.isActive,
          calendar: toOperationalCalendar(o.serviceCalendar),
        }),
      );
      const effectiveCal = resolveEffectiveSlaCalendar(
        toOperationalCalendar(inc.slaDefinition.calendar),
        overrides,
        inc.openedAt,
      );

      results.push(
        evaluateTicketSla({
          ticketId: inc.id,
          ticketNo: inc.incidentNo,
          ticketKind: "INCIDENT",
          orgUnitId: inc.orgUnitId,
          serviceId: inc.serviceId,
          priority: inc.priority,
          status: inc.status,
          openedAt: inc.openedAt,
          firstRespondedAt: inc.firstRespondedAt,
          resolvedAt: inc.resolvedAt,
          closedAt: inc.closedAt,
          slaResponseMinutesSnapshot: inc.slaResponseMinutesSnapshot,
          slaResolutionMinutesSnapshot: inc.slaResolutionMinutesSnapshot,
          slaResponseDue: inc.slaResponseDue,
          slaResolutionDue: inc.slaResolutionDue,
          slaPausedSeconds: inc.slaPausedSeconds,
          slaPausedAt: inc.slaPausedAt,
          atRiskThresholdPct: inc.slaDefinition.atRiskThresholdPct,
          calendar: effectiveCal,
          statusHistory: inc.statusHistory,
          referenceTimestamp: params.referenceTimestamp,
        }),
      );
    }
  }

  if (kind === "ALL" || kind === "SERVICE_REQUEST") {
    const requests = await prisma.serviceRequest.findMany({
      where: baseWhere,
      orderBy: [{ openedAt: "desc" }],
      include: {
        slaDefinition: {
          include: {
            calendar: true,
            calendarOverrides: {
              where: { isActive: true },
              include: { serviceCalendar: true },
            },
          },
        },
        statusHistory: {
          orderBy: [{ changedAt: "asc" }],
          select: { fromStatus: true, toStatus: true, changedAt: true },
        },
      },
    });

    for (const req of requests) {
      const overrides: SlaCalendarOverrideRecord[] = req.slaDefinition.calendarOverrides.map(
        (o) => ({
          effectiveFrom: o.effectiveFrom,
          effectiveUntil: o.effectiveUntil,
          isActive: o.isActive,
          calendar: toOperationalCalendar(o.serviceCalendar),
        }),
      );
      const effectiveCal = resolveEffectiveSlaCalendar(
        toOperationalCalendar(req.slaDefinition.calendar),
        overrides,
        req.openedAt,
      );

      results.push(
        evaluateTicketSla({
          ticketId: req.id,
          ticketNo: req.requestNo,
          ticketKind: "SERVICE_REQUEST",
          orgUnitId: req.orgUnitId,
          serviceId: req.serviceId,
          priority: req.priority,
          status: req.status,
          openedAt: req.openedAt,
          firstRespondedAt: req.firstRespondedAt,
          resolvedAt: req.resolvedAt,
          closedAt: req.closedAt,
          slaResponseMinutesSnapshot: req.slaResponseMinutesSnapshot,
          slaResolutionMinutesSnapshot: req.slaResolutionMinutesSnapshot,
          slaResponseDue: req.slaResponseDue,
          slaResolutionDue: req.slaResolutionDue,
          slaPausedSeconds: req.slaPausedSeconds,
          slaPausedAt: req.slaPausedAt,
          atRiskThresholdPct: req.slaDefinition.atRiskThresholdPct,
          calendar: effectiveCal,
          statusHistory: req.statusHistory,
          referenceTimestamp: params.referenceTimestamp,
        }),
      );
    }
  }

  return results;
}

export async function getSlaMonitoringList(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly orgUnitId?: string;
    readonly serviceId?: string;
    readonly ticketKind?: "INCIDENT" | "SERVICE_REQUEST" | "ALL";
    readonly slaStatus?: SlaMonitoringStatus;
    readonly dataClassification?: DataClassification;
    readonly referenceTimestamp?: string;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m8.sla.read");

  let unitIds: ReadonlyArray<string> | undefined;
  if (query.orgUnitId) {
    assertUnitScope(ctx, query.orgUnitId);
    unitIds = [query.orgUnitId];
  } else if (!hasCrossUnitAccess(ctx)) {
    unitIds = getAccessibleUnitIds(ctx);
  }

  const dataClassification = await resolveDefaultClassification(
    prisma,
    ctx.organizationId,
    query.dataClassification,
  );
  const referenceTimestamp =
    parseOptionalStrictIsoDate(query.referenceTimestamp, "referenceTimestamp") ??
    new Date();

  const evaluated = await loadEvaluatedTicketsForScope(prisma, {
    organizationId: ctx.organizationId,
    unitIds,
    serviceId: query.serviceId,
    ticketKind: query.ticketKind ?? "ALL",
    dataClassification,
    referenceTimestamp,
  });

  const filtered = query.slaStatus
    ? evaluated.filter((e) => e.slaStatus === query.slaStatus)
    : evaluated;

  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 25));
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);

  const summaryByStatus: Record<SlaMonitoringStatus, number> = {
    NOT_STARTED: 0,
    ON_TRACK: 0,
    AT_RISK: 0,
    BREACHED: 0,
    PAUSED: 0,
    COMPLETED: 0,
    NOT_APPLICABLE: 0,
  };
  for (const row of evaluated) {
    summaryByStatus[row.slaStatus] += 1;
  }

  return {
    formulaVersion: SLA_MONITORING_FORMULA_VERSION,
    referenceTimestamp: referenceTimestamp.toISOString(),
    dataClassification,
    totalCount: filtered.length,
    page,
    pageSize,
    summaryByStatus,
    items,
  };
}

// ============================================================================
// 3. M8.3 — Service Metrics Snapshots (Append-Only)
// ============================================================================

export async function listServiceMetrics(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly orgUnitId?: string;
    readonly serviceId?: string;
    readonly dataClassification?: DataClassification;
  } = {},
) {
  requirePermission(ctx, "m8.metrics.read");

  let unitFilter: Prisma.ServiceMetricWhereInput = {};
  if (query.orgUnitId) {
    assertUnitScope(ctx, query.orgUnitId);
    unitFilter = { orgUnitId: query.orgUnitId };
  } else if (!hasCrossUnitAccess(ctx)) {
    unitFilter = { orgUnitId: { in: getAccessibleUnitIds(ctx) } };
  }

  const dataClassification = await resolveDefaultClassification(
    prisma,
    ctx.organizationId,
    query.dataClassification,
  );

  return prisma.serviceMetric.findMany({
    where: {
      organizationId: ctx.organizationId,
      dataClassification,
      ...unitFilter,
      ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    },
    orderBy: [{ computedAt: "desc" }],
    include: {
      service: { select: { id: true, code: true, name: true } },
      orgUnit: { select: { id: true, code: true, name: true } },
      computedBy: { select: { id: true, fullName: true } },
    },
  });
}

export async function computeServiceMetric(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly serviceId: string;
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly referenceTimestamp?: string;
    readonly dataClassification?: DataClassification;
    readonly supersedesMetricId?: string | null;
  },
  correlationId: string,
) {
  assertM8AuditorReadOnly(ctx.roleCodes);
  assertM8GovernanceAuthority(ctx.roleCodes, "menghitung snapshot metrik layanan");
  requirePermission(ctx, "m8.metrics.compute");

  const periodStart = new Date(input.periodStart);
  const periodEnd = new Date(input.periodEnd);
  if (periodEnd.getTime() <= periodStart.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_METRIC_PERIOD",
      message: "periodEnd harus lebih besar dari periodStart.",
    });
  }

  const referenceTimestamp = input.referenceTimestamp
    ? new Date(input.referenceTimestamp)
    : periodEnd;

  const service = await prisma.service.findFirst({
    where: { id: input.serviceId, organizationId: ctx.organizationId },
  });
  if (!service) {
    throw new AppError({
      statusCode: 404,
      code: "SERVICE_NOT_FOUND",
      message: "Layanan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, service.orgUnitId);

  const dataClassification = await resolveDefaultClassification(
    prisma,
    ctx.organizationId,
    input.dataClassification,
  );

  const evaluated = await loadEvaluatedTicketsForScope(prisma, {
    organizationId: ctx.organizationId,
    unitIds: [service.orgUnitId],
    serviceId: service.id,
    ticketKind: "ALL",
    periodStart,
    periodEnd,
    dataClassification,
    referenceTimestamp,
  });

  const agg = computeServiceMetricAggregate({
    evaluatedTickets: evaluated,
    dataClassification,
  });

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    if (input.supersedesMetricId) {
      const prev = await tx.serviceMetric.findFirst({
        where: {
          id: input.supersedesMetricId,
          serviceId: service.id,
          organizationId: ctx.organizationId,
        },
        select: { id: true },
      });
      if (!prev) {
        throw new AppError({
          statusCode: 404,
          code: "SUPERSEDED_METRIC_NOT_FOUND",
          message: "Snapshot metrik layanan sebelumnya tidak ditemukan.",
        });
      }
    }

    const metricCode = await nextM8Sequence(tx, "MET", now);
    const created = await tx.serviceMetric.create({
      data: {
        metricCode,
        organizationId: ctx.organizationId,
        orgUnitId: service.orgUnitId,
        serviceId: service.id,
        periodStart,
        periodEnd,
        referenceTimestamp,
        formulaVersion: SLA_MONITORING_FORMULA_VERSION,
        totalIncidents: agg.totalIncidents,
        resolvedIncidents: agg.resolvedIncidents,
        incidentSlaEligible: agg.incidentSlaEligible,
        incidentSlaMet: agg.incidentSlaMet,
        incidentSlaBreached: agg.incidentSlaBreached,
        incidentSlaCompliancePct: agg.incidentSlaCompliancePct,
        totalRequests: agg.totalRequests,
        resolvedRequests: agg.resolvedRequests,
        requestSlaEligible: agg.requestSlaEligible,
        requestSlaMet: agg.requestSlaMet,
        requestSlaBreached: agg.requestSlaBreached,
        requestSlaCompliancePct: agg.requestSlaCompliancePct,
        avgFirstResponseMinutes: agg.avgFirstResponseMinutes,
        avgResolutionMinutes: agg.avgResolutionMinutes,
        medianResolutionMinutes: agg.medianResolutionMinutes,
        openIncidentBacklog: agg.openIncidentBacklog,
        overdueIncidentCount: agg.overdueIncidentCount,
        reopenCount: agg.reopenCount,
        reopenRatePct: agg.reopenRatePct,
        excludedRecordCount: agg.excludedRecordCount,
        dataQualityStatus: agg.dataQualityStatus,
        supersedesMetricId: input.supersedesMetricId ?? null,
        metadataJson: {
          sourcePopulationSeparation: "INCIDENT_AND_SERVICE_REQUEST_SEPARATED",
          evaluatedTicketIds: evaluated.map((e) => e.ticketId),
          roundingRule: "ROUND_HALF_UP_2DP",
        },
        dataClassification,
        computedById: ctx.userId,
      },
      include: {
        service: { select: { id: true, code: true, name: true } },
        orgUnit: { select: { id: true, code: true, name: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "SERVICE_METRIC_COMPUTED",
      entityType: "service_metric",
      entityId: created.id,
      orgUnitId: service.orgUnitId,
      correlationId,
      metadata: {
        metricCode: created.metricCode,
        serviceCode: service.code,
        dataQualityStatus: created.dataQualityStatus,
        incidentSlaBreached: created.incidentSlaBreached,
        supersedesMetricId: created.supersedesMetricId,
      },
      dataClassification,
    });

    // Event-driven duplicate-suppressed notification on SLA breach detection
    if (created.incidentSlaBreached > 0) {
      await emitNotificationSafe(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: service.orgUnitId,
        userId: service.ownerId,
        type: "SLA_BREACH_DETECTED",
        title: `Pelanggaran SLA terdeteksi pada ${service.code}`,
        message: `Snapshot ${created.metricCode} mencatat ${created.incidentSlaBreached} insiden melanggar target SLA resolusi pada periode ${periodStart.toISOString().slice(0, 10)} s.d. ${periodEnd.toISOString().slice(0, 10)}.`,
        entityType: "service_metric",
        entityId: created.id,
        dedupKey: `sla_breach:${service.id}:${periodStart.toISOString().slice(0, 10)}:${periodEnd.toISOString().slice(0, 10)}:${created.incidentSlaBreached}`,
        dataClassification,
      });
    }

    return created;
  });
}

// ============================================================================
// 4. M8.3 — KPI Registry & Deterministic KPI Calculations
// ============================================================================

export async function listKpis(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly orgUnitId?: string;
    readonly category?: KpiCategory;
    readonly isActive?: boolean;
  } = {},
) {
  requirePermission(ctx, "m8.kpis.read");

  let unitFilter: Prisma.PerformanceIndicatorWhereInput = {};
  if (query.orgUnitId) {
    assertUnitScope(ctx, query.orgUnitId);
    unitFilter = { orgUnitId: query.orgUnitId };
  } else if (!hasCrossUnitAccess(ctx)) {
    unitFilter = { orgUnitId: { in: getAccessibleUnitIds(ctx) } };
  }

  return prisma.performanceIndicator.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...unitFilter,
      ...(query.category ? { category: query.category } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive } : {}),
    },
    orderBy: [{ kpiCode: "asc" }, { version: "desc" }],
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      owner: { select: { id: true, fullName: true, email: true } },
      frameworkReference: {
        select: { id: true, referenceCode: true, title: true, verificationStatus: true },
      },
      governanceMappings: {
        include: {
          governanceMapping: {
            select: { id: true, traceCode: true, moduleCode: true, mappingStatus: true },
          },
        },
      },
      calculations: {
        orderBy: [{ computedAt: "desc" }],
        take: 1,
      },
    },
  });
}

export async function getKpiDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kpiId: string,
) {
  requirePermission(ctx, "m8.kpis.read");

  const kpi = await prisma.performanceIndicator.findFirst({
    where: { id: kpiId, organizationId: ctx.organizationId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      owner: { select: { id: true, fullName: true, email: true } },
      frameworkReference: {
        select: { id: true, referenceCode: true, title: true, verificationStatus: true },
      },
      governanceMappings: {
        include: {
          governanceMapping: {
            select: {
              id: true,
              traceCode: true,
              moduleCode: true,
              controlMechanism: true,
              mappingStatus: true,
            },
          },
        },
      },
      calculations: {
        orderBy: [{ computedAt: "desc" }],
        take: 20,
        include: {
          computedBy: { select: { id: true, fullName: true } },
        },
      },
    },
  });
  if (!kpi) {
    throw new AppError({
      statusCode: 404,
      code: "KPI_NOT_FOUND",
      message: "Indikator kinerja (KPI) tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, kpi.orgUnitId);
  return kpi;
}

export async function createKpi(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId: string;
    readonly kpiCode: string;
    readonly version?: number;
    readonly name: string;
    readonly description: string;
    readonly category: KpiCategory;
    readonly formulaKey: KpiFormulaKey;
    readonly formulaText?: string;
    readonly formulaVersion?: string;
    readonly numeratorSource?: string;
    readonly denominatorSource?: string | null;
    readonly aggregationMethod?: "RATIO_PCT" | "AVERAGE" | "MEDIAN" | "COUNT";
    readonly unit?: string;
    readonly periodType:
      | "DAILY"
      | "WEEKLY"
      | "MONTHLY"
      | "QUARTERLY"
      | "SEMESTER"
      | "ANNUAL"
      | "CUSTOM";
    readonly targetValue?: number | null;
    readonly targetDirection?: "HIGHER_IS_BETTER" | "LOWER_IS_BETTER";
    readonly warningThreshold?: number | null;
    readonly criticalThreshold?: number | null;
    readonly effectiveFrom?: string | null;
    readonly effectiveUntil?: string | null;
    readonly ownerId: string;
    readonly frameworkReferenceId?: string | null;
    readonly isActive?: boolean;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  assertM8AuditorReadOnly(ctx.roleCodes);
  assertM8GovernanceAuthority(ctx.roleCodes, "mendefinisikan indikator kinerja (KPI)");
  requirePermission(ctx, "m8.kpis.manage");
  assertUnitScope(ctx, input.orgUnitId);

  const spec = KPI_FORMULA_SPECS[input.formulaKey];
  const kpiCode = input.kpiCode.trim().toUpperCase();
  const version = input.version ?? 1;
  const isActive = input.isActive ?? false;
  const aggregationMethod = input.aggregationMethod ?? spec.aggregationMethod;
  const formulaText =
    input.formulaText !== undefined ? input.formulaText.trim() : spec.defaultFormulaText;
  const numeratorSource =
    input.numeratorSource !== undefined
      ? input.numeratorSource.trim()
      : spec.defaultNumeratorSource;
  const denominatorSource =
    input.denominatorSource !== undefined
      ? input.denominatorSource?.trim() || null
      : spec.defaultDenominatorSource;
  const unit = input.unit !== undefined ? input.unit.trim() : spec.defaultUnit;
  const targetDirection = input.targetDirection ?? spec.defaultDirection;
  const targetValue = input.targetValue ?? null;
  const warningThreshold = input.warningThreshold ?? null;
  const criticalThreshold = input.criticalThreshold ?? null;
  const effectiveFrom = input.effectiveFrom
    ? new Date(`${input.effectiveFrom}T00:00:00.000Z`)
    : null;
  const effectiveUntil = input.effectiveUntil
    ? new Date(`${input.effectiveUntil}T00:00:00.000Z`)
    : null;

  // Enforce BR-RULE-22 (KPI Validity Gate)
  assertKpiValidityGate({
    isActive,
    formulaKey: input.formulaKey,
    formulaText,
    numeratorSource,
    denominatorSource,
    aggregationMethod,
    unit,
    periodType: input.periodType,
    targetValue,
    targetDirection,
    warningThreshold,
    criticalThreshold,
    effectiveFrom,
    effectiveUntil,
    ownerId: input.ownerId,
  });

  const dataClassification = await resolveDefaultClassification(
    prisma,
    ctx.organizationId,
    input.dataClassification,
  );

  return prisma.$transaction(async (tx) => {
    const unitRec = await tx.organizationalUnit.findFirst({
      where: { id: input.orgUnitId, organizationId: ctx.organizationId },
      select: { id: true },
    });
    if (!unitRec) {
      throw new AppError({
        statusCode: 404,
        code: "ORG_UNIT_NOT_FOUND",
        message: "Unit organisasi tidak ditemukan.",
      });
    }

    const owner = await tx.user.findFirst({
      where: {
        id: input.ownerId,
        organizationId: ctx.organizationId,
        status: "ACTIVE",
      },
      select: { id: true },
    });
    if (!owner) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_KPI_OWNER",
        message: "Pemilik KPI tidak ditemukan atau akun tidak aktif.",
      });
    }

    if (input.frameworkReferenceId) {
      const ref = await tx.frameworkReference.findUnique({
        where: { id: input.frameworkReferenceId },
        select: { id: true },
      });
      if (!ref) {
        throw new AppError({
          statusCode: 404,
          code: "FRAMEWORK_REFERENCE_NOT_FOUND",
          message: "Referensi framework tidak ditemukan.",
        });
      }
    }

    const dup = await tx.performanceIndicator.findUnique({
      where: {
        orgUnitId_kpiCode_version: {
          orgUnitId: input.orgUnitId,
          kpiCode,
          version,
        },
      },
      select: { id: true },
    });
    if (dup) {
      throw new AppError({
        statusCode: 409,
        code: "DUPLICATE_KPI_CODE_VERSION",
        message: `KPI ${kpiCode} versi ${version} sudah terdaftar pada unit ini.`,
      });
    }

    const created = await tx.performanceIndicator.create({
      data: {
        organizationId: ctx.organizationId,
        orgUnitId: input.orgUnitId,
        kpiCode,
        version,
        name: input.name.trim(),
        description: input.description.trim(),
        category: input.category,
        formulaKey: input.formulaKey,
        formulaText,
        formulaVersion: input.formulaVersion?.trim() || KPI_ENGINE_FORMULA_VERSION,
        numeratorSource,
        denominatorSource,
        aggregationMethod,
        unit,
        periodType: input.periodType,
        targetValue,
        targetDirection,
        warningThreshold,
        criticalThreshold,
        effectiveFrom,
        effectiveUntil,
        ownerId: input.ownerId,
        frameworkReferenceId: input.frameworkReferenceId ?? null,
        isActive,
        dataClassification,
        createdById: ctx.userId,
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "KPI_DEFINED",
      entityType: "performance_indicator",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId,
      metadata: {
        kpiCode: created.kpiCode,
        version: created.version,
        formulaKey: created.formulaKey,
        isActive: created.isActive,
      },
      dataClassification,
    });

    return created;
  });
}

export async function updateKpi(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kpiId: string,
  input: {
    readonly name?: string;
    readonly description?: string;
    readonly formulaText?: string;
    readonly formulaVersion?: string;
    readonly numeratorSource?: string;
    readonly denominatorSource?: string | null;
    readonly unit?: string;
    readonly periodType?:
      | "DAILY"
      | "WEEKLY"
      | "MONTHLY"
      | "QUARTERLY"
      | "SEMESTER"
      | "ANNUAL"
      | "CUSTOM";
    readonly targetValue?: number | null;
    readonly targetDirection?: "HIGHER_IS_BETTER" | "LOWER_IS_BETTER";
    readonly warningThreshold?: number | null;
    readonly criticalThreshold?: number | null;
    readonly effectiveFrom?: string | null;
    readonly effectiveUntil?: string | null;
    readonly ownerId?: string;
    readonly frameworkReferenceId?: string | null;
    readonly isActive?: boolean;
  },
  correlationId: string,
) {
  assertM8AuditorReadOnly(ctx.roleCodes);
  assertM8GovernanceAuthority(ctx.roleCodes, "memperbarui konfigurasi KPI");
  requirePermission(ctx, "m8.kpis.manage");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.performanceIndicator.findFirst({
      where: { id: kpiId, organizationId: ctx.organizationId },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "KPI_NOT_FOUND",
        message: "Indikator kinerja (KPI) tidak ditemukan.",
      });
    }
    assertUnitScope(ctx, existing.orgUnitId);

    const nextIsActive = input.isActive ?? existing.isActive;
    const nextFormulaText =
      input.formulaText !== undefined ? input.formulaText.trim() : existing.formulaText;
    const nextNumerator =
      input.numeratorSource !== undefined
        ? input.numeratorSource.trim()
        : existing.numeratorSource;
    const nextDenominator =
      input.denominatorSource !== undefined
        ? input.denominatorSource?.trim() || null
        : existing.denominatorSource;
    const nextUnit = input.unit !== undefined ? input.unit.trim() : existing.unit;
    const nextPeriodType = input.periodType ?? existing.periodType;
    const nextTargetValue =
      input.targetValue !== undefined
        ? input.targetValue
        : toNumberOrNull(existing.targetValue);
    const nextDirection = input.targetDirection ?? existing.targetDirection;
    const nextWarning =
      input.warningThreshold !== undefined
        ? input.warningThreshold
        : toNumberOrNull(existing.warningThreshold);
    const nextCritical =
      input.criticalThreshold !== undefined
        ? input.criticalThreshold
        : toNumberOrNull(existing.criticalThreshold);
    const nextEffectiveFrom =
      input.effectiveFrom !== undefined
        ? input.effectiveFrom
          ? new Date(`${input.effectiveFrom}T00:00:00.000Z`)
          : null
        : existing.effectiveFrom;
    const nextEffectiveUntil =
      input.effectiveUntil !== undefined
        ? input.effectiveUntil
          ? new Date(`${input.effectiveUntil}T00:00:00.000Z`)
          : null
        : existing.effectiveUntil;
    const nextOwnerId = input.ownerId ?? existing.ownerId;

    if (input.ownerId !== undefined && input.ownerId !== existing.ownerId) {
      const owner = await tx.user.findFirst({
        where: {
          id: input.ownerId,
          organizationId: ctx.organizationId,
          status: "ACTIVE",
        },
        select: { id: true },
      });
      if (!owner) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_KPI_OWNER",
          message: "Pemilik KPI tidak ditemukan atau akun tidak aktif.",
          details: [{ field: "ownerId", issue: "Pengguna tidak ditemukan atau tidak aktif dalam organisasi." }],
        });
      }
    }

    if (
      input.frameworkReferenceId !== undefined &&
      input.frameworkReferenceId !== null &&
      input.frameworkReferenceId !== existing.frameworkReferenceId
    ) {
      const ref = await tx.frameworkReference.findUnique({
        where: { id: input.frameworkReferenceId },
        select: { id: true },
      });
      if (!ref) {
        throw new AppError({
          statusCode: 404,
          code: "FRAMEWORK_REFERENCE_NOT_FOUND",
          message: "Referensi framework tidak ditemukan.",
          details: [{ field: "frameworkReferenceId", issue: "Referensi framework tidak valid." }],
        });
      }
    }

    assertKpiValidityGate({
      isActive: nextIsActive,
      formulaKey: existing.formulaKey,
      formulaText: nextFormulaText,
      numeratorSource: nextNumerator,
      denominatorSource: nextDenominator,
      aggregationMethod: existing.aggregationMethod,
      unit: nextUnit,
      periodType: nextPeriodType,
      targetValue: nextTargetValue,
      targetDirection: nextDirection,
      warningThreshold: nextWarning,
      criticalThreshold: nextCritical,
      effectiveFrom: nextEffectiveFrom,
      effectiveUntil: nextEffectiveUntil,
      ownerId: nextOwnerId,
    });

    const updated = await tx.performanceIndicator.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description.trim() }
          : {}),
        formulaText: nextFormulaText,
        ...(input.formulaVersion !== undefined
          ? { formulaVersion: input.formulaVersion.trim() }
          : {}),
        numeratorSource: nextNumerator,
        denominatorSource: nextDenominator,
        unit: nextUnit,
        periodType: nextPeriodType,
        targetValue: nextTargetValue,
        targetDirection: nextDirection,
        warningThreshold: nextWarning,
        criticalThreshold: nextCritical,
        effectiveFrom: nextEffectiveFrom,
        effectiveUntil: nextEffectiveUntil,
        ownerId: nextOwnerId,
        ...(input.frameworkReferenceId !== undefined
          ? { frameworkReferenceId: input.frameworkReferenceId }
          : {}),
        isActive: nextIsActive,
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "KPI_UPDATED",
      entityType: "performance_indicator",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId,
      metadata: {
        kpiCode: updated.kpiCode,
        isActive: updated.isActive,
        targetValue: nextTargetValue,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function linkKpiToGovernanceMapping(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kpiId: string,
  input: {
    readonly governanceMappingId: string;
    readonly notes?: string | null;
  },
  correlationId: string,
) {
  assertM8AuditorReadOnly(ctx.roleCodes);
  assertM8GovernanceAuthority(ctx.roleCodes, "menautkan KPI ke governance mapping");
  requirePermission(ctx, "m8.kpis.manage");

  return prisma.$transaction(async (tx) => {
    const kpi = await tx.performanceIndicator.findFirst({
      where: { id: kpiId, organizationId: ctx.organizationId },
    });
    if (!kpi) {
      throw new AppError({
        statusCode: 404,
        code: "KPI_NOT_FOUND",
        message: "Indikator kinerja (KPI) tidak ditemukan.",
      });
    }
    assertUnitScope(ctx, kpi.orgUnitId);

    const mapping = await tx.governanceMapping.findFirst({
      where: {
        id: input.governanceMappingId,
        organizationId: ctx.organizationId,
      },
    });
    if (!mapping) {
      throw new AppError({
        statusCode: 404,
        code: "GOVERNANCE_MAPPING_NOT_FOUND",
        message: "Pemetaan tata kelola tidak ditemukan.",
      });
    }

    const dup = await tx.governanceMappingKpi.findUnique({
      where: {
        governanceMappingId_kpiId: {
          governanceMappingId: mapping.id,
          kpiId: kpi.id,
        },
      },
      select: { id: true },
    });
    if (dup) {
      throw new AppError({
        statusCode: 409,
        code: "DUPLICATE_KPI_MAPPING_LINK",
        message: "KPI tersebut sudah ditautkan ke pemetaan tata kelola ini.",
      });
    }

    const link = await tx.governanceMappingKpi.create({
      data: {
        governanceMappingId: mapping.id,
        kpiId: kpi.id,
        notes: input.notes?.trim() || null,
        linkedById: ctx.userId,
      },
      include: {
        governanceMapping: {
          select: { id: true, traceCode: true, moduleCode: true, mappingStatus: true },
        },
        kpi: { select: { id: true, kpiCode: true, name: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "KPI_MAPPING_LINKED",
      entityType: "governance_mapping_kpi",
      entityId: link.id,
      orgUnitId: kpi.orgUnitId,
      correlationId,
      metadata: {
        kpiCode: kpi.kpiCode,
        traceCode: mapping.traceCode,
      },
      dataClassification: kpi.dataClassification,
    });

    return link;
  });
}

export async function calculateKpi(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly kpiId: string;
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly referenceTimestamp?: string;
    readonly dataClassification?: DataClassification;
    readonly supersedesCalculationId?: string | null;
  },
  correlationId: string,
) {
  assertM8AuditorReadOnly(ctx.roleCodes);
  assertM8GovernanceAuthority(ctx.roleCodes, "menjalankan kalkulasi KPI");
  requirePermission(ctx, "m8.kpis.calculate");

  const periodStart = new Date(input.periodStart);
  const periodEnd = new Date(input.periodEnd);
  if (periodEnd.getTime() <= periodStart.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_KPI_PERIOD",
      message: "periodEnd harus lebih besar dari periodStart.",
    });
  }
  const referenceTimestamp = input.referenceTimestamp
    ? new Date(input.referenceTimestamp)
    : periodEnd;

  const kpi = await prisma.performanceIndicator.findFirst({
    where: { id: input.kpiId, organizationId: ctx.organizationId },
  });
  if (!kpi) {
    throw new AppError({
      statusCode: 404,
      code: "KPI_NOT_FOUND",
      message: "Indikator kinerja (KPI) tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, kpi.orgUnitId);

  const dataClassification = await resolveDefaultClassification(
    prisma,
    ctx.organizationId,
    input.dataClassification,
  );

  const spec = KPI_FORMULA_SPECS[kpi.formulaKey];
  const isStockKpi = isPointInTimeStockKpi(kpi.formulaKey);
  const evaluatedTickets = await loadEvaluatedTicketsForScope(prisma, {
    organizationId: ctx.organizationId,
    unitIds: [kpi.orgUnitId],
    ticketKind: spec.sourcePopulation,
    // AUD-S8-03: Point-in-time stock KPIs (OPEN_INCIDENT_BACKLOG, OVERDUE_INCIDENT_COUNT)
    // evaluate all tickets opened on or before referenceTimestamp (including pre-period backlog).
    periodStart: isStockKpi ? undefined : periodStart,
    periodEnd: isStockKpi ? referenceTimestamp : periodEnd,
    dataClassification,
    referenceTimestamp,
  });

  const computed = computeDeterministicKpi({
    formulaKey: kpi.formulaKey,
    formulaVersion: kpi.formulaVersion,
    periodStart,
    periodEnd,
    referenceTimestamp,
    dataClassification,
    targetValue: toNumberOrNull(kpi.targetValue),
    warningThreshold: toNumberOrNull(kpi.warningThreshold),
    criticalThreshold: toNumberOrNull(kpi.criticalThreshold),
    targetDirection: kpi.targetDirection,
    evaluatedTickets,
  });

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    if (input.supersedesCalculationId) {
      const prev = await tx.kpiCalculation.findFirst({
        where: {
          id: input.supersedesCalculationId,
          kpiId: kpi.id,
          organizationId: ctx.organizationId,
        },
        select: { id: true },
      });
      if (!prev) {
        throw new AppError({
          statusCode: 404,
          code: "SUPERSEDED_CALCULATION_NOT_FOUND",
          message: "Histori kalkulasi KPI sebelumnya tidak ditemukan.",
        });
      }
    }

    const calculationCode = await nextM8Sequence(tx, "KCL", now);
    const created = await tx.kpiCalculation.create({
      data: {
        calculationCode,
        organizationId: ctx.organizationId,
        orgUnitId: kpi.orgUnitId,
        kpiId: kpi.id,
        formulaKey: kpi.formulaKey,
        formulaVersion: kpi.formulaVersion,
        periodStart,
        periodEnd,
        referenceTimestamp,
        sourceRecordCount: computed.sourceRecordCount,
        eligibleRecordCount: computed.eligibleRecordCount,
        excludedRecordCount: computed.excludedRecordCount,
        numeratorValue: computed.numeratorValue,
        denominatorValue: computed.denominatorValue,
        computedValue: computed.computedValue,
        unit: kpi.unit,
        targetSnapshot: kpi.targetValue,
        warningThresholdSnapshot: kpi.warningThreshold,
        criticalThresholdSnapshot: kpi.criticalThreshold,
        achievementStatus: computed.achievementStatus,
        dataQualityStatus: computed.dataQualityStatus,
        calculationStatus: computed.calculationStatus,
        supersedesCalculationId: input.supersedesCalculationId ?? null,
        metadataJson: {
          inputSignature: computed.inputSignature,
          excludedSummary: computed.excludedSummary,
          roundingRule: computed.roundingRule,
          sourcePopulation: computed.sourcePopulation,
          periodScopeMode: isStockKpi
            ? "POINT_IN_TIME_UP_TO_REFERENCE"
            : "PERIOD_WINDOW",
          kpiVersion: kpi.version,
          kpiTargetNote:
            kpi.targetValue === null
              ? "Target organisasi belum ditetapkan; achievementStatus = NO_TARGET."
              : "Target dikonfigurasi oleh organisasi (bukan standar resmi ISACA/COBIT).",
        },
        dataClassification,
        computedById: ctx.userId,
      },
      include: {
        kpi: {
          select: { id: true, kpiCode: true, name: true, unit: true, version: true },
        },
        computedBy: { select: { id: true, fullName: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "KPI_CALCULATED",
      entityType: "kpi_calculation",
      entityId: created.id,
      orgUnitId: kpi.orgUnitId,
      correlationId,
      metadata: {
        calculationCode: created.calculationCode,
        kpiCode: kpi.kpiCode,
        formulaVersion: created.formulaVersion,
        computedValue: computed.computedValue,
        dataQualityStatus: created.dataQualityStatus,
        achievementStatus: created.achievementStatus,
        supersedesCalculationId: created.supersedesCalculationId,
      },
      dataClassification,
    });

    // Event-driven duplicate-suppressed notification if KPI below target / warning / critical
    if (
      created.achievementStatus === "BELOW_TARGET" ||
      created.achievementStatus === "AT_WARNING" ||
      created.achievementStatus === "CRITICAL"
    ) {
      await emitNotificationSafe(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: kpi.orgUnitId,
        userId: kpi.ownerId,
        type: "KPI_BELOW_TARGET",
        title: `KPI ${kpi.kpiCode} di bawah target (${created.achievementStatus})`,
        message: `Hasil kalkulasi ${created.calculationCode} untuk ${kpi.name} adalah ${computed.computedValue} ${kpi.unit} (target: ${toNumberOrNull(kpi.targetValue)} ${kpi.unit}) pada periode ${periodStart.toISOString().slice(0, 10)} s.d. ${periodEnd.toISOString().slice(0, 10)}.`,
        entityType: "kpi_calculation",
        entityId: created.id,
        dedupKey: `kpi_below:${kpi.id}:${periodStart.toISOString().slice(0, 10)}:${periodEnd.toISOString().slice(0, 10)}:${created.achievementStatus}`,
        dataClassification,
      });
    }

    return created;
  });
}

export async function listKpiCalculations(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kpiId: string,
  query: {
    readonly dataClassification?: DataClassification;
  } = {},
) {
  requirePermission(ctx, "m8.kpis.read");

  const kpi = await prisma.performanceIndicator.findFirst({
    where: { id: kpiId, organizationId: ctx.organizationId },
    select: { id: true, orgUnitId: true },
  });
  if (!kpi) {
    throw new AppError({
      statusCode: 404,
      code: "KPI_NOT_FOUND",
      message: "Indikator kinerja (KPI) tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, kpi.orgUnitId);

  return prisma.kpiCalculation.findMany({
    where: {
      kpiId: kpi.id,
      organizationId: ctx.organizationId,
      ...(query.dataClassification
        ? { dataClassification: query.dataClassification }
        : {}),
    },
    orderBy: [{ computedAt: "desc" }],
    include: {
      computedBy: { select: { id: true, fullName: true } },
      supersedesCalculation: { select: { id: true, calculationCode: true } },
    },
  });
}

// ============================================================================
// 5. M8.4 — Live Performance Overview & Authorized Export
// ============================================================================

export async function getPerformanceOverview(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly orgUnitId?: string;
    readonly periodStart?: string;
    readonly periodEnd?: string;
    readonly referenceTimestamp?: string;
    readonly dataClassification?: DataClassification;
  } = {},
) {
  requirePermission(ctx, "m8.metrics.read");

  let unitIds: ReadonlyArray<string> | undefined;
  if (query.orgUnitId) {
    assertUnitScope(ctx, query.orgUnitId);
    unitIds = [query.orgUnitId];
  } else if (!hasCrossUnitAccess(ctx)) {
    unitIds = getAccessibleUnitIds(ctx);
  }

  const dataClassification = await resolveDefaultClassification(
    prisma,
    ctx.organizationId,
    query.dataClassification,
  );

  const referenceTimestamp =
    parseOptionalStrictIsoDate(query.referenceTimestamp, "referenceTimestamp") ??
    new Date();
  const periodEnd =
    parseOptionalStrictIsoDate(query.periodEnd, "periodEnd") ?? referenceTimestamp;
  const periodStart =
    parseOptionalStrictIsoDate(query.periodStart, "periodStart") ??
    new Date(periodEnd.getTime() - 30 * 24 * 60 * 60 * 1000);

  if (periodEnd.getTime() <= periodStart.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_OVERVIEW_PERIOD",
      message: "periodEnd harus lebih besar dari periodStart.",
    });
  }

  const spanMs = periodEnd.getTime() - periodStart.getTime();
  const prevEnd = new Date(periodStart.getTime());
  const prevStart = new Date(periodStart.getTime() - spanMs);

  const [currentTickets, previousTickets, kpis] = await Promise.all([
    loadEvaluatedTicketsForScope(prisma, {
      organizationId: ctx.organizationId,
      unitIds,
      ticketKind: "ALL",
      periodStart,
      periodEnd,
      dataClassification,
      referenceTimestamp,
    }),
    loadEvaluatedTicketsForScope(prisma, {
      organizationId: ctx.organizationId,
      unitIds,
      ticketKind: "ALL",
      periodStart: prevStart,
      periodEnd: prevEnd,
      dataClassification,
      referenceTimestamp: prevEnd,
    }),
    prisma.performanceIndicator.findMany({
      where: {
        organizationId: ctx.organizationId,
        ...(unitIds ? { orgUnitId: { in: [...unitIds] } } : {}),
        isActive: true,
      },
      orderBy: [{ kpiCode: "asc" }],
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        calculations: {
          where: { dataClassification },
          orderBy: [{ computedAt: "desc" }],
          take: 1,
        },
      },
    }),
  ]);

  const currentSummary = computeServiceMetricAggregate({
    evaluatedTickets: currentTickets,
    dataClassification,
  });
  const previousSummary = computeServiceMetricAggregate({
    evaluatedTickets: previousTickets,
    dataClassification,
  });

  return {
    generatedAt: new Date().toISOString(),
    referenceTimestamp: referenceTimestamp.toISOString(),
    formulaVersion: SLA_MONITORING_FORMULA_VERSION,
    dataClassification,
    scope: {
      orgUnitIds: unitIds ?? "ALL_ORGANIZATION_UNITS",
    },
    currentPeriod: {
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      summary: currentSummary,
    },
    previousPeriod: {
      periodStart: prevStart.toISOString(),
      periodEnd: prevEnd.toISOString(),
      summary: previousSummary,
    },
    activeKpis: kpis.map((k) => {
      const latest = k.calculations[0] ?? null;
      return {
        id: k.id,
        kpiCode: k.kpiCode,
        name: k.name,
        category: k.category,
        unit: k.unit,
        version: k.version,
        formulaVersion: k.formulaVersion,
        targetValue: toNumberOrNull(k.targetValue),
        targetDirection: k.targetDirection,
        orgUnit: k.orgUnit,
        latestCalculation: latest
          ? {
              id: latest.id,
              calculationCode: latest.calculationCode,
              computedValue: toNumberOrNull(latest.computedValue),
              achievementStatus: latest.achievementStatus,
              dataQualityStatus: latest.dataQualityStatus,
              calculationStatus: latest.calculationStatus,
              periodStart: latest.periodStart.toISOString(),
              periodEnd: latest.periodEnd.toISOString(),
              computedAt: latest.computedAt.toISOString(),
            }
          : null,
      };
    }),
    limitations: [
      `Data dipartisi ketat pada klasifikasi ${dataClassification} (tidak mencampur REAL dan SYNTHETIC_DEMO).`,
      "Nilai NULL / INSUFFICIENT_DATA ditampilkan sebagai 'N/A — Data belum cukup' sesuai BR-RULE-23, bukan 0 atau 0%.",
      "Target KPI ditetapkan oleh organisasi dan bukan klaim standar sertifikasi resmi ISACA/COBIT.",
    ],
  };
}

export async function exportPerformanceReport(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly format?: "csv" | "json";
    readonly orgUnitId?: string;
    readonly periodStart?: string;
    readonly periodEnd?: string;
    readonly referenceTimestamp?: string;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  requirePermission(ctx, "m8.reports.export");

  let unitIds: ReadonlyArray<string> | undefined;
  if (query.orgUnitId) {
    assertUnitScope(ctx, query.orgUnitId);
    unitIds = [query.orgUnitId];
  } else if (!hasCrossUnitAccess(ctx)) {
    unitIds = getAccessibleUnitIds(ctx);
  }

  const dataClassification = await resolveDefaultClassification(
    prisma,
    ctx.organizationId,
    query.dataClassification,
  );
  const format = query.format === "json" ? "json" : "csv";

  const exportPeriodStart = parseOptionalStrictIsoDate(
    query.periodStart,
    "periodStart",
  );
  const exportPeriodEnd = parseOptionalStrictIsoDate(query.periodEnd, "periodEnd");
  if (
    exportPeriodStart &&
    exportPeriodEnd &&
    exportPeriodEnd.getTime() <= exportPeriodStart.getTime()
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_EXPORT_PERIOD",
      message: "periodEnd harus lebih besar dari periodStart.",
    });
  }

  const calculations = await prisma.kpiCalculation.findMany({
    where: {
      organizationId: ctx.organizationId,
      dataClassification,
      ...(unitIds ? { orgUnitId: { in: [...unitIds] } } : {}),
      ...(exportPeriodStart ? { periodStart: { gte: exportPeriodStart } } : {}),
      ...(exportPeriodEnd ? { periodEnd: { lte: exportPeriodEnd } } : {}),
    },
    orderBy: [{ computedAt: "desc" }],
    include: {
      kpi: { select: { kpiCode: true, name: true, formulaText: true, version: true } },
      orgUnit: { select: { code: true, name: true } },
    },
  });

  const primaryFw = await prisma.frameworkVersion.findFirst({
    where: { isPrimary: true },
    select: { name: true, versionLabel: true },
  });

  const exportedAtUtc = new Date().toISOString();

  await recordAuditEvent(prisma, {
    actorId: ctx.userId,
    actorRoleContext: ctx.roleCodes.join(","),
    action: "REPORT_EXPORTED",
    entityType: "performance_report",
    entityId: null,
    orgUnitId: query.orgUnitId ?? ctx.defaultUnitId ?? undefined,
    correlationId,
    metadata: {
      format,
      dataClassification,
      recordCount: calculations.length,
      scopeUnits: unitIds ?? "ALL",
    },
    dataClassification,
  });

  if (format === "json") {
    return {
      format: "json" as const,
      exportedAtUtc,
      generatedBy: ctx.email,
      frameworkContext: primaryFw
        ? `${primaryFw.name} ${primaryFw.versionLabel}`
        : "COBIT 7",
      dataClassification,
      recordCount: calculations.length,
      limitations:
        "Laporan performa M8 berdasarkan snapshot kalkulasi deterministik; nilai INSUFFICIENT_DATA ditampilkan null (N/A).",
      rows: calculations.map((c) => ({
        calculationCode: c.calculationCode,
        kpiCode: c.kpi.kpiCode,
        kpiName: c.kpi.name,
        orgUnitCode: c.orgUnit.code,
        formulaVersion: c.formulaVersion,
        periodStart: c.periodStart.toISOString(),
        periodEnd: c.periodEnd.toISOString(),
        sourceRecordCount: c.sourceRecordCount,
        eligibleRecordCount: c.eligibleRecordCount,
        excludedRecordCount: c.excludedRecordCount,
        computedValue: toNumberOrNull(c.computedValue),
        unit: c.unit,
        targetSnapshot: toNumberOrNull(c.targetSnapshot),
        achievementStatus: c.achievementStatus,
        dataQualityStatus: c.dataQualityStatus,
        calculationStatus: c.calculationStatus,
        computedAt: c.computedAt.toISOString(),
      })),
    };
  }

  // CSV with UTC audit metadata header & CSV Formula Injection protection
  const metaLines = [
    `# GOVLAB Performance & SLA Report (M8)`,
    `# Exported At (UTC),${sanitizeCsvCell(exportedAtUtc)}`,
    `# Generated By,${sanitizeCsvCell(ctx.email)}`,
    `# Framework Context,${sanitizeCsvCell(primaryFw ? `${primaryFw.name} ${primaryFw.versionLabel}` : "COBIT 7")}`,
    `# Data Classification,${sanitizeCsvCell(dataClassification)}`,
    `# Scope Units,${sanitizeCsvCell(unitIds ? unitIds.join(";") : "ALL_ORGANIZATION_UNITS")}`,
    `# Limitations,"INSUFFICIENT_DATA ditampilkan N/A sesuai BR-RULE-23; target bersifat lokal organisasi bukan klaim sertifikasi ISACA."`,
  ];

  const header = [
    "calculation_code",
    "kpi_code",
    "kpi_name",
    "org_unit",
    "formula_version",
    "period_start_utc",
    "period_end_utc",
    "source_records",
    "eligible_records",
    "excluded_records",
    "computed_value",
    "unit",
    "target_snapshot",
    "achievement_status",
    "data_quality_status",
    "calculation_status",
    "computed_at_utc",
  ].join(",");

  const dataLines = calculations.map((c) =>
    [
      c.calculationCode,
      c.kpi.kpiCode,
      c.kpi.name,
      c.orgUnit.code,
      c.formulaVersion,
      c.periodStart.toISOString(),
      c.periodEnd.toISOString(),
      c.sourceRecordCount,
      c.eligibleRecordCount,
      c.excludedRecordCount,
      c.computedValue === null ? "N/A" : Number(c.computedValue),
      c.unit,
      c.targetSnapshot === null ? "N/A" : Number(c.targetSnapshot),
      c.achievementStatus,
      c.dataQualityStatus,
      c.calculationStatus,
      c.computedAt.toISOString(),
    ]
      .map(sanitizeCsvCell)
      .join(","),
  );

  return {
    format: "csv" as const,
    filename: `govlab-m8-performance-${exportedAtUtc.slice(0, 10)}.csv`,
    csv: [...metaLines, header, ...dataLines].join("\n"),
  };
}

// ============================================================================
// 6. Event-Driven In-App Notifications (Own Account Only)
// ============================================================================

export async function listUserNotifications(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: { readonly unreadOnly?: boolean } = {},
) {
  return prisma.notification.findMany({
    where: {
      userId: ctx.userId,
      organizationId: ctx.organizationId,
      ...(query.unreadOnly ? { readAt: null } : {}),
    },
    orderBy: [{ createdAt: "desc" }],
    take: 50,
  });
}

export async function markNotificationRead(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  notificationId: string,
) {
  const existing = await prisma.notification.findUnique({
    where: { id: notificationId },
  });
  if (!existing || existing.userId !== ctx.userId) {
    throw new AppError({
      statusCode: 404,
      code: "NOTIFICATION_NOT_FOUND",
      message: "Notifikasi tidak ditemukan.",
    });
  }
  if (existing.readAt) return existing;

  return prisma.notification.update({
    where: { id: existing.id },
    data: { readAt: new Date() },
  });
}
