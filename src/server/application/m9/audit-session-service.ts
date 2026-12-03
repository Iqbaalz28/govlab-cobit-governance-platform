import type {
  AuditSessionStatus,
  AuditTeamRole,
  AuditType,
  DataClassification,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import {
  assertSessionEditable,
  assertValidDateOrder,
  assertValidSessionTransition,
  parseM9OptionalStrictIsoDate,
  parseM9StrictIsoDate,
} from "@/server/domain/m9/audit-rules";
import { assertM9AuditorTeamIndependence } from "@/server/domain/m9/sod-guard";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import {
  appendM9History,
  assertOptimisticVersion,
  emitM9Notification,
  generateM9Code,
  getAuthorizedUnitIds,
  isPureSuperAdmin,
  loadUserWithActiveRoles,
  resolveAuditEvidenceSource,
  type LinkEvidencePayload,
} from "@/server/application/m9/audit-shared";

function assertAuditorSessionAuthority(ctx: AuthenticatedContext): void {
  if (isPureSuperAdmin(ctx)) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message: "SOD-04: Super Admin teknis tidak berwenang mengelola sesi audit tata kelola.",
    });
  }
  requirePermission(ctx, "m9.audit_sessions.manage");
  if (!ctx.roleCodes.includes("INTERNAL_AUDITOR")) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message: "Hanya Internal Auditor yang berwenang mengelola siklus hidup sesi audit.",
    });
  }
}

export async function getAuditOverview(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly orgUnitId?: string;
    readonly dataClassification?: DataClassification;
    readonly periodStart?: string;
    readonly periodEnd?: string;
  } = {},
) {
  requirePermission(ctx, "m9.audit_sessions.read");
  if (query.orgUnitId) {
    assertUnitScope(ctx, query.orgUnitId);
  }

  const periodStart = parseM9OptionalStrictIsoDate(query.periodStart, "periodStart");
  const periodEnd = parseM9OptionalStrictIsoDate(query.periodEnd, "periodEnd");
  if (periodStart && periodEnd) {
    assertValidDateOrder(periodStart, periodEnd, "periodStart", "periodEnd");
  }

  const unitFilter: Prisma.StringFilter | string | undefined = query.orgUnitId
    ? query.orgUnitId
    : hasCrossUnitAccess(ctx)
      ? undefined
      : { in: getAuthorizedUnitIds(ctx) };

  const baseWhere = {
    organizationId: ctx.organizationId,
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(query.dataClassification ? { dataClassification: query.dataClassification } : {}),
    ...(periodStart || periodEnd
      ? {
          createdAt: {
            ...(periodStart ? { gte: periodStart } : {}),
            ...(periodEnd ? { lte: periodEnd } : {}),
          },
        }
      : {}),
  };

  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);

  const [
    sessionGroups,
    findingGroups,
    findingSeverityGroups,
    findingClassificationGroups,
    actionGroups,
    verificationGroups,
    overdueFindingsCount,
    overdueActionsCount,
    recentHistory,
  ] = await Promise.all([
    prisma.auditSession.groupBy({ by: ["status"], where: baseWhere, _count: { _all: true } }),
    prisma.auditFinding.groupBy({ by: ["status"], where: baseWhere, _count: { _all: true } }),
    prisma.auditFinding.groupBy({ by: ["severity"], where: baseWhere, _count: { _all: true } }),
    prisma.auditFinding.groupBy({ by: ["classification"], where: baseWhere, _count: { _all: true } }),
    prisma.correctiveAction.groupBy({ by: ["status"], where: baseWhere, _count: { _all: true } }),
    prisma.correctiveActionVerification.groupBy({
      by: ["effectivenessResult"],
      where: {
        organizationId: ctx.organizationId,
        ...(unitFilter ? { orgUnitId: unitFilter } : {}),
        ...(query.dataClassification ? { dataClassification: query.dataClassification } : {}),
      },
      _count: { _all: true },
    }),
    prisma.auditFinding.count({
      where: {
        ...baseWhere,
        status: { notIn: ["CLOSED", "DRAFT"] },
        dueDate: { lt: todayUtc },
      },
    }),
    prisma.correctiveAction.count({
      where: {
        ...baseWhere,
        status: { notIn: ["VERIFIED_EFFECTIVE", "CANCELLED"] },
        dueDate: { lt: todayUtc },
      },
    }),
    prisma.auditEntityHistory.findMany({
      where: baseWhere,
      orderBy: { createdAt: "desc" },
      take: 15,
      include: {
        actor: { select: { id: true, fullName: true, email: true } },
        auditSession: { select: { id: true, sessionCode: true, title: true } },
        auditFinding: { select: { id: true, findingCode: true, title: true } },
        correctiveAction: { select: { id: true, actionCode: true } },
      },
    }),
  ]);

  const toCountMap = <K extends string>(rows: ReadonlyArray<Record<string, unknown>>, key: string) => {
    const out: Record<string, number> = {};
    for (const r of rows) {
      const k = String(r[key]);
      out[k] = (r._count as { _all: number })._all;
    }
    return out as Record<K, number>;
  };

  const sessionsByStatus = toCountMap<AuditSessionStatus>(sessionGroups, "status");
  const findingsByStatus = toCountMap(findingGroups, "status");
  const actionsByStatus = toCountMap(actionGroups, "status");
  const verificationsByResult = toCountMap(verificationGroups, "effectivenessResult");

  const totalVerifications = Object.values(verificationsByResult).reduce((a, b) => a + b, 0);
  const effectiveVerifications = verificationsByResult.EFFECTIVE ?? 0;
  // Consistent with BR-RULE-23: null when denominator === 0 (never fake 0%)
  const verificationEffectivenessPct =
    totalVerifications === 0
      ? null
      : Math.round((effectiveVerifications / totalVerifications) * 10000) / 100;

  return {
    summary: {
      totalSessions: Object.values(sessionsByStatus).reduce((a, b) => a + b, 0),
      activeSessions:
        (sessionsByStatus.PLANNED ?? 0) +
        (sessionsByStatus.IN_PROGRESS ?? 0) +
        (sessionsByStatus.REVIEW ?? 0) +
        (sessionsByStatus.REOPENED ?? 0),
      totalFindings: Object.values(findingsByStatus).reduce((a, b) => a + b, 0),
      openFindings: Object.entries(findingsByStatus)
        .filter(([k]) => k !== "CLOSED" && k !== "DRAFT")
        .reduce((acc, [, v]) => acc + v, 0),
      overdueFindings: overdueFindingsCount,
      totalCorrectiveActions: Object.values(actionsByStatus).reduce((a, b) => a + b, 0),
      pendingVerificationActions: actionsByStatus.SUBMITTED_FOR_VERIFICATION ?? 0,
      overdueCorrectiveActions: overdueActionsCount,
      totalVerifications,
      effectiveVerifications,
      verificationEffectivenessPct,
    },
    distributions: {
      sessionsByStatus,
      findingsByStatus,
      findingsBySeverity: toCountMap(findingSeverityGroups, "severity"),
      findingsByClassification: toCountMap(findingClassificationGroups, "classification"),
      actionsByStatus,
      verificationsByResult,
    },
    recentActivity: recentHistory,
    provenanceNote: {
      m7ReviewType: "STRUCTURED_CONTROL_EVIDENCE_REVIEW",
      isOfficialIsacaAssessment: false,
    },
  };
}

export async function listAuditSessions(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly status?: AuditSessionStatus;
    readonly auditType?: AuditType;
    readonly orgUnitId?: string;
    readonly dataClassification?: DataClassification;
    readonly search?: string;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m9.audit_sessions.read");
  if (query.orgUnitId) assertUnitScope(ctx, query.orgUnitId);

  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const unitFilter = query.orgUnitId
    ? query.orgUnitId
    : hasCrossUnitAccess(ctx)
      ? undefined
      : { in: getAuthorizedUnitIds(ctx) };

  const where: Prisma.AuditSessionWhereInput = {
    organizationId: ctx.organizationId,
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.auditType ? { auditType: query.auditType } : {}),
    ...(query.dataClassification ? { dataClassification: query.dataClassification } : {}),
    ...(query.search?.trim()
      ? {
          OR: [
            { sessionCode: { contains: query.search.trim(), mode: "insensitive" } },
            { title: { contains: query.search.trim(), mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.auditSession.count({ where }),
    prisma.auditSession.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        frameworkVersion: { select: { id: true, name: true, versionLabel: true } },
        leadAuditor: { select: { id: true, fullName: true, email: true } },
        relatedAssessment: {
          select: {
            id: true,
            assessmentCode: true,
            title: true,
            reviewType: true,
            isOfficialIsacaAssessment: true,
          },
        },
        _count: { select: { findings: true, auditors: { where: { revokedAt: null } } } },
      },
    }),
  ]);

  return {
    items,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function createAuditSession(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId: string;
    readonly frameworkVersionId: string;
    readonly relatedAssessmentId?: string | null;
    readonly leadAuditorId?: string;
    readonly title: string;
    readonly description: string;
    readonly auditType?: AuditType;
    readonly scopeNotes: string;
    readonly objective: string;
    readonly criteriaNotes: string;
    readonly methodology: string;
    readonly plannedStartDate: string;
    readonly plannedEndDate: string;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  assertAuditorSessionAuthority(ctx);
  assertUnitScope(ctx, input.orgUnitId);

  const plannedStart = parseM9StrictIsoDate(input.plannedStartDate, "plannedStartDate");
  const plannedEnd = parseM9StrictIsoDate(input.plannedEndDate, "plannedEndDate");
  assertValidDateOrder(plannedStart, plannedEnd, "plannedStartDate", "plannedEndDate");

  const unit = await prisma.organizationalUnit.findFirst({
    where: { id: input.orgUnitId, organizationId: ctx.organizationId },
    select: { id: true },
  });
  if (!unit) {
    throw new AppError({ statusCode: 404, code: "ORG_UNIT_NOT_FOUND", message: "Unit laboratorium tidak ditemukan." });
  }

  const fw = await prisma.frameworkVersion.findUnique({
    where: { id: input.frameworkVersionId },
    select: { id: true },
  });
  if (!fw) {
    throw new AppError({ statusCode: 404, code: "FRAMEWORK_VERSION_NOT_FOUND", message: "Versi framework tidak ditemukan." });
  }

  const classification = input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  if (input.relatedAssessmentId) {
    const asm = await prisma.assessmentRecord.findFirst({
      where: { id: input.relatedAssessmentId, organizationId: ctx.organizationId },
      select: { id: true, orgUnitId: true, dataClassification: true },
    });
    if (!asm) {
      throw new AppError({ statusCode: 404, code: "ASSESSMENT_NOT_FOUND", message: "Asesmen M7 rujukan tidak ditemukan." });
    }
    if (asm.orgUnitId !== input.orgUnitId) {
      throw new AppError({ statusCode: 422, code: "UNIT_SCOPE_MISMATCH", message: "Asesmen M7 rujukan harus berasal dari unit laboratorium yang sama." });
    }
    if (asm.dataClassification !== classification) {
      throw new AppError({
        statusCode: 422,
        code: "DATA_CLASSIFICATION_MISMATCH",
        message: `Klasifikasi data asesmen M7 (${asm.dataClassification}) tidak sesuai dengan sesi audit (${classification}).`,
      });
    }
  }

  const leadAuditorId = input.leadAuditorId ?? ctx.userId;
  const leadUser = await loadUserWithActiveRoles(prisma, leadAuditorId);
  if (!leadUser || leadUser.organizationId !== ctx.organizationId) {
    throw new AppError({ statusCode: 422, code: "INVALID_AUDITOR_ASSIGNMENT", message: "Lead Auditor tidak ditemukan pada organisasi ini." });
  }

  // Enforce auditor independence on audited orgUnitId (PF-M9-01 / AUD-M9P1-02)
  assertM9AuditorTeamIndependence({
    candidateStatus: leadUser.status,
    candidateRoles: leadUser.roleCodes,
    candidateActiveAssignments: leadUser.activeAssignments,
    auditedOrgUnitId: input.orgUnitId,
  });

  const sessionCode = generateM9Code("AUD");

  return prisma.$transaction(async (tx) => {
    const created = await tx.auditSession.create({
      data: {
        sessionCode,
        organizationId: ctx.organizationId,
        orgUnitId: input.orgUnitId,
        frameworkVersionId: input.frameworkVersionId,
        relatedAssessmentId: input.relatedAssessmentId ?? null,
        leadAuditorId,
        title: input.title,
        description: input.description,
        auditType: input.auditType ?? "INTERNAL_COMPLIANCE_REVIEW",
        scopeNotes: input.scopeNotes,
        objective: input.objective,
        criteriaNotes: input.criteriaNotes,
        methodology: input.methodology,
        plannedStartDate: plannedStart,
        plannedEndDate: plannedEnd,
        status: "DRAFT",
        dataClassification: classification,
        createdById: ctx.userId,
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        frameworkVersion: { select: { id: true, name: true, versionLabel: true } },
        leadAuditor: { select: { id: true, fullName: true, email: true } },
        relatedAssessment: {
          select: {
            id: true,
            assessmentCode: true,
            title: true,
            reviewType: true,
            isOfficialIsacaAssessment: true,
          },
        },
      },
    });

    await tx.auditSessionAuditor.create({
      data: {
        auditSessionId: created.id,
        auditorId: leadAuditorId,
        teamRole: "LEAD_AUDITOR",
        assignedById: ctx.userId,
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: created.orgUnitId,
      entityType: "audit_session",
      entityId: created.id,
      auditSessionId: created.id,
      eventType: "SESSION_CREATED",
      fromStatus: null,
      toStatus: "DRAFT",
      metadata: { sessionCode: created.sessionCode, leadAuditorId },
      actorId: ctx.userId,
      dataClassification: created.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_SESSION_CREATED",
      entityType: "audit_session",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId,
      metadata: {
        sessionCode: created.sessionCode,
        leadAuditorId,
        relatedAssessmentId: created.relatedAssessmentId,
      },
      dataClassification: created.dataClassification,
    });

    return created;
  });
}

export async function getAuditSessionDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  sessionId: string,
) {
  requirePermission(ctx, "m9.audit_sessions.read");
  const session = await prisma.auditSession.findFirst({
    where: { id: sessionId, organizationId: ctx.organizationId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      frameworkVersion: { select: { id: true, name: true, versionLabel: true } },
      leadAuditor: { select: { id: true, fullName: true, email: true } },
      createdBy: { select: { id: true, fullName: true, email: true } },
      approvedBy: { select: { id: true, fullName: true, email: true } },
      completedBy: { select: { id: true, fullName: true, email: true } },
      relatedAssessment: {
        select: {
          id: true,
          assessmentCode: true,
          title: true,
          status: true,
          reviewType: true,
          isOfficialIsacaAssessment: true,
        },
      },
      auditors: {
        orderBy: [{ revokedAt: "asc" }, { assignedAt: "asc" }],
        include: {
          auditor: { select: { id: true, fullName: true, email: true } },
          assignedBy: { select: { id: true, fullName: true } },
          revokedBy: { select: { id: true, fullName: true } },
        },
      },
      findings: {
        orderBy: { createdAt: "desc" },
        include: {
          owner: { select: { id: true, fullName: true, email: true } },
          _count: { select: { correctiveActions: true, evidenceLinks: true } },
        },
      },
      evidenceLinks: {
        orderBy: { capturedAt: "desc" },
        include: {
          capturedBy: { select: { id: true, fullName: true } },
          evidenceRecord: { select: { id: true, evidenceCode: true, title: true, sensitivityLevel: true } },
        },
      },
      historyEntries: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { actor: { select: { id: true, fullName: true, email: true } } },
      },
    },
  });

  if (!session) {
    throw new AppError({ statusCode: 404, code: "AUDIT_SESSION_NOT_FOUND", message: "Sesi audit tidak ditemukan." });
  }
  assertUnitScope(ctx, session.orgUnitId);
  return session;
}

export async function updateAuditSession(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  sessionId: string,
  input: {
    readonly version: number;
    readonly title?: string;
    readonly description?: string;
    readonly auditType?: AuditType;
    readonly scopeNotes?: string;
    readonly objective?: string;
    readonly criteriaNotes?: string;
    readonly methodology?: string;
    readonly plannedStartDate?: string;
    readonly plannedEndDate?: string;
    readonly relatedAssessmentId?: string | null;
  },
  correlationId: string,
) {
  assertAuditorSessionAuthority(ctx);
  const existing = await prisma.auditSession.findFirst({
    where: { id: sessionId, organizationId: ctx.organizationId },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "AUDIT_SESSION_NOT_FOUND", message: "Sesi audit tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "Sesi audit");
  assertSessionEditable(existing.status);

  const nextStart = input.plannedStartDate
    ? parseM9StrictIsoDate(input.plannedStartDate, "plannedStartDate")
    : existing.plannedStartDate;
  const nextEnd = input.plannedEndDate
    ? parseM9StrictIsoDate(input.plannedEndDate, "plannedEndDate")
    : existing.plannedEndDate;
  assertValidDateOrder(nextStart, nextEnd, "plannedStartDate", "plannedEndDate");

  if (input.relatedAssessmentId) {
    const asm = await prisma.assessmentRecord.findFirst({
      where: { id: input.relatedAssessmentId, organizationId: ctx.organizationId },
      select: { id: true, orgUnitId: true, dataClassification: true },
    });
    if (!asm) throw new AppError({ statusCode: 404, code: "ASSESSMENT_NOT_FOUND", message: "Asesmen M7 rujukan tidak ditemukan." });
    if (asm.orgUnitId !== existing.orgUnitId) throw new AppError({ statusCode: 422, code: "UNIT_SCOPE_MISMATCH", message: "Unit asesmen M7 tidak sesuai." });
    if (asm.dataClassification !== existing.dataClassification) throw new AppError({ statusCode: 422, code: "DATA_CLASSIFICATION_MISMATCH", message: "Klasifikasi data asesmen M7 tidak sesuai." });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.auditSession.update({
      where: { id: existing.id, version: input.version },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.auditType !== undefined ? { auditType: input.auditType } : {}),
        ...(input.scopeNotes !== undefined ? { scopeNotes: input.scopeNotes } : {}),
        ...(input.objective !== undefined ? { objective: input.objective } : {}),
        ...(input.criteriaNotes !== undefined ? { criteriaNotes: input.criteriaNotes } : {}),
        ...(input.methodology !== undefined ? { methodology: input.methodology } : {}),
        plannedStartDate: nextStart,
        plannedEndDate: nextEnd,
        ...(input.relatedAssessmentId !== undefined
          ? { relatedAssessmentId: input.relatedAssessmentId }
          : {}),
        version: { increment: 1 },
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "audit_session",
      entityId: existing.id,
      auditSessionId: existing.id,
      eventType: "SESSION_UPDATED",
      fromStatus: existing.status,
      toStatus: updated.status,
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_SESSION_UPDATED",
      entityType: "audit_session",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: { sessionCode: existing.sessionCode, newVersion: updated.version },
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}

export async function manageSessionAuditor(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  sessionId: string,
  input: {
    readonly action: "ASSIGN" | "REVOKE";
    readonly auditorId: string;
    readonly teamRole?: AuditTeamRole;
    readonly reason?: string;
  },
  correlationId: string,
) {
  assertAuditorSessionAuthority(ctx);
  const session = await prisma.auditSession.findFirst({
    where: { id: sessionId, organizationId: ctx.organizationId },
  });
  if (!session) {
    throw new AppError({ statusCode: 404, code: "AUDIT_SESSION_NOT_FOUND", message: "Sesi audit tidak ditemukan." });
  }
  assertUnitScope(ctx, session.orgUnitId);
  if (session.status === "COMPLETED" || session.status === "CANCELLED") {
    throw new AppError({ statusCode: 422, code: "SESSION_LOCKED", message: `Tim auditor tidak dapat diubah saat sesi berstatus ${session.status}.` });
  }

  if (input.action === "ASSIGN") {
    const candidate = await loadUserWithActiveRoles(prisma, input.auditorId);
    if (!candidate || candidate.organizationId !== ctx.organizationId) {
      throw new AppError({ statusCode: 404, code: "USER_NOT_FOUND", message: "Kandidat auditor tidak ditemukan dalam organisasi ini." });
    }

    // Wire assertM9AuditorTeamIndependence (PF-M9-01 / AUD-M9P1-02)
    try {
      assertM9AuditorTeamIndependence({
        candidateStatus: candidate.status,
        candidateRoles: candidate.roleCodes,
        candidateActiveAssignments: candidate.activeAssignments,
        auditedOrgUnitId: session.orgUnitId,
      });
    } catch (err) {
      if (err instanceof AppError && err.code === "SOD_VIOLATION") {
        await recordAuditEvent(prisma, {
          actorId: ctx.userId,
          actorRoleContext: ctx.roleCodes.join(","),
          action: "AUDITOR_ASSIGNMENT_SOD_BLOCKED",
          entityType: "audit_session_auditor",
          entityId: session.id,
          orgUnitId: session.orgUnitId,
          correlationId,
          metadata: { candidateAuditorId: input.auditorId, reason: err.message },
          dataClassification: session.dataClassification,
        });
      }
      throw err;
    }

    const existingActive = await prisma.auditSessionAuditor.findFirst({
      where: { auditSessionId: session.id, auditorId: input.auditorId, revokedAt: null },
    });
    if (existingActive) {
      throw new AppError({ statusCode: 409, code: "AUDITOR_ALREADY_ASSIGNED", message: "Auditor tersebut sudah terdaftar aktif pada sesi ini." });
    }

    return prisma.$transaction(async (tx) => {
      const assigned = await tx.auditSessionAuditor.create({
        data: {
          auditSessionId: session.id,
          auditorId: input.auditorId,
          teamRole: input.teamRole ?? "TEAM_AUDITOR",
          assignedById: ctx.userId,
        },
        include: { auditor: { select: { id: true, fullName: true, email: true } } },
      });

      await appendM9History(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: session.orgUnitId,
        entityType: "audit_session",
        entityId: session.id,
        auditSessionId: session.id,
        eventType: "AUDITOR_ASSIGNED",
        metadata: { auditorId: input.auditorId, teamRole: assigned.teamRole },
        actorId: ctx.userId,
        dataClassification: session.dataClassification,
      });

      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "AUDIT_SESSION_AUDITOR_ASSIGNED",
        entityType: "audit_session_auditor",
        entityId: assigned.id,
        orgUnitId: session.orgUnitId,
        correlationId,
        metadata: { sessionCode: session.sessionCode, auditorId: input.auditorId, teamRole: assigned.teamRole },
        dataClassification: session.dataClassification,
      });

      await emitM9Notification(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: session.orgUnitId,
        userId: input.auditorId,
        type: "M9_AUDITOR_ASSIGNED",
        title: `Penugasan Sesi Audit ${session.sessionCode}`,
        message: `Anda ditugaskan sebagai ${assigned.teamRole} pada sesi audit "${session.title}".`,
        entityType: "audit_session",
        entityId: session.id,
        dedupKey: `m9:aud-assign:${session.id}:${assigned.id}`,
        dataClassification: session.dataClassification,
      });

      return assigned;
    });
  }

  // REVOKE
  if (!input.reason || input.reason.trim().length < 5) {
    throw new AppError({
      statusCode: 422,
      code: "REVOCATION_REASON_REQUIRED",
      message: "Alasan pencabutan auditor minimal 5 karakter wajib diisi.",
    });
  }

  const activeRow = await prisma.auditSessionAuditor.findFirst({
    where: { auditSessionId: session.id, auditorId: input.auditorId, revokedAt: null },
  });
  if (!activeRow) {
    throw new AppError({ statusCode: 404, code: "AUDITOR_ASSIGNMENT_NOT_FOUND", message: "Penugasan auditor aktif tidak ditemukan pada sesi ini." });
  }

  const activeCount = await prisma.auditSessionAuditor.count({
    where: { auditSessionId: session.id, revokedAt: null },
  });
  if (activeCount <= 1 && session.status !== "DRAFT") {
    throw new AppError({
      statusCode: 422,
      code: "LAST_AUDITOR_CANNOT_BE_REVOKED",
      message: "Tidak dapat mencabut auditor aktif terakhir pada sesi audit yang sedang berjalan.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const revoked = await tx.auditSessionAuditor.update({
      where: { id: activeRow.id },
      data: {
        revokedAt: new Date(),
        revokedById: ctx.userId,
        revocationReason: input.reason!.trim(),
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: session.orgUnitId,
      entityType: "audit_session",
      entityId: session.id,
      auditSessionId: session.id,
      eventType: "AUDITOR_REVOKED",
      reason: input.reason!.trim(),
      metadata: { auditorId: input.auditorId },
      actorId: ctx.userId,
      dataClassification: session.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_SESSION_AUDITOR_REVOKED",
      entityType: "audit_session_auditor",
      entityId: revoked.id,
      orgUnitId: session.orgUnitId,
      correlationId,
      metadata: { sessionCode: session.sessionCode, auditorId: input.auditorId, reason: input.reason!.trim() },
      dataClassification: session.dataClassification,
    });

    return revoked;
  });
}

export async function transitionAuditSession(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  sessionId: string,
  input: {
    readonly targetStatus: AuditSessionStatus;
    readonly version: number;
    readonly reason?: string;
    readonly closureSummary?: string;
  },
  correlationId: string,
) {
  assertAuditorSessionAuthority(ctx);
  const existing = await prisma.auditSession.findFirst({
    where: { id: sessionId, organizationId: ctx.organizationId },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "AUDIT_SESSION_NOT_FOUND", message: "Sesi audit tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "Sesi audit");

  const [activeAuditorCount, blockingFindingCount] = await Promise.all([
    prisma.auditSessionAuditor.count({
      where: { auditSessionId: existing.id, revokedAt: null },
    }),
    prisma.auditFinding.count({
      where: {
        auditSessionId: existing.id,
        status: { in: ["DRAFT", "PENDING_VERIFICATION"] },
      },
    }),
  ]);

  assertValidSessionTransition({
    fromStatus: existing.status,
    toStatus: input.targetStatus,
    activeAuditorCount,
    blockingFindingCount,
    reason: input.reason,
    closureSummary: input.closureSummary,
  });

  const now = new Date();
  const auditAction =
    input.targetStatus === "COMPLETED"
      ? "AUDIT_SESSION_COMPLETED"
      : input.targetStatus === "REOPENED"
        ? "AUDIT_SESSION_REOPENED"
        : input.targetStatus === "IN_PROGRESS" && existing.status === "PLANNED"
          ? "AUDIT_SESSION_STARTED"
          : "AUDIT_SESSION_STATUS_CHANGED";

  return prisma.$transaction(async (tx) => {
    const updated = await tx.auditSession.update({
      where: { id: existing.id, version: input.version },
      data: {
        status: input.targetStatus,
        ...(input.targetStatus === "PLANNED" ? { approvedById: ctx.userId } : {}),
        ...(input.targetStatus === "IN_PROGRESS" && !existing.actualStartDate
          ? { actualStartDate: now }
          : {}),
        ...(input.targetStatus === "COMPLETED"
          ? {
              actualEndDate: now,
              completedById: ctx.userId,
              closureSummary: input.closureSummary!.trim(),
            }
          : {}),
        version: { increment: 1 },
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "audit_session",
      entityId: existing.id,
      auditSessionId: existing.id,
      eventType: auditAction,
      fromStatus: existing.status,
      toStatus: updated.status,
      reason: input.reason ?? input.closureSummary ?? null,
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: auditAction,
      entityType: "audit_session",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: {
        sessionCode: existing.sessionCode,
        fromStatus: existing.status,
        toStatus: updated.status,
        reason: input.reason ?? null,
      },
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}

export async function linkSessionEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  sessionId: string,
  input: LinkEvidencePayload,
  correlationId: string,
) {
  requirePermission(ctx, "m9.evidence.link");
  const session = await prisma.auditSession.findFirst({
    where: { id: sessionId, organizationId: ctx.organizationId },
  });
  if (!session) {
    throw new AppError({ statusCode: 404, code: "AUDIT_SESSION_NOT_FOUND", message: "Sesi audit tidak ditemukan." });
  }
  assertUnitScope(ctx, session.orgUnitId);
  if (session.status === "COMPLETED" || session.status === "CANCELLED") {
    throw new AppError({ statusCode: 422, code: "SESSION_LOCKED", message: `Bukti tidak dapat ditautkan saat sesi berstatus ${session.status}.` });
  }

  const resolved = await resolveAuditEvidenceSource(
    prisma,
    ctx,
    input,
    {
      organizationId: session.organizationId,
      orgUnitId: session.orgUnitId,
      dataClassification: session.dataClassification,
      auditSessionId: session.id,
    },
    correlationId,
  );

  return prisma.$transaction(async (tx) => {
    const link = await tx.auditEvidenceLink.create({
      data: {
        organizationId: session.organizationId,
        orgUnitId: session.orgUnitId,
        auditSessionId: session.id,
        ...resolved,
        capturedById: ctx.userId,
        dataClassification: session.dataClassification,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_EVIDENCE_LINKED",
      entityType: "audit_evidence_link",
      entityId: link.id,
      orgUnitId: session.orgUnitId,
      correlationId,
      metadata: {
        auditSessionId: session.id,
        sourceClass: link.sourceClass,
        sourceModule: link.sourceModule,
        sourceReferenceCode: link.sourceReferenceCode,
        hasFileSha256: Boolean(link.fileSha256Snapshot),
      },
      dataClassification: session.dataClassification,
    });

    return link;
  });
}

export async function getAuditSessionHistory(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  sessionId: string,
) {
  requirePermission(ctx, "m9.audit_sessions.read");
  const session = await prisma.auditSession.findFirst({
    where: { id: sessionId, organizationId: ctx.organizationId },
    select: { id: true, orgUnitId: true },
  });
  if (!session) {
    throw new AppError({ statusCode: 404, code: "AUDIT_SESSION_NOT_FOUND", message: "Sesi audit tidak ditemukan." });
  }
  assertUnitScope(ctx, session.orgUnitId);

  const findingIds = (
    await prisma.auditFinding.findMany({
      where: { auditSessionId: session.id },
      select: { id: true },
    })
  ).map((f) => f.id);

  return prisma.auditEntityHistory.findMany({
    where: {
      organizationId: ctx.organizationId,
      OR: [
        { auditSessionId: session.id },
        ...(findingIds.length > 0 ? [{ auditFindingId: { in: findingIds } }] : []),
      ],
    },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      actor: { select: { id: true, fullName: true, email: true } },
      auditFinding: { select: { id: true, findingCode: true, title: true } },
      correctiveAction: { select: { id: true, actionCode: true } },
    },
  });
}
