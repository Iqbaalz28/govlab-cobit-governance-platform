import type {
  DataClassification,
  FindingClassification,
  FindingStatus,
  PriorityLevel,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import {
  assertFindingClosurePreconditions,
  assertFindingCoreEditable,
  assertFindingReopenPreconditions,
  assertSessionAcceptsFindings,
  parseM9StrictIsoDate,
} from "@/server/domain/m9/audit-rules";
import { assertM9OperationalOwnerNotAuditor } from "@/server/domain/m9/sod-guard";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import {
  appendM9History,
  assertOptimisticVersion,
  emitM9Notification,
  generateM9Code,
  getAuthorizedUnitIds,
  isPureSuperAdmin,
  isTechnicianOnly,
  loadUserWithActiveRoles,
  resolveAuditEvidenceSource,
  type LinkEvidencePayload,
} from "@/server/application/m9/audit-shared";

function assertAuditorFindingAuthority(
  ctx: AuthenticatedContext,
  permission: "m9.finding.create" | "m9.finding.update" | "m9.finding.close",
): void {
  if (isPureSuperAdmin(ctx)) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message: "SOD-04: Super Admin teknis tidak berwenang mengelola atau menutup temuan audit.",
    });
  }
  requirePermission(ctx, permission);
  if (!ctx.roleCodes.includes("INTERNAL_AUDITOR")) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message: "Tindakan ini hanya boleh dijalankan oleh Internal Auditor independen.",
    });
  }
}

export async function listAuditFindings(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly auditSessionId?: string;
    readonly orgUnitId?: string;
    readonly status?: FindingStatus;
    readonly classification?: FindingClassification;
    readonly severity?: PriorityLevel;
    readonly ownerId?: string;
    readonly overdueOnly?: boolean;
    readonly dataClassification?: DataClassification;
    readonly search?: string;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m9.findings.read");
  if (query.orgUnitId) assertUnitScope(ctx, query.orgUnitId);

  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const unitFilter = query.orgUnitId
    ? query.orgUnitId
    : hasCrossUnitAccess(ctx)
      ? undefined
      : { in: getAuthorizedUnitIds(ctx) };

  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);

  const where: Prisma.AuditFindingWhereInput = {
    organizationId: ctx.organizationId,
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(query.auditSessionId ? { auditSessionId: query.auditSessionId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.classification ? { classification: query.classification } : {}),
    ...(query.severity ? { severity: query.severity } : {}),
    ...(query.ownerId ? { ownerId: query.ownerId } : {}),
    ...(query.dataClassification ? { dataClassification: query.dataClassification } : {}),
    ...(query.overdueOnly
      ? { status: { notIn: ["CLOSED", "DRAFT"] }, dueDate: { lt: todayUtc } }
      : {}),
    // TECHNICIAN object-level isolation: only see findings where they own finding OR own a corrective action
    ...(isTechnicianOnly(ctx)
      ? {
          OR: [
            { ownerId: ctx.userId },
            { correctiveActions: { some: { ownerId: ctx.userId } } },
          ],
        }
      : {}),
    ...(query.search?.trim()
      ? {
          AND: [
            {
              OR: [
                { findingCode: { contains: query.search.trim(), mode: "insensitive" } },
                { title: { contains: query.search.trim(), mode: "insensitive" } },
              ],
            },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.auditFinding.count({ where }),
    prisma.auditFinding.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        auditSession: { select: { id: true, sessionCode: true, title: true, status: true } },
        owner: { select: { id: true, fullName: true, email: true } },
        assessment: {
          select: {
            id: true,
            assessmentCode: true,
            reviewType: true,
            isOfficialIsacaAssessment: true,
          },
        },
        assessmentGap: { select: { id: true, gapCode: true, gapCategory: true } },
        _count: { select: { correctiveActions: true, evidenceLinks: true } },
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

export async function createAuditFinding(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly auditSessionId: string;
    readonly assessmentId?: string | null;
    readonly assessmentGapId?: string | null;
    readonly assessmentRecommendationId?: string | null;
    readonly frameworkReferenceId?: string | null;
    readonly title: string;
    readonly description: string;
    readonly criteriaReference: string;
    readonly classification?: FindingClassification;
    readonly severity?: PriorityLevel;
    readonly rootCause: string;
    readonly impact: string;
    readonly recommendation: string;
    readonly dueDate: string;
  },
  correlationId: string,
) {
  assertAuditorFindingAuthority(ctx, "m9.finding.create");

  const session = await prisma.auditSession.findFirst({
    where: { id: input.auditSessionId, organizationId: ctx.organizationId },
  });
  if (!session) {
    throw new AppError({ statusCode: 404, code: "AUDIT_SESSION_NOT_FOUND", message: "Sesi audit tidak ditemukan." });
  }
  assertUnitScope(ctx, session.orgUnitId);
  assertSessionAcceptsFindings(session.status);

  const dueDate = parseM9StrictIsoDate(input.dueDate, "dueDate");

  // Validate read-only M7 references & classification consistency (BR-M9-EVD-02)
  let resolvedAssessmentId = input.assessmentId ?? null;
  if (input.assessmentGapId) {
    const gap = await prisma.assessmentGap.findUnique({
      where: { id: input.assessmentGapId },
      include: { assessment: { select: { id: true, organizationId: true, orgUnitId: true, dataClassification: true } } },
    });
    if (!gap || gap.assessment.organizationId !== ctx.organizationId) {
      throw new AppError({ statusCode: 404, code: "ASSESSMENT_GAP_NOT_FOUND", message: "Gap asesmen M7 tidak ditemukan." });
    }
    if (gap.assessment.orgUnitId !== session.orgUnitId) {
      throw new AppError({ statusCode: 422, code: "UNIT_SCOPE_MISMATCH", message: "Gap asesmen M7 tidak berasal dari unit sesi audit ini." });
    }
    if (gap.dataClassification !== session.dataClassification) {
      throw new AppError({
        statusCode: 422,
        code: "DATA_CLASSIFICATION_MISMATCH",
        message: `Klasifikasi data gap M7 (${gap.dataClassification}) tidak sesuai dengan sesi audit (${session.dataClassification}).`,
      });
    }
    resolvedAssessmentId = resolvedAssessmentId ?? gap.assessmentId;
  }

  if (input.assessmentRecommendationId) {
    const rec = await prisma.assessmentRecommendation.findUnique({
      where: { id: input.assessmentRecommendationId },
      include: { assessment: { select: { id: true, organizationId: true, orgUnitId: true, dataClassification: true } } },
    });
    if (!rec || rec.assessment.organizationId !== ctx.organizationId) {
      throw new AppError({ statusCode: 404, code: "ASSESSMENT_RECOMMENDATION_NOT_FOUND", message: "Rekomendasi asesmen M7 tidak ditemukan." });
    }
    if (rec.assessment.orgUnitId !== session.orgUnitId) {
      throw new AppError({ statusCode: 422, code: "UNIT_SCOPE_MISMATCH", message: "Rekomendasi asesmen M7 tidak berasal dari unit sesi audit ini." });
    }
    if (rec.dataClassification !== session.dataClassification) {
      throw new AppError({
        statusCode: 422,
        code: "DATA_CLASSIFICATION_MISMATCH",
        message: `Klasifikasi data rekomendasi M7 (${rec.dataClassification}) tidak sesuai dengan sesi audit (${session.dataClassification}).`,
      });
    }
    resolvedAssessmentId = resolvedAssessmentId ?? rec.assessmentId;
  }

  if (resolvedAssessmentId) {
    const asm = await prisma.assessmentRecord.findFirst({
      where: { id: resolvedAssessmentId, organizationId: ctx.organizationId },
      select: { id: true, orgUnitId: true, dataClassification: true },
    });
    if (!asm) {
      throw new AppError({ statusCode: 404, code: "ASSESSMENT_NOT_FOUND", message: "Asesmen M7 tidak ditemukan." });
    }
    if (asm.orgUnitId !== session.orgUnitId) {
      throw new AppError({ statusCode: 422, code: "UNIT_SCOPE_MISMATCH", message: "Unit asesmen M7 tidak sesuai dengan sesi audit." });
    }
    if (asm.dataClassification !== session.dataClassification) {
      throw new AppError({
        statusCode: 422,
        code: "DATA_CLASSIFICATION_MISMATCH",
        message: `Klasifikasi data asesmen M7 (${asm.dataClassification}) tidak sesuai dengan sesi audit (${session.dataClassification}).`,
      });
    }
  }

  if (input.frameworkReferenceId) {
    const ref = await prisma.frameworkReference.findUnique({
      where: { id: input.frameworkReferenceId },
      select: { id: true },
    });
    if (!ref) {
      throw new AppError({ statusCode: 404, code: "FRAMEWORK_REFERENCE_NOT_FOUND", message: "Referensi framework tidak ditemukan." });
    }
  }

  const findingCode = generateM9Code("FND");

  return prisma.$transaction(async (tx) => {
    const created = await tx.auditFinding.create({
      data: {
        findingCode,
        organizationId: ctx.organizationId,
        orgUnitId: session.orgUnitId,
        auditSessionId: session.id,
        assessmentId: resolvedAssessmentId,
        assessmentGapId: input.assessmentGapId ?? null,
        assessmentRecommendationId: input.assessmentRecommendationId ?? null,
        frameworkReferenceId: input.frameworkReferenceId ?? null,
        title: input.title,
        description: input.description,
        criteriaReference: input.criteriaReference,
        classification: input.classification ?? "NON_CONFORMITY",
        severity: input.severity ?? "MEDIUM",
        rootCause: input.rootCause,
        impact: input.impact,
        recommendation: input.recommendation,
        dueDate,
        status: "DRAFT",
        createdById: ctx.userId,
        dataClassification: session.dataClassification,
      },
      include: {
        auditSession: { select: { id: true, sessionCode: true, title: true } },
        assessment: {
          select: {
            id: true,
            assessmentCode: true,
            reviewType: true,
            isOfficialIsacaAssessment: true,
          },
        },
        assessmentGap: { select: { id: true, gapCode: true } },
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: session.orgUnitId,
      entityType: "audit_finding",
      entityId: created.id,
      auditSessionId: session.id,
      auditFindingId: created.id,
      eventType: input.assessmentGapId ? "FINDING_CREATED_FROM_M7_GAP" : "FINDING_CREATED",
      fromStatus: null,
      toStatus: "DRAFT",
      metadata: {
        findingCode: created.findingCode,
        classification: created.classification,
        severity: created.severity,
        assessmentGapId: created.assessmentGapId,
      },
      actorId: ctx.userId,
      dataClassification: created.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: input.assessmentGapId ? "AUDIT_FINDING_CREATED_FROM_GAP" : "AUDIT_FINDING_CREATED",
      entityType: "audit_finding",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId,
      metadata: {
        findingCode: created.findingCode,
        auditSessionId: session.id,
        assessmentId: created.assessmentId,
        assessmentGapId: created.assessmentGapId,
      },
      dataClassification: created.dataClassification,
    });

    return created;
  });
}

export async function getAuditFindingDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  findingId: string,
) {
  requirePermission(ctx, "m9.findings.read");
  const finding = await prisma.auditFinding.findFirst({
    where: { id: findingId, organizationId: ctx.organizationId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      auditSession: {
        select: { id: true, sessionCode: true, title: true, status: true, leadAuditorId: true },
      },
      assessment: {
        select: {
          id: true,
          assessmentCode: true,
          title: true,
          status: true,
          reviewType: true,
          isOfficialIsacaAssessment: true,
        },
      },
      assessmentGap: { select: { id: true, gapCode: true, gapCategory: true, expectedCondition: true, observedCondition: true } },
      assessmentRecommendation: { select: { id: true, recommendationCode: true, title: true } },
      frameworkReference: { select: { id: true, referenceCode: true, title: true, verificationStatus: true } },
      owner: { select: { id: true, fullName: true, email: true } },
      createdBy: { select: { id: true, fullName: true, email: true } },
      reviewedBy: { select: { id: true, fullName: true, email: true } },
      closedBy: { select: { id: true, fullName: true, email: true } },
      evidenceLinks: {
        orderBy: { capturedAt: "desc" },
        include: {
          capturedBy: { select: { id: true, fullName: true } },
          evidenceRecord: { select: { id: true, evidenceCode: true, title: true, sensitivityLevel: true } },
        },
      },
      correctiveActions: {
        orderBy: { createdAt: "desc" },
        include: {
          owner: { select: { id: true, fullName: true, email: true } },
          assignedVerifier: { select: { id: true, fullName: true, email: true } },
          completionEvidence: { select: { id: true, evidenceCode: true, title: true } },
          verifications: {
            orderBy: { verifiedAt: "desc" },
            include: { verifier: { select: { id: true, fullName: true, email: true } } },
          },
        },
      },
      historyEntries: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { actor: { select: { id: true, fullName: true, email: true } } },
      },
    },
  });

  if (!finding) {
    throw new AppError({ statusCode: 404, code: "AUDIT_FINDING_NOT_FOUND", message: "Temuan audit tidak ditemukan." });
  }
  assertUnitScope(ctx, finding.orgUnitId);

  if (isTechnicianOnly(ctx)) {
    const isOwner = finding.ownerId === ctx.userId;
    const ownsAction = finding.correctiveActions.some((ca) => ca.ownerId === ctx.userId);
    if (!isOwner && !ownsAction) {
      throw new AppError({
        statusCode: 403,
        code: "OBJECT_ACCESS_DENIED",
        message: "Teknisi hanya dapat membaca temuan yang ditugaskan kepadanya.",
      });
    }
  }

  return finding;
}

export async function updateAuditFinding(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  findingId: string,
  input: {
    readonly version: number;
    readonly title?: string;
    readonly description?: string;
    readonly criteriaReference?: string;
    readonly classification?: FindingClassification;
    readonly severity?: PriorityLevel;
    readonly rootCause?: string;
    readonly impact?: string;
    readonly recommendation?: string;
    readonly dueDate?: string;
    readonly frameworkReferenceId?: string | null;
  },
  correlationId: string,
) {
  assertAuditorFindingAuthority(ctx, "m9.finding.update");
  const existing = await prisma.auditFinding.findFirst({
    where: { id: findingId, organizationId: ctx.organizationId },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "AUDIT_FINDING_NOT_FOUND", message: "Temuan audit tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "Temuan audit");
  // BR-M9-FND-02: Core content locked once status leaves DRAFT (no silent mutation after OPEN/CLOSED)
  assertFindingCoreEditable(existing.status);

  const nextDue = input.dueDate ? parseM9StrictIsoDate(input.dueDate, "dueDate") : existing.dueDate;
  if (input.frameworkReferenceId) {
    const ref = await prisma.frameworkReference.findUnique({ where: { id: input.frameworkReferenceId }, select: { id: true } });
    if (!ref) throw new AppError({ statusCode: 404, code: "FRAMEWORK_REFERENCE_NOT_FOUND", message: "Referensi framework tidak ditemukan." });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.auditFinding.update({
      where: { id: existing.id, version: input.version },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.criteriaReference !== undefined ? { criteriaReference: input.criteriaReference } : {}),
        ...(input.classification !== undefined ? { classification: input.classification } : {}),
        ...(input.severity !== undefined ? { severity: input.severity } : {}),
        ...(input.rootCause !== undefined ? { rootCause: input.rootCause } : {}),
        ...(input.impact !== undefined ? { impact: input.impact } : {}),
        ...(input.recommendation !== undefined ? { recommendation: input.recommendation } : {}),
        dueDate: nextDue,
        ...(input.frameworkReferenceId !== undefined
          ? { frameworkReferenceId: input.frameworkReferenceId }
          : {}),
        version: { increment: 1 },
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "audit_finding",
      entityId: existing.id,
      auditSessionId: existing.auditSessionId,
      auditFindingId: existing.id,
      eventType: "FINDING_UPDATED",
      fromStatus: existing.status,
      toStatus: updated.status,
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_FINDING_UPDATED",
      entityType: "audit_finding",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: { findingCode: existing.findingCode, newVersion: updated.version },
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}

export async function reviewAuditFinding(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  findingId: string,
  input: {
    readonly decision: "APPROVE_PUBLISH";
    readonly version: number;
    readonly reviewNotes?: string;
  },
  correlationId: string,
) {
  assertAuditorFindingAuthority(ctx, "m9.finding.update");
  const existing = await prisma.auditFinding.findFirst({
    where: { id: findingId, organizationId: ctx.organizationId },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "AUDIT_FINDING_NOT_FOUND", message: "Temuan audit tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "Temuan audit");

  if (existing.status !== "DRAFT") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TRANSITION",
      message: `Hanya temuan berstatus DRAFT yang dapat diterbitkan ke OPEN (saat ini: ${existing.status}).`,
    });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.auditFinding.update({
      where: { id: existing.id, version: input.version },
      data: {
        status: "OPEN",
        reviewedById: ctx.userId,
        reviewedAt: new Date(),
        version: { increment: 1 },
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "audit_finding",
      entityId: existing.id,
      auditSessionId: existing.auditSessionId,
      auditFindingId: existing.id,
      eventType: "FINDING_APPROVED_PUBLISHED",
      fromStatus: "DRAFT",
      toStatus: "OPEN",
      reason: input.reviewNotes ?? null,
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_FINDING_APPROVED",
      entityType: "audit_finding",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: { findingCode: existing.findingCode, decision: input.decision },
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}

export async function assignAuditFindingOwner(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  findingId: string,
  input: {
    readonly ownerId: string;
    readonly version: number;
    readonly assignmentNotes?: string;
  },
  correlationId: string,
) {
  if (isPureSuperAdmin(ctx)) {
    throw new AppError({ statusCode: 403, code: "SOD_VIOLATION", message: "SOD-04: Super Admin tidak berwenang menugaskan pemilik temuan audit." });
  }
  requirePermission(ctx, "m9.finding.assign");

  const existing = await prisma.auditFinding.findFirst({
    where: { id: findingId, organizationId: ctx.organizationId },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "AUDIT_FINDING_NOT_FOUND", message: "Temuan audit tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "Temuan audit");

  if (existing.status === "DRAFT" || existing.status === "CLOSED") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_FINDING_STATUS",
      message: `Pemilik temuan tidak dapat ditetapkan saat status temuan ${existing.status}.`,
    });
  }

  const candidate = await loadUserWithActiveRoles(prisma, input.ownerId);
  if (!candidate || candidate.organizationId !== ctx.organizationId) {
    throw new AppError({ statusCode: 422, code: "INVALID_FINDING_OWNER", message: "Pemilik temuan tidak ditemukan pada organisasi ini." });
  }

  // Wire assertM9OperationalOwnerNotAuditor (PF-M9-01 / AUD-M9P1-02)
  assertM9OperationalOwnerNotAuditor({
    candidateStatus: candidate.status,
    candidateRoles: candidate.roleCodes,
    targetLabel: "pemilik temuan",
  });

  const canCoverUnit =
    candidate.roleCodes.includes("GOVERNANCE_MANAGER") ||
    candidate.assignedUnitIds.includes(existing.orgUnitId);
  if (!canCoverUnit) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_FINDING_OWNER",
      message: "Pemilik temuan harus memiliki cakupan unit laboratorium yang sesuai.",
    });
  }

  const nextStatus: FindingStatus = existing.status === "OPEN" ? "ASSIGNED" : existing.status;

  return prisma.$transaction(async (tx) => {
    const updated = await tx.auditFinding.update({
      where: { id: existing.id, version: input.version },
      data: {
        ownerId: input.ownerId,
        status: nextStatus,
        version: { increment: 1 },
      },
      include: { owner: { select: { id: true, fullName: true, email: true } } },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "audit_finding",
      entityId: existing.id,
      auditSessionId: existing.auditSessionId,
      auditFindingId: existing.id,
      eventType: "OWNER_ASSIGNED",
      fromStatus: existing.status,
      toStatus: updated.status,
      reason: input.assignmentNotes ?? null,
      metadata: { previousOwnerId: existing.ownerId, newOwnerId: input.ownerId },
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_FINDING_ASSIGNED",
      entityType: "audit_finding",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: { findingCode: existing.findingCode, previousOwnerId: existing.ownerId, newOwnerId: input.ownerId },
      dataClassification: existing.dataClassification,
    });

    await emitM9Notification(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      userId: input.ownerId,
      type: "M9_FINDING_ASSIGNED",
      title: `Temuan Audit ${existing.findingCode} Ditugaskan`,
      message: `Anda ditugaskan sebagai pemilik temuan "${existing.title}" (tenggat ${existing.dueDate.toISOString().slice(0, 10)}).`,
      entityType: "audit_finding",
      entityId: existing.id,
      dedupKey: `m9:fnd-assign:${existing.id}:v${updated.version}`,
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}

export async function linkFindingEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  findingId: string,
  input: LinkEvidencePayload,
  correlationId: string,
) {
  requirePermission(ctx, "m9.evidence.link");
  const finding = await prisma.auditFinding.findFirst({
    where: { id: findingId, organizationId: ctx.organizationId },
    include: { correctiveActions: { select: { ownerId: true } } },
  });
  if (!finding) {
    throw new AppError({ statusCode: 404, code: "AUDIT_FINDING_NOT_FOUND", message: "Temuan audit tidak ditemukan." });
  }
  assertUnitScope(ctx, finding.orgUnitId);
  if (finding.status === "CLOSED") {
    throw new AppError({ statusCode: 422, code: "FINDING_LOCKED", message: "Bukti tidak dapat ditambahkan pada temuan berstatus CLOSED." });
  }
  if (
    isTechnicianOnly(ctx) &&
    finding.ownerId !== ctx.userId &&
    !finding.correctiveActions.some((ca) => ca.ownerId === ctx.userId)
  ) {
    throw new AppError({ statusCode: 403, code: "OBJECT_ACCESS_DENIED", message: "Anda tidak berhak menautkan bukti pada temuan ini." });
  }

  const resolved = await resolveAuditEvidenceSource(
    prisma,
    ctx,
    input,
    {
      organizationId: finding.organizationId,
      orgUnitId: finding.orgUnitId,
      dataClassification: finding.dataClassification,
      auditFindingId: finding.id,
    },
    correlationId,
  );

  return prisma.$transaction(async (tx) => {
    const link = await tx.auditEvidenceLink.create({
      data: {
        organizationId: finding.organizationId,
        orgUnitId: finding.orgUnitId,
        auditFindingId: finding.id,
        ...resolved,
        capturedById: ctx.userId,
        dataClassification: finding.dataClassification,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_EVIDENCE_LINKED",
      entityType: "audit_evidence_link",
      entityId: link.id,
      orgUnitId: finding.orgUnitId,
      correlationId,
      metadata: {
        auditFindingId: finding.id,
        sourceClass: link.sourceClass,
        sourceModule: link.sourceModule,
        sourceReferenceCode: link.sourceReferenceCode,
        hasFileSha256: Boolean(link.fileSha256Snapshot),
      },
      dataClassification: finding.dataClassification,
    });

    return link;
  });
}

export async function transitionAuditFinding(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  findingId: string,
  input: {
    readonly action: "CLOSE" | "REOPEN";
    readonly version: number;
    readonly reason: string;
  },
  correlationId: string,
) {
  assertAuditorFindingAuthority(ctx, "m9.finding.close");
  const existing = await prisma.auditFinding.findFirst({
    where: { id: findingId, organizationId: ctx.organizationId },
    include: { correctiveActions: { select: { status: true } } },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "AUDIT_FINDING_NOT_FOUND", message: "Temuan audit tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "Temuan audit");

  if (input.action === "CLOSE") {
    // BR-RULE-25 + DEC-M9-05 explicit closure by independent INTERNAL_AUDITOR
    if (existing.ownerId === ctx.userId) {
      await recordAuditEvent(prisma, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "ACTION_SOD_BLOCKED",
        entityType: "audit_finding",
        entityId: existing.id,
        orgUnitId: existing.orgUnitId,
        correlationId,
        metadata: { reason: "finding_owner_cannot_close_own_finding" },
        dataClassification: existing.dataClassification,
      });
      throw new AppError({
        statusCode: 403,
        code: "SOD_VIOLATION",
        message: "SOD-02: Pemilik temuan tidak boleh menutup temuannya sendiri.",
      });
    }

    assertFindingClosurePreconditions({
      status: existing.status,
      classification: existing.classification,
      activeCorrectiveActionStatuses: existing.correctiveActions.map((ca) => ca.status),
      reason: input.reason,
    });

    return prisma.$transaction(async (tx) => {
      const updated = await tx.auditFinding.update({
        where: { id: existing.id, version: input.version },
        data: {
          status: "CLOSED",
          closedById: ctx.userId,
          closedAt: new Date(),
          version: { increment: 1 },
        },
      });

      await appendM9History(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: existing.orgUnitId,
        entityType: "audit_finding",
        entityId: existing.id,
        auditSessionId: existing.auditSessionId,
        auditFindingId: existing.id,
        eventType: "FINDING_CLOSED",
        fromStatus: existing.status,
        toStatus: "CLOSED",
        reason: input.reason.trim(),
        actorId: ctx.userId,
        dataClassification: existing.dataClassification,
      });

      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "AUDIT_FINDING_CLOSED",
        entityType: "audit_finding",
        entityId: existing.id,
        orgUnitId: existing.orgUnitId,
        correlationId,
        metadata: { findingCode: existing.findingCode, closureMode: "EXPLICIT_TRANSITION" },
        dataClassification: existing.dataClassification,
      });

      return updated;
    });
  }

  // REOPEN
  assertFindingReopenPreconditions({ status: existing.status, reason: input.reason });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.auditFinding.update({
      where: { id: existing.id, version: input.version },
      data: {
        status: "REOPENED",
        reopenCount: { increment: 1 },
        version: { increment: 1 },
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "audit_finding",
      entityId: existing.id,
      auditSessionId: existing.auditSessionId,
      auditFindingId: existing.id,
      eventType: "FINDING_REOPENED",
      fromStatus: "CLOSED",
      toStatus: "REOPENED",
      reason: input.reason.trim(),
      metadata: { reopenCount: updated.reopenCount },
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_FINDING_REOPENED",
      entityType: "audit_finding",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: { findingCode: existing.findingCode, reopenCount: updated.reopenCount, reason: input.reason.trim() },
      dataClassification: existing.dataClassification,
    });

    if (existing.ownerId) {
      await emitM9Notification(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: existing.orgUnitId,
        userId: existing.ownerId,
        type: "M9_FINDING_REOPENED",
        title: `Temuan Audit ${existing.findingCode} Dibuka Kembali`,
        message: `Temuan "${existing.title}" dibuka kembali oleh auditor. Alasan: ${input.reason.trim()}`,
        entityType: "audit_finding",
        entityId: existing.id,
        dedupKey: `m9:fnd-reopen:${existing.id}:r${updated.reopenCount}`,
        dataClassification: existing.dataClassification,
      });
    }

    return updated;
  });
}
