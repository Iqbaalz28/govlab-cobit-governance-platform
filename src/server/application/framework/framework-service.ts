import type { PrismaClient, VerificationStatus } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import { requirePermission } from "@/server/application/identity/authz-guard";

export const MAX_ORIGINAL_SUMMARY_LENGTH = 1000;

export async function listFrameworkVersions(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
) {
  requirePermission(ctx, "f0.framework.read");
  return prisma.frameworkVersion.findMany({
    orderBy: [{ isPrimary: "desc" }, { name: "asc" }],
    include: {
      _count: { select: { references: true } },
    },
  });
}

export async function createFrameworkVersion(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly name: string;
    readonly versionLabel: string;
    readonly publisher: string;
    readonly releaseDate?: string | null;
    readonly officialUrl: string;
    readonly isPrimary?: boolean;
    readonly isHistoricalComparator?: boolean;
    readonly correlationId: string;
  },
) {
  requirePermission(ctx, "f0.framework.manage");

  return prisma.$transaction(async (tx) => {
    const created = await tx.frameworkVersion.create({
      data: {
        name: input.name.trim(),
        versionLabel: input.versionLabel.trim(),
        publisher: input.publisher.trim(),
        releaseDate: input.releaseDate ? new Date(input.releaseDate) : null,
        officialUrl: input.officialUrl.trim(),
        isPrimary: input.isPrimary ?? false,
        isHistoricalComparator: input.isHistoricalComparator ?? false,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "FRAMEWORK_VERSION_CREATED",
      entityType: "framework_version",
      entityId: created.id,
      correlationId: input.correlationId,
      metadata: {
        name: created.name,
        versionLabel: created.versionLabel,
        isHistoricalComparator: created.isHistoricalComparator,
      },
    });

    return created;
  });
}

export async function listFrameworkReferences(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly frameworkVersionId?: string;
    readonly verificationStatus?: VerificationStatus;
    readonly page?: number;
    readonly pageSize?: number;
  },
) {
  requirePermission(ctx, "f0.framework.read");
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));

  const where = {
    ...(params.frameworkVersionId
      ? { frameworkVersionId: params.frameworkVersionId }
      : {}),
    ...(params.verificationStatus
      ? { verificationStatus: params.verificationStatus }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.frameworkReference.count({ where }),
    prisma.frameworkReference.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ referenceCode: "asc" }],
      include: {
        frameworkVersion: true,
        verifiedBy: { select: { id: true, fullName: true } },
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

export async function createFrameworkReference(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly frameworkVersionId: string;
    readonly referenceCode: string;
    readonly title: string;
    readonly summaryOriginal: string;
    readonly officialSourceUrl: string;
    readonly pageOrSection?: string | null;
    readonly accessClassification?: string;
    readonly verificationStatus?: VerificationStatus;
    readonly sourceNotes?: string | null;
    readonly correlationId: string;
  },
) {
  requirePermission(ctx, "f0.framework.create");

  if (input.summaryOriginal.trim().length > MAX_ORIGINAL_SUMMARY_LENGTH) {
    throw new AppError({
      statusCode: 422,
      code: "COPYRIGHT_SUMMARY_LIMIT",
      message: `Ringkasan orisinal dibatasi maksimal ${MAX_ORIGINAL_SUMMARY_LENGTH} karakter untuk kepatuhan hak cipta ISACA.`,
      details: [{ field: "summaryOriginal", issue: "Exceeds 1000 characters" }],
    });
  }

  // DEC-008 Integrity Gate: Never allow automatic VERIFIED status without explicit source section & verification permission
  const requestedStatus = input.verificationStatus ?? "UNVERIFIED";
  if (requestedStatus === "VERIFIED") {
    if (!input.pageOrSection || input.pageOrSection.trim().length < 3) {
      throw new AppError({
        statusCode: 422,
        code: "VERIFICATION_PROVENANCE_REQUIRED",
        message:
          "Status VERIFIED mewajibkan lokasi halaman/bagian sumber resmi yang telah diperiksa secara langsung.",
        details: [{ field: "pageOrSection", issue: "Required for VERIFIED status" }],
      });
    }
  }

  return prisma.$transaction(async (tx) => {
    const version = await tx.frameworkVersion.findUnique({
      where: { id: input.frameworkVersionId },
    });
    if (!version) {
      throw new AppError({
        statusCode: 404,
        code: "FRAMEWORK_VERSION_NOT_FOUND",
        message: "Versi framework tidak ditemukan.",
      });
    }

    const created = await tx.frameworkReference.create({
      data: {
        frameworkVersionId: input.frameworkVersionId,
        referenceCode: input.referenceCode.trim(),
        title: input.title.trim(),
        summaryOriginal: input.summaryOriginal.trim(),
        officialSourceUrl: input.officialSourceUrl.trim(),
        pageOrSection: input.pageOrSection?.trim() ?? null,
        accessClassification: input.accessClassification?.trim() ?? "PUBLIC",
        verificationStatus: requestedStatus,
        verifiedById: requestedStatus === "VERIFIED" ? ctx.userId : null,
        verifiedAt: requestedStatus === "VERIFIED" ? new Date() : null,
        sourceNotes: input.sourceNotes?.trim() ?? null,
      },
      include: { frameworkVersion: true },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "FRAMEWORK_REF_CREATED",
      entityType: "framework_reference",
      entityId: created.id,
      correlationId: input.correlationId,
      metadata: {
        framework: `${version.name} ${version.versionLabel}`,
        referenceCode: created.referenceCode,
        verificationStatus: created.verificationStatus,
      },
    });

    return created;
  });
}

export async function updateFrameworkReferenceVerification(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly referenceId: string;
    readonly verificationStatus: VerificationStatus;
    readonly pageOrSection?: string | null;
    readonly sourceNotes?: string | null;
    readonly correlationId: string;
  },
) {
  const canUpdate =
    ctx.permissions.has("f0.framework.update") ||
    ctx.permissions.has("f0.framework.verify");
  if (!canUpdate) {
    throw new AppError({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin memperbarui status verifikasi referensi framework.",
    });
  }

  if (
    input.verificationStatus === "VERIFIED" &&
    (!input.pageOrSection || input.pageOrSection.trim().length < 3)
  ) {
    throw new AppError({
      statusCode: 422,
      code: "VERIFICATION_PROVENANCE_REQUIRED",
      message:
        "Promosi ke status VERIFIED memerlukan bukti lokasi halaman/bagian sumber resmi.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.frameworkReference.findUnique({
      where: { id: input.referenceId },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "FRAMEWORK_REFERENCE_NOT_FOUND",
        message: "Referensi framework tidak ditemukan.",
      });
    }

    const updated = await tx.frameworkReference.update({
      where: { id: existing.id },
      data: {
        verificationStatus: input.verificationStatus,
        pageOrSection:
          input.pageOrSection !== undefined
            ? input.pageOrSection?.trim() ?? null
            : existing.pageOrSection,
        sourceNotes:
          input.sourceNotes !== undefined
            ? input.sourceNotes?.trim() ?? null
            : existing.sourceNotes,
        verifiedById:
          input.verificationStatus === "VERIFIED" ? ctx.userId : null,
        verifiedAt: input.verificationStatus === "VERIFIED" ? new Date() : null,
      },
      include: { frameworkVersion: true },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "FRAMEWORK_REF_VERIFICATION_UPDATED",
      entityType: "framework_reference",
      entityId: updated.id,
      correlationId: input.correlationId,
      metadata: {
        referenceCode: updated.referenceCode,
        previousStatus: existing.verificationStatus,
        newStatus: updated.verificationStatus,
      },
    });

    return updated;
  });
}
