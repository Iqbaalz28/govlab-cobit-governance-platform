import crypto from "node:crypto";
import type {
  AuditEvidenceSourceClass,
  DataClassification,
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
import { canAccessEvidenceSensitivity } from "@/server/application/storage/evidence-service";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";
import { assertEvidenceLinkClassRules } from "@/server/domain/m9/audit-rules";
import type { ActiveRoleAssignment } from "@/server/domain/m9/sod-guard";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";

export type DbClientOrTx = PrismaClient | Prisma.TransactionClient;

export function generateM9Code(prefix: "AUD" | "FND" | "CA" | "VER"): string {
  const year = new Date().getUTCFullYear();
  const suffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `${prefix}-${year}-${suffix}`;
}

export function getAuthorizedUnitIds(ctx: AuthenticatedContext): string[] {
  const units = new Set<string>();
  for (const r of ctx.roles) {
    if (r.unitId) units.add(r.unitId);
  }
  if (ctx.defaultUnitId) units.add(ctx.defaultUnitId);
  return Array.from(units);
}

export function isPureSuperAdmin(ctx: AuthenticatedContext): boolean {
  return (
    ctx.roleCodes.includes("SUPER_ADMIN") &&
    !ctx.roleCodes.includes("INTERNAL_AUDITOR") &&
    !ctx.roleCodes.includes("GOVERNANCE_MANAGER") &&
    !ctx.roleCodes.includes("LAB_HEAD")
  );
}

export function isTechnicianOnly(ctx: AuthenticatedContext): boolean {
  return (
    ctx.roleCodes.includes("TECHNICIAN") &&
    !hasCrossUnitAccess(ctx) &&
    !ctx.roleCodes.includes("LAB_HEAD")
  );
}

export function assertOptimisticVersion(
  actualVersion: number,
  expectedVersion: number,
  entityLabel: string,
): void {
  if (actualVersion !== expectedVersion) {
    throw new AppError({
      statusCode: 409,
      code: "CONCURRENT_MODIFICATION",
      message: `${entityLabel} telah diperbarui oleh pengguna lain (versi saat ini ${actualVersion}, dikirim ${expectedVersion}). Muat ulang data terbaru lalu coba lagi.`,
      details: [{ field: "version", issue: `Expected version ${actualVersion}, received ${expectedVersion}` }],
    });
  }
}

export interface LoadedUserWithRoles {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly organizationId: string;
  readonly defaultUnitId: string | null;
  readonly status: "ACTIVE" | "INACTIVE" | "LOCKED";
  readonly roleCodes: ReadonlyArray<CanonicalRoleCode>;
  readonly activeAssignments: ReadonlyArray<ActiveRoleAssignment>;
  readonly assignedUnitIds: ReadonlyArray<string>;
}

export async function loadUserWithActiveRoles(
  db: DbClientOrTx,
  userId: string,
): Promise<LoadedUserWithRoles | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      fullName: true,
      email: true,
      organizationId: true,
      defaultUnitId: true,
      status: true,
      userRoles: {
        where: { revokedAt: null },
        select: {
          unitId: true,
          role: { select: { code: true } },
        },
      },
    },
  });
  if (!user) return null;

  const activeAssignments: ActiveRoleAssignment[] = user.userRoles.map((ur) => ({
    roleCode: ur.role.code as CanonicalRoleCode,
    unitId: ur.unitId,
  }));
  const roleCodes = Array.from(new Set(activeAssignments.map((a) => a.roleCode)));
  const unitSet = new Set<string>();
  for (const a of activeAssignments) {
    if (a.unitId) unitSet.add(a.unitId);
  }
  if (user.defaultUnitId) unitSet.add(user.defaultUnitId);

  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    organizationId: user.organizationId,
    defaultUnitId: user.defaultUnitId,
    status: user.status,
    roleCodes,
    activeAssignments,
    assignedUnitIds: Array.from(unitSet),
  };
}

export async function appendM9History(
  tx: Prisma.TransactionClient,
  input: {
    readonly organizationId: string;
    readonly orgUnitId: string;
    readonly entityType: "audit_session" | "audit_finding" | "corrective_action";
    readonly entityId: string;
    readonly auditSessionId?: string | null;
    readonly auditFindingId?: string | null;
    readonly correctiveActionId?: string | null;
    readonly eventType: string;
    readonly fromStatus?: string | null;
    readonly toStatus?: string | null;
    readonly reason?: string | null;
    readonly metadata?: Record<string, unknown>;
    readonly actorId: string;
    readonly dataClassification: DataClassification;
  },
) {
  return tx.auditEntityHistory.create({
    data: {
      organizationId: input.organizationId,
      orgUnitId: input.orgUnitId,
      entityType: input.entityType,
      entityId: input.entityId,
      auditSessionId: input.auditSessionId ?? null,
      auditFindingId: input.auditFindingId ?? null,
      correctiveActionId: input.correctiveActionId ?? null,
      eventType: input.eventType,
      fromStatus: input.fromStatus ?? null,
      toStatus: input.toStatus ?? null,
      reason: input.reason ?? null,
      metadataJson: (input.metadata ?? {}) as Prisma.InputJsonValue,
      actorId: input.actorId,
      dataClassification: input.dataClassification,
    },
  });
}

/**
 * Reuses M8 `notifications` table with deterministic `dedupKey` so M9 notifications
 * appear immediately in the existing AppShell inbox without duplicating infrastructure.
 */
export async function emitM9Notification(
  tx: Prisma.TransactionClient,
  input: {
    readonly organizationId: string;
    readonly orgUnitId?: string | null;
    readonly userId: string;
    readonly type: string;
    readonly title: string;
    readonly message: string;
    readonly entityType: string;
    readonly entityId: string;
    readonly dedupKey: string;
    readonly dataClassification: DataClassification;
  },
): Promise<void> {
  const existing = await tx.notification.findUnique({
    where: { userId_dedupKey: { userId: input.userId, dedupKey: input.dedupKey } },
    select: { id: true },
  });
  if (existing) return;

  await tx.notification.create({
    data: {
      organizationId: input.organizationId,
      orgUnitId: input.orgUnitId ?? null,
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      entityType: input.entityType,
      entityId: input.entityId,
      dedupKey: input.dedupKey,
      dataClassification: input.dataClassification,
    },
  });
}

export interface LinkEvidencePayload {
  readonly sourceClass: AuditEvidenceSourceClass;
  readonly sourceModule: string;
  readonly sourceEntityType: string;
  readonly sourceEntityId?: string | null;
  readonly evidenceRecordId?: string | null;
  readonly sourceReferenceCode?: string;
  readonly externalUrlOrCitation?: string | null;
  readonly relationNotes?: string | null;
}

export interface ResolvedAuditEvidenceLinkData {
  readonly sourceClass: AuditEvidenceSourceClass;
  readonly sourceModule: string;
  readonly sourceEntityType: string;
  readonly sourceEntityId: string | null;
  readonly sourceReferenceCode: string;
  readonly evidenceRecordId: string | null;
  readonly fileSha256Snapshot: string | null;
  readonly sourceSnapshotSignature: string | null;
  readonly externalUrlOrCitation: string | null;
  readonly relationNotes: string | null;
}

async function denyAndAuditEvidenceLink(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  targetOrgUnitId: string,
  targetClassification: DataClassification,
  correlationId: string,
  reason: string,
  statusCode: number,
  code: string,
  message: string,
): Promise<never> {
  await recordAuditEvent(prisma, {
    actorId: ctx.userId,
    actorRoleContext: ctx.roleCodes.join(","),
    action: "AUDIT_EVIDENCE_LINK_DENIED",
    entityType: "audit_evidence_link",
    orgUnitId: targetOrgUnitId,
    correlationId,
    metadata: { reason },
    dataClassification: targetClassification,
  });
  throw new AppError({ statusCode, code, message });
}

/**
 * Resolves and authorizes all 5 M9 evidence classes (BR-M9-EVD-01 / DEC-M9-04):
 * - FILE_EVIDENCE: F0 private evidence_records + real SHA-256 checksum snapshot
 * - OPERATIONAL_RECORD: M2-M6 records (read-only, NO fake SHA-256)
 * - ASSESSMENT_EVIDENCE: M7 assessment_record/control_review/assessment_gap/assessment_recommendation (read-only, NO fake SHA-256)
 * - KPI_METRIC_SNAPSHOT: M8 kpi_calculation/service_metric (read-only, captures inputSignature, NO fake SHA-256)
 * - EXTERNAL_REFERENCE: external URL/citation (NO fake SHA-256)
 */
export async function resolveAuditEvidenceSource(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: LinkEvidencePayload,
  target: {
    readonly organizationId: string;
    readonly orgUnitId: string;
    readonly dataClassification: DataClassification;
    readonly auditSessionId?: string | null;
    readonly auditFindingId?: string | null;
    readonly correctiveActionId?: string | null;
  },
  correlationId: string,
): Promise<ResolvedAuditEvidenceLinkData> {
  const sourceModule = input.sourceModule.trim().toUpperCase();
  const sourceEntityType = input.sourceEntityType.trim().toLowerCase();

  if (input.sourceClass === "FILE_EVIDENCE") {
    requirePermission(ctx, "f0.evidence.read");
    const evId = input.evidenceRecordId ?? input.sourceEntityId;
    if (!evId) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_EVIDENCE_SOURCE",
        message: "evidenceRecordId wajib diisi untuk bukti kelas FILE_EVIDENCE.",
      });
    }
    const ev = await prisma.evidenceRecord.findUnique({
      where: { id: evId },
      include: { versions: { orderBy: { versionNo: "desc" }, take: 1 } },
    });
    if (!ev || ev.status !== "ACTIVE" || ev.versions.length === 0) {
      throw new AppError({
        statusCode: 404,
        code: "EVIDENCE_NOT_FOUND",
        message: "Bukti berkas aktif tidak ditemukan.",
      });
    }
    if (ev.orgUnitId !== target.orgUnitId) {
      await denyAndAuditEvidenceLink(
        prisma,
        ctx,
        target.orgUnitId,
        target.dataClassification,
        correlationId,
        "evidence_org_unit_mismatch",
        403,
        "UNIT_SCOPE_DENIED",
        "Bukti berkas tidak berasal dari unit laboratorium yang diaudit.",
      );
    }
    if (!canAccessEvidenceSensitivity(ctx, ev)) {
      await denyAndAuditEvidenceLink(
        prisma,
        ctx,
        target.orgUnitId,
        target.dataClassification,
        correlationId,
        "evidence_sensitivity_denied",
        403,
        "EVIDENCE_ACCESS_DENIED",
        "Anda tidak berwenang menautkan bukti dengan tingkat sensitivitas ini.",
      );
    }
    if (ev.dataClassification !== target.dataClassification) {
      await denyAndAuditEvidenceLink(
        prisma,
        ctx,
        target.orgUnitId,
        target.dataClassification,
        correlationId,
        `data_classification_mismatch_${ev.dataClassification}_vs_${target.dataClassification}`,
        422,
        "DATA_CLASSIFICATION_MISMATCH",
        `Klasifikasi data bukti berkas (${ev.dataClassification}) tidak sesuai dengan objek M9 (${target.dataClassification}).`,
      );
    }

    const latestVersion = ev.versions[0]!;
    const resolved: ResolvedAuditEvidenceLinkData = {
      sourceClass: "FILE_EVIDENCE",
      sourceModule: "F0",
      sourceEntityType: "evidence_record",
      sourceEntityId: ev.id,
      sourceReferenceCode: ev.evidenceCode,
      evidenceRecordId: ev.id,
      fileSha256Snapshot: latestVersion.sha256Checksum,
      sourceSnapshotSignature: `v${latestVersion.versionNo}`,
      externalUrlOrCitation: null,
      relationNotes: input.relationNotes ?? null,
    };
    assertEvidenceLinkClassRules(resolved);
    await assertNoDuplicateEvidenceLink(prisma, target, resolved);
    return resolved;
  }

  // Explicitly block any attempt to pass evidenceRecordId for non-file classes
  if (input.evidenceRecordId) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_EVIDENCE_SOURCE",
      message: `Kelas bukti ${input.sourceClass} tidak boleh menyertakan evidenceRecordId atau SHA-256 berkas.`,
    });
  }

  if (input.sourceClass === "EXTERNAL_REFERENCE") {
    const resolved: ResolvedAuditEvidenceLinkData = {
      sourceClass: "EXTERNAL_REFERENCE",
      sourceModule: "EXTERNAL",
      sourceEntityType: "external_reference",
      sourceEntityId: null,
      sourceReferenceCode: input.sourceReferenceCode?.trim() || "EXT-REF",
      evidenceRecordId: null,
      fileSha256Snapshot: null,
      sourceSnapshotSignature: null,
      externalUrlOrCitation: input.externalUrlOrCitation?.trim() ?? null,
      relationNotes: input.relationNotes ?? null,
    };
    assertEvidenceLinkClassRules(resolved);
    await assertNoDuplicateEvidenceLink(prisma, target, resolved);
    return resolved;
  }

  if (!input.sourceEntityId) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_EVIDENCE_SOURCE",
      message: `sourceEntityId wajib diisi untuk bukti kelas ${input.sourceClass}.`,
    });
  }

  if (input.sourceClass === "KPI_METRIC_SNAPSHOT") {
    if (sourceEntityType === "kpi_calculation") {
      requirePermission(ctx, "m8.kpis.read");
      const calc = await prisma.kpiCalculation.findUnique({
        where: { id: input.sourceEntityId },
        select: {
          id: true,
          calculationCode: true,
          organizationId: true,
          orgUnitId: true,
          formulaVersion: true,
          metadataJson: true,
          dataClassification: true,
        },
      });
      if (!calc || calc.organizationId !== target.organizationId) {
        throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Snapshot kalkulasi KPI M8 tidak ditemukan." });
      }
      if (calc.orgUnitId !== target.orgUnitId) {
        await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, "m8_kpi_unit_mismatch", 403, "UNIT_SCOPE_DENIED", "Snapshot KPI M8 berada pada unit laboratorium berbeda.");
      }
      if (calc.dataClassification !== target.dataClassification) {
        await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, `data_classification_mismatch_${calc.dataClassification}_vs_${target.dataClassification}`, 422, "DATA_CLASSIFICATION_MISMATCH", `Klasifikasi data snapshot KPI (${calc.dataClassification}) tidak sesuai dengan objek M9 (${target.dataClassification}).`);
      }
      const meta = calc.metadataJson as { inputSignature?: string } | null;
      const resolved: ResolvedAuditEvidenceLinkData = {
        sourceClass: "KPI_METRIC_SNAPSHOT",
        sourceModule: "M8",
        sourceEntityType: "kpi_calculation",
        sourceEntityId: calc.id,
        sourceReferenceCode: calc.calculationCode,
        evidenceRecordId: null,
        fileSha256Snapshot: null,
        sourceSnapshotSignature: meta?.inputSignature ?? calc.formulaVersion,
        externalUrlOrCitation: null,
        relationNotes: input.relationNotes ?? null,
      };
      assertEvidenceLinkClassRules(resolved);
      await assertNoDuplicateEvidenceLink(prisma, target, resolved);
      return resolved;
    }

    if (sourceEntityType === "service_metric") {
      requirePermission(ctx, "m8.metrics.read");
      const metric = await prisma.serviceMetric.findUnique({
        where: { id: input.sourceEntityId },
        select: {
          id: true,
          metricCode: true,
          organizationId: true,
          orgUnitId: true,
          formulaVersion: true,
          dataClassification: true,
        },
      });
      if (!metric || metric.organizationId !== target.organizationId) {
        throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Snapshot metrik layanan M8 tidak ditemukan." });
      }
      if (metric.orgUnitId !== target.orgUnitId) {
        await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, "m8_metric_unit_mismatch", 403, "UNIT_SCOPE_DENIED", "Snapshot metrik layanan M8 berada pada unit laboratorium berbeda.");
      }
      if (metric.dataClassification !== target.dataClassification) {
        await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, `data_classification_mismatch_${metric.dataClassification}_vs_${target.dataClassification}`, 422, "DATA_CLASSIFICATION_MISMATCH", `Klasifikasi data metrik layanan (${metric.dataClassification}) tidak sesuai dengan objek M9 (${target.dataClassification}).`);
      }
      const resolved: ResolvedAuditEvidenceLinkData = {
        sourceClass: "KPI_METRIC_SNAPSHOT",
        sourceModule: "M8",
        sourceEntityType: "service_metric",
        sourceEntityId: metric.id,
        sourceReferenceCode: metric.metricCode,
        evidenceRecordId: null,
        fileSha256Snapshot: null,
        sourceSnapshotSignature: `${metric.metricCode}:${metric.formulaVersion}`,
        externalUrlOrCitation: null,
        relationNotes: input.relationNotes ?? null,
      };
      assertEvidenceLinkClassRules(resolved);
      await assertNoDuplicateEvidenceLink(prisma, target, resolved);
      return resolved;
    }

    throw new AppError({
      statusCode: 422,
      code: "INVALID_EVIDENCE_SOURCE",
      message: "KPI_METRIC_SNAPSHOT hanya mendukung sourceEntityType 'kpi_calculation' atau 'service_metric'.",
    });
  }

  if (input.sourceClass === "ASSESSMENT_EVIDENCE") {
    requirePermission(ctx, "m7.assessments.read");
    if (sourceEntityType === "assessment_record") {
      const asm = await prisma.assessmentRecord.findUnique({
        where: { id: input.sourceEntityId },
        select: {
          id: true,
          assessmentCode: true,
          organizationId: true,
          orgUnitId: true,
          methodVersion: true,
          dataClassification: true,
        },
      });
      if (!asm || asm.organizationId !== target.organizationId) {
        throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Asesmen M7 tidak ditemukan." });
      }
      if (asm.orgUnitId !== target.orgUnitId) {
        await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, "m7_asm_unit_mismatch", 403, "UNIT_SCOPE_DENIED", "Asesmen M7 berada pada unit laboratorium berbeda.");
      }
      if (asm.dataClassification !== target.dataClassification) {
        await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, `data_classification_mismatch_${asm.dataClassification}_vs_${target.dataClassification}`, 422, "DATA_CLASSIFICATION_MISMATCH", `Klasifikasi data asesmen M7 (${asm.dataClassification}) tidak sesuai dengan objek M9 (${target.dataClassification}).`);
      }
      const resolved: ResolvedAuditEvidenceLinkData = {
        sourceClass: "ASSESSMENT_EVIDENCE",
        sourceModule: "M7",
        sourceEntityType: "assessment_record",
        sourceEntityId: asm.id,
        sourceReferenceCode: asm.assessmentCode,
        evidenceRecordId: null,
        fileSha256Snapshot: null,
        sourceSnapshotSignature: `${asm.assessmentCode}:${asm.methodVersion}`,
        externalUrlOrCitation: null,
        relationNotes: input.relationNotes ?? null,
      };
      assertEvidenceLinkClassRules(resolved);
      await assertNoDuplicateEvidenceLink(prisma, target, resolved);
      return resolved;
    }

    if (sourceEntityType === "assessment_gap") {
      const gap = await prisma.assessmentGap.findUnique({
        where: { id: input.sourceEntityId },
        include: { assessment: { select: { organizationId: true, orgUnitId: true } } },
      });
      if (!gap || gap.assessment.organizationId !== target.organizationId) {
        throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Gap asesmen M7 tidak ditemukan." });
      }
      if (gap.assessment.orgUnitId !== target.orgUnitId) {
        await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, "m7_gap_unit_mismatch", 403, "UNIT_SCOPE_DENIED", "Gap asesmen M7 berada pada unit laboratorium berbeda.");
      }
      if (gap.dataClassification !== target.dataClassification) {
        await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, `data_classification_mismatch_${gap.dataClassification}_vs_${target.dataClassification}`, 422, "DATA_CLASSIFICATION_MISMATCH", `Klasifikasi data gap M7 (${gap.dataClassification}) tidak sesuai dengan objek M9 (${target.dataClassification}).`);
      }
      const resolved: ResolvedAuditEvidenceLinkData = {
        sourceClass: "ASSESSMENT_EVIDENCE",
        sourceModule: "M7",
        sourceEntityType: "assessment_gap",
        sourceEntityId: gap.id,
        sourceReferenceCode: gap.gapCode,
        evidenceRecordId: null,
        fileSha256Snapshot: null,
        sourceSnapshotSignature: gap.gapCode,
        externalUrlOrCitation: null,
        relationNotes: input.relationNotes ?? null,
      };
      assertEvidenceLinkClassRules(resolved);
      await assertNoDuplicateEvidenceLink(prisma, target, resolved);
      return resolved;
    }

    throw new AppError({
      statusCode: 422,
      code: "INVALID_EVIDENCE_SOURCE",
      message: "ASSESSMENT_EVIDENCE mendukung sourceEntityType 'assessment_record' atau 'assessment_gap'.",
    });
  }

  // OPERATIONAL_RECORD (M2–M6 read-only)
  let refCode = "";
  let srcOrgId = "";
  let srcUnitId = "";
  let srcClass: DataClassification = target.dataClassification;

  if (sourceEntityType === "incident") {
    requirePermission(ctx, "m3.ticket.read");
    const row = await prisma.incident.findUnique({ where: { id: input.sourceEntityId }, select: { incidentNo: true, organizationId: true, orgUnitId: true, dataClassification: true } });
    if (!row) throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Insiden M3 tidak ditemukan." });
    refCode = row.incidentNo; srcOrgId = row.organizationId; srcUnitId = row.orgUnitId; srcClass = row.dataClassification;
  } else if (sourceEntityType === "service_request") {
    requirePermission(ctx, "m3.ticket.read");
    const row = await prisma.serviceRequest.findUnique({ where: { id: input.sourceEntityId }, select: { requestNo: true, organizationId: true, orgUnitId: true, dataClassification: true } });
    if (!row) throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Permintaan layanan M3 tidak ditemukan." });
    refCode = row.requestNo; srcOrgId = row.organizationId; srcUnitId = row.orgUnitId; srcClass = row.dataClassification;
  } else if (sourceEntityType === "asset") {
    requirePermission(ctx, "m2.assets.read");
    const row = await prisma.asset.findUnique({ where: { id: input.sourceEntityId }, select: { assetTag: true, organizationId: true, orgUnitId: true, dataClassification: true } });
    if (!row) throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Aset M2 tidak ditemukan." });
    refCode = row.assetTag; srcOrgId = row.organizationId; srcUnitId = row.orgUnitId; srcClass = row.dataClassification;
  } else if (sourceEntityType === "risk") {
    requirePermission(ctx, "m4.risks.read");
    const row = await prisma.risk.findUnique({ where: { id: input.sourceEntityId }, select: { riskCode: true, organizationId: true, orgUnitId: true, dataClassification: true } });
    if (!row) throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Risiko M4 tidak ditemukan." });
    refCode = row.riskCode; srcOrgId = row.organizationId; srcUnitId = row.orgUnitId; srcClass = row.dataClassification;
  } else if (sourceEntityType === "change_request") {
    requirePermission(ctx, "m5.change.read");
    const row = await prisma.changeRequest.findUnique({ where: { id: input.sourceEntityId }, select: { changeNo: true, organizationId: true, orgUnitId: true, dataClassification: true } });
    if (!row) throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Permintaan perubahan M5 tidak ditemukan." });
    refCode = row.changeNo; srcOrgId = row.organizationId; srcUnitId = row.orgUnitId; srcClass = row.dataClassification;
  } else if (sourceEntityType === "policy") {
    requirePermission(ctx, "m6.policy.read");
    const row = await prisma.policy.findUnique({ where: { id: input.sourceEntityId }, select: { policyCode: true, organizationId: true, orgUnitId: true, dataClassification: true } });
    if (!row) throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Kebijakan M6 tidak ditemukan." });
    refCode = row.policyCode; srcOrgId = row.organizationId; srcUnitId = row.orgUnitId ?? target.orgUnitId; srcClass = row.dataClassification;
  } else {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_EVIDENCE_SOURCE",
      message: `Tipe entitas operasional '${sourceEntityType}' tidak didukung.`,
    });
  }

  if (srcOrgId !== target.organizationId) {
    throw new AppError({ statusCode: 404, code: "SOURCE_NOT_FOUND", message: "Entitas sumber tidak ditemukan." });
  }
  if (srcUnitId !== target.orgUnitId) {
    await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, "op_record_unit_mismatch", 403, "UNIT_SCOPE_DENIED", "Rekaman operasional sumber berada pada unit laboratorium berbeda.");
  }
  if (srcClass !== target.dataClassification) {
    await denyAndAuditEvidenceLink(prisma, ctx, target.orgUnitId, target.dataClassification, correlationId, `data_classification_mismatch_${srcClass}_vs_${target.dataClassification}`, 422, "DATA_CLASSIFICATION_MISMATCH", `Klasifikasi data sumber (${srcClass}) tidak sesuai dengan objek M9 (${target.dataClassification}).`);
  }

  const resolved: ResolvedAuditEvidenceLinkData = {
    sourceClass: "OPERATIONAL_RECORD",
    sourceModule,
    sourceEntityType,
    sourceEntityId: input.sourceEntityId,
    sourceReferenceCode: refCode,
    evidenceRecordId: null,
    fileSha256Snapshot: null,
    sourceSnapshotSignature: null,
    externalUrlOrCitation: null,
    relationNotes: input.relationNotes ?? null,
  };
  assertEvidenceLinkClassRules(resolved);
  await assertNoDuplicateEvidenceLink(prisma, target, resolved);
  return resolved;
}

async function assertNoDuplicateEvidenceLink(
  prisma: PrismaClient,
  target: {
    readonly auditSessionId?: string | null;
    readonly auditFindingId?: string | null;
    readonly correctiveActionId?: string | null;
  },
  resolved: ResolvedAuditEvidenceLinkData,
): Promise<void> {
  const existing = await prisma.auditEvidenceLink.findFirst({
    where: {
      auditSessionId: target.auditSessionId ?? null,
      auditFindingId: target.auditFindingId ?? null,
      correctiveActionId: target.correctiveActionId ?? null,
      sourceClass: resolved.sourceClass,
      sourceEntityType: resolved.sourceEntityType,
      sourceEntityId: resolved.sourceEntityId,
      ...(resolved.sourceClass === "EXTERNAL_REFERENCE"
        ? { externalUrlOrCitation: resolved.externalUrlOrCitation }
        : {}),
    },
    select: { id: true },
  });
  if (existing) {
    throw new AppError({
      statusCode: 409,
      code: "DUPLICATE_EVIDENCE_LINK",
      message: "Referensi bukti identik sudah tertaut pada objek audit ini.",
    });
  }
}

export function assertM9UnitAccess(ctx: AuthenticatedContext, targetOrgUnitId: string): void {
  assertUnitScope(ctx, targetOrgUnitId);
}
