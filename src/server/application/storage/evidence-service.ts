import crypto from "node:crypto";
import type {
  DataClassification,
  PrismaClient,
  SensitivityLevel,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import { assertAuditorIndependence } from "@/server/domain/rbac/sod-policy";
import { evidenceUploadRateLimiter } from "@/server/domain/security/rate-limiter";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import {
  createStorageAdapter,
  type StorageAdapter,
} from "@/server/infrastructure/storage/storage-adapter";
import { validateEvidenceUpload } from "@/server/infrastructure/storage/validation";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";

export interface UploadEvidenceInput {
  readonly title: string;
  readonly evidenceType: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly orgUnitId: string;
  readonly sensitivityLevel?: SensitivityLevel;
  readonly fileName: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
  readonly ipAddress?: string | null;
  readonly dataClassification?: DataClassification;
  readonly correlationId: string;
}

export async function uploadEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: UploadEvidenceInput,
  storage: StorageAdapter = createStorageAdapter(),
) {
  // SOD-03: Internal Auditor cannot upload/modify/delete evidence
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "F0",
    targetResource: "evidence",
    action: "create",
  });
  requirePermission(ctx, "f0.evidence.create");
  assertUnitScope(ctx, input.orgUnitId);

  const rate = evidenceUploadRateLimiter.check(ctx.userId);
  if (!rate.allowed) {
    throw new AppError({
      statusCode: 429,
      code: "UPLOAD_RATE_LIMITED",
      message: "Batas unggah bukti per jam telah tercapai.",
    });
  }

  const validated = validateEvidenceUpload({
    fileName: input.fileName,
    mimeType: input.mimeType,
    buffer: input.buffer,
    maxBytes: getEnv().MAX_UPLOAD_BYTES,
  });

  const stored = await storage.put({
    buffer: input.buffer,
    extension: validated.extension,
    prefix: "evidence",
  });

  const evidenceCode = `EV-${new Date().getUTCFullYear()}-${crypto
    .randomBytes(4)
    .toString("hex")
    .toUpperCase()}`;

  try {
    const record = await prisma.$transaction(async (tx) => {
      const created = await tx.evidenceRecord.create({
        data: {
          evidenceCode,
          orgUnitId: input.orgUnitId,
          title: input.title.trim(),
          evidenceType: input.evidenceType.trim(),
          entityType: input.entityType.trim(),
          entityId: input.entityId,
          uploaderId: ctx.userId,
          sensitivityLevel: input.sensitivityLevel ?? "RESTRICTED",
          status: "ACTIVE",
          dataClassification:
            input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION,
        },
      });

      const version = await tx.evidenceVersion.create({
        data: {
          evidenceRecordId: created.id,
          versionNo: 1,
          storageKey: stored.storageKey,
          originalFileName: validated.safeOriginalName,
          mimeType: validated.mimeType,
          sizeBytes: stored.sizeBytes,
          sha256Checksum: stored.sha256Checksum,
          uploadedBy: ctx.userId,
        },
      });

      await tx.evidenceAccessLog.create({
        data: {
          evidenceRecordId: created.id,
          evidenceVersionId: version.id,
          actorId: ctx.userId,
          accessAction: "UPLOAD",
          outcome: "ALLOWED",
          ipAddress: input.ipAddress ?? null,
        },
      });

      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "EVIDENCE_UPLOADED",
        entityType: "evidence_record",
        entityId: created.id,
        orgUnitId: created.orgUnitId,
        correlationId: input.correlationId,
        metadata: {
          evidenceCode: created.evidenceCode,
          originalFileName: version.originalFileName,
          mimeType: version.mimeType,
          sizeBytes: version.sizeBytes,
          sha256Checksum: version.sha256Checksum,
          sensitivityLevel: created.sensitivityLevel,
        },
        dataClassification: created.dataClassification,
      });

      return { record: created, version };
    });

    evidenceUploadRateLimiter.recordAttempt(ctx.userId);
    return record;
  } catch (err) {
    // Compensating cleanup: remove orphan file if DB transaction failed
    await storage.delete(stored.storageKey).catch(() => undefined);
    throw err;
  }
}

export function canAccessEvidenceSensitivity(
  ctx: AuthenticatedContext,
  evidence: {
    readonly uploaderId: string;
    readonly orgUnitId: string;
    readonly sensitivityLevel: SensitivityLevel;
  },
): boolean {
  if (evidence.sensitivityLevel === "PUBLIC_INTERNAL") {
    return true;
  }

  if (evidence.sensitivityLevel === "CONFIDENTIAL") {
    const allowedConfidentialRoles =
      ctx.roleCodes.includes("INTERNAL_AUDITOR") ||
      ctx.roleCodes.includes("GOVERNANCE_MANAGER") ||
      ctx.roleCodes.includes("LAB_HEAD");
    if (!allowedConfidentialRoles) {
      return false;
    }
    if (ctx.roleCodes.includes("LAB_HEAD") && !hasCrossUnitAccess(ctx)) {
      const units = new Set(
        ctx.roles.map((r) => r.unitId).filter((u): u is string => Boolean(u)),
      );
      if (ctx.defaultUnitId) units.add(ctx.defaultUnitId);
      return units.has(evidence.orgUnitId);
    }
    return true;
  }

  // RESTRICTED: uploader, same-unit operational staff (non-requester), or cross-unit governance/auditor
  if (ctx.userId === evidence.uploaderId) {
    return true;
  }
  if (hasCrossUnitAccess(ctx)) {
    return true;
  }
  if (ctx.roleCodes.includes("REQUESTER") && ctx.roleCodes.length === 1) {
    return false;
  }
  const units = new Set(
    ctx.roles.map((r) => r.unitId).filter((u): u is string => Boolean(u)),
  );
  if (ctx.defaultUnitId) units.add(ctx.defaultUnitId);
  return units.has(evidence.orgUnitId);
}

export async function downloadEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly evidenceId: string;
    readonly ipAddress?: string | null;
    readonly correlationId: string;
  },
  storage: StorageAdapter = createStorageAdapter(),
) {
  requirePermission(ctx, "f0.evidence.read");

  const record = await prisma.evidenceRecord.findUnique({
    where: { id: params.evidenceId },
    include: {
      versions: {
        orderBy: { versionNo: "desc" },
        take: 1,
      },
    },
  });

  if (!record || record.versions.length === 0) {
    throw new AppError({
      statusCode: 404,
      code: "EVIDENCE_NOT_FOUND",
      message: "Bukti tidak ditemukan.",
    });
  }

  const latestVersion = record.versions[0]!;
  let authorized = canAccessEvidenceSensitivity(ctx, record);

  // M3 Ticket Object-Ownership Check: allow ticket's own REQUESTER to download RESTRICTED ticket attachments
  if (
    !authorized &&
    record.sensitivityLevel === "RESTRICTED" &&
    (record.entityType === "incident" || record.entityType === "service_request")
  ) {
    const ownedTicket =
      record.entityType === "incident"
        ? await prisma.incident.findFirst({
            where: { id: record.entityId, requesterId: ctx.userId },
            select: { id: true },
          })
        : await prisma.serviceRequest.findFirst({
            where: { id: record.entityId, requesterId: ctx.userId },
            select: { id: true },
          });
    if (ownedTicket) {
      authorized = true;
    }
  }

  // M6 Policy & Document Version Guard: NEVER leak unpublished/restricted/future-dated/expired document files via generic evidence download
  if (authorized && record.entityType === "document_version") {
    const isGovernanceOrAuditor =
      ctx.roleCodes.includes("GOVERNANCE_MANAGER") ||
      ctx.roleCodes.includes("LAB_HEAD") ||
      ctx.roleCodes.includes("INTERNAL_AUDITOR");

    if (!isGovernanceOrAuditor) {
      const docVersion = await prisma.documentVersion.findUnique({
        where: { id: record.entityId },
        include: {
          document: {
            select: {
              status: true,
              deletedAt: true,
              sensitivityLevel: true,
            },
          },
        },
      });
      const now = new Date();
      const isPureRequester =
        ctx.roleCodes.length === 1 && ctx.roleCodes[0] === "REQUESTER";
      const isPublishedEffective =
        docVersion !== null &&
        docVersion.status === "PUBLISHED" &&
        docVersion.document.status === "ACTIVE" &&
        docVersion.document.deletedAt === null &&
        (!docVersion.effectiveAt || docVersion.effectiveAt <= now) &&
        (!docVersion.expiresAt || docVersion.expiresAt > now);

      if (
        !isPublishedEffective ||
        docVersion.document.sensitivityLevel === "CONFIDENTIAL" ||
        (isPureRequester && docVersion.document.sensitivityLevel !== "PUBLIC_INTERNAL")
      ) {
        authorized = false;
      }
    }
  }

  if (!authorized) {
    await prisma.$transaction(async (tx) => {
      await tx.evidenceAccessLog.create({
        data: {
          evidenceRecordId: record.id,
          evidenceVersionId: latestVersion.id,
          actorId: ctx.userId,
          accessAction: "DOWNLOAD",
          outcome: "DENIED",
          ipAddress: params.ipAddress ?? null,
        },
      });
      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "EVIDENCE_ACCESS_DENIED",
        entityType: "evidence_record",
        entityId: record.id,
        orgUnitId: record.orgUnitId,
        correlationId: params.correlationId,
        metadata: {
          evidenceCode: record.evidenceCode,
          sensitivityLevel: record.sensitivityLevel,
        },
        dataClassification: record.dataClassification,
      });
    });

    throw new AppError({
      statusCode: 403,
      code: "EVIDENCE_ACCESS_DENIED",
      message: "Anda tidak memiliki hak akses untuk mengunduh file bukti ini.",
    });
  }

  const buffer = await storage.getBuffer(latestVersion.storageKey);
  const actualSha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const expectedBuf = Buffer.from(latestVersion.sha256Checksum, "hex");
  const actualBuf = Buffer.from(actualSha256, "hex");
  const integrityValid =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);

  if (!integrityValid) {
    await recordAuditEvent(prisma, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "EVIDENCE_INTEGRITY_MISMATCH",
      entityType: "evidence_record",
      entityId: record.id,
      orgUnitId: record.orgUnitId,
      correlationId: params.correlationId,
      metadata: { evidenceCode: record.evidenceCode },
      dataClassification: record.dataClassification,
    });
    throw new AppError({
      statusCode: 500,
      code: "EVIDENCE_INTEGRITY_FAILED",
      message: "Verifikasi integritas SHA-256 file bukti gagal.",
      expose: true,
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.evidenceAccessLog.create({
      data: {
        evidenceRecordId: record.id,
        evidenceVersionId: latestVersion.id,
        actorId: ctx.userId,
        accessAction: "DOWNLOAD",
        outcome: "ALLOWED",
        ipAddress: params.ipAddress ?? null,
      },
    });
    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "EVIDENCE_DOWNLOADED",
      entityType: "evidence_record",
      entityId: record.id,
      orgUnitId: record.orgUnitId,
      correlationId: params.correlationId,
      metadata: {
        evidenceCode: record.evidenceCode,
        versionNo: latestVersion.versionNo,
      },
      dataClassification: record.dataClassification,
    });
  });

  return {
    buffer,
    originalFileName: latestVersion.originalFileName,
    mimeType: latestVersion.mimeType,
    sizeBytes: latestVersion.sizeBytes,
    sha256Checksum: latestVersion.sha256Checksum,
  };
}

export async function listEvidenceRecords(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: { readonly page?: number; readonly pageSize?: number },
) {
  requirePermission(ctx, "f0.evidence.read");
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));

  const allRecords = await prisma.evidenceRecord.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      uploader: { select: { id: true, fullName: true } },
      orgUnit: { select: { id: true, code: true, name: true } },
      versions: {
        orderBy: { versionNo: "desc" },
        take: 1,
        select: {
          versionNo: true,
          originalFileName: true,
          mimeType: true,
          sizeBytes: true,
          sha256Checksum: true,
          uploadedAt: true,
        },
      },
    },
  });

  const visible = allRecords.filter((rec) =>
    canAccessEvidenceSensitivity(ctx, rec),
  );
  const total = visible.length;
  const paged = visible.slice((page - 1) * pageSize, page * pageSize);

  return {
    items: paged.map((rec) => ({
      id: rec.id,
      evidenceCode: rec.evidenceCode,
      title: rec.title,
      evidenceType: rec.evidenceType,
      entityType: rec.entityType,
      entityId: rec.entityId,
      sensitivityLevel: rec.sensitivityLevel,
      status: rec.status,
      dataClassification: rec.dataClassification,
      orgUnit: rec.orgUnit,
      uploader: rec.uploader,
      latestVersion: rec.versions[0] ?? null,
      createdAt: rec.createdAt.toISOString(),
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}
