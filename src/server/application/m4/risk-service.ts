import type {
  DataClassification,
  PriorityLevel,
  Prisma,
  PrismaClient,
  RiskAssessmentStage,
  RiskStatus,
  RiskTreatmentOption,
  RiskTreatmentStatus,
  SensitivityLevel,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import { uploadEvidence } from "@/server/application/storage/evidence-service";
import {
  assertRiskAcceptanceAuthority,
  assertTreatmentCompletionGate,
  assertValidRiskStatusTransition,
  assertValidTreatmentTransition,
  computeGovernanceGapFlag,
  evaluateRiskMatrix,
  normalizeRiskCategoryCode,
  normalizeRiskCode,
  validateRatingMethodDefinition,
} from "@/server/domain/m4/risk-rules";
import { assertAuditorIndependence } from "@/server/domain/rbac/sod-policy";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import {
  createStorageAdapter,
  type StorageAdapter,
} from "@/server/infrastructure/storage/storage-adapter";

type DbClient = PrismaClient | Prisma.TransactionClient;

function parseOptionalDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE",
      message: "Format tanggal tidak valid.",
    });
  }
  return parsed;
}

function buildUnitFilter(ctx: AuthenticatedContext, requestedUnitId?: string) {
  if (requestedUnitId) {
    assertUnitScope(ctx, requestedUnitId);
    return requestedUnitId;
  }
  if (hasCrossUnitAccess(ctx)) {
    return undefined;
  }
  const assignedUnits = new Set(
    ctx.roles.map((r) => r.unitId).filter((id): id is string => Boolean(id)),
  );
  if (ctx.defaultUnitId) {
    assignedUnits.add(ctx.defaultUnitId);
  }
  return { in: Array.from(assignedUnits) };
}

async function recomputeAndPersistGapFlag(
  tx: DbClient,
  riskId: string,
): Promise<boolean> {
  const [risk, activeOwnerCount, treatmentCount] = await Promise.all([
    tx.risk.findUnique({
      where: { id: riskId },
      select: { status: true, currentLevel: true, isGovernanceGap: true },
    }),
    tx.riskOwner.count({
      where: { riskId, unassignedAt: null },
    }),
    tx.riskTreatment.count({
      where: { riskId },
    }),
  ]);

  if (!risk) return false;

  const isGap = computeGovernanceGapFlag({
    status: risk.status,
    currentLevel: risk.currentLevel,
    activeOwnerCount,
    treatmentCount,
  });

  if (risk.isGovernanceGap !== isGap) {
    await tx.risk.update({
      where: { id: riskId },
      data: { isGovernanceGap: isGap },
    });
  }

  return isGap;
}

async function validateLinkedEntities(
  tx: DbClient,
  params: {
    readonly organizationId: string;
    readonly orgUnitId: string;
    readonly relatedAssetId?: string | null;
    readonly relatedServiceId?: string | null;
    readonly relatedIncidentId?: string | null;
  },
): Promise<void> {
  if (params.relatedAssetId) {
    const asset = await tx.asset.findUnique({
      where: { id: params.relatedAssetId },
      select: { id: true, organizationId: true, orgUnitId: true, status: true, deletedAt: true },
    });
    if (!asset || asset.deletedAt || asset.organizationId !== params.organizationId) {
      throw new AppError({
        statusCode: 404,
        code: "RELATED_ASSET_NOT_FOUND",
        message: "Aset terkait tidak ditemukan.",
      });
    }
    if (asset.orgUnitId !== params.orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "CROSS_UNIT_LINK_FORBIDDEN",
        message: "Aset terkait harus berada pada unit organisasi yang sama dengan risiko.",
      });
    }
    if (asset.status === "RETIRED") {
      throw new AppError({
        statusCode: 422,
        code: "ASSET_RETIRED",
        message: "Aset berstatus RETIRED tidak dapat ditautkan ke risiko baru.",
      });
    }
  }

  if (params.relatedServiceId) {
    const service = await tx.service.findUnique({
      where: { id: params.relatedServiceId },
      select: { id: true, organizationId: true, orgUnitId: true, status: true },
    });
    if (!service || service.organizationId !== params.organizationId) {
      throw new AppError({
        statusCode: 404,
        code: "RELATED_SERVICE_NOT_FOUND",
        message: "Layanan terkait tidak ditemukan.",
      });
    }
    if (service.orgUnitId !== params.orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "CROSS_UNIT_LINK_FORBIDDEN",
        message: "Layanan terkait harus berada pada unit organisasi yang sama dengan risiko.",
      });
    }
    if (service.status === "RETIRED") {
      throw new AppError({
        statusCode: 422,
        code: "SERVICE_RETIRED",
        message: "Layanan berstatus RETIRED tidak dapat ditautkan ke risiko baru.",
      });
    }
  }

  if (params.relatedIncidentId) {
    const incident = await tx.incident.findUnique({
      where: { id: params.relatedIncidentId },
      select: { id: true, organizationId: true, orgUnitId: true },
    });
    if (!incident || incident.organizationId !== params.organizationId) {
      throw new AppError({
        statusCode: 404,
        code: "RELATED_INCIDENT_NOT_FOUND",
        message: "Insiden terkait tidak ditemukan.",
      });
    }
    if (incident.orgUnitId !== params.orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "CROSS_UNIT_LINK_FORBIDDEN",
        message: "Insiden terkait harus berada pada unit organisasi yang sama dengan risiko.",
      });
    }
  }
}

// ============================================================================
// 1. Risk Categories
// ============================================================================

export async function listRiskCategories(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: { readonly includeInactive?: boolean } = {},
) {
  requirePermission(ctx, "m4.risk_categories.read");

  const items = await prisma.riskCategory.findMany({
    where: {
      organizationId: ctx.organizationId,
      deletedAt: null,
      ...(params.includeInactive ? {} : { isActive: true }),
    },
    orderBy: [{ isActive: "desc" }, { code: "asc" }],
    include: {
      _count: { select: { risks: true } },
    },
  });

  return items;
}

export async function createRiskCategory(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly code: string;
    readonly name: string;
    readonly description?: string | null;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risk_categories",
    action: "create",
  });
  requirePermission(ctx, "m4.risk_categories.manage");

  const code = normalizeRiskCategoryCode(input.code);
  const existing = await prisma.riskCategory.findUnique({
    where: { organizationId_code: { organizationId: ctx.organizationId, code } },
    select: { id: true },
  });
  if (existing) {
    throw new AppError({
      statusCode: 409,
      code: "RISK_CATEGORY_CODE_CONFLICT",
      message: `Kode kategori risiko ${code} sudah terdaftar.`,
    });
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.riskCategory.create({
      data: {
        organizationId: ctx.organizationId,
        code,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        isActive: true,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_CATEGORY_CREATED",
      entityType: "risk_category",
      entityId: created.id,
      orgUnitId: ctx.defaultUnitId,
      correlationId: input.correlationId,
      metadata: { code: created.code, name: created.name },
    });

    return created;
  });
}

export async function updateRiskCategory(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  categoryId: string,
  input: {
    readonly name?: string;
    readonly description?: string | null;
    readonly isActive?: boolean;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risk_categories",
    action: "update",
  });
  requirePermission(ctx, "m4.risk_categories.manage");

  const existing = await prisma.riskCategory.findUnique({
    where: { id: categoryId },
  });
  if (!existing || existing.deletedAt || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_CATEGORY_NOT_FOUND",
      message: "Kategori risiko tidak ditemukan.",
    });
  }
  if (existing.version !== input.version) {
    throw new AppError({
      statusCode: 409,
      code: "VERSION_CONFLICT",
      message: "Kategori risiko telah diperbarui oleh pengguna lain.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.riskCategory.update({
      where: { id: categoryId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_CATEGORY_UPDATED",
      entityType: "risk_category",
      entityId: updated.id,
      orgUnitId: ctx.defaultUnitId,
      correlationId: input.correlationId,
      metadata: {
        code: updated.code,
        isActive: updated.isActive,
        version: updated.version,
      },
    });

    return updated;
  });
}

// ============================================================================
// 2. Risk Rating Methods (BR-RULE-13)
// ============================================================================

export async function listRiskRatingMethods(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: { readonly includeInactive?: boolean } = {},
) {
  requirePermission(ctx, "m4.rating_methods.read");

  return prisma.riskRatingMethod.findMany({
    where: {
      organizationId: ctx.organizationId,
      ...(params.includeInactive ? {} : { isActive: true }),
    },
    orderBy: [{ isActive: "desc" }, { createdAt: "desc" }],
    include: {
      approvedBy: { select: { id: true, fullName: true, email: true } },
      _count: { select: { risks: true, assessments: true } },
    },
  });
}

export async function createRiskRatingMethod(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly name: string;
    readonly version: string;
    readonly description?: string | null;
    readonly likelihoodScaleJson: unknown;
    readonly impactScaleJson: unknown;
    readonly matrixFormula: unknown;
    readonly isActive?: boolean;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "rating_methods",
    action: "create",
  });
  requirePermission(ctx, "m4.rating_methods.manage");

  const validated = validateRatingMethodDefinition({
    likelihoodScaleJson: input.likelihoodScaleJson,
    impactScaleJson: input.impactScaleJson,
    matrixFormula: input.matrixFormula,
  });

  const name = input.name.trim();
  const version = input.version.trim();

  const conflict = await prisma.riskRatingMethod.findUnique({
    where: {
      organizationId_name_version: {
        organizationId: ctx.organizationId,
        name,
        version,
      },
    },
    select: { id: true },
  });
  if (conflict) {
    throw new AppError({
      statusCode: 409,
      code: "RATING_METHOD_VERSION_CONFLICT",
      message: `Metode penilaian "${name}" versi "${version}" sudah terdaftar.`,
    });
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.riskRatingMethod.create({
      data: {
        organizationId: ctx.organizationId,
        name,
        version,
        description: input.description?.trim() || null,
        likelihoodScaleJson: validated.likelihoodScale as unknown as Prisma.InputJsonValue,
        impactScaleJson: validated.impactScale as unknown as Prisma.InputJsonValue,
        matrixFormula: validated.formula as unknown as Prisma.InputJsonValue,
        isActive: input.isActive ?? true,
        approvedById: ctx.userId,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_METHOD_CREATED",
      entityType: "risk_rating_method",
      entityId: created.id,
      orgUnitId: ctx.defaultUnitId,
      correlationId: input.correlationId,
      metadata: {
        name: created.name,
        version: created.version,
        isActive: created.isActive,
      },
    });

    return created;
  });
}

export async function updateRiskRatingMethod(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  methodId: string,
  input: {
    readonly description?: string | null;
    readonly likelihoodScaleJson?: unknown;
    readonly impactScaleJson?: unknown;
    readonly matrixFormula?: unknown;
    readonly isActive?: boolean;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "rating_methods",
    action: "update",
  });
  requirePermission(ctx, "m4.rating_methods.manage");

  const existing = await prisma.riskRatingMethod.findUnique({
    where: { id: methodId },
    include: { _count: { select: { assessments: true, risks: true } } },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RATING_METHOD_NOT_FOUND",
      message: "Metode penilaian risiko tidak ditemukan.",
    });
  }

  const mutatingFormula =
    input.likelihoodScaleJson !== undefined ||
    input.impactScaleJson !== undefined ||
    input.matrixFormula !== undefined;

  if (
    mutatingFormula &&
    (existing._count.assessments > 0 || existing._count.risks > 0)
  ) {
    throw new AppError({
      statusCode: 409,
      code: "RATING_METHOD_IN_USE",
      message:
        "Skala dan formula metode penilaian yang sudah dipakai pada asesmen risiko bersifat immutable; buat versi metode baru untuk perubahan formula.",
    });
  }

  let validatedData:
    | ReturnType<typeof validateRatingMethodDefinition>
    | undefined;
  if (mutatingFormula) {
    validatedData = validateRatingMethodDefinition({
      likelihoodScaleJson: input.likelihoodScaleJson ?? existing.likelihoodScaleJson,
      impactScaleJson: input.impactScaleJson ?? existing.impactScaleJson,
      matrixFormula: input.matrixFormula ?? existing.matrixFormula,
    });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.riskRatingMethod.update({
      where: { id: methodId },
      data: {
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(validatedData
          ? {
              likelihoodScaleJson:
                validatedData.likelihoodScale as unknown as Prisma.InputJsonValue,
              impactScaleJson:
                validatedData.impactScale as unknown as Prisma.InputJsonValue,
              matrixFormula:
                validatedData.formula as unknown as Prisma.InputJsonValue,
            }
          : {}),
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_METHOD_UPDATED",
      entityType: "risk_rating_method",
      entityId: updated.id,
      orgUnitId: ctx.defaultUnitId,
      correlationId: input.correlationId,
      metadata: {
        name: updated.name,
        version: updated.version,
        isActive: updated.isActive,
      },
    });

    return updated;
  });
}

// ============================================================================
// 3. Risk Register & M2/M3 Integration
// ============================================================================

export async function listRisks(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly orgUnitId?: string;
    readonly categoryId?: string;
    readonly status?: RiskStatus;
    readonly currentLevel?: PriorityLevel;
    readonly isGovernanceGap?: boolean;
    readonly relatedAssetId?: string;
    readonly relatedServiceId?: string;
    readonly relatedIncidentId?: string;
    readonly dataClassification?: DataClassification;
    readonly search?: string;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m4.risks.read");

  const unitFilter = buildUnitFilter(ctx, params.orgUnitId);
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
  const search = params.search?.trim();

  const where: Prisma.RiskWhereInput = {
    organizationId: ctx.organizationId,
    ...(unitFilter !== undefined ? { orgUnitId: unitFilter } : {}),
    ...(params.categoryId ? { categoryId: params.categoryId } : {}),
    ...(params.status ? { status: params.status } : {}),
    ...(params.currentLevel ? { currentLevel: params.currentLevel } : {}),
    ...(params.isGovernanceGap !== undefined
      ? { isGovernanceGap: params.isGovernanceGap }
      : {}),
    ...(params.relatedAssetId ? { relatedAssetId: params.relatedAssetId } : {}),
    ...(params.relatedServiceId ? { relatedServiceId: params.relatedServiceId } : {}),
    ...(params.relatedIncidentId ? { relatedIncidentId: params.relatedIncidentId } : {}),
    ...(params.dataClassification
      ? { dataClassification: params.dataClassification }
      : {}),
    ...(search
      ? {
          OR: [
            { riskCode: { contains: search, mode: "insensitive" } },
            { title: { contains: search, mode: "insensitive" } },
            { riskEvent: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.risk.count({ where }),
    prisma.risk.findMany({
      where,
      orderBy: [{ isGovernanceGap: "desc" }, { updatedAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        category: { select: { id: true, code: true, name: true } },
        ratingMethod: { select: { id: true, name: true, version: true } },
        relatedAsset: { select: { id: true, assetTag: true, name: true, status: true } },
        relatedService: { select: { id: true, code: true, name: true, status: true } },
        relatedIncident: { select: { id: true, incidentNo: true, title: true, status: true } },
        owners: {
          where: { unassignedAt: null },
          orderBy: [{ isPrimary: "desc" }, { assignedAt: "desc" }],
          include: {
            user: { select: { id: true, fullName: true, email: true } },
          },
        },
        _count: { select: { assessments: true, treatments: true } },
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

export async function getRiskById(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
) {
  requirePermission(ctx, "m4.risks.read");

  const risk = await prisma.risk.findUnique({
    where: { id: riskId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      category: { select: { id: true, code: true, name: true } },
      ratingMethod: {
        select: {
          id: true,
          name: true,
          version: true,
          isActive: true,
          likelihoodScaleJson: true,
          impactScaleJson: true,
          matrixFormula: true,
        },
      },
      relatedAsset: { select: { id: true, assetTag: true, name: true, status: true } },
      relatedService: { select: { id: true, code: true, name: true, status: true } },
      relatedIncident: { select: { id: true, incidentNo: true, title: true, status: true, priority: true } },
      createdBy: { select: { id: true, fullName: true, email: true } },
      updatedBy: { select: { id: true, fullName: true, email: true } },
      owners: {
        orderBy: [{ unassignedAt: "asc" }, { isPrimary: "desc" }, { assignedAt: "desc" }],
        include: {
          user: { select: { id: true, fullName: true, email: true } },
          assignedBy: { select: { id: true, fullName: true } },
        },
      },
      assessments: {
        orderBy: { assessedAt: "desc" },
        include: {
          assessor: { select: { id: true, fullName: true, email: true } },
          ratingMethod: { select: { id: true, name: true, version: true } },
        },
      },
      treatments: {
        orderBy: [{ createdAt: "desc" }],
        include: {
          owner: { select: { id: true, fullName: true, email: true } },
          createdBy: { select: { id: true, fullName: true } },
          evidence: {
            select: {
              id: true,
              evidenceCode: true,
              title: true,
              sensitivityLevel: true,
              versions: {
                orderBy: { versionNo: "desc" },
                take: 1,
                select: {
                  originalFileName: true,
                  mimeType: true,
                  sizeBytes: true,
                  sha256Checksum: true,
                  uploadedAt: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!risk || risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }

  assertUnitScope(ctx, risk.orgUnitId);

  const evidenceRecords = await prisma.evidenceRecord.findMany({
    where: {
      orgUnitId: risk.orgUnitId,
      entityType: "risk",
      entityId: risk.id,
    },
    orderBy: { createdAt: "desc" },
    include: {
      uploader: { select: { id: true, fullName: true } },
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

  return {
    ...risk,
    evidenceRecords,
  };
}

export async function createRisk(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId: string;
    readonly riskCode: string;
    readonly categoryId: string;
    readonly ratingMethodId: string;
    readonly relatedAssetId?: string | null;
    readonly relatedServiceId?: string | null;
    readonly relatedIncidentId?: string | null;
    readonly title: string;
    readonly cause: string;
    readonly riskEvent: string;
    readonly impactDescription: string;
    readonly inherentLikelihood: number;
    readonly inherentImpact: number;
    readonly assessmentRationale: string;
    readonly ownerId?: string | null;
    readonly dueDate?: string | null;
    readonly dataClassification?: DataClassification;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risks",
    action: "create",
  });
  requirePermission(ctx, "m4.risks.create");
  assertUnitScope(ctx, input.orgUnitId);

  const riskCode = normalizeRiskCode(input.riskCode);
  const dueDate = parseOptionalDate(input.dueDate);

  const [orgUnit, category, method] = await Promise.all([
    prisma.organizationalUnit.findUnique({
      where: { id: input.orgUnitId },
      select: { id: true, organizationId: true, deletedAt: true },
    }),
    prisma.riskCategory.findUnique({
      where: { id: input.categoryId },
      select: { id: true, organizationId: true, isActive: true, deletedAt: true },
    }),
    prisma.riskRatingMethod.findUnique({
      where: { id: input.ratingMethodId },
    }),
  ]);

  if (!orgUnit || orgUnit.deletedAt || orgUnit.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "ORG_UNIT_NOT_FOUND",
      message: "Unit organisasi tidak ditemukan.",
    });
  }

  if (
    !category ||
    category.deletedAt ||
    category.organizationId !== ctx.organizationId ||
    !category.isActive
  ) {
    throw new AppError({
      statusCode: 422,
      code: "RISK_CATEGORY_INACTIVE",
      message: "Kategori risiko tidak ditemukan atau tidak aktif.",
    });
  }

  if (!method || method.organizationId !== ctx.organizationId || !method.isActive) {
    throw new AppError({
      statusCode: 422,
      code: "RATING_METHOD_INACTIVE",
      message:
        "BR-RULE-13: Pembuatan risiko wajib mengacu pada risk_rating_methods yang aktif.",
    });
  }

  const inherent = evaluateRiskMatrix(
    method,
    input.inherentLikelihood,
    input.inherentImpact,
  );

  if (input.ownerId) {
    const owner = await prisma.user.findUnique({
      where: { id: input.ownerId },
      select: { id: true, organizationId: true, status: true },
    });
    if (!owner || owner.organizationId !== ctx.organizationId || owner.status !== "ACTIVE") {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RISK_OWNER",
        message: "Pemilik risiko harus merupakan pengguna aktif pada organisasi ini.",
      });
    }
  }

  const codeConflict = await prisma.risk.findUnique({
    where: { orgUnitId_riskCode: { orgUnitId: input.orgUnitId, riskCode } },
    select: { id: true },
  });
  if (codeConflict) {
    throw new AppError({
      statusCode: 409,
      code: "RISK_CODE_CONFLICT",
      message: `Kode risiko ${riskCode} sudah digunakan pada unit ini.`,
    });
  }

  const classification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  const isGovernanceGap = computeGovernanceGapFlag({
    status: "ASSESSED",
    currentLevel: inherent.level,
    activeOwnerCount: input.ownerId ? 1 : 0,
    treatmentCount: 0,
  });

  return prisma.$transaction(async (tx) => {
    await validateLinkedEntities(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: input.orgUnitId,
      relatedAssetId: input.relatedAssetId,
      relatedServiceId: input.relatedServiceId,
      relatedIncidentId: input.relatedIncidentId,
    });

    const created = await tx.risk.create({
      data: {
        organizationId: ctx.organizationId,
        orgUnitId: input.orgUnitId,
        riskCode,
        categoryId: input.categoryId,
        ratingMethodId: method.id,
        relatedAssetId: input.relatedAssetId ?? null,
        relatedServiceId: input.relatedServiceId ?? null,
        relatedIncidentId: input.relatedIncidentId ?? null,
        title: input.title.trim(),
        cause: input.cause.trim(),
        riskEvent: input.riskEvent.trim(),
        impactDescription: input.impactDescription.trim(),
        inherentLikelihood: input.inherentLikelihood,
        inherentImpact: input.inherentImpact,
        inherentScore: inherent.score,
        inherentLevel: inherent.level,
        currentLevel: inherent.level,
        dueDate,
        status: "ASSESSED",
        isGovernanceGap,
        dataClassification: classification,
        createdById: ctx.userId,
      },
    });

    const initialAssessment = await tx.riskAssessment.create({
      data: {
        riskId: created.id,
        ratingMethodId: method.id,
        methodVersionSnapshot: `${method.name} v${method.version}`,
        assessmentStage: "INHERENT",
        likelihood: input.inherentLikelihood,
        impact: input.inherentImpact,
        score: inherent.score,
        ratingLevel: inherent.level,
        rationale: input.assessmentRationale.trim(),
        assessorId: ctx.userId,
        dataClassification: classification,
      },
    });

    if (input.ownerId) {
      await tx.riskOwner.create({
        data: {
          riskId: created.id,
          userId: input.ownerId,
          isPrimary: true,
          assignedById: ctx.userId,
        },
      });
    }

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_CREATED",
      entityType: "risk",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        riskCode: created.riskCode,
        ratingMethodId: method.id,
        methodVersion: method.version,
        inherentScore: inherent.score,
        inherentLevel: inherent.level,
        isGovernanceGap,
        initialAssessmentId: initialAssessment.id,
        relatedAssetId: created.relatedAssetId,
        relatedServiceId: created.relatedServiceId,
        relatedIncidentId: created.relatedIncidentId,
      },
      dataClassification: classification,
    });

    return { risk: created, initialAssessment };
  });
}

export async function updateRisk(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
  input: {
    readonly categoryId?: string;
    readonly relatedAssetId?: string | null;
    readonly relatedServiceId?: string | null;
    readonly relatedIncidentId?: string | null;
    readonly title?: string;
    readonly cause?: string;
    readonly riskEvent?: string;
    readonly impactDescription?: string;
    readonly dueDate?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risks",
    action: "update",
  });
  requirePermission(ctx, "m4.risks.update");

  const existing = await prisma.risk.findUnique({ where: { id: riskId } });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);

  if (existing.version !== input.version) {
    throw new AppError({
      statusCode: 409,
      code: "VERSION_CONFLICT",
      message: "Data risiko telah diubah oleh pengguna lain.",
    });
  }

  if (input.categoryId) {
    const cat = await prisma.riskCategory.findUnique({
      where: { id: input.categoryId },
      select: { id: true, organizationId: true, isActive: true, deletedAt: true },
    });
    if (!cat || cat.deletedAt || cat.organizationId !== ctx.organizationId || !cat.isActive) {
      throw new AppError({
        statusCode: 422,
        code: "RISK_CATEGORY_INACTIVE",
        message: "Kategori risiko tidak valid atau tidak aktif.",
      });
    }
  }

  const parsedDueDate =
    input.dueDate !== undefined ? parseOptionalDate(input.dueDate) : undefined;

  return prisma.$transaction(async (tx) => {
    await validateLinkedEntities(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      relatedAssetId:
        input.relatedAssetId !== undefined ? input.relatedAssetId : undefined,
      relatedServiceId:
        input.relatedServiceId !== undefined ? input.relatedServiceId : undefined,
      relatedIncidentId:
        input.relatedIncidentId !== undefined ? input.relatedIncidentId : undefined,
    });

    const updated = await tx.risk.update({
      where: { id: riskId },
      data: {
        ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
        ...(input.relatedAssetId !== undefined
          ? { relatedAssetId: input.relatedAssetId }
          : {}),
        ...(input.relatedServiceId !== undefined
          ? { relatedServiceId: input.relatedServiceId }
          : {}),
        ...(input.relatedIncidentId !== undefined
          ? { relatedIncidentId: input.relatedIncidentId }
          : {}),
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.cause !== undefined ? { cause: input.cause.trim() } : {}),
        ...(input.riskEvent !== undefined
          ? { riskEvent: input.riskEvent.trim() }
          : {}),
        ...(input.impactDescription !== undefined
          ? { impactDescription: input.impactDescription.trim() }
          : {}),
        ...(parsedDueDate !== undefined ? { dueDate: parsedDueDate } : {}),
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    const isGovernanceGap = await recomputeAndPersistGapFlag(tx, riskId);

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_UPDATED",
      entityType: "risk",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        riskCode: updated.riskCode,
        version: updated.version,
        isGovernanceGap,
      },
      dataClassification: updated.dataClassification,
    });

    return { ...updated, isGovernanceGap };
  });
}

export async function transitionRiskStatus(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
  input: {
    readonly targetStatus: RiskStatus;
    readonly rationale?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risks",
    action: "update",
  });

  if (input.targetStatus === "ACCEPTED" || input.targetStatus === "CLOSED") {
    assertRiskAcceptanceAuthority({
      targetStatus: input.targetStatus,
      actorRoles: ctx.roleCodes,
      actorPermissions: ctx.permissions,
      rationale: input.rationale,
    });
  } else {
    requirePermission(ctx, "m4.risks.update");
  }

  const existing = await prisma.risk.findUnique({ where: { id: riskId } });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);

  if (existing.version !== input.version) {
    throw new AppError({
      statusCode: 409,
      code: "VERSION_CONFLICT",
      message: "Status risiko telah diperbarui oleh pengguna lain.",
    });
  }

  assertValidRiskStatusTransition(existing.status, input.targetStatus);

  return prisma.$transaction(async (tx) => {
    const updated = await tx.risk.update({
      where: { id: riskId },
      data: {
        status: input.targetStatus,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    const isGovernanceGap = await recomputeAndPersistGapFlag(tx, riskId);

    const action =
      input.targetStatus === "ACCEPTED"
        ? "RISK_ACCEPTED"
        : input.targetStatus === "CLOSED"
          ? "RISK_CLOSED"
          : "RISK_STATUS_CHANGED";

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action,
      entityType: "risk",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        riskCode: updated.riskCode,
        fromStatus: existing.status,
        toStatus: updated.status,
        rationale: input.rationale?.trim() || null,
        isGovernanceGap,
      },
      dataClassification: updated.dataClassification,
    });

    return { ...updated, isGovernanceGap };
  });
}

// ============================================================================
// 4. Risk Owners
// ============================================================================

export async function assignRiskOwner(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
  input: {
    readonly userId: string;
    readonly isPrimary?: boolean;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risk_owners",
    action: "create",
  });
  requirePermission(ctx, "m4.risks.assign");

  const [risk, user] = await Promise.all([
    prisma.risk.findUnique({ where: { id: riskId } }),
    prisma.user.findUnique({
      where: { id: input.userId },
      select: { id: true, organizationId: true, status: true, fullName: true },
    }),
  ]);

  if (!risk || risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, risk.orgUnitId);

  if (!user || user.organizationId !== ctx.organizationId || user.status !== "ACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RISK_OWNER",
      message: "Pemilik risiko harus merupakan pengguna aktif pada organisasi ini.",
    });
  }

  const isPrimary = input.isPrimary ?? true;

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    if (isPrimary) {
      await tx.riskOwner.updateMany({
        where: { riskId, isPrimary: true, unassignedAt: null },
        data: { unassignedAt: now },
      });
    } else {
      const duplicate = await tx.riskOwner.findFirst({
        where: { riskId, userId: input.userId, unassignedAt: null },
        select: { id: true },
      });
      if (duplicate) {
        throw new AppError({
          statusCode: 409,
          code: "RISK_OWNER_ALREADY_ASSIGNED",
          message: "Pengguna sudah ditetapkan sebagai pemilik aktif risiko ini.",
        });
      }
    }

    const ownerRecord = await tx.riskOwner.create({
      data: {
        riskId,
        userId: input.userId,
        isPrimary,
        assignedById: ctx.userId,
      },
      include: {
        user: { select: { id: true, fullName: true, email: true } },
      },
    });

    const isGovernanceGap = await recomputeAndPersistGapFlag(tx, riskId);

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_OWNER_ASSIGNED",
      entityType: "risk",
      entityId: riskId,
      orgUnitId: risk.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        riskCode: risk.riskCode,
        ownerId: user.id,
        ownerName: user.fullName,
        isPrimary,
        isGovernanceGap,
      },
      dataClassification: risk.dataClassification,
    });

    return { owner: ownerRecord, isGovernanceGap };
  });
}

// ============================================================================
// 5. Risk Assessments (Append-Only Inherent & Residual)
// ============================================================================

export async function listRiskAssessments(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
) {
  requirePermission(ctx, "m4.risks.read");

  const risk = await prisma.risk.findUnique({
    where: { id: riskId },
    select: { id: true, organizationId: true, orgUnitId: true },
  });
  if (!risk || risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, risk.orgUnitId);

  return prisma.riskAssessment.findMany({
    where: { riskId },
    orderBy: { assessedAt: "desc" },
    include: {
      assessor: { select: { id: true, fullName: true, email: true } },
      ratingMethod: { select: { id: true, name: true, version: true } },
    },
  });
}

export async function recordRiskAssessment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
  input: {
    readonly ratingMethodId?: string;
    readonly assessmentStage: RiskAssessmentStage;
    readonly likelihood: number;
    readonly impact: number;
    readonly rationale: string;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risk_assessments",
    action: "create",
  });
  requirePermission(ctx, "m4.assessments.create");

  const risk = await prisma.risk.findUnique({ where: { id: riskId } });
  if (!risk || risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, risk.orgUnitId);

  const methodId = input.ratingMethodId ?? risk.ratingMethodId;
  const method = await prisma.riskRatingMethod.findUnique({
    where: { id: methodId },
  });
  if (!method || method.organizationId !== ctx.organizationId || !method.isActive) {
    throw new AppError({
      statusCode: 422,
      code: "RATING_METHOD_INACTIVE",
      message:
        "BR-RULE-13: Penilaian risiko wajib mengacu pada risk_rating_methods yang aktif.",
    });
  }

  const evaluated = evaluateRiskMatrix(method, input.likelihood, input.impact);

  return prisma.$transaction(async (tx) => {
    const assessment = await tx.riskAssessment.create({
      data: {
        riskId: risk.id,
        ratingMethodId: method.id,
        methodVersionSnapshot: `${method.name} v${method.version}`,
        assessmentStage: input.assessmentStage,
        likelihood: input.likelihood,
        impact: input.impact,
        score: evaluated.score,
        ratingLevel: evaluated.level,
        rationale: input.rationale.trim(),
        assessorId: ctx.userId,
        dataClassification: risk.dataClassification,
      },
      include: {
        assessor: { select: { id: true, fullName: true, email: true } },
        ratingMethod: { select: { id: true, name: true, version: true } },
      },
    });

    const riskUpdateData: Prisma.RiskUncheckedUpdateInput =
      input.assessmentStage === "INHERENT"
        ? {
            ratingMethodId: method.id,
            inherentLikelihood: input.likelihood,
            inherentImpact: input.impact,
            inherentScore: evaluated.score,
            inherentLevel: evaluated.level,
            ...(risk.residualLevel === null ? { currentLevel: evaluated.level } : {}),
            ...(risk.status === "IDENTIFIED" ? { status: "ASSESSED" } : {}),
            updatedById: ctx.userId,
            version: { increment: 1 },
          }
        : {
            residualLikelihood: input.likelihood,
            residualImpact: input.impact,
            residualScore: evaluated.score,
            residualLevel: evaluated.level,
            currentLevel: evaluated.level,
            updatedById: ctx.userId,
            version: { increment: 1 },
          };

    const updatedRisk = await tx.risk.update({
      where: { id: risk.id },
      data: riskUpdateData,
    });

    const isGovernanceGap = await recomputeAndPersistGapFlag(tx, risk.id);

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_ASSESSED",
      entityType: "risk_assessment",
      entityId: assessment.id,
      orgUnitId: risk.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        riskId: risk.id,
        riskCode: risk.riskCode,
        stage: input.assessmentStage,
        ratingMethodId: method.id,
        methodVersionSnapshot: assessment.methodVersionSnapshot,
        likelihood: input.likelihood,
        impact: input.impact,
        score: evaluated.score,
        ratingLevel: evaluated.level,
        isGovernanceGap,
      },
      dataClassification: risk.dataClassification,
    });

    return {
      assessment,
      risk: { ...updatedRisk, isGovernanceGap },
    };
  });
}

// ============================================================================
// 6. Risk Treatments & Private Evidence
// ============================================================================

export async function listRiskTreatments(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
) {
  requirePermission(ctx, "m4.treatments.read");

  const risk = await prisma.risk.findUnique({
    where: { id: riskId },
    select: { id: true, organizationId: true, orgUnitId: true },
  });
  if (!risk || risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, risk.orgUnitId);

  return prisma.riskTreatment.findMany({
    where: { riskId },
    orderBy: { createdAt: "desc" },
    include: {
      owner: { select: { id: true, fullName: true, email: true } },
      createdBy: { select: { id: true, fullName: true } },
      evidence: {
        select: {
          id: true,
          evidenceCode: true,
          title: true,
          sensitivityLevel: true,
        },
      },
    },
  });
}

export async function createRiskTreatment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
  input: {
    readonly treatmentOption: RiskTreatmentOption;
    readonly actionPlan: string;
    readonly ownerId: string;
    readonly dueDate: string;
    readonly implementationNotes?: string | null;
    readonly evidenceId?: string | null;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risk_treatments",
    action: "create",
  });
  requirePermission(ctx, "m4.treatments.manage");

  const [risk, owner] = await Promise.all([
    prisma.risk.findUnique({ where: { id: riskId } }),
    prisma.user.findUnique({
      where: { id: input.ownerId },
      select: { id: true, organizationId: true, status: true, fullName: true },
    }),
  ]);

  if (!risk || risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, risk.orgUnitId);

  if (!owner || owner.organizationId !== ctx.organizationId || owner.status !== "ACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TREATMENT_OWNER",
      message: "Penanggung jawab treatment harus merupakan pengguna aktif.",
    });
  }

  const dueDate = parseOptionalDate(input.dueDate);
  if (!dueDate) {
    throw new AppError({
      statusCode: 422,
      code: "DUE_DATE_REQUIRED",
      message: "Tanggal target penyelesaian (dueDate) treatment wajib diisi.",
    });
  }

  if (input.evidenceId) {
    const ev = await prisma.evidenceRecord.findUnique({
      where: { id: input.evidenceId },
      select: { id: true, orgUnitId: true },
    });
    if (!ev || ev.orgUnitId !== risk.orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TREATMENT_EVIDENCE",
        message: "Bukti yang ditautkan tidak ditemukan atau berada pada unit berbeda.",
      });
    }
  }

  return prisma.$transaction(async (tx) => {
    const treatment = await tx.riskTreatment.create({
      data: {
        riskId: risk.id,
        treatmentOption: input.treatmentOption,
        actionPlan: input.actionPlan.trim(),
        ownerId: owner.id,
        dueDate,
        status: "PLANNED",
        implementationNotes: input.implementationNotes?.trim() || null,
        evidenceId: input.evidenceId ?? null,
        dataClassification: risk.dataClassification,
        createdById: ctx.userId,
      },
      include: {
        owner: { select: { id: true, fullName: true, email: true } },
        evidence: {
          select: { id: true, evidenceCode: true, title: true },
        },
      },
    });

    const isGovernanceGap = await recomputeAndPersistGapFlag(tx, risk.id);

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "RISK_TREATMENT_CREATED",
      entityType: "risk_treatment",
      entityId: treatment.id,
      orgUnitId: risk.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        riskId: risk.id,
        riskCode: risk.riskCode,
        treatmentOption: treatment.treatmentOption,
        ownerId: owner.id,
        dueDate: treatment.dueDate.toISOString(),
        isGovernanceGap,
      },
      dataClassification: risk.dataClassification,
    });

    return { treatment, isGovernanceGap };
  });
}

export async function getRiskTreatmentById(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  treatmentId: string,
) {
  requirePermission(ctx, "m4.treatments.read");

  const treatment = await prisma.riskTreatment.findUnique({
    where: { id: treatmentId },
    include: {
      risk: {
        select: {
          id: true,
          riskCode: true,
          title: true,
          organizationId: true,
          orgUnitId: true,
          currentLevel: true,
          status: true,
        },
      },
      owner: { select: { id: true, fullName: true, email: true } },
      createdBy: { select: { id: true, fullName: true } },
      evidence: {
        select: {
          id: true,
          evidenceCode: true,
          title: true,
          sensitivityLevel: true,
        },
      },
    },
  });

  if (!treatment || treatment.risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "TREATMENT_NOT_FOUND",
      message: "Rencana treatment risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, treatment.risk.orgUnitId);
  return treatment;
}

export async function updateRiskTreatment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  treatmentId: string,
  input: {
    readonly treatmentOption?: RiskTreatmentOption;
    readonly actionPlan?: string;
    readonly ownerId?: string;
    readonly dueDate?: string;
    readonly status?: RiskTreatmentStatus;
    readonly implementationNotes?: string | null;
    readonly evidenceId?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "risk_treatments",
    action: "update",
  });

  const canManage = ctx.permissions.has("m4.treatments.manage");
  if (!canManage) {
    requirePermission(ctx, "m4.treatments.update");
  }

  const existing = await prisma.riskTreatment.findUnique({
    where: { id: treatmentId },
    include: {
      risk: {
        select: {
          id: true,
          riskCode: true,
          organizationId: true,
          orgUnitId: true,
          dataClassification: true,
        },
      },
    },
  });

  if (!existing || existing.risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "TREATMENT_NOT_FOUND",
      message: "Rencana treatment risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.risk.orgUnitId);

  // Object-level ownership enforcement for non-managers (e.g. TECHNICIAN)
  if (!canManage) {
    if (existing.ownerId !== ctx.userId) {
      throw new AppError({
        statusCode: 403,
        code: "TREATMENT_OWNER_MISMATCH",
        message:
          "Teknisi hanya diperbolehkan memperbarui treatment yang ditugaskan kepada dirinya sendiri.",
      });
    }
    if (
      input.ownerId !== undefined ||
      input.status === "DEFERRED" ||
      input.status === "ACCEPTED"
    ) {
      throw new AppError({
        statusCode: 403,
        code: "TREATMENT_GOVERNANCE_FORBIDDEN",
        message:
          "Penugasan ulang, penundaan, atau penerimaan treatment hanya dapat dilakukan oleh Governance Manager atau Lab Head.",
      });
    }
  }

  if (existing.version !== input.version) {
    throw new AppError({
      statusCode: 409,
      code: "VERSION_CONFLICT",
      message: "Data treatment risiko telah diperbarui oleh pengguna lain.",
    });
  }

  const nextStatus = input.status ?? existing.status;
  assertValidTreatmentTransition(existing.status, nextStatus);

  const nextEvidenceId =
    input.evidenceId !== undefined ? input.evidenceId : existing.evidenceId;
  assertTreatmentCompletionGate({
    nextStatus,
    evidenceId: nextEvidenceId,
  });

  if (input.ownerId && input.ownerId !== existing.ownerId) {
    const newOwner = await prisma.user.findUnique({
      where: { id: input.ownerId },
      select: { id: true, organizationId: true, status: true },
    });
    if (!newOwner || newOwner.organizationId !== ctx.organizationId || newOwner.status !== "ACTIVE") {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TREATMENT_OWNER",
        message: "Penanggung jawab treatment harus merupakan pengguna aktif.",
      });
    }
  }

  if (input.evidenceId) {
    const ev = await prisma.evidenceRecord.findUnique({
      where: { id: input.evidenceId },
      select: { id: true, orgUnitId: true },
    });
    if (!ev || ev.orgUnitId !== existing.risk.orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TREATMENT_EVIDENCE",
        message: "Bukti yang ditautkan tidak ditemukan atau berada pada unit berbeda.",
      });
    }
  }

  const parsedDueDate =
    input.dueDate !== undefined ? parseOptionalDate(input.dueDate) : undefined;
  if (input.dueDate !== undefined && !parsedDueDate) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE",
      message: "Tanggal dueDate treatment tidak valid.",
    });
  }

  // IMPORTANT: Completing a treatment NEVER auto-lowers risk.residualScore or risk.currentLevel.
  // Residual risk is only lowered through an explicit RESIDUAL risk_assessment.
  return prisma.$transaction(async (tx) => {
    const updated = await tx.riskTreatment.update({
      where: { id: treatmentId },
      data: {
        ...(input.treatmentOption !== undefined
          ? { treatmentOption: input.treatmentOption }
          : {}),
        ...(input.actionPlan !== undefined
          ? { actionPlan: input.actionPlan.trim() }
          : {}),
        ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
        ...(parsedDueDate ? { dueDate: parsedDueDate } : {}),
        status: nextStatus,
        ...(input.implementationNotes !== undefined
          ? { implementationNotes: input.implementationNotes?.trim() || null }
          : {}),
        ...(input.evidenceId !== undefined ? { evidenceId: input.evidenceId } : {}),
        ...(nextStatus === "COMPLETED" && !existing.completedAt
          ? { completedAt: new Date() }
          : {}),
        version: { increment: 1 },
      },
      include: {
        owner: { select: { id: true, fullName: true, email: true } },
        evidence: {
          select: { id: true, evidenceCode: true, title: true },
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action:
        nextStatus === "COMPLETED"
          ? "RISK_TREATMENT_COMPLETED"
          : "RISK_TREATMENT_UPDATED",
      entityType: "risk_treatment",
      entityId: updated.id,
      orgUnitId: existing.risk.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        riskId: existing.risk.id,
        riskCode: existing.risk.riskCode,
        fromStatus: existing.status,
        toStatus: updated.status,
        evidenceId: updated.evidenceId,
        version: updated.version,
      },
      dataClassification: existing.risk.dataClassification,
    });

    return updated;
  });
}

export async function uploadRiskEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  riskId: string,
  input: {
    readonly title: string;
    readonly sensitivityLevel?: SensitivityLevel;
    readonly treatmentId?: string | null;
    readonly fileName: string;
    readonly mimeType: string;
    readonly buffer: Buffer;
    readonly ipAddress?: string | null;
    readonly correlationId: string;
  },
  storage: StorageAdapter = createStorageAdapter(),
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M4",
    targetResource: "evidence",
    action: "create",
  });

  const canUpload =
    ctx.permissions.has("m4.risks.update") ||
    ctx.permissions.has("m4.treatments.update") ||
    ctx.permissions.has("m4.treatments.manage");
  if (!canUpload) {
    throw new AppError({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk mengunggah bukti risiko.",
    });
  }

  const risk = await prisma.risk.findUnique({
    where: { id: riskId },
    select: {
      id: true,
      organizationId: true,
      orgUnitId: true,
      dataClassification: true,
    },
  });
  if (!risk || risk.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "RISK_NOT_FOUND",
      message: "Risiko tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, risk.orgUnitId);

  if (input.treatmentId) {
    const tr = await prisma.riskTreatment.findUnique({
      where: { id: input.treatmentId },
      select: { id: true, riskId: true, ownerId: true },
    });
    if (!tr || tr.riskId !== risk.id) {
      throw new AppError({
        statusCode: 404,
        code: "TREATMENT_NOT_FOUND",
        message: "Treatment terkait tidak ditemukan pada risiko ini.",
      });
    }
    if (!ctx.permissions.has("m4.treatments.manage") && tr.ownerId !== ctx.userId) {
      throw new AppError({
        statusCode: 403,
        code: "TREATMENT_OWNER_MISMATCH",
        message: "Anda hanya dapat mengunggah bukti untuk treatment milik Anda.",
      });
    }
  }

  const uploaded = await uploadEvidence(
    prisma,
    ctx,
    {
      title: input.title,
      evidenceType: input.treatmentId ? "RISK_TREATMENT_EVIDENCE" : "RISK_EVIDENCE",
      entityType: "risk",
      entityId: risk.id,
      orgUnitId: risk.orgUnitId,
      sensitivityLevel: input.sensitivityLevel ?? "RESTRICTED",
      fileName: input.fileName,
      mimeType: input.mimeType,
      buffer: input.buffer,
      ipAddress: input.ipAddress,
      dataClassification: risk.dataClassification,
      correlationId: input.correlationId,
    },
    storage,
  );

  if (input.treatmentId) {
    await prisma.riskTreatment.update({
      where: { id: input.treatmentId },
      data: {
        evidenceId: uploaded.record.id,
        version: { increment: 1 },
      },
    });
  }

  return uploaded;
}

// ============================================================================
// 7. M4 Operational Risk Report (Live DB Aggregation — Zero Hardcoded Numbers)
// ============================================================================

export async function getRiskOperationalReport(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly orgUnitId?: string;
    readonly dataClassification?: DataClassification;
  } = {},
) {
  requirePermission(ctx, "m4.risks.read");

  const unitFilter = buildUnitFilter(ctx, params.orgUnitId);
  const classification =
    params.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  const where: Prisma.RiskWhereInput = {
    organizationId: ctx.organizationId,
    dataClassification: classification,
    ...(unitFilter !== undefined ? { orgUnitId: unitFilter } : {}),
  };

  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);

  const [risks, overdueTreatments, totalTreatments, completedTreatments] =
    await Promise.all([
      prisma.risk.findMany({
        where,
        select: {
          id: true,
          status: true,
          currentLevel: true,
          inherentLevel: true,
          residualLevel: true,
          isGovernanceGap: true,
          relatedAssetId: true,
          relatedServiceId: true,
          relatedIncidentId: true,
          category: { select: { id: true, code: true, name: true } },
          orgUnit: { select: { id: true, code: true, name: true } },
        },
      }),
      prisma.riskTreatment.count({
        where: {
          risk: where,
          dueDate: { lt: todayStart },
          status: { notIn: ["COMPLETED", "DEFERRED", "ACCEPTED"] },
        },
      }),
      prisma.riskTreatment.count({
        where: { risk: where },
      }),
      prisma.riskTreatment.count({
        where: { risk: where, status: "COMPLETED" },
      }),
    ]);

  const byStatus: Record<RiskStatus, number> = {
    IDENTIFIED: 0,
    ASSESSED: 0,
    TREATING: 0,
    MONITORING: 0,
    CLOSED: 0,
    ACCEPTED: 0,
  };
  const byLevel: Record<PriorityLevel, number> = {
    LOW: 0,
    MEDIUM: 0,
    HIGH: 0,
    CRITICAL: 0,
  };

  const categoryMap = new Map<
    string,
    { categoryId: string; code: string; name: string; count: number; gapCount: number }
  >();
  const unitMap = new Map<
    string,
    { orgUnitId: string; code: string; name: string; count: number; highCriticalCount: number }
  >();

  let governanceGapCount = 0;
  let linkedAssetCount = 0;
  let linkedServiceCount = 0;
  let linkedIncidentCount = 0;
  let withResidualAssessmentCount = 0;

  for (const r of risks) {
    byStatus[r.status] += 1;
    byLevel[r.currentLevel] += 1;
    if (r.isGovernanceGap) governanceGapCount += 1;
    if (r.relatedAssetId) linkedAssetCount += 1;
    if (r.relatedServiceId) linkedServiceCount += 1;
    if (r.relatedIncidentId) linkedIncidentCount += 1;
    if (r.residualLevel !== null) withResidualAssessmentCount += 1;

    const existingCat = categoryMap.get(r.category.id) ?? {
      categoryId: r.category.id,
      code: r.category.code,
      name: r.category.name,
      count: 0,
      gapCount: 0,
    };
    existingCat.count += 1;
    if (r.isGovernanceGap) existingCat.gapCount += 1;
    categoryMap.set(r.category.id, existingCat);

    const existingUnit = unitMap.get(r.orgUnit.id) ?? {
      orgUnitId: r.orgUnit.id,
      code: r.orgUnit.code,
      name: r.orgUnit.name,
      count: 0,
      highCriticalCount: 0,
    };
    existingUnit.count += 1;
    if (r.currentLevel === "HIGH" || r.currentLevel === "CRITICAL") {
      existingUnit.highCriticalCount += 1;
    }
    unitMap.set(r.orgUnit.id, existingUnit);
  }

  return {
    dataClassification: classification,
    generatedAtUtc: new Date().toISOString(),
    totals: {
      totalRisks: risks.length,
      governanceGapCount,
      withResidualAssessmentCount,
      totalTreatments,
      completedTreatments,
      overdueTreatments,
      linkedAssetCount,
      linkedServiceCount,
      linkedIncidentCount,
    },
    byStatus,
    byLevel,
    byCategory: Array.from(categoryMap.values()).sort((a, b) => b.count - a.count),
    byUnit: Array.from(unitMap.values()).sort((a, b) => b.count - a.count),
  };
}
