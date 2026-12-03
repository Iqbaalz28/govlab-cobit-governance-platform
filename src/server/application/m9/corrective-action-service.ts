import type {
  CorrectiveActionStatus,
  DataClassification,
  Prisma,
  PrismaClient,
  VerificationEffectiveness,
} from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  hasPermission,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import { canAccessEvidenceSensitivity } from "@/server/application/storage/evidence-service";
import {
  assertActionSubmissionGate,
  assertFindingCanAcceptActions,
  assertValidActionTransition,
  assertValidDateOrder,
  parseM9OptionalStrictIsoDate,
  parseM9StrictIsoDate,
  resolveVerificationOutcome,
} from "@/server/domain/m9/audit-rules";
import {
  assertM9OperationalOwnerNotAuditor,
  assertM9VerificationSoD,
} from "@/server/domain/m9/sod-guard";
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
} from "@/server/application/m9/audit-shared";

export async function listCorrectiveActions(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly findingId?: string;
    readonly ownerId?: string;
    readonly assignedVerifierId?: string;
    readonly status?: CorrectiveActionStatus;
    readonly overdueOnly?: boolean;
    readonly dataClassification?: DataClassification;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m9.actions.read");
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const unitFilter = hasCrossUnitAccess(ctx)
    ? undefined
    : { in: getAuthorizedUnitIds(ctx) };

  const todayUtc = new Date();
  todayUtc.setUTCHours(0, 0, 0, 0);

  const where: Prisma.CorrectiveActionWhereInput = {
    organizationId: ctx.organizationId,
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(query.findingId ? { findingId: query.findingId } : {}),
    ...(query.assignedVerifierId ? { assignedVerifierId: query.assignedVerifierId } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.dataClassification ? { dataClassification: query.dataClassification } : {}),
    ...(query.overdueOnly
      ? { status: { notIn: ["VERIFIED_EFFECTIVE", "CANCELLED"] }, dueDate: { lt: todayUtc } }
      : {}),
    // TECHNICIAN object-level isolation: only see corrective actions assigned to self
    ...(isTechnicianOnly(ctx)
      ? { ownerId: ctx.userId }
      : query.ownerId
        ? { ownerId: query.ownerId }
        : {}),
  };

  const [total, items] = await Promise.all([
    prisma.correctiveAction.count({ where }),
    prisma.correctiveAction.findMany({
      where,
      orderBy: [{ dueDate: "asc" }, { createdAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        finding: {
          select: {
            id: true,
            findingCode: true,
            title: true,
            severity: true,
            status: true,
            ownerId: true,
            auditSession: { select: { id: true, sessionCode: true, leadAuditorId: true } },
          },
        },
        owner: { select: { id: true, fullName: true, email: true } },
        submittedBy: { select: { id: true, fullName: true, email: true } },
        assignedVerifier: { select: { id: true, fullName: true, email: true } },
        completionEvidence: {
          select: {
            id: true,
            evidenceCode: true,
            title: true,
            sensitivityLevel: true,
            versions: { orderBy: { versionNo: "desc" }, take: 1, select: { sha256Checksum: true, originalFileName: true } },
          },
        },
        verifications: {
          orderBy: { verifiedAt: "desc" },
          take: 3,
          include: { verifier: { select: { id: true, fullName: true, email: true } } },
        },
        _count: { select: { evidenceLinks: true, verifications: true } },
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

export async function proposeCorrectiveAction(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  findingId: string,
  input: {
    readonly actionDescription: string;
    readonly rootCauseReference: string;
    readonly actionPlan: string;
    readonly ownerId: string;
    readonly plannedStartDate?: string | null;
    readonly dueDate: string;
  },
  correlationId: string,
) {
  if (isPureSuperAdmin(ctx)) {
    throw new AppError({ statusCode: 403, code: "SOD_VIOLATION", message: "SOD-04: Super Admin tidak berwenang membuat rencana tindakan korektif." });
  }
  requirePermission(ctx, "m9.action.manage");

  const finding = await prisma.auditFinding.findFirst({
    where: { id: findingId, organizationId: ctx.organizationId },
  });
  if (!finding) {
    throw new AppError({ statusCode: 404, code: "AUDIT_FINDING_NOT_FOUND", message: "Temuan audit tidak ditemukan." });
  }
  assertUnitScope(ctx, finding.orgUnitId);
  assertFindingCanAcceptActions(finding.status);

  const dueDate = parseM9StrictIsoDate(input.dueDate, "dueDate");
  const plannedStartDate = parseM9OptionalStrictIsoDate(
    input.plannedStartDate ?? undefined,
    "plannedStartDate",
  );
  if (plannedStartDate) {
    assertValidDateOrder(plannedStartDate, dueDate, "plannedStartDate", "dueDate");
  }

  const owner = await loadUserWithActiveRoles(prisma, input.ownerId);
  if (!owner || owner.organizationId !== ctx.organizationId) {
    throw new AppError({ statusCode: 422, code: "INVALID_ACTION_OWNER", message: "Pemilik tindakan korektif tidak ditemukan dalam organisasi ini." });
  }

  // Wire assertM9OperationalOwnerNotAuditor (PF-M9-01 / AUD-M9P1-02)
  assertM9OperationalOwnerNotAuditor({
    candidateStatus: owner.status,
    candidateRoles: owner.roleCodes,
    targetLabel: "pemilik tindakan korektif",
  });

  const ownerCoversUnit =
    owner.roleCodes.includes("GOVERNANCE_MANAGER") ||
    owner.assignedUnitIds.includes(finding.orgUnitId);
  if (!ownerCoversUnit) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_ACTION_OWNER",
      message: "Pemilik tindakan korektif harus bertugas pada unit laboratorium yang sama.",
    });
  }

  const actionCode = generateM9Code("CA");

  return prisma.$transaction(async (tx) => {
    const created = await tx.correctiveAction.create({
      data: {
        actionCode,
        organizationId: ctx.organizationId,
        orgUnitId: finding.orgUnitId,
        findingId: finding.id,
        actionDescription: input.actionDescription,
        rootCauseReference: input.rootCauseReference,
        actionPlan: input.actionPlan,
        ownerId: input.ownerId,
        plannedStartDate: plannedStartDate ?? null,
        dueDate,
        progressPct: 0,
        status: "PROPOSED",
        createdById: ctx.userId,
        dataClassification: finding.dataClassification,
      },
      include: {
        owner: { select: { id: true, fullName: true, email: true } },
        finding: { select: { id: true, findingCode: true, title: true } },
      },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: finding.orgUnitId,
      entityType: "corrective_action",
      entityId: created.id,
      auditSessionId: finding.auditSessionId,
      auditFindingId: finding.id,
      correctiveActionId: created.id,
      eventType: "ACTION_PROPOSED",
      fromStatus: null,
      toStatus: "PROPOSED",
      metadata: { actionCode: created.actionCode, ownerId: created.ownerId },
      actorId: ctx.userId,
      dataClassification: created.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CORRECTIVE_ACTION_PROPOSED",
      entityType: "corrective_action",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId,
      metadata: { actionCode: created.actionCode, findingCode: finding.findingCode, ownerId: created.ownerId },
      dataClassification: created.dataClassification,
    });

    await emitM9Notification(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: created.orgUnitId,
      userId: created.ownerId,
      type: "M9_ACTION_ASSIGNED",
      title: `Tindakan Korektif ${created.actionCode} Ditugaskan`,
      message: `Anda ditugaskan melaksanakan tindakan korektif untuk temuan ${finding.findingCode} (target ${dueDate.toISOString().slice(0, 10)}).`,
      entityType: "corrective_action",
      entityId: created.id,
      dedupKey: `m9:ca-propose:${created.id}`,
      dataClassification: created.dataClassification,
    });

    return created;
  });
}

export async function getCorrectiveActionDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  actionId: string,
) {
  requirePermission(ctx, "m9.actions.read");
  const action = await prisma.correctiveAction.findFirst({
    where: { id: actionId, organizationId: ctx.organizationId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      finding: {
        select: {
          id: true,
          findingCode: true,
          title: true,
          severity: true,
          status: true,
          ownerId: true,
          auditSession: { select: { id: true, sessionCode: true, title: true, leadAuditorId: true } },
        },
      },
      owner: { select: { id: true, fullName: true, email: true } },
      createdBy: { select: { id: true, fullName: true, email: true } },
      approvedBy: { select: { id: true, fullName: true, email: true } },
      submittedBy: { select: { id: true, fullName: true, email: true } },
      assignedVerifier: { select: { id: true, fullName: true, email: true } },
      completionEvidence: {
        include: {
          versions: { orderBy: { versionNo: "desc" }, take: 1 },
        },
      },
      evidenceLinks: {
        orderBy: { capturedAt: "desc" },
        include: {
          capturedBy: { select: { id: true, fullName: true } },
          evidenceRecord: { select: { id: true, evidenceCode: true, title: true } },
        },
      },
      verifications: {
        orderBy: { verifiedAt: "desc" },
        include: { verifier: { select: { id: true, fullName: true, email: true } } },
      },
      historyEntries: {
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { actor: { select: { id: true, fullName: true, email: true } } },
      },
    },
  });

  if (!action) {
    throw new AppError({ statusCode: 404, code: "CORRECTIVE_ACTION_NOT_FOUND", message: "Tindakan korektif tidak ditemukan." });
  }
  assertUnitScope(ctx, action.orgUnitId);
  if (isTechnicianOnly(ctx) && action.ownerId !== ctx.userId) {
    throw new AppError({ statusCode: 403, code: "OBJECT_ACCESS_DENIED", message: "Teknisi hanya dapat membaca tindakan korektif yang ditugaskan kepadanya." });
  }

  return action;
}

export async function updateCorrectiveAction(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  actionId: string,
  input: {
    readonly version: number;
    readonly action?: "APPROVE" | "CANCEL" | "REASSIGN_OWNER" | "START" | "UPDATE_PROGRESS";
    readonly ownerId?: string;
    readonly actionDescription?: string;
    readonly actionPlan?: string;
    readonly dueDate?: string;
    readonly progressPct?: number;
    readonly completionNotes?: string | null;
    readonly completionEvidenceId?: string | null;
    readonly reason?: string;
    readonly status?: string;
  },
  correlationId: string,
) {
  if (isPureSuperAdmin(ctx)) {
    throw new AppError({ statusCode: 403, code: "SOD_VIOLATION", message: "SOD-04: Super Admin tidak berwenang memperbarui tindakan korektif." });
  }

  const existing = await prisma.correctiveAction.findFirst({
    where: { id: actionId, organizationId: ctx.organizationId },
    include: { finding: { select: { id: true, auditSessionId: true, status: true, findingCode: true } } },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "CORRECTIVE_ACTION_NOT_FOUND", message: "Tindakan korektif tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);

  // BR-M9-CA-03: Block any attempt to self-verify or self-close via PATCH!
  if (input.status && ["VERIFIED_EFFECTIVE", "CLOSED"].includes(input.status.toUpperCase())) {
    await recordAuditEvent(prisma, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ACTION_SOD_BLOCKED",
      entityType: "corrective_action",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: { reason: "self_closure_via_patch_blocked", attemptedStatus: input.status },
      dataClassification: existing.dataClassification,
    });
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message: "SOD-02: Tindakan korektif tidak dapat ditutup melalui PATCH; wajib melalui verifikasi independen Internal Auditor.",
    });
  }

  assertOptimisticVersion(existing.version, input.version, "Tindakan korektif");

  const mode = input.action ?? "UPDATE_PROGRESS";

  if (mode === "APPROVE" || mode === "CANCEL" || mode === "REASSIGN_OWNER") {
    requirePermission(ctx, "m9.action.manage");
  } else {
    requirePermission(ctx, "m9.action.update");
    const isManager = hasPermission(ctx, "m9.action.manage");
    if (!isManager && existing.ownerId !== ctx.userId) {
      throw new AppError({
        statusCode: 403,
        code: "OBJECT_ACCESS_DENIED",
        message: "Hanya pemilik tindakan korektif yang ditugaskan yang dapat memperbarui progres pelaksanaan.",
      });
    }
  }

  if (mode === "APPROVE") {
    assertValidActionTransition(existing.status, "APPROVED");
    return prisma.$transaction(async (tx) => {
      const updated = await tx.correctiveAction.update({
        where: { id: existing.id, version: input.version },
        data: {
          status: "APPROVED",
          approvedById: ctx.userId,
          approvedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (existing.finding.status === "ASSIGNED") {
        await tx.auditFinding.update({
          where: { id: existing.finding.id },
          data: { status: "IN_PROGRESS", version: { increment: 1 } },
        });
      }
      await appendM9History(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: existing.orgUnitId,
        entityType: "corrective_action",
        entityId: existing.id,
        auditSessionId: existing.finding.auditSessionId,
        auditFindingId: existing.finding.id,
        correctiveActionId: existing.id,
        eventType: "ACTION_APPROVED",
        fromStatus: existing.status,
        toStatus: "APPROVED",
        actorId: ctx.userId,
        dataClassification: existing.dataClassification,
      });
      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "CORRECTIVE_ACTION_APPROVED",
        entityType: "corrective_action",
        entityId: existing.id,
        orgUnitId: existing.orgUnitId,
        correlationId,
        metadata: { actionCode: existing.actionCode },
        dataClassification: existing.dataClassification,
      });
      return updated;
    });
  }

  if (mode === "CANCEL") {
    assertValidActionTransition(existing.status, "CANCELLED");
    if (!input.reason || input.reason.trim().length < 10) {
      throw new AppError({ statusCode: 422, code: "CANCEL_REASON_REQUIRED", message: "Alasan pembatalan minimal 10 karakter wajib diisi." });
    }
    return prisma.$transaction(async (tx) => {
      const updated = await tx.correctiveAction.update({
        where: { id: existing.id, version: input.version },
        data: { status: "CANCELLED", version: { increment: 1 } },
      });
      await appendM9History(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: existing.orgUnitId,
        entityType: "corrective_action",
        entityId: existing.id,
        auditSessionId: existing.finding.auditSessionId,
        auditFindingId: existing.finding.id,
        correctiveActionId: existing.id,
        eventType: "ACTION_CANCELLED",
        fromStatus: existing.status,
        toStatus: "CANCELLED",
        reason: input.reason!.trim(),
        actorId: ctx.userId,
        dataClassification: existing.dataClassification,
      });
      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "CORRECTIVE_ACTION_CANCELLED",
        entityType: "corrective_action",
        entityId: existing.id,
        orgUnitId: existing.orgUnitId,
        correlationId,
        metadata: { actionCode: existing.actionCode, reason: input.reason!.trim() },
        dataClassification: existing.dataClassification,
      });
      return updated;
    });
  }

  if (mode === "REASSIGN_OWNER") {
    if (!input.ownerId) {
      throw new AppError({ statusCode: 422, code: "VALIDATION_ERROR", message: "ownerId wajib diisi untuk memindahkan pemilik tindakan." });
    }
    if (existing.status === "VERIFIED_EFFECTIVE" || existing.status === "CANCELLED") {
      throw new AppError({ statusCode: 422, code: "ACTION_LOCKED", message: `Pemilik tidak dapat diubah saat status ${existing.status}.` });
    }
    const nextOwner = await loadUserWithActiveRoles(prisma, input.ownerId);
    if (!nextOwner || nextOwner.organizationId !== ctx.organizationId) {
      throw new AppError({ statusCode: 422, code: "INVALID_ACTION_OWNER", message: "Pemilik tindakan tidak ditemukan dalam organisasi ini." });
    }
    assertM9OperationalOwnerNotAuditor({
      candidateStatus: nextOwner.status,
      candidateRoles: nextOwner.roleCodes,
      targetLabel: "pemilik tindakan korektif",
    });
    if (existing.assignedVerifierId && existing.assignedVerifierId === input.ownerId) {
      throw new AppError({ statusCode: 403, code: "SOD_VIOLATION", message: "SOD-02: Pemilik tindakan baru tidak boleh sama dengan verifikator yang ditunjuk." });
    }

    return prisma.$transaction(async (tx) => {
      const updated = await tx.correctiveAction.update({
        where: { id: existing.id, version: input.version },
        data: { ownerId: input.ownerId!, version: { increment: 1 } },
      });
      await appendM9History(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: existing.orgUnitId,
        entityType: "corrective_action",
        entityId: existing.id,
        auditSessionId: existing.finding.auditSessionId,
        auditFindingId: existing.finding.id,
        correctiveActionId: existing.id,
        eventType: "ACTION_REASSIGNED",
        metadata: { previousOwnerId: existing.ownerId, newOwnerId: input.ownerId },
        actorId: ctx.userId,
        dataClassification: existing.dataClassification,
      });
      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "CORRECTIVE_ACTION_REASSIGNED",
        entityType: "corrective_action",
        entityId: existing.id,
        orgUnitId: existing.orgUnitId,
        correlationId,
        metadata: { actionCode: existing.actionCode, previousOwnerId: existing.ownerId, newOwnerId: input.ownerId },
        dataClassification: existing.dataClassification,
      });
      return updated;
    });
  }

  // START or UPDATE_PROGRESS
  let nextStatus: CorrectiveActionStatus = existing.status;
  if (mode === "START") {
    assertValidActionTransition(existing.status, "IN_PROGRESS");
    nextStatus = "IN_PROGRESS";
  } else if (!["IN_PROGRESS", "APPROVED", "REVISION_REQUIRED", "REOPENED"].includes(existing.status)) {
    throw new AppError({
      statusCode: 422,
      code: "ACTION_LOCKED",
      message: `Progres tidak dapat diperbarui saat status tindakan ${existing.status}.`,
    });
  } else if (existing.status !== "IN_PROGRESS" && input.progressPct !== undefined && input.progressPct > 0) {
    nextStatus = "IN_PROGRESS";
  }

  if (input.completionEvidenceId) {
    await assertValidCompletionEvidence(
      prisma,
      ctx,
      input.completionEvidenceId,
      existing.orgUnitId,
      existing.dataClassification,
    );
  }

  const nextDue = input.dueDate ? parseM9StrictIsoDate(input.dueDate, "dueDate") : existing.dueDate;
  if (existing.plannedStartDate) {
    assertValidDateOrder(existing.plannedStartDate, nextDue, "plannedStartDate", "dueDate");
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.correctiveAction.update({
      where: { id: existing.id, version: input.version },
      data: {
        status: nextStatus,
        ...(input.actionDescription !== undefined ? { actionDescription: input.actionDescription } : {}),
        ...(input.actionPlan !== undefined ? { actionPlan: input.actionPlan } : {}),
        dueDate: nextDue,
        ...(input.progressPct !== undefined ? { progressPct: input.progressPct } : {}),
        ...(input.completionNotes !== undefined ? { completionNotes: input.completionNotes } : {}),
        ...(input.completionEvidenceId !== undefined
          ? { completionEvidenceId: input.completionEvidenceId }
          : {}),
        version: { increment: 1 },
      },
    });

    if (
      nextStatus === "IN_PROGRESS" &&
      (existing.finding.status === "ASSIGNED" || existing.finding.status === "REOPENED")
    ) {
      await tx.auditFinding.update({
        where: { id: existing.finding.id },
        data: { status: "IN_PROGRESS", version: { increment: 1 } },
      });
    }

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "corrective_action",
      entityId: existing.id,
      auditSessionId: existing.finding.auditSessionId,
      auditFindingId: existing.finding.id,
      correctiveActionId: existing.id,
      eventType: mode === "START" ? "ACTION_STARTED" : "ACTION_PROGRESS_UPDATED",
      fromStatus: existing.status,
      toStatus: updated.status,
      metadata: { progressPct: updated.progressPct },
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CORRECTIVE_ACTION_UPDATED",
      entityType: "corrective_action",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: { actionCode: existing.actionCode, status: updated.status, progressPct: updated.progressPct },
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}

async function assertValidCompletionEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  evidenceId: string,
  expectedOrgUnitId: string,
  expectedClassification: DataClassification,
): Promise<void> {
  const ev = await prisma.evidenceRecord.findUnique({
    where: { id: evidenceId },
    include: { versions: { orderBy: { versionNo: "desc" }, take: 1 } },
  });
  if (!ev || ev.status !== "ACTIVE" || ev.versions.length === 0) {
    throw new AppError({ statusCode: 404, code: "EVIDENCE_NOT_FOUND", message: "Bukti penyelesaian aktif tidak ditemukan." });
  }
  if (ev.orgUnitId !== expectedOrgUnitId) {
    throw new AppError({ statusCode: 403, code: "UNIT_SCOPE_DENIED", message: "Bukti penyelesaian tidak berasal dari unit laboratorium yang sama." });
  }
  if (!canAccessEvidenceSensitivity(ctx, ev)) {
    throw new AppError({ statusCode: 403, code: "EVIDENCE_ACCESS_DENIED", message: "Anda tidak berhak menautkan bukti dengan tingkat sensitivitas ini." });
  }
  if (ev.dataClassification !== expectedClassification) {
    throw new AppError({
      statusCode: 422,
      code: "DATA_CLASSIFICATION_MISMATCH",
      message: `Klasifikasi bukti penyelesaian (${ev.dataClassification}) tidak sesuai dengan tindakan korektif (${expectedClassification}).`,
    });
  }
}

export async function submitCorrectiveActionForVerification(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  actionId: string,
  input: {
    readonly version: number;
    readonly completionNotes: string;
    readonly completionEvidenceId?: string | null;
    readonly actualCompletionDate?: string | null;
  },
  correlationId: string,
) {
  if (isPureSuperAdmin(ctx)) {
    throw new AppError({ statusCode: 403, code: "SOD_VIOLATION", message: "SOD-04: Super Admin tidak berwenang mengajukan verifikasi tindakan korektif." });
  }
  requirePermission(ctx, "m9.action.update");

  const existing = await prisma.correctiveAction.findFirst({
    where: { id: actionId, organizationId: ctx.organizationId },
    include: {
      finding: {
        select: {
          id: true,
          findingCode: true,
          auditSessionId: true,
          status: true,
          auditSession: { select: { leadAuditorId: true } },
        },
      },
      _count: { select: { evidenceLinks: true } },
    },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "CORRECTIVE_ACTION_NOT_FOUND", message: "Tindakan korektif tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  const isManager = hasPermission(ctx, "m9.action.manage");
  if (!isManager && existing.ownerId !== ctx.userId) {
    throw new AppError({ statusCode: 403, code: "OBJECT_ACCESS_DENIED", message: "Hanya pemilik tindakan korektif yang berwenang mengajukan verifikasi." });
  }
  assertOptimisticVersion(existing.version, input.version, "Tindakan korektif");

  const finalEvidenceId = input.completionEvidenceId ?? existing.completionEvidenceId;
  if (finalEvidenceId) {
    await assertValidCompletionEvidence(
      prisma,
      ctx,
      finalEvidenceId,
      existing.orgUnitId,
      existing.dataClassification,
    );
  }

  assertActionSubmissionGate({
    status: existing.status,
    completionNotes: input.completionNotes,
    hasCompletionEvidence: Boolean(finalEvidenceId) || existing._count.evidenceLinks > 0,
  });

  const actualDate = input.actualCompletionDate
    ? parseM9StrictIsoDate(input.actualCompletionDate, "actualCompletionDate")
    : new Date();

  return prisma.$transaction(async (tx) => {
    const updated = await tx.correctiveAction.update({
      where: { id: existing.id, version: input.version },
      data: {
        status: "SUBMITTED_FOR_VERIFICATION",
        progressPct: 100,
        completionNotes: input.completionNotes.trim(),
        completionEvidenceId: finalEvidenceId ?? null,
        actualCompletionDate: actualDate,
        submittedById: ctx.userId,
        submittedAt: new Date(),
        version: { increment: 1 },
      },
    });

    if (
      existing.finding.status === "IN_PROGRESS" ||
      existing.finding.status === "ASSIGNED" ||
      existing.finding.status === "REOPENED"
    ) {
      await tx.auditFinding.update({
        where: { id: existing.finding.id },
        data: { status: "PENDING_VERIFICATION", version: { increment: 1 } },
      });
    }

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "corrective_action",
      entityId: existing.id,
      auditSessionId: existing.finding.auditSessionId,
      auditFindingId: existing.finding.id,
      correctiveActionId: existing.id,
      eventType: "ACTION_SUBMITTED_FOR_VERIFICATION",
      fromStatus: existing.status,
      toStatus: "SUBMITTED_FOR_VERIFICATION",
      metadata: { completionEvidenceId: finalEvidenceId ?? null, submittedBy: ctx.userId },
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CORRECTIVE_ACTION_SUBMITTED",
      entityType: "corrective_action",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: {
        actionCode: existing.actionCode,
        findingCode: existing.finding.findingCode,
        completionEvidenceId: finalEvidenceId ?? null,
      },
      dataClassification: existing.dataClassification,
    });

    const notifyAuditorId = existing.assignedVerifierId ?? existing.finding.auditSession.leadAuditorId;
    await emitM9Notification(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      userId: notifyAuditorId,
      type: "M9_ACTION_SUBMITTED_FOR_VERIFICATION",
      title: `Verifikasi Diperlukan: ${existing.actionCode}`,
      message: `Tindakan korektif ${existing.actionCode} (${existing.finding.findingCode}) telah diajukan untuk verifikasi independen.`,
      entityType: "corrective_action",
      entityId: existing.id,
      dedupKey: `m9:ca-submit:${existing.id}:v${updated.version}`,
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}

export async function assignCorrectiveActionVerifier(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  actionId: string,
  input: {
    readonly verifierId: string;
    readonly version: number;
  },
  correlationId: string,
) {
  if (isPureSuperAdmin(ctx)) {
    throw new AppError({ statusCode: 403, code: "SOD_VIOLATION", message: "SOD-04: Super Admin tidak berwenang menunjuk verifikator audit." });
  }
  requirePermission(ctx, "m9.action.assign_verifier");

  const existing = await prisma.correctiveAction.findFirst({
    where: { id: actionId, organizationId: ctx.organizationId },
    include: { finding: { select: { id: true, auditSessionId: true, ownerId: true } } },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "CORRECTIVE_ACTION_NOT_FOUND", message: "Tindakan korektif tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "Tindakan korektif");

  const candidate = await loadUserWithActiveRoles(prisma, input.verifierId);
  if (!candidate || candidate.organizationId !== ctx.organizationId) {
    throw new AppError({ statusCode: 404, code: "USER_NOT_FOUND", message: "Kandidat verifikator tidak ditemukan dalam organisasi ini." });
  }

  // Validate candidate against full M9 SoD rules before assigning!
  try {
    assertM9VerificationSoD({
      actionOwnerId: existing.ownerId,
      findingOwnerId: existing.finding.ownerId,
      submittedById: existing.submittedById,
      actionCreatedById: existing.createdById,
      actionApprovedById: existing.approvedById,
      auditedOrganizationId: existing.organizationId,
      auditedOrgUnitId: existing.orgUnitId,
      verifierId: candidate.id,
      verifierOrganizationId: candidate.organizationId,
      verifierStatus: candidate.status,
      verifierRoles: candidate.roleCodes,
      verifierActiveAssignments: candidate.activeAssignments,
    });
  } catch (err) {
    if (err instanceof AppError && err.code === "SOD_VIOLATION") {
      await recordAuditEvent(prisma, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "ACTION_SOD_BLOCKED",
        entityType: "corrective_action",
        entityId: existing.id,
        orgUnitId: existing.orgUnitId,
        correlationId,
        metadata: { stage: "assign_verifier", candidateVerifierId: input.verifierId, reason: err.message },
        dataClassification: existing.dataClassification,
      });
    }
    throw err;
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.correctiveAction.update({
      where: { id: existing.id, version: input.version },
      data: { assignedVerifierId: candidate.id, version: { increment: 1 } },
      include: { assignedVerifier: { select: { id: true, fullName: true, email: true } } },
    });

    await appendM9History(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      entityType: "corrective_action",
      entityId: existing.id,
      auditSessionId: existing.finding.auditSessionId,
      auditFindingId: existing.finding.id,
      correctiveActionId: existing.id,
      eventType: "VERIFIER_ASSIGNED",
      metadata: { verifierId: candidate.id },
      actorId: ctx.userId,
      dataClassification: existing.dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CORRECTIVE_ACTION_VERIFIER_ASSIGNED",
      entityType: "corrective_action",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId,
      metadata: { actionCode: existing.actionCode, verifierId: candidate.id },
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}

/**
 * Independent Corrective Action Verification (DEC-M9-03 + DEC-M9-05 + BR-RULE-25)
 *
 * 4-Layer SoD Enforcement:
 * 1. RBAC `m9.action.verify` (INTERNAL_AUDITOR only; SUPER_ADMIN blocked by SOD-04)
 * 2. Application/Domain `assertM9VerificationSoD` (owner, finding owner, submitter, creator, approver, org, cross-unit operational conflict)
 * 3. PostgreSQL trigger `trg_corrective_action_verifications_sod_guard` (BEFORE INSERT)
 * 4. Rollback-safe audit logging: `ACTION_SOD_BLOCKED` persisted OUTSIDE rolled-back transaction!
 */
export async function verifyCorrectiveAction(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  actionId: string,
  input: {
    readonly version: number;
    readonly verificationMethod: string;
    readonly verificationCriteria: string;
    readonly effectivenessResult: VerificationEffectiveness;
    readonly verificationNotes: string;
    readonly rejectionReason?: string | null;
    readonly followUpRecommendation?: string | null;
    readonly closeFindingIfAllEffective?: boolean;
  },
  correlationId: string,
) {
  // Check SOD-04 explicitly before permission error so Super Admin gets clear SOD_VIOLATION audit trail
  if (isPureSuperAdmin(ctx)) {
    await recordAuditEvent(prisma, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ACTION_SOD_BLOCKED",
      entityType: "corrective_action",
      entityId: actionId,
      correlationId,
      metadata: { reason: "SOD-04: super_admin_cannot_verify" },
    });
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message: "SOD-04: Super Admin teknis tidak berwenang memverifikasi tindakan korektif.",
    });
  }

  requirePermission(ctx, "m9.action.verify");

  const existing = await prisma.correctiveAction.findFirst({
    where: { id: actionId, organizationId: ctx.organizationId },
    include: {
      finding: {
        include: {
          auditSession: { select: { id: true, leadAuditorId: true } },
          correctiveActions: { select: { id: true, status: true } },
        },
      },
      completionEvidence: {
        include: { versions: { orderBy: { versionNo: "desc" }, take: 1 } },
      },
      evidenceLinks: true,
    },
  });
  if (!existing) {
    throw new AppError({ statusCode: 404, code: "CORRECTIVE_ACTION_NOT_FOUND", message: "Tindakan korektif tidak ditemukan." });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "Tindakan korektif");

  const verifierUser = await loadUserWithActiveRoles(prisma, ctx.userId);
  if (!verifierUser) {
    throw new AppError({ statusCode: 401, code: "UNAUTHENTICATED", message: "Akun verifikator tidak ditemukan." });
  }

  const isSessionLeadAuditor = existing.finding.auditSession.leadAuditorId === ctx.userId;

  // Prepare immutable evidence snapshot reviewed (NO fake SHA-256 for non-file evidence!)
  const evidenceReviewed: Array<Record<string, unknown>> = [];
  if (existing.completionEvidence) {
    const latestVer = existing.completionEvidence.versions[0];
    evidenceReviewed.push({
      sourceClass: "FILE_EVIDENCE",
      evidenceRecordId: existing.completionEvidence.id,
      evidenceCode: existing.completionEvidence.evidenceCode,
      fileSha256Checksum: latestVer?.sha256Checksum ?? null,
    });
  }
  for (const link of existing.evidenceLinks) {
    evidenceReviewed.push({
      sourceClass: link.sourceClass,
      sourceModule: link.sourceModule,
      sourceEntityType: link.sourceEntityType,
      sourceEntityId: link.sourceEntityId,
      sourceReferenceCode: link.sourceReferenceCode,
      fileSha256Snapshot: link.fileSha256Snapshot,
      sourceSnapshotSignature: link.sourceSnapshotSignature,
    });
  }

  const allOtherActiveActionsEffective = existing.finding.correctiveActions
    .filter((ca) => ca.id !== existing.id && ca.status !== "CANCELLED")
    .every((ca) => ca.status === "VERIFIED_EFFECTIVE");

  const outcome = resolveVerificationOutcome({
    actionStatus: existing.status,
    findingStatus: existing.finding.status,
    effectivenessResult: input.effectivenessResult,
    verificationNotes: input.verificationNotes,
    rejectionReason: input.rejectionReason,
    followUpRecommendation: input.followUpRecommendation,
    allOtherActiveActionsEffective,
    // DEC-M9-05: Opt-in & explicit only (defaults to false!)
    closeFindingIfAllEffective: input.closeFindingIfAllEffective === true,
  });

  const verificationCode = generateM9Code("VER");

  try {
    return await prisma.$transaction(async (tx) => {
      // Layer 2: Domain SoD check inside transaction (rollback-safe!)
      assertM9VerificationSoD({
        actionOwnerId: existing.ownerId,
        findingOwnerId: existing.finding.ownerId,
        submittedById: existing.submittedById,
        actionCreatedById: existing.createdById,
        actionApprovedById: existing.approvedById,
        auditedOrganizationId: existing.organizationId,
        auditedOrgUnitId: existing.orgUnitId,
        verifierId: verifierUser.id,
        verifierOrganizationId: verifierUser.organizationId,
        verifierStatus: verifierUser.status,
        verifierRoles: verifierUser.roleCodes,
        verifierActiveAssignments: verifierUser.activeAssignments,
        assignedVerifierId: existing.assignedVerifierId,
        isSessionLeadAuditor,
      });

      // Layer 3: PostgreSQL trigger trg_corrective_action_verifications_sod_guard enforces DB-level SoD on INSERT!
      const verification = await tx.correctiveActionVerification.create({
        data: {
          verificationCode,
          organizationId: existing.organizationId,
          orgUnitId: existing.orgUnitId,
          correctiveActionId: existing.id,
          verifierId: ctx.userId,
          verificationMethod: input.verificationMethod,
          verificationCriteria: input.verificationCriteria,
          evidenceReviewedJson: evidenceReviewed as Prisma.InputJsonValue,
          effectivenessResult: input.effectivenessResult,
          verificationNotes: input.verificationNotes.trim(),
          rejectionReason: input.rejectionReason?.trim() || null,
          followUpRecommendation: input.followUpRecommendation?.trim() || null,
          dataClassification: existing.dataClassification,
        },
        include: { verifier: { select: { id: true, fullName: true, email: true } } },
      });

      const updatedAction = await tx.correctiveAction.update({
        where: { id: existing.id, version: input.version },
        data: {
          status: outcome.nextActionStatus,
          ...(outcome.setActionClosedAt ? { closedAt: new Date() } : {}),
          version: { increment: 1 },
        },
      });

      let updatedFindingStatus = existing.finding.status;
      if (outcome.nextFindingStatus) {
        const updatedFinding = await tx.auditFinding.update({
          where: { id: existing.finding.id },
          data: {
            status: outcome.nextFindingStatus,
            ...(outcome.nextFindingStatus === "CLOSED"
              ? { closedById: ctx.userId, closedAt: new Date() }
              : {}),
            ...(outcome.incrementFindingReopenCount ? { reopenCount: { increment: 1 } } : {}),
            version: { increment: 1 },
          },
        });
        updatedFindingStatus = updatedFinding.status;
      }

      await appendM9History(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: existing.orgUnitId,
        entityType: "corrective_action",
        entityId: existing.id,
        auditSessionId: existing.finding.auditSessionId,
        auditFindingId: existing.finding.id,
        correctiveActionId: existing.id,
        eventType: "VERIFICATION_RECORDED",
        fromStatus: existing.status,
        toStatus: updatedAction.status,
        reason: input.rejectionReason?.trim() || input.followUpRecommendation?.trim() || input.verificationNotes.trim(),
        metadata: {
          verificationCode,
          effectivenessResult: input.effectivenessResult,
          findingClosedOptIn: outcome.nextFindingStatus === "CLOSED",
        },
        actorId: ctx.userId,
        dataClassification: existing.dataClassification,
      });

      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "CORRECTIVE_ACTION_VERIFIED",
        entityType: "corrective_action_verification",
        entityId: verification.id,
        orgUnitId: existing.orgUnitId,
        correlationId,
        metadata: {
          verificationCode,
          actionCode: existing.actionCode,
          effectivenessResult: input.effectivenessResult,
          nextActionStatus: updatedAction.status,
          nextFindingStatus: updatedFindingStatus,
        },
        dataClassification: existing.dataClassification,
      });

      if (outcome.nextFindingStatus === "CLOSED") {
        await recordAuditEvent(tx, {
          actorId: ctx.userId,
          actorRoleContext: ctx.roleCodes.join(","),
          action: "AUDIT_FINDING_CLOSED",
          entityType: "audit_finding",
          entityId: existing.finding.id,
          orgUnitId: existing.orgUnitId,
          correlationId,
          metadata: {
            findingCode: existing.finding.findingCode,
            closureMode: "OPT_IN_AT_VERIFICATION",
            verificationCode,
          },
          dataClassification: existing.dataClassification,
        });
      }

      // Notify action owner & finding owner via reused M8 notifications table
      const recipients = Array.from(
        new Set([existing.ownerId, existing.finding.ownerId].filter((id): id is string => Boolean(id))),
      );
      for (const recipientId of recipients) {
        await emitM9Notification(tx, {
          organizationId: ctx.organizationId,
          orgUnitId: existing.orgUnitId,
          userId: recipientId,
          type: `M9_VERIFICATION_${input.effectivenessResult}`,
          title: `Hasil Verifikasi ${existing.actionCode}: ${input.effectivenessResult}`,
          message: `Verifikasi ${verificationCode} menghasilkan ${input.effectivenessResult}. Status tindakan: ${updatedAction.status}.`,
          entityType: "corrective_action",
          entityId: existing.id,
          dedupKey: `m9:ver:${verification.id}:${recipientId}`,
          dataClassification: existing.dataClassification,
        });
      }

      return {
        verification,
        action: updatedAction,
        findingStatus: updatedFindingStatus,
      };
    });
  } catch (err) {
    // Layer 4: Persist ACTION_SOD_BLOCKED OUTSIDE the rolled-back transaction (DEC-M9-03)!
    const isAppSod = err instanceof AppError && err.code === "SOD_VIOLATION";
    const errMsg = err instanceof Error ? err.message : String(err);
    const isDbSod = /SOD-02|SOD-04|TENANT_ISOLATION_VIOLATION/i.test(errMsg);

    if (isAppSod || isDbSod) {
      await recordAuditEvent(prisma, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "ACTION_SOD_BLOCKED",
        entityType: "corrective_action",
        entityId: existing.id,
        orgUnitId: existing.orgUnitId,
        correlationId,
        metadata: {
          actionCode: existing.actionCode,
          verifierId: ctx.userId,
          source: isAppSod ? "application_sod_guard" : "database_sod_trigger",
          reason: errMsg,
        },
        dataClassification: existing.dataClassification,
      });

      if (isDbSod && !isAppSod) {
        throw new AppError({
          statusCode: 403,
          code: "SOD_VIOLATION",
          message: "Verifikasi ditolak oleh penjaga Segregation of Duties basis data.",
        });
      }
    }
    throw err;
  }
}
