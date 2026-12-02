import crypto from "node:crypto";
import type {
  DataClassification,
  DocumentType,
  PolicyStatus,
  PolicyVersionStatus,
  Prisma,
  PrismaClient,
  SensitivityLevel,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  downloadEvidence,
  uploadEvidence,
} from "@/server/application/storage/evidence-service";
import { assertOptimisticVersion } from "@/server/domain/m2/asset-rules";
import {
  assertDocumentVersionAccess,
  assertDraftEditableStatus,
  assertNewVersionStrictlyIncreases,
  assertPolicyApprovalAuthority,
  assertPolicyPublicationAuthority,
  assertPolicyReviewAuthority,
  assertValidLifecycleDates,
  assertValidVersionTransition,
  computeVersionMonitorStatus,
  formatDocumentCode,
  formatPolicyCode,
  hasPrivilegedGovernanceOrAuditRead,
  isVersionVisibleToGeneralUser,
  parseVersionNumber,
} from "@/server/domain/m6/policy-rules";
import { assertAuditorIndependence } from "@/server/domain/rbac/sod-policy";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import {
  createStorageAdapter,
  type StorageAdapter,
} from "@/server/infrastructure/storage/storage-adapter";

function getAuthorizedUnitIds(ctx: AuthenticatedContext): string[] {
  const units = new Set<string>();
  for (const r of ctx.roles) {
    if (r.unitId) units.add(r.unitId);
  }
  if (ctx.defaultUnitId) units.add(ctx.defaultUnitId);
  return Array.from(units);
}

function buildUnitFilter(ctx: AuthenticatedContext, requestedUnitId?: string) {
  if (requestedUnitId) {
    assertUnitScope(ctx, requestedUnitId);
    return requestedUnitId;
  }
  if (hasCrossUnitAccess(ctx)) {
    return undefined;
  }
  return { in: getAuthorizedUnitIds(ctx) };
}

function isPureRequester(ctx: AuthenticatedContext): boolean {
  return (
    ctx.roleCodes.includes("REQUESTER") &&
    !ctx.roleCodes.includes("TECHNICIAN") &&
    !hasPrivilegedGovernanceOrAuditRead(ctx.roleCodes)
  );
}

function buildGeneralVisibilityDocumentWhere(
  ctx: AuthenticatedContext,
  now: Date,
): Prisma.DocumentWhereInput {
  const allowedSensitivities: SensitivityLevel[] = isPureRequester(ctx)
    ? ["PUBLIC_INTERNAL"]
    : ["PUBLIC_INTERNAL", "RESTRICTED"];

  return {
    status: "ACTIVE",
    deletedAt: null,
    sensitivityLevel: { in: allowedSensitivities },
    policy: { status: "ACTIVE" },
    versions: {
      some: {
        status: "PUBLISHED",
        AND: [
          { OR: [{ effectiveAt: null }, { effectiveAt: { lte: now } }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ],
      },
    },
  };
}

function parseOptionalTimestamp(
  raw: string | null | undefined,
  fieldName: string,
): Date | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TIMESTAMP",
      message: `Format tanggal pada ${fieldName} tidak valid.`,
      details: [{ field: fieldName, issue: "Tanggal ISO 8601 tidak valid" }],
    });
  }
  return parsed;
}

async function nextSequenceCode(
  tx: Prisma.TransactionClient,
  kind: "POL" | "DOC",
  now: Date,
): Promise<string> {
  const year = now.getUTCFullYear();
  const prefix = `${kind}-${year}`;
  await tx.ticketSequence.upsert({
    where: { prefix },
    update: {},
    create: { prefix, lastNumber: 0 },
  });
  const updated = await tx.ticketSequence.update({
    where: { prefix },
    data: { lastNumber: { increment: 1 } },
  });
  return kind === "POL"
    ? formatPolicyCode(year, updated.lastNumber)
    : formatDocumentCode(year, updated.lastNumber);
}

async function resolveOrgUnit(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  requestedUnitId?: string,
) {
  const orgUnitId = requestedUnitId ?? ctx.defaultUnitId;
  if (!orgUnitId) {
    throw new AppError({
      statusCode: 422,
      code: "MISSING_ORG_UNIT",
      message: "Unit organisasi wajib ditentukan.",
    });
  }
  assertUnitScope(ctx, orgUnitId);
  const unit = await prisma.organizationalUnit.findUnique({
    where: { id: orgUnitId },
    select: { id: true, organizationId: true, code: true, name: true },
  });
  if (!unit) {
    throw new AppError({
      statusCode: 404,
      code: "ORG_UNIT_NOT_FOUND",
      message: "Unit organisasi tidak ditemukan.",
    });
  }
  return unit;
}

async function assertUserExistsAndActive(
  prisma: PrismaClient,
  userId: string,
  fieldName: string,
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, fullName: true, status: true },
  });
  if (!user || user.status !== "ACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_USER_REFERENCE",
      message: "Pengguna pemilik tidak ditemukan atau berstatus nonaktif.",
      details: [{ field: fieldName, issue: "Pengguna tidak aktif/tidak ada" }],
    });
  }
  return user;
}

async function assertOptionalLinkedRecords(
  prisma: PrismaClient,
  orgUnitId: string,
  relatedRiskId?: string | null,
  relatedChangeId?: string | null,
): Promise<void> {
  if (relatedRiskId) {
    const risk = await prisma.risk.findUnique({
      where: { id: relatedRiskId },
      select: { id: true, orgUnitId: true },
    });
    if (!risk || risk.orgUnitId !== orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RELATED_RISK",
        message: "Risiko terkait tidak ditemukan dalam unit organisasi kebijakan.",
        details: [{ field: "relatedRiskId", issue: "Tidak valid pada unit ini" }],
      });
    }
  }
  if (relatedChangeId) {
    const change = await prisma.changeRequest.findUnique({
      where: { id: relatedChangeId },
      select: { id: true, orgUnitId: true },
    });
    if (!change || change.orgUnitId !== orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RELATED_CHANGE",
        message:
          "Permintaan perubahan terkait tidak ditemukan dalam unit organisasi kebijakan.",
        details: [{ field: "relatedChangeId", issue: "Tidak valid pada unit ini" }],
      });
    }
  }
}

export async function listPolicies(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly page?: number;
    readonly pageSize?: number;
    readonly search?: string;
    readonly category?: string;
    readonly status?: PolicyStatus;
    readonly orgUnitId?: string;
    readonly onlyPublished?: boolean;
  },
) {
  requirePermission(ctx, "m6.policy.read");
  const now = new Date();
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const privileged = hasPrivilegedGovernanceOrAuditRead(ctx.roleCodes);
  const unitFilter = buildUnitFilter(ctx, query.orgUnitId);

  const where: Prisma.PolicyWhereInput = {
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(query.category ? { category: query.category.trim() } : {}),
    ...(query.search?.trim()
      ? {
          OR: [
            { policyCode: { contains: query.search.trim(), mode: "insensitive" } },
            { title: { contains: query.search.trim(), mode: "insensitive" } },
            { category: { contains: query.search.trim(), mode: "insensitive" } },
          ],
        }
      : {}),
  };

  if (!privileged || query.onlyPublished) {
    where.status = "ACTIVE";
    where.documents = {
      some: buildGeneralVisibilityDocumentWhere(ctx, now),
    };
  } else if (query.status) {
    where.status = query.status;
  }

  const [total, rows] = await Promise.all([
    prisma.policy.count({ where }),
    prisma.policy.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ updatedAt: "desc" }],
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true, email: true } },
        relatedRisk: { select: { id: true, riskCode: true, title: true } },
        relatedChange: { select: { id: true, changeNo: true, title: true } },
        currentPublishedVersion: {
          select: {
            id: true,
            versionNumber: true,
            status: true,
            effectiveAt: true,
            reviewDueAt: true,
            expiresAt: true,
            publishedAt: true,
            document: {
              select: { id: true, docCode: true, title: true, sensitivityLevel: true },
            },
          },
        },
        _count: { select: { documents: true } },
      },
    }),
  ]);

  const items = rows.map((row) => {
    const visiblePublished =
      row.currentPublishedVersion &&
      isVersionVisibleToGeneralUser({
        policyStatus: row.status,
        documentStatus: "ACTIVE",
        versionStatus: row.currentPublishedVersion.status,
        sensitivityLevel: row.currentPublishedVersion.document.sensitivityLevel,
        effectiveAt: row.currentPublishedVersion.effectiveAt,
        expiresAt: row.currentPublishedVersion.expiresAt,
        actorRoles: ctx.roleCodes,
        now,
      })
        ? {
            ...row.currentPublishedVersion,
            monitorBadge: computeVersionMonitorStatus({
              status: row.currentPublishedVersion.status,
              effectiveAt: row.currentPublishedVersion.effectiveAt,
              reviewDueAt: row.currentPublishedVersion.reviewDueAt,
              expiresAt: row.currentPublishedVersion.expiresAt,
              now,
            }),
          }
        : null;

    return {
      id: row.id,
      policyCode: row.policyCode,
      title: row.title,
      category: row.category,
      description: row.description,
      status: row.status,
      version: row.version,
      dataClassification: row.dataClassification,
      orgUnit: row.orgUnit,
      owner: row.owner,
      relatedRisk: row.relatedRisk,
      relatedChange: row.relatedChange,
      documentCount: row._count.documents,
      currentPublishedVersion: privileged
        ? row.currentPublishedVersion
          ? {
              ...row.currentPublishedVersion,
              monitorBadge: computeVersionMonitorStatus({
                status: row.currentPublishedVersion.status,
                effectiveAt: row.currentPublishedVersion.effectiveAt,
                reviewDueAt: row.currentPublishedVersion.reviewDueAt,
                expiresAt: row.currentPublishedVersion.expiresAt,
                now,
              }),
            }
          : null
        : visiblePublished,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });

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

export async function createPolicy(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId?: string;
    readonly title: string;
    readonly category: string;
    readonly description?: string | null;
    readonly ownerId?: string;
    readonly relatedRiskId?: string | null;
    readonly relatedChangeId?: string | null;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "policy",
    action: "create",
  });
  requirePermission(ctx, "m6.policy.create");

  const unit = await resolveOrgUnit(prisma, ctx, input.orgUnitId);
  const ownerId = input.ownerId ?? ctx.userId;
  await assertUserExistsAndActive(prisma, ownerId, "ownerId");
  await assertOptionalLinkedRecords(
    prisma,
    unit.id,
    input.relatedRiskId,
    input.relatedChangeId,
  );

  const now = new Date();
  const dataClassification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    const policyCode = await nextSequenceCode(tx, "POL", now);
    const created = await tx.policy.create({
      data: {
        organizationId: unit.organizationId,
        orgUnitId: unit.id,
        policyCode,
        title: input.title.trim(),
        category: input.category.trim(),
        description: input.description?.trim() || null,
        ownerId,
        relatedRiskId: input.relatedRiskId ?? null,
        relatedChangeId: input.relatedChangeId ?? null,
        status: "ACTIVE",
        dataClassification,
        createdById: ctx.userId,
        updatedById: ctx.userId,
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true, email: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "POLICY_CREATED",
      entityType: "policy",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId,
      metadata: {
        policyCode: created.policyCode,
        category: created.category,
        title: created.title,
      },
      dataClassification: created.dataClassification,
    });

    return created;
  });
}

export async function getPolicyById(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  policyId: string,
) {
  requirePermission(ctx, "m6.policy.read");
  const now = new Date();
  const privileged = hasPrivilegedGovernanceOrAuditRead(ctx.roleCodes);

  const policy = await prisma.policy.findUnique({
    where: { id: policyId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      owner: { select: { id: true, fullName: true, email: true } },
      relatedRisk: { select: { id: true, riskCode: true, title: true } },
      relatedChange: { select: { id: true, changeNo: true, title: true } },
      currentPublishedVersion: {
        select: {
          id: true,
          versionNumber: true,
          status: true,
          effectiveAt: true,
          reviewDueAt: true,
          expiresAt: true,
          publishedAt: true,
          documentId: true,
        },
      },
      documents: {
        where: { deletedAt: null },
        orderBy: [{ updatedAt: "desc" }],
        include: {
          owner: { select: { id: true, fullName: true } },
          versions: {
            orderBy: [{ createdAt: "desc" }],
            include: {
              evidenceRecord: {
                include: {
                  versions: {
                    orderBy: { versionNo: "desc" },
                    take: 1,
                    select: {
                      originalFileName: true,
                      mimeType: true,
                      sizeBytes: true,
                      sha256Checksum: true,
                    },
                  },
                },
              },
              createdBy: { select: { id: true, fullName: true } },
              reviewedBy: { select: { id: true, fullName: true } },
            },
          },
        },
      },
    },
  });

  if (!policy) {
    throw new AppError({
      statusCode: 404,
      code: "POLICY_NOT_FOUND",
      message: "Kebijakan tidak ditemukan.",
    });
  }

  assertUnitScope(ctx, policy.orgUnitId);

  const mappedDocs = policy.documents
    .map((doc) => {
      const visibleVersions = doc.versions
        .filter((v) =>
          isVersionVisibleToGeneralUser({
            policyStatus: policy.status,
            documentStatus: doc.status,
            versionStatus: v.status,
            sensitivityLevel: doc.sensitivityLevel,
            effectiveAt: v.effectiveAt,
            expiresAt: v.expiresAt,
            actorRoles: ctx.roleCodes,
            now,
          }),
        )
        .map((v) => ({
          id: v.id,
          versionNumber: v.versionNumber,
          status: v.status,
          monitorBadge: computeVersionMonitorStatus({
            status: v.status,
            effectiveAt: v.effectiveAt,
            reviewDueAt: v.reviewDueAt,
            expiresAt: v.expiresAt,
            now,
          }),
          contentChecksumSnapshot: v.contentChecksumSnapshot,
          changeSummary: v.changeSummary,
          reviewNotes: privileged ? v.reviewNotes : null,
          effectiveAt: v.effectiveAt,
          reviewDueAt: v.reviewDueAt,
          expiresAt: v.expiresAt,
          publishedAt: v.publishedAt,
          retiredAt: v.retiredAt,
          createdAt: v.createdAt,
          createdBy: v.createdBy,
          reviewedBy: privileged ? v.reviewedBy : null,
          reviewedAt: privileged ? v.reviewedAt : null,
          file: v.evidenceRecord.versions[0] ?? null,
        }));

      if (!privileged && visibleVersions.length === 0) {
        return null;
      }

      return {
        id: doc.id,
        docCode: doc.docCode,
        title: doc.title,
        docType: doc.docType,
        description: doc.description,
        sensitivityLevel: doc.sensitivityLevel,
        status: doc.status,
        version: doc.version,
        owner: doc.owner,
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
        versions: visibleVersions,
      };
    })
    .filter((d): d is NonNullable<typeof d> => d !== null);

  if (!privileged && (policy.status !== "ACTIVE" || mappedDocs.length === 0)) {
    throw new AppError({
      statusCode: 403,
      code: "DOCUMENT_ACCESS_DENIED",
      message:
        "Kebijakan ini belum memiliki dokumen PUBLISHED yang aktif berlaku untuk peran Anda.",
    });
  }

  return {
    id: policy.id,
    policyCode: policy.policyCode,
    title: policy.title,
    category: policy.category,
    description: policy.description,
    status: policy.status,
    version: policy.version,
    dataClassification: policy.dataClassification,
    orgUnit: policy.orgUnit,
    owner: policy.owner,
    relatedRisk: policy.relatedRisk,
    relatedChange: policy.relatedChange,
    currentPublishedVersion: policy.currentPublishedVersion,
    documents: mappedDocs,
    createdAt: policy.createdAt,
    updatedAt: policy.updatedAt,
  };
}

export async function updatePolicyMetadata(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  policyId: string,
  input: {
    readonly version: number;
    readonly title?: string;
    readonly category?: string;
    readonly description?: string | null;
    readonly ownerId?: string;
    readonly relatedRiskId?: string | null;
    readonly relatedChangeId?: string | null;
  },
  correlationId: string,
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "policy",
    action: "update",
  });
  requirePermission(ctx, "m6.policy.update");

  const existing = await prisma.policy.findUnique({
    where: { id: policyId },
  });
  if (!existing) {
    throw new AppError({
      statusCode: 404,
      code: "POLICY_NOT_FOUND",
      message: "Kebijakan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "kebijakan");
  if (existing.status === "RETIRED") {
    throw new AppError({
      statusCode: 422,
      code: "POLICY_RETIRED",
      message: "Kebijakan yang sudah diarsipkan (RETIRED) tidak dapat diperbarui.",
    });
  }

  if (input.ownerId) {
    await assertUserExistsAndActive(prisma, input.ownerId, "ownerId");
  }
  await assertOptionalLinkedRecords(
    prisma,
    existing.orgUnitId,
    input.relatedRiskId,
    input.relatedChangeId,
  );

  return prisma.$transaction(async (tx) => {
    const updated = await tx.policy.update({
      where: { id: policyId },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.category !== undefined
          ? { category: input.category.trim() }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
        ...(input.relatedRiskId !== undefined
          ? { relatedRiskId: input.relatedRiskId }
          : {}),
        ...(input.relatedChangeId !== undefined
          ? { relatedChangeId: input.relatedChangeId }
          : {}),
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true, email: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "POLICY_METADATA_UPDATED",
      entityType: "policy",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId,
      metadata: {
        policyCode: updated.policyCode,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function archivePolicy(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  policyId: string,
  reason: string,
  correlationId: string,
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "policy",
    action: "delete",
  });
  requirePermission(ctx, "m6.documents.archive");

  const existing = await prisma.policy.findUnique({
    where: { id: policyId },
    include: { documents: { select: { id: true } } },
  });
  if (!existing) {
    throw new AppError({
      statusCode: 404,
      code: "POLICY_NOT_FOUND",
      message: "Kebijakan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);

  if (existing.status === "RETIRED") {
    throw new AppError({
      statusCode: 422,
      code: "POLICY_ALREADY_RETIRED",
      message: "Kebijakan sudah berstatus RETIRED.",
    });
  }

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const docIds = existing.documents.map((d) => d.id);
    if (docIds.length > 0) {
      await tx.documentVersion.updateMany({
        where: {
          documentId: { in: docIds },
          status: { not: "RETIRED" },
        },
        data: { status: "RETIRED", retiredAt: now },
      });
      await tx.document.updateMany({
        where: { id: { in: docIds } },
        data: { status: "RETIRED", updatedById: ctx.userId },
      });
    }

    const updated = await tx.policy.update({
      where: { id: policyId },
      data: {
        status: "RETIRED",
        currentPublishedVersionId: null,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "POLICY_RETIRED",
      entityType: "policy",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId,
      metadata: {
        policyCode: updated.policyCode,
        reason: reason.trim(),
        retiredDocuments: docIds.length,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function createDocumentWithInitialVersion(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly policyId: string;
    readonly title: string;
    readonly docType: DocumentType;
    readonly description?: string | null;
    readonly sensitivityLevel?: SensitivityLevel;
    readonly ownerId?: string;
    readonly versionNumber?: string;
    readonly changeSummary: string;
    readonly effectiveAt?: string | null;
    readonly reviewDueAt?: string | null;
    readonly expiresAt?: string | null;
    readonly fileName: string;
    readonly mimeType: string;
    readonly buffer: Buffer;
    readonly ipAddress?: string | null;
    readonly dataClassification?: DataClassification;
  },
  correlationId: string,
  storage: StorageAdapter = createStorageAdapter(),
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "document",
    action: "create",
  });
  requirePermission(ctx, "m6.documents.create");

  const policy = await prisma.policy.findUnique({
    where: { id: input.policyId },
  });
  if (!policy) {
    throw new AppError({
      statusCode: 404,
      code: "POLICY_NOT_FOUND",
      message: "Kebijakan induk tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, policy.orgUnitId);
  if (policy.status !== "ACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "POLICY_RETIRED",
      message: "Tidak dapat menambahkan dokumen ke kebijakan yang berstatus RETIRED.",
    });
  }

  const versionNumber = (input.versionNumber ?? "1.0").trim();
  parseVersionNumber(versionNumber);
  const ownerId = input.ownerId ?? ctx.userId;
  await assertUserExistsAndActive(prisma, ownerId, "ownerId");

  const effectiveAt = parseOptionalTimestamp(input.effectiveAt, "effectiveAt");
  const reviewDueAt = parseOptionalTimestamp(input.reviewDueAt, "reviewDueAt");
  const expiresAt = parseOptionalTimestamp(input.expiresAt, "expiresAt");
  assertValidLifecycleDates({ effectiveAt, reviewDueAt, expiresAt });

  const sensitivityLevel = input.sensitivityLevel ?? "PUBLIC_INTERNAL";
  const dataClassification =
    input.dataClassification ?? policy.dataClassification;
  const docVersionId = crypto.randomUUID();

  const uploaded = await uploadEvidence(
    prisma,
    ctx,
    {
      title: `${input.title.trim()} v${versionNumber}`,
      evidenceType: "POLICY_DOCUMENT",
      entityType: "document_version",
      entityId: docVersionId,
      orgUnitId: policy.orgUnitId,
      sensitivityLevel,
      fileName: input.fileName,
      mimeType: input.mimeType,
      buffer: input.buffer,
      ipAddress: input.ipAddress ?? null,
      dataClassification,
      correlationId,
    },
    storage,
  );

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const docCode = await nextSequenceCode(tx, "DOC", now);
    const createdDoc = await tx.document.create({
      data: {
        organizationId: policy.organizationId,
        orgUnitId: policy.orgUnitId,
        policyId: policy.id,
        docCode,
        title: input.title.trim(),
        docType: input.docType,
        description: input.description?.trim() || null,
        sensitivityLevel,
        ownerId,
        status: "ACTIVE",
        dataClassification,
        createdById: ctx.userId,
        updatedById: ctx.userId,
      },
    });

    const createdVersion = await tx.documentVersion.create({
      data: {
        id: docVersionId,
        documentId: createdDoc.id,
        versionNumber,
        evidenceRecordId: uploaded.record.id,
        contentChecksumSnapshot: uploaded.version.sha256Checksum,
        changeSummary: input.changeSummary.trim(),
        status: "DRAFT",
        effectiveAt,
        reviewDueAt,
        expiresAt,
        createdById: ctx.userId,
        dataClassification,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "DOCUMENT_CREATED",
      entityType: "document",
      entityId: createdDoc.id,
      orgUnitId: createdDoc.orgUnitId,
      correlationId,
      metadata: {
        docCode: createdDoc.docCode,
        policyCode: policy.policyCode,
        docType: createdDoc.docType,
        sensitivityLevel: createdDoc.sensitivityLevel,
      },
      dataClassification,
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "POLICY_VERSION_CREATED",
      entityType: "document_version",
      entityId: createdVersion.id,
      orgUnitId: createdDoc.orgUnitId,
      correlationId,
      metadata: {
        docCode: createdDoc.docCode,
        versionNumber: createdVersion.versionNumber,
        checksum: createdVersion.contentChecksumSnapshot,
        evidenceCode: uploaded.record.evidenceCode,
      },
      dataClassification,
    });

    return {
      document: createdDoc,
      version: createdVersion,
      evidenceRecord: uploaded.record,
      evidenceVersion: uploaded.version,
    };
  });
}

export async function uploadNewDocumentVersion(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  documentId: string,
  input: {
    readonly versionNumber: string;
    readonly changeSummary: string;
    readonly effectiveAt?: string | null;
    readonly reviewDueAt?: string | null;
    readonly expiresAt?: string | null;
    readonly fileName: string;
    readonly mimeType: string;
    readonly buffer: Buffer;
    readonly ipAddress?: string | null;
  },
  correlationId: string,
  storage: StorageAdapter = createStorageAdapter(),
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "document_version",
    action: "create",
  });
  requirePermission(ctx, "m6.documents.update");

  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    include: {
      policy: { select: { id: true, policyCode: true, status: true } },
      versions: {
        orderBy: [{ createdAt: "desc" }],
        select: { id: true, versionNumber: true },
      },
    },
  });

  if (!doc || doc.deletedAt) {
    throw new AppError({
      statusCode: 404,
      code: "DOCUMENT_NOT_FOUND",
      message: "Dokumen tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, doc.orgUnitId);
  if (doc.status !== "ACTIVE" || doc.policy.status !== "ACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_RETIRED",
      message:
        "Tidak dapat mengunggah versi baru pada dokumen atau kebijakan yang sudah diarsipkan (RETIRED).",
    });
  }

  const versionNumber = input.versionNumber.trim();
  assertNewVersionStrictlyIncreases(
    versionNumber,
    doc.versions.map((v) => v.versionNumber),
  );

  const effectiveAt = parseOptionalTimestamp(input.effectiveAt, "effectiveAt");
  const reviewDueAt = parseOptionalTimestamp(input.reviewDueAt, "reviewDueAt");
  const expiresAt = parseOptionalTimestamp(input.expiresAt, "expiresAt");
  assertValidLifecycleDates({ effectiveAt, reviewDueAt, expiresAt });

  const docVersionId = crypto.randomUUID();
  const uploaded = await uploadEvidence(
    prisma,
    ctx,
    {
      title: `${doc.title} v${versionNumber}`,
      evidenceType: "POLICY_DOCUMENT",
      entityType: "document_version",
      entityId: docVersionId,
      orgUnitId: doc.orgUnitId,
      sensitivityLevel: doc.sensitivityLevel,
      fileName: input.fileName,
      mimeType: input.mimeType,
      buffer: input.buffer,
      ipAddress: input.ipAddress ?? null,
      dataClassification: doc.dataClassification,
      correlationId,
    },
    storage,
  );

  const previousVersionId = doc.versions[0]?.id ?? null;

  return prisma.$transaction(async (tx) => {
    const createdVersion = await tx.documentVersion.create({
      data: {
        id: docVersionId,
        documentId: doc.id,
        versionNumber,
        previousVersionId,
        evidenceRecordId: uploaded.record.id,
        contentChecksumSnapshot: uploaded.version.sha256Checksum,
        changeSummary: input.changeSummary.trim(),
        status: "DRAFT",
        effectiveAt,
        reviewDueAt,
        expiresAt,
        createdById: ctx.userId,
        dataClassification: doc.dataClassification,
      },
    });

    await tx.document.update({
      where: { id: doc.id },
      data: { updatedById: ctx.userId, version: { increment: 1 } },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "POLICY_VERSION_CREATED",
      entityType: "document_version",
      entityId: createdVersion.id,
      orgUnitId: doc.orgUnitId,
      correlationId,
      metadata: {
        docCode: doc.docCode,
        policyCode: doc.policy.policyCode,
        versionNumber: createdVersion.versionNumber,
        previousVersionId,
        checksum: createdVersion.contentChecksumSnapshot,
        evidenceCode: uploaded.record.evidenceCode,
      },
      dataClassification: doc.dataClassification,
    });

    return {
      documentId: doc.id,
      version: createdVersion,
      evidenceRecord: uploaded.record,
      evidenceVersion: uploaded.version,
    };
  });
}

export async function listDocuments(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  query: {
    readonly page?: number;
    readonly pageSize?: number;
    readonly search?: string;
    readonly policyId?: string;
    readonly docType?: DocumentType;
    readonly sensitivityLevel?: SensitivityLevel;
    readonly versionStatus?: PolicyVersionStatus;
    readonly reviewDueOnly?: boolean;
    readonly orgUnitId?: string;
  },
) {
  requirePermission(ctx, "m6.documents.read");
  const now = new Date();
  const page = Math.max(1, query.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, query.pageSize ?? 20));
  const privileged = hasPrivilegedGovernanceOrAuditRead(ctx.roleCodes);
  const unitFilter = buildUnitFilter(ctx, query.orgUnitId);

  let where: Prisma.DocumentWhereInput = {
    deletedAt: null,
    ...(unitFilter ? { orgUnitId: unitFilter } : {}),
    ...(query.policyId ? { policyId: query.policyId } : {}),
    ...(query.docType ? { docType: query.docType } : {}),
    ...(query.search?.trim()
      ? {
          OR: [
            { docCode: { contains: query.search.trim(), mode: "insensitive" } },
            { title: { contains: query.search.trim(), mode: "insensitive" } },
            {
              policy: {
                OR: [
                  {
                    policyCode: {
                      contains: query.search.trim(),
                      mode: "insensitive",
                    },
                  },
                  {
                    title: {
                      contains: query.search.trim(),
                      mode: "insensitive",
                    },
                  },
                ],
              },
            },
          ],
        }
      : {}),
  };

  if (!privileged) {
    where = {
      ...where,
      ...buildGeneralVisibilityDocumentWhere(ctx, now),
    };
  } else {
    if (query.sensitivityLevel) {
      where.sensitivityLevel = query.sensitivityLevel;
    }
    if (query.versionStatus) {
      where.versions = { some: { status: query.versionStatus } };
    }
    if (query.reviewDueOnly) {
      where.versions = {
        some: {
          status: "PUBLISHED",
          OR: [
            { reviewDueAt: { lte: now } },
            { expiresAt: { lte: now } },
          ],
        },
      };
    }
  }

  const [total, rows] = await Promise.all([
    prisma.document.count({ where }),
    prisma.document.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ updatedAt: "desc" }],
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true } },
        policy: {
          select: { id: true, policyCode: true, title: true, status: true },
        },
        versions: {
          orderBy: [{ createdAt: "desc" }],
          include: {
            evidenceRecord: {
              include: {
                versions: {
                  orderBy: { versionNo: "desc" },
                  take: 1,
                  select: {
                    originalFileName: true,
                    mimeType: true,
                    sizeBytes: true,
                    sha256Checksum: true,
                  },
                },
              },
            },
          },
        },
      },
    }),
  ]);

  const items = rows.map((doc) => {
    const visibleVersions = doc.versions.filter((v) =>
      isVersionVisibleToGeneralUser({
        policyStatus: doc.policy.status,
        documentStatus: doc.status,
        versionStatus: v.status,
        sensitivityLevel: doc.sensitivityLevel,
        effectiveAt: v.effectiveAt,
        expiresAt: v.expiresAt,
        actorRoles: ctx.roleCodes,
        now,
      }),
    );

    const publishedVersion =
      visibleVersions.find((v) => v.status === "PUBLISHED") ?? null;
    const latestVersion = visibleVersions[0] ?? null;
    const headlineVersion = privileged ? latestVersion : publishedVersion;

    return {
      id: doc.id,
      docCode: doc.docCode,
      title: doc.title,
      docType: doc.docType,
      description: doc.description,
      sensitivityLevel: doc.sensitivityLevel,
      status: doc.status,
      version: doc.version,
      orgUnit: doc.orgUnit,
      owner: doc.owner,
      policy: doc.policy,
      versionCount: privileged ? doc.versions.length : visibleVersions.length,
      publishedVersion: publishedVersion
        ? {
            id: publishedVersion.id,
            versionNumber: publishedVersion.versionNumber,
            status: publishedVersion.status,
            monitorBadge: computeVersionMonitorStatus({
              status: publishedVersion.status,
              effectiveAt: publishedVersion.effectiveAt,
              reviewDueAt: publishedVersion.reviewDueAt,
              expiresAt: publishedVersion.expiresAt,
              now,
            }),
            effectiveAt: publishedVersion.effectiveAt,
            reviewDueAt: publishedVersion.reviewDueAt,
            expiresAt: publishedVersion.expiresAt,
            publishedAt: publishedVersion.publishedAt,
            file: publishedVersion.evidenceRecord.versions[0] ?? null,
          }
        : null,
      latestVersion: headlineVersion
        ? {
            id: headlineVersion.id,
            versionNumber: headlineVersion.versionNumber,
            status: headlineVersion.status,
            monitorBadge: computeVersionMonitorStatus({
              status: headlineVersion.status,
              effectiveAt: headlineVersion.effectiveAt,
              reviewDueAt: headlineVersion.reviewDueAt,
              expiresAt: headlineVersion.expiresAt,
              now,
            }),
            createdAt: headlineVersion.createdAt,
          }
        : null,
      updatedAt: doc.updatedAt,
    };
  });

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

export async function getDocumentDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  documentId: string,
) {
  requirePermission(ctx, "m6.documents.read");
  const now = new Date();
  const privileged = hasPrivilegedGovernanceOrAuditRead(ctx.roleCodes);

  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      owner: { select: { id: true, fullName: true, email: true } },
      policy: {
        select: {
          id: true,
          policyCode: true,
          title: true,
          category: true,
          status: true,
        },
      },
      versions: {
        orderBy: [{ createdAt: "desc" }],
        include: {
          createdBy: { select: { id: true, fullName: true } },
          reviewedBy: { select: { id: true, fullName: true } },
          evidenceRecord: {
            include: {
              versions: {
                orderBy: { versionNo: "desc" },
                take: 1,
                select: {
                  originalFileName: true,
                  mimeType: true,
                  sizeBytes: true,
                  sha256Checksum: true,
                },
              },
            },
          },
          approvals: {
            orderBy: [{ decidedAt: "desc" }],
            include: {
              approver: { select: { id: true, fullName: true } },
            },
          },
        },
      },
    },
  });

  if (!doc || doc.deletedAt) {
    throw new AppError({
      statusCode: 404,
      code: "DOCUMENT_NOT_FOUND",
      message: "Dokumen tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, doc.orgUnitId);

  const visibleVersions = doc.versions
    .filter((v) =>
      isVersionVisibleToGeneralUser({
        policyStatus: doc.policy.status,
        documentStatus: doc.status,
        versionStatus: v.status,
        sensitivityLevel: doc.sensitivityLevel,
        effectiveAt: v.effectiveAt,
        expiresAt: v.expiresAt,
        actorRoles: ctx.roleCodes,
        now,
      }),
    )
    .map((v) => ({
      id: v.id,
      versionNumber: v.versionNumber,
      previousVersionId: v.previousVersionId,
      supersededByVersionId: v.supersededByVersionId,
      evidenceRecordId: v.evidenceRecordId,
      contentChecksumSnapshot: v.contentChecksumSnapshot,
      changeSummary: v.changeSummary,
      reviewNotes: privileged ? v.reviewNotes : null,
      status: v.status,
      monitorBadge: computeVersionMonitorStatus({
        status: v.status,
        effectiveAt: v.effectiveAt,
        reviewDueAt: v.reviewDueAt,
        expiresAt: v.expiresAt,
        now,
      }),
      effectiveAt: v.effectiveAt,
      reviewDueAt: v.reviewDueAt,
      expiresAt: v.expiresAt,
      publishedAt: v.publishedAt,
      retiredAt: v.retiredAt,
      version: v.version,
      createdBy: v.createdBy,
      reviewedBy: privileged ? v.reviewedBy : null,
      reviewedAt: privileged ? v.reviewedAt : null,
      createdAt: v.createdAt,
      file: v.evidenceRecord.versions[0] ?? null,
      approvals: privileged
        ? v.approvals
        : v.approvals.filter((a) => a.entryKind === "APPROVAL"),
    }));

  if (!privileged && visibleVersions.length === 0) {
    throw new AppError({
      statusCode: 403,
      code: "DOCUMENT_ACCESS_DENIED",
      message:
        "Dokumen ini belum memiliki versi PUBLISHED yang aktif dan diizinkan untuk peran Anda.",
    });
  }

  return {
    id: doc.id,
    docCode: doc.docCode,
    title: doc.title,
    docType: doc.docType,
    description: doc.description,
    sensitivityLevel: doc.sensitivityLevel,
    status: doc.status,
    version: doc.version,
    dataClassification: doc.dataClassification,
    orgUnit: doc.orgUnit,
    owner: doc.owner,
    policy: doc.policy,
    versions: visibleVersions,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function updateDraftDocumentMetadata(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  documentId: string,
  input: {
    readonly version: number;
    readonly title?: string;
    readonly docType?: DocumentType;
    readonly description?: string | null;
    readonly sensitivityLevel?: SensitivityLevel;
    readonly ownerId?: string;
    readonly draftVersionId?: string;
    readonly changeSummary?: string;
    readonly effectiveAt?: string | null;
    readonly reviewDueAt?: string | null;
    readonly expiresAt?: string | null;
  },
  correlationId: string,
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "document",
    action: "update",
  });
  requirePermission(ctx, "m6.documents.update");

  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    include: { versions: true },
  });
  if (!doc || doc.deletedAt) {
    throw new AppError({
      statusCode: 404,
      code: "DOCUMENT_NOT_FOUND",
      message: "Dokumen tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, doc.orgUnitId);
  assertOptimisticVersion(doc.version, input.version, "dokumen");
  if (doc.status === "RETIRED") {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_RETIRED",
      message: "Dokumen yang sudah diarsipkan tidak dapat diperbarui.",
    });
  }
  if (input.ownerId) {
    await assertUserExistsAndActive(prisma, input.ownerId, "ownerId");
  }

  let targetDraftVersion = input.draftVersionId
    ? doc.versions.find((v) => v.id === input.draftVersionId)
    : undefined;
  if (input.draftVersionId && !targetDraftVersion) {
    throw new AppError({
      statusCode: 404,
      code: "DOCUMENT_VERSION_NOT_FOUND",
      message: "Versi dokumen tidak ditemukan pada dokumen ini.",
    });
  }

  const wantsVersionFieldUpdate =
    input.changeSummary !== undefined ||
    input.effectiveAt !== undefined ||
    input.reviewDueAt !== undefined ||
    input.expiresAt !== undefined;

  if (wantsVersionFieldUpdate) {
    if (!targetDraftVersion) {
      throw new AppError({
        statusCode: 422,
        code: "DRAFT_VERSION_ID_REQUIRED",
        message: "Identitas versi draf wajib disertakan untuk mengubah metadata versi.",
      });
    }
    assertDraftEditableStatus(targetDraftVersion.status);
  }

  const nextEffectiveAt =
    input.effectiveAt !== undefined
      ? parseOptionalTimestamp(input.effectiveAt, "effectiveAt")
      : (targetDraftVersion?.effectiveAt ?? null);
  const nextReviewDueAt =
    input.reviewDueAt !== undefined
      ? parseOptionalTimestamp(input.reviewDueAt, "reviewDueAt")
      : (targetDraftVersion?.reviewDueAt ?? null);
  const nextExpiresAt =
    input.expiresAt !== undefined
      ? parseOptionalTimestamp(input.expiresAt, "expiresAt")
      : (targetDraftVersion?.expiresAt ?? null);

  if (wantsVersionFieldUpdate) {
    assertValidLifecycleDates({
      effectiveAt: nextEffectiveAt,
      reviewDueAt: nextReviewDueAt,
      expiresAt: nextExpiresAt,
    });
  }

  return prisma.$transaction(async (tx) => {
    const updatedDoc = await tx.document.update({
      where: { id: doc.id },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.docType !== undefined ? { docType: input.docType } : {}),
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(input.sensitivityLevel !== undefined
          ? { sensitivityLevel: input.sensitivityLevel }
          : {}),
        ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    if (input.sensitivityLevel !== undefined) {
      const evidenceIds = doc.versions.map((v) => v.evidenceRecordId);
      if (evidenceIds.length > 0) {
        await tx.evidenceRecord.updateMany({
          where: { id: { in: evidenceIds } },
          data: { sensitivityLevel: input.sensitivityLevel },
        });
      }
    }

    if (targetDraftVersion && wantsVersionFieldUpdate) {
      targetDraftVersion = await tx.documentVersion.update({
        where: { id: targetDraftVersion.id },
        data: {
          ...(input.changeSummary !== undefined
            ? { changeSummary: input.changeSummary.trim() }
            : {}),
          effectiveAt: nextEffectiveAt,
          reviewDueAt: nextReviewDueAt,
          expiresAt: nextExpiresAt,
          version: { increment: 1 },
        },
      });
    }

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "DOCUMENT_METADATA_UPDATED",
      entityType: "document",
      entityId: updatedDoc.id,
      orgUnitId: updatedDoc.orgUnitId,
      correlationId,
      metadata: {
        docCode: updatedDoc.docCode,
        version: updatedDoc.version,
        sensitivityLevel: updatedDoc.sensitivityLevel,
      },
      dataClassification: updatedDoc.dataClassification,
    });

    return { document: updatedDoc, updatedDraftVersion: targetDraftVersion ?? null };
  });
}

async function loadVersionWithParent(
  prisma: PrismaClient,
  versionId: string,
) {
  const version = await prisma.documentVersion.findUnique({
    where: { id: versionId },
    include: {
      document: {
        include: {
          policy: true,
        },
      },
      evidenceRecord: {
        include: {
          versions: {
            orderBy: { versionNo: "desc" },
            take: 1,
          },
        },
      },
    },
  });

  if (!version || version.document.deletedAt) {
    throw new AppError({
      statusCode: 404,
      code: "DOCUMENT_VERSION_NOT_FOUND",
      message: "Versi dokumen tidak ditemukan.",
    });
  }
  return version;
}

export async function submitVersionForReview(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  versionId: string,
  notes: string | undefined,
  correlationId: string,
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "document_version",
    action: "update",
  });
  requirePermission(ctx, "m6.documents.update");

  const version = await loadVersionWithParent(prisma, versionId);
  assertUnitScope(ctx, version.document.orgUnitId);
  if (
    version.document.status !== "ACTIVE" ||
    version.document.policy.status !== "ACTIVE"
  ) {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_RETIRED",
      message: "Dokumen atau kebijakan sudah RETIRED.",
    });
  }
  assertValidVersionTransition(version.status, "IN_REVIEW");

  return prisma.$transaction(async (tx) => {
    const updated = await tx.documentVersion.update({
      where: { id: versionId },
      data: {
        status: "IN_REVIEW",
        ...(notes?.trim() ? { reviewNotes: notes.trim() } : {}),
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "DOCUMENT_VERSION_SUBMITTED",
      entityType: "document_version",
      entityId: updated.id,
      orgUnitId: version.document.orgUnitId,
      correlationId,
      metadata: {
        docCode: version.document.docCode,
        versionNumber: updated.versionNumber,
        fromStatus: version.status,
        toStatus: updated.status,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function recordVersionReview(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  versionId: string,
  input: {
    readonly outcome: "REVIEW_PASSED" | "REVISION_REQUIRED";
    readonly comment: string;
  },
  correlationId: string,
) {
  requirePermission(ctx, "m6.documents.review");
  const version = await loadVersionWithParent(prisma, versionId);
  assertUnitScope(ctx, version.document.orgUnitId);
  assertPolicyReviewAuthority({
    actorRoles: ctx.roleCodes,
    comment: input.comment,
  });

  if (version.status !== "IN_REVIEW") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_VERSION_STATE_FOR_REVIEW",
      message: `Peninjauan teknis hanya dapat dicatat ketika versi berstatus IN_REVIEW (status saat ini: ${version.status}).`,
    });
  }

  const nextStatus: PolicyVersionStatus =
    input.outcome === "REVISION_REQUIRED" ? "REVISION_REQUIRED" : "IN_REVIEW";

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const reviewEntry = await tx.documentApproval.create({
      data: {
        documentVersionId: version.id,
        approverId: ctx.userId,
        entryKind: "REVIEW",
        decision: input.outcome,
        versionNumberSnapshot: version.versionNumber,
        contentChecksumSnapshot: version.contentChecksumSnapshot,
        comment: input.comment.trim(),
        decidedAt: now,
      },
    });

    const updated = await tx.documentVersion.update({
      where: { id: version.id },
      data: {
        status: nextStatus,
        reviewedById: ctx.userId,
        reviewedAt: now,
        reviewNotes: input.comment.trim(),
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action:
        input.outcome === "REVISION_REQUIRED"
          ? "DOCUMENT_REVISION_REQUESTED"
          : "DOCUMENT_VERSION_REVIEWED",
      entityType: "document_version",
      entityId: updated.id,
      orgUnitId: version.document.orgUnitId,
      correlationId,
      metadata: {
        docCode: version.document.docCode,
        versionNumber: updated.versionNumber,
        outcome: input.outcome,
        reviewEntryId: reviewEntry.id,
      },
      dataClassification: updated.dataClassification,
    });

    return { version: updated, reviewEntry };
  });
}

export async function decideVersionApproval(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  versionId: string,
  input: {
    readonly decision: "APPROVED" | "REJECTED";
    readonly comment: string;
  },
  correlationId: string,
) {
  requirePermission(ctx, "m6.policy.approve");
  const version = await loadVersionWithParent(prisma, versionId);
  assertUnitScope(ctx, version.document.orgUnitId);

  if (
    version.document.status !== "ACTIVE" ||
    version.document.policy.status !== "ACTIVE"
  ) {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_RETIRED",
      message: "Dokumen atau kebijakan berstatus RETIRED.",
    });
  }

  assertValidVersionTransition(version.status, input.decision);
  const actualChecksum =
    version.evidenceRecord.versions[0]?.sha256Checksum ?? "";

  assertPolicyApprovalAuthority({
    actorRoles: ctx.roleCodes,
    comment: input.comment,
    expectedChecksum: version.contentChecksumSnapshot,
    actualChecksum,
  });

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const approvalEntry = await tx.documentApproval.create({
      data: {
        documentVersionId: version.id,
        approverId: ctx.userId,
        entryKind: "APPROVAL",
        decision: input.decision,
        versionNumberSnapshot: version.versionNumber,
        contentChecksumSnapshot: version.contentChecksumSnapshot,
        comment: input.comment.trim(),
        decidedAt: now,
      },
    });

    const updated = await tx.documentVersion.update({
      where: { id: version.id },
      data: {
        status: input.decision,
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action:
        input.decision === "APPROVED" ? "POLICY_APPROVED" : "POLICY_REJECTED",
      entityType: "document_version",
      entityId: updated.id,
      orgUnitId: version.document.orgUnitId,
      correlationId,
      metadata: {
        policyCode: version.document.policy.policyCode,
        docCode: version.document.docCode,
        versionNumber: updated.versionNumber,
        checksumSnapshot: updated.contentChecksumSnapshot,
        approvalId: approvalEntry.id,
        decision: input.decision,
      },
      dataClassification: updated.dataClassification,
    });

    return { version: updated, approvalEntry };
  });
}

export async function publishDocumentVersion(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  versionId: string,
  input: {
    readonly effectiveAt?: string | null;
    readonly reviewDueAt?: string | null;
    readonly expiresAt?: string | null;
  },
  correlationId: string,
) {
  requirePermission(ctx, "m6.documents.publish");
  const version = await loadVersionWithParent(prisma, versionId);
  assertUnitScope(ctx, version.document.orgUnitId);

  if (
    version.document.status !== "ACTIVE" ||
    version.document.policy.status !== "ACTIVE"
  ) {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_RETIRED",
      message: "Dokumen atau kebijakan yang sudah RETIRED tidak dapat dipublikasikan.",
    });
  }

  const now = new Date();
  const effectiveAt =
    input.effectiveAt !== undefined
      ? parseOptionalTimestamp(input.effectiveAt, "effectiveAt") ?? now
      : (version.effectiveAt ?? now);
  const reviewDueAt =
    input.reviewDueAt !== undefined
      ? parseOptionalTimestamp(input.reviewDueAt, "reviewDueAt")
      : version.reviewDueAt;
  const expiresAt =
    input.expiresAt !== undefined
      ? parseOptionalTimestamp(input.expiresAt, "expiresAt")
      : version.expiresAt;

  const actualChecksum =
    version.evidenceRecord.versions[0]?.sha256Checksum ?? "";

  assertPolicyPublicationAuthority({
    actorRoles: ctx.roleCodes,
    status: version.status,
    effectiveAt,
    expiresAt,
    expectedChecksum: version.contentChecksumSnapshot,
    actualChecksum,
    now,
  });
  assertValidLifecycleDates({ effectiveAt, reviewDueAt, expiresAt });

  return prisma.$transaction(async (tx) => {
    const priorPublished = await tx.documentVersion.findMany({
      where: {
        documentId: version.documentId,
        status: "PUBLISHED",
        id: { not: version.id },
      },
      select: { id: true, versionNumber: true },
    });

    if (priorPublished.length > 0) {
      await tx.documentVersion.updateMany({
        where: {
          id: { in: priorPublished.map((p) => p.id) },
        },
        data: {
          status: "SUPERSEDED",
          supersededByVersionId: version.id,
          retiredAt: now,
        },
      });
    }

    const published = await tx.documentVersion.update({
      where: { id: version.id },
      data: {
        status: "PUBLISHED",
        effectiveAt,
        reviewDueAt,
        expiresAt,
        publishedAt: now,
        version: { increment: 1 },
      },
    });

    await tx.policy.update({
      where: { id: version.document.policyId },
      data: {
        currentPublishedVersionId: published.id,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "POLICY_PUBLISHED",
      entityType: "document_version",
      entityId: published.id,
      orgUnitId: version.document.orgUnitId,
      correlationId,
      metadata: {
        policyCode: version.document.policy.policyCode,
        docCode: version.document.docCode,
        versionNumber: published.versionNumber,
        supersededVersionIds: priorPublished.map((p) => p.id),
        supersededVersions: priorPublished.map((p) => p.versionNumber),
        effectiveAt: effectiveAt.toISOString(),
        reviewDueAt: reviewDueAt?.toISOString() ?? null,
        expiresAt: expiresAt?.toISOString() ?? null,
      },
      dataClassification: published.dataClassification,
    });

    return {
      publishedVersion: published,
      supersededVersions: priorPublished,
    };
  });
}

export async function archiveDocument(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  documentId: string,
  reason: string,
  correlationId: string,
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "document",
    action: "delete",
  });
  requirePermission(ctx, "m6.documents.archive");

  const doc = await prisma.document.findUnique({
    where: { id: documentId },
    include: {
      policy: { select: { id: true, currentPublishedVersionId: true } },
      versions: { select: { id: true, status: true } },
    },
  });
  if (!doc || doc.deletedAt) {
    throw new AppError({
      statusCode: 404,
      code: "DOCUMENT_NOT_FOUND",
      message: "Dokumen tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, doc.orgUnitId);
  if (doc.status === "RETIRED") {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_ALREADY_RETIRED",
      message: "Dokumen sudah berstatus RETIRED.",
    });
  }

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    await tx.documentVersion.updateMany({
      where: { documentId: doc.id, status: { not: "RETIRED" } },
      data: { status: "RETIRED", retiredAt: now },
    });

    const updatedDoc = await tx.document.update({
      where: { id: doc.id },
      data: {
        status: "RETIRED",
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    if (
      doc.policy.currentPublishedVersionId &&
      doc.versions.some((v) => v.id === doc.policy.currentPublishedVersionId)
    ) {
      await tx.policy.update({
        where: { id: doc.policyId },
        data: { currentPublishedVersionId: null, updatedById: ctx.userId },
      });
    }

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "POLICY_RETIRED",
      entityType: "document",
      entityId: updatedDoc.id,
      orgUnitId: updatedDoc.orgUnitId,
      correlationId,
      metadata: {
        docCode: updatedDoc.docCode,
        reason: reason.trim(),
      },
      dataClassification: updatedDoc.dataClassification,
    });

    return updatedDoc;
  });
}

export async function archiveDocumentVersion(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  versionId: string,
  reason: string,
  correlationId: string,
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M6",
    targetResource: "document_version",
    action: "delete",
  });
  requirePermission(ctx, "m6.documents.archive");

  const version = await loadVersionWithParent(prisma, versionId);
  assertUnitScope(ctx, version.document.orgUnitId);
  assertValidVersionTransition(version.status, "RETIRED");

  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const retired = await tx.documentVersion.update({
      where: { id: version.id },
      data: {
        status: "RETIRED",
        retiredAt: now,
        version: { increment: 1 },
      },
    });

    if (version.document.policy.currentPublishedVersionId === version.id) {
      await tx.policy.update({
        where: { id: version.document.policyId },
        data: { currentPublishedVersionId: null, updatedById: ctx.userId },
      });
    }

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "POLICY_RETIRED",
      entityType: "document_version",
      entityId: retired.id,
      orgUnitId: version.document.orgUnitId,
      correlationId,
      metadata: {
        docCode: version.document.docCode,
        versionNumber: retired.versionNumber,
        reason: reason.trim(),
      },
      dataClassification: retired.dataClassification,
    });

    return retired;
  });
}

export async function downloadDocumentVersion(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  versionId: string,
  ipAddress: string | null | undefined,
  correlationId: string,
  storage: StorageAdapter = createStorageAdapter(),
) {
  requirePermission(ctx, "m6.documents.read");
  requirePermission(ctx, "f0.evidence.read");

  const version = await loadVersionWithParent(prisma, versionId);
  assertUnitScope(ctx, version.document.orgUnitId);

  const now = new Date();
  assertDocumentVersionAccess({
    policyStatus: version.document.policy.status,
    documentStatus: version.document.status,
    versionStatus: version.status,
    sensitivityLevel: version.document.sensitivityLevel,
    effectiveAt: version.effectiveAt,
    expiresAt: version.expiresAt,
    actorRoles: ctx.roleCodes,
    now,
  });

  const evidenceDownload = await downloadEvidence(
    prisma,
    ctx,
    {
      evidenceId: version.evidenceRecordId,
      ipAddress: ipAddress ?? null,
      correlationId,
    },
    storage,
  );

  if (evidenceDownload.sha256Checksum !== version.contentChecksumSnapshot) {
    throw new AppError({
      statusCode: 500,
      code: "DOCUMENT_CHECKSUM_MISMATCH",
      message: "Snapshot checksum SHA-256 versi dokumen tidak konsisten.",
      expose: true,
    });
  }

  await recordAuditEvent(prisma, {
    actorId: ctx.userId,
    actorRoleContext: ctx.roleCodes.join(","),
    action: "DOCUMENT_DOWNLOADED",
    entityType: "document_version",
    entityId: version.id,
    orgUnitId: version.document.orgUnitId,
    correlationId,
    metadata: {
      docCode: version.document.docCode,
      versionNumber: version.versionNumber,
      sha256Checksum: evidenceDownload.sha256Checksum,
    },
    dataClassification: version.dataClassification,
  });

  return {
    ...evidenceDownload,
    docCode: version.document.docCode,
    versionNumber: version.versionNumber,
  };
}

export async function getDocumentReviewMonitor(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  orgUnitId?: string,
) {
  requirePermission(ctx, "m6.documents.read");
  const privileged = hasPrivilegedGovernanceOrAuditRead(ctx.roleCodes);
  const now = new Date();
  const unitFilter = buildUnitFilter(ctx, orgUnitId);

  if (!privileged) {
    const activeCount = await prisma.documentVersion.count({
      where: {
        status: "PUBLISHED",
        AND: [
          { OR: [{ effectiveAt: null }, { effectiveAt: { lte: now } }] },
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
        ],
        document: {
          ...buildGeneralVisibilityDocumentWhere(ctx, now),
          ...(unitFilter ? { orgUnitId: unitFilter } : {}),
        },
      },
    });
    return {
      draftCount: 0,
      pendingReviewCount: 0,
      revisionRequiredCount: 0,
      pendingPublicationCount: 0,
      publishedActiveCount: activeCount,
      reviewDueCount: 0,
      expiredCount: 0,
      notYetEffectiveCount: 0,
      alerts: [],
    };
  }

  const versions = await prisma.documentVersion.findMany({
    where: {
      document: {
        deletedAt: null,
        status: "ACTIVE",
        ...(unitFilter ? { orgUnitId: unitFilter } : {}),
      },
    },
    select: {
      id: true,
      versionNumber: true,
      status: true,
      effectiveAt: true,
      reviewDueAt: true,
      expiresAt: true,
      document: {
        select: {
          id: true,
          docCode: true,
          title: true,
          policy: { select: { policyCode: true } },
        },
      },
    },
  });

  let draftCount = 0;
  let pendingReviewCount = 0;
  let revisionRequiredCount = 0;
  let pendingPublicationCount = 0;
  let publishedActiveCount = 0;
  let reviewDueCount = 0;
  let expiredCount = 0;
  let notYetEffectiveCount = 0;
  const alerts: Array<{
    versionId: string;
    documentId: string;
    docCode: string;
    policyCode: string;
    title: string;
    versionNumber: string;
    monitorBadge: string;
    reviewDueAt: Date | null;
    expiresAt: Date | null;
  }> = [];

  for (const v of versions) {
    if (v.status === "DRAFT") draftCount++;
    else if (v.status === "IN_REVIEW") pendingReviewCount++;
    else if (v.status === "REVISION_REQUIRED") revisionRequiredCount++;
    else if (v.status === "APPROVED") pendingPublicationCount++;
    else if (v.status === "PUBLISHED") {
      const badge = computeVersionMonitorStatus({
        status: v.status,
        effectiveAt: v.effectiveAt,
        reviewDueAt: v.reviewDueAt,
        expiresAt: v.expiresAt,
        now,
      });
      if (badge === "ACTIVE_PUBLISHED") publishedActiveCount++;
      else if (badge === "REVIEW_DUE") {
        reviewDueCount++;
        alerts.push({
          versionId: v.id,
          documentId: v.document.id,
          docCode: v.document.docCode,
          policyCode: v.document.policy.policyCode,
          title: v.document.title,
          versionNumber: v.versionNumber,
          monitorBadge: badge,
          reviewDueAt: v.reviewDueAt,
          expiresAt: v.expiresAt,
        });
      } else if (badge === "EXPIRED") {
        expiredCount++;
        alerts.push({
          versionId: v.id,
          documentId: v.document.id,
          docCode: v.document.docCode,
          policyCode: v.document.policy.policyCode,
          title: v.document.title,
          versionNumber: v.versionNumber,
          monitorBadge: badge,
          reviewDueAt: v.reviewDueAt,
          expiresAt: v.expiresAt,
        });
      } else if (badge === "NOT_YET_EFFECTIVE") {
        notYetEffectiveCount++;
      }
    }
  }

  return {
    draftCount,
    pendingReviewCount,
    revisionRequiredCount,
    pendingPublicationCount,
    publishedActiveCount,
    reviewDueCount,
    expiredCount,
    notYetEffectiveCount,
    alerts,
  };
}
