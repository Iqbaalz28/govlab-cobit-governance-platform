import type {
  AssetStatus,
  DataClassification,
  Prisma,
  PrismaClient,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import { assertAuditorIndependence } from "@/server/domain/rbac/sod-policy";
import {
  assertAssetDatesValid,
  assertAssetNotRetired,
  assertOptimisticVersion,
  assertValidAssetTransition,
  normalizeAssetTag,
  normalizeCategoryCode,
  normalizeSerialNo,
} from "@/server/domain/m2/asset-rules";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";

function getActorAllowedUnitIds(ctx: AuthenticatedContext): string[] {
  const unitIds = new Set<string>();
  for (const r of ctx.roles) {
    if (r.unitId) unitIds.add(r.unitId);
  }
  if (ctx.defaultUnitId) unitIds.add(ctx.defaultUnitId);
  return Array.from(unitIds);
}

function isPureRequester(ctx: AuthenticatedContext): boolean {
  return ctx.roleCodes.length === 1 && ctx.roleCodes[0] === "REQUESTER";
}

// ============================================================================
// M2.1 — Asset Categories
// ============================================================================

export async function listAssetCategories(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly search?: string;
    readonly includeInactive?: boolean;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m2.categories.read");
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 50));
  const search = params.search?.trim();

  const where: Prisma.AssetCategoryWhereInput = {
    organizationId: ctx.organizationId,
    deletedAt: null,
    ...(params.includeInactive ? {} : { isActive: true }),
    ...(search
      ? {
          OR: [
            { code: { contains: search, mode: "insensitive" } },
            { name: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.assetCategory.count({ where }),
    prisma.assetCategory.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ code: "asc" }],
      include: { _count: { select: { assets: true } } },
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

export async function getAssetCategory(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  categoryId: string,
) {
  requirePermission(ctx, "m2.categories.read");
  const cat = await prisma.assetCategory.findFirst({
    where: {
      id: categoryId,
      organizationId: ctx.organizationId,
      deletedAt: null,
    },
    include: { _count: { select: { assets: true } } },
  });
  if (!cat) {
    throw new AppError({
      statusCode: 404,
      code: "ASSET_CATEGORY_NOT_FOUND",
      message: "Kategori aset tidak ditemukan.",
    });
  }
  return cat;
}

export async function createAssetCategory(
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
    targetModule: "M2",
    targetResource: "asset_category",
    action: "create",
  });
  requirePermission(ctx, "m2.categories.manage");

  const code = normalizeCategoryCode(input.code);
  const name = input.name.trim();
  if (name.length < 2) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_CATEGORY_NAME",
      message: "Nama kategori aset minimal 2 karakter.",
    });
  }

  const existing = await prisma.assetCategory.findUnique({
    where: { organizationId_code: { organizationId: ctx.organizationId, code } },
  });
  if (existing) {
    throw new AppError({
      statusCode: 409,
      code: "CATEGORY_CODE_EXISTS",
      message: `Kode kategori "${code}" sudah terdaftar pada organisasi ini.`,
      details: [{ field: "code", issue: "Duplicate category code" }],
    });
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.assetCategory.create({
      data: {
        organizationId: ctx.organizationId,
        code,
        name,
        description: input.description?.trim() || null,
        isActive: true,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSET_CATEGORY_CREATED",
      entityType: "asset_category",
      entityId: created.id,
      correlationId: input.correlationId,
      metadata: { code: created.code, name: created.name },
    });

    return created;
  });
}

export async function updateAssetCategory(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly categoryId: string;
    readonly name?: string;
    readonly description?: string | null;
    readonly isActive?: boolean;
    readonly expectedVersion?: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "asset_category",
    action: "update",
  });
  requirePermission(ctx, "m2.categories.manage");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.assetCategory.findFirst({
      where: {
        id: input.categoryId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "ASSET_CATEGORY_NOT_FOUND",
        message: "Kategori aset tidak ditemukan.",
      });
    }

    assertOptimisticVersion(
      existing.version,
      input.expectedVersion,
      "kategori aset",
    );

    const updated = await tx.assetCategory.update({
      where: { id: existing.id },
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
      action:
        input.isActive !== undefined && input.isActive !== existing.isActive
          ? input.isActive
            ? "ASSET_CATEGORY_ACTIVATED"
            : "ASSET_CATEGORY_DEACTIVATED"
          : "ASSET_CATEGORY_UPDATED",
      entityType: "asset_category",
      entityId: updated.id,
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
// M2.2, M2.3, M2.4 — IT Asset Registry, Lifecycle & Events
// ============================================================================

export async function listAssets(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly page?: number;
    readonly pageSize?: number;
    readonly search?: string;
    readonly status?: AssetStatus;
    readonly categoryId?: string;
    readonly unitId?: string;
    readonly classification?: DataClassification;
    readonly sortBy?: "createdAt" | "assetTag" | "name" | "status";
    readonly sortDir?: "asc" | "desc";
  } = {},
) {
  requirePermission(ctx, "m2.assets.read");

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
  const search = params.search?.trim();

  if (params.unitId) {
    assertUnitScope(ctx, params.unitId);
  }

  const allowedUnits = getActorAllowedUnitIds(ctx);
  const crossUnit = hasCrossUnitAccess(ctx);

  if (!crossUnit && allowedUnits.length === 0) {
    return {
      items: [],
      pagination: { page, pageSize, total: 0, totalPages: 1 },
    };
  }

  const where: Prisma.AssetWhereInput = {
    organizationId: ctx.organizationId,
    deletedAt: null,
    ...(params.unitId
      ? { orgUnitId: params.unitId }
      : !crossUnit
        ? { orgUnitId: { in: allowedUnits } }
        : {}),
    ...(isPureRequester(ctx)
      ? { status: "ACTIVE" }
      : params.status
        ? { status: params.status }
        : {}),
    ...(params.categoryId ? { categoryId: params.categoryId } : {}),
    ...(params.classification
      ? { dataClassification: params.classification }
      : {}),
    ...(search
      ? {
          OR: [
            { assetTag: { contains: search, mode: "insensitive" } },
            { serialNo: { contains: search, mode: "insensitive" } },
            { name: { contains: search, mode: "insensitive" } },
            { model: { contains: search, mode: "insensitive" } },
            { locationDetail: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const sortBy = params.sortBy ?? "createdAt";
  const sortDir = params.sortDir ?? "desc";

  const [total, items] = await Promise.all([
    prisma.asset.count({ where }),
    prisma.asset.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { [sortBy]: sortDir },
      include: {
        category: { select: { id: true, code: true, name: true } },
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true, email: true } },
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

export async function getAssetDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assetId: string,
) {
  requirePermission(ctx, "m2.assets.read");

  const asset = await prisma.asset.findFirst({
    where: {
      id: assetId,
      organizationId: ctx.organizationId,
      deletedAt: null,
    },
    include: {
      category: { select: { id: true, code: true, name: true, isActive: true } },
      orgUnit: { select: { id: true, code: true, name: true, location: true } },
      owner: { select: { id: true, fullName: true, email: true } },
      createdBy: { select: { id: true, fullName: true } },
      updatedBy: { select: { id: true, fullName: true } },
      events: {
        orderBy: { eventAt: "desc" },
        take: 50,
        include: {
          actor: { select: { id: true, fullName: true } },
        },
      },
      maintenanceRecords: {
        orderBy: { createdAt: "desc" },
        take: 25,
        include: {
          technician: { select: { id: true, fullName: true } },
        },
      },
    },
  });

  if (!asset) {
    throw new AppError({
      statusCode: 404,
      code: "ASSET_NOT_FOUND",
      message: "Aset tidak ditemukan.",
    });
  }

  assertUnitScope(ctx, asset.orgUnitId);

  if (isPureRequester(ctx) && asset.status !== "ACTIVE") {
    throw new AppError({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Anda hanya berhak melihat aset aktif pada unit Anda.",
    });
  }

  return asset;
}

export async function createAsset(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId: string;
    readonly categoryId: string;
    readonly assetTag: string;
    readonly serialNo?: string | null;
    readonly name: string;
    readonly manufacturer?: string | null;
    readonly model?: string | null;
    readonly locationDetail?: string | null;
    readonly ownerId: string;
    readonly acquisitionDate?: string | null;
    readonly warrantyEndDate?: string | null;
    readonly condition?: string;
    readonly notes?: string | null;
    readonly initialStatus?: "DRAFT" | "ACTIVE";
    readonly dataClassification?: DataClassification;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "asset",
    action: "create",
  });
  requirePermission(ctx, "m2.assets.create");
  assertUnitScope(ctx, input.orgUnitId);

  const assetTag = normalizeAssetTag(input.assetTag);
  const serialNo = normalizeSerialNo(input.serialNo);
  const acquisitionDate = input.acquisitionDate
    ? new Date(input.acquisitionDate)
    : null;
  const warrantyEndDate = input.warrantyEndDate
    ? new Date(input.warrantyEndDate)
    : null;
  assertAssetDatesValid(acquisitionDate, warrantyEndDate);

  const initialStatus: AssetStatus = input.initialStatus ?? "ACTIVE";
  const classification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    const unit = await tx.organizationalUnit.findFirst({
      where: {
        id: input.orgUnitId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
    });
    if (!unit) {
      throw new AppError({
        statusCode: 404,
        code: "ORG_UNIT_NOT_FOUND",
        message: "Unit organisasi tidak ditemukan.",
      });
    }

    const category = await tx.assetCategory.findFirst({
      where: {
        id: input.categoryId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
    });
    if (!category) {
      throw new AppError({
        statusCode: 404,
        code: "ASSET_CATEGORY_NOT_FOUND",
        message: "Kategori aset tidak ditemukan.",
      });
    }
    if (!category.isActive) {
      throw new AppError({
        statusCode: 422,
        code: "INACTIVE_ASSET_CATEGORY",
        message: "Kategori aset tidak aktif dan tidak dapat digunakan untuk aset baru.",
        details: [{ field: "categoryId", issue: "Category is inactive" }],
      });
    }

    const owner = await tx.user.findFirst({
      where: {
        id: input.ownerId,
        organizationId: ctx.organizationId,
        status: "ACTIVE",
      },
    });
    if (!owner) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_ASSET_OWNER",
        message: "Penanggung jawab (custodian) aset harus pengguna aktif pada organisasi yang sama.",
        details: [{ field: "ownerId", issue: "Must reference an active user in organization" }],
      });
    }

    const dupTag = await tx.asset.findUnique({
      where: {
        organizationId_assetTag: {
          organizationId: ctx.organizationId,
          assetTag,
        },
      },
      select: { id: true },
    });
    if (dupTag) {
      throw new AppError({
        statusCode: 409,
        code: "DUPLICATE_ASSET_TAG",
        message: `Kode aset "${assetTag}" sudah terdaftar pada organisasi ini.`,
        details: [{ field: "assetTag", issue: "Must be unique within organization" }],
      });
    }

    if (serialNo) {
      const dupSerial = await tx.asset.findFirst({
        where: { organizationId: ctx.organizationId, serialNo },
        select: { id: true },
      });
      if (dupSerial) {
        throw new AppError({
          statusCode: 409,
          code: "DUPLICATE_SERIAL_NO",
          message: `Nomor seri "${serialNo}" sudah terdaftar pada organisasi ini.`,
          details: [{ field: "serialNo", issue: "Must be unique within organization" }],
        });
      }
    }

    const created = await tx.asset.create({
      data: {
        organizationId: ctx.organizationId,
        orgUnitId: unit.id,
        categoryId: category.id,
        assetTag,
        serialNo,
        name: input.name.trim(),
        manufacturer: input.manufacturer?.trim() || null,
        model: input.model?.trim() || null,
        locationDetail: input.locationDetail?.trim() || null,
        ownerId: owner.id,
        acquisitionDate,
        warrantyEndDate,
        condition: (input.condition ?? "GOOD").trim().toUpperCase(),
        notes: input.notes?.trim() || null,
        status: initialStatus,
        dataClassification: classification,
        createdById: ctx.userId,
        updatedById: ctx.userId,
      },
      include: {
        category: { select: { id: true, code: true, name: true } },
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true, email: true } },
      },
    });

    await tx.assetEvent.create({
      data: {
        assetId: created.id,
        eventType: "ASSET_REGISTERED",
        actorId: ctx.userId,
        oldStatus: null,
        newStatus: created.status,
        notes: `Aset ${created.assetTag} (${created.name}) didaftarkan pada unit ${unit.code}.`,
        dataClassification: classification,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSET_CREATED",
      entityType: "asset",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        assetTag: created.assetTag,
        categoryCode: category.code,
        status: created.status,
        ownerId: owner.id,
      },
      dataClassification: classification,
    });

    return created;
  });
}

export async function updateAsset(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly assetId: string;
    readonly name?: string;
    readonly categoryId?: string;
    readonly serialNo?: string | null;
    readonly manufacturer?: string | null;
    readonly model?: string | null;
    readonly locationDetail?: string | null;
    readonly ownerId?: string;
    readonly acquisitionDate?: string | null;
    readonly warrantyEndDate?: string | null;
    readonly condition?: string;
    readonly notes?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "asset",
    action: "update",
  });
  requirePermission(ctx, "m2.assets.update");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.asset.findFirst({
      where: {
        id: input.assetId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "ASSET_NOT_FOUND",
        message: "Aset tidak ditemukan.",
      });
    }

    assertUnitScope(ctx, existing.orgUnitId);
    assertAssetNotRetired(existing.status);
    assertOptimisticVersion(existing.version, input.version, "aset");

    let nextCategoryId = existing.categoryId;
    if (input.categoryId && input.categoryId !== existing.categoryId) {
      const cat = await tx.assetCategory.findFirst({
        where: {
          id: input.categoryId,
          organizationId: ctx.organizationId,
          deletedAt: null,
          isActive: true,
        },
      });
      if (!cat) {
        throw new AppError({
          statusCode: 422,
          code: "INACTIVE_ASSET_CATEGORY",
          message: "Kategori aset tujuan tidak ditemukan atau tidak aktif.",
        });
      }
      nextCategoryId = cat.id;
    }

    let nextOwnerId = existing.ownerId;
    if (input.ownerId && input.ownerId !== existing.ownerId) {
      const owner = await tx.user.findFirst({
        where: {
          id: input.ownerId,
          organizationId: ctx.organizationId,
          status: "ACTIVE",
        },
      });
      if (!owner) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_ASSET_OWNER",
          message: "Custodian aset baru harus pengguna aktif pada organisasi yang sama.",
        });
      }
      nextOwnerId = owner.id;
    }

    const nextSerial =
      input.serialNo !== undefined
        ? normalizeSerialNo(input.serialNo)
        : existing.serialNo;

    if (nextSerial && nextSerial !== existing.serialNo) {
      const dupSerial = await tx.asset.findFirst({
        where: {
          organizationId: ctx.organizationId,
          serialNo: nextSerial,
          NOT: { id: existing.id },
        },
        select: { id: true },
      });
      if (dupSerial) {
        throw new AppError({
          statusCode: 409,
          code: "DUPLICATE_SERIAL_NO",
          message: `Nomor seri "${nextSerial}" sudah digunakan aset lain.`,
        });
      }
    }

    const nextAcq =
      input.acquisitionDate !== undefined
        ? input.acquisitionDate
          ? new Date(input.acquisitionDate)
          : null
        : existing.acquisitionDate;
    const nextWarranty =
      input.warrantyEndDate !== undefined
        ? input.warrantyEndDate
          ? new Date(input.warrantyEndDate)
          : null
        : existing.warrantyEndDate;
    assertAssetDatesValid(nextAcq, nextWarranty);

    const updated = await tx.asset.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        categoryId: nextCategoryId,
        serialNo: nextSerial,
        ...(input.manufacturer !== undefined
          ? { manufacturer: input.manufacturer?.trim() || null }
          : {}),
        ...(input.model !== undefined ? { model: input.model?.trim() || null } : {}),
        ...(input.locationDetail !== undefined
          ? { locationDetail: input.locationDetail?.trim() || null }
          : {}),
        ownerId: nextOwnerId,
        acquisitionDate: nextAcq,
        warrantyEndDate: nextWarranty,
        ...(input.condition !== undefined
          ? { condition: input.condition.trim().toUpperCase() }
          : {}),
        ...(input.notes !== undefined ? { notes: input.notes?.trim() || null } : {}),
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
      include: {
        category: { select: { id: true, code: true, name: true } },
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true, email: true } },
      },
    });

    const changedFields: string[] = [];
    if (updated.locationDetail !== existing.locationDetail) {
      changedFields.push("locationDetail");
    }
    if (updated.ownerId !== existing.ownerId) {
      changedFields.push("ownerId");
    }
    if (updated.condition !== existing.condition) {
      changedFields.push("condition");
    }

    const eventType =
      updated.ownerId !== existing.ownerId
        ? "ASSET_ASSIGNED"
        : updated.locationDetail !== existing.locationDetail
          ? "ASSET_LOCATION_CHANGED"
          : "ASSET_UPDATED";

    await tx.assetEvent.create({
      data: {
        assetId: updated.id,
        eventType,
        actorId: ctx.userId,
        oldStatus: existing.status,
        newStatus: updated.status,
        notes:
          changedFields.length > 0
            ? `Informasi aset diperbarui (${changedFields.join(", ")}).`
            : `Informasi aset ${updated.assetTag} diperbarui.`,
        dataClassification: updated.dataClassification,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSET_UPDATED",
      entityType: "asset",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        assetTag: updated.assetTag,
        version: updated.version,
        changedFields,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function transitionAssetStatus(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly assetId: string;
    readonly toStatus: AssetStatus;
    readonly reason: string;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "asset",
    action: "update",
  });

  if (input.toStatus === "RETIRED") {
    requirePermission(ctx, "m2.assets.manage");
  } else {
    requirePermission(ctx, "m2.assets.update");
  }

  const trimmedReason = input.reason.trim();
  if (trimmedReason.length < 5) {
    throw new AppError({
      statusCode: 422,
      code: "REASON_REQUIRED",
      message: "Alasan perubahan status aset wajib diisi minimal 5 karakter.",
      details: [{ field: "reason", issue: "Minimum 5 characters" }],
    });
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.asset.findFirst({
      where: {
        id: input.assetId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "ASSET_NOT_FOUND",
        message: "Aset tidak ditemukan.",
      });
    }

    assertUnitScope(ctx, existing.orgUnitId);
    assertOptimisticVersion(existing.version, input.version, "aset");
    assertValidAssetTransition(existing.status, input.toStatus);

    const updated = await tx.asset.update({
      where: { id: existing.id },
      data: {
        status: input.toStatus,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
      include: {
        category: { select: { id: true, code: true, name: true } },
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true, email: true } },
      },
    });

    await tx.assetEvent.create({
      data: {
        assetId: updated.id,
        eventType:
          input.toStatus === "RETIRED"
            ? "ASSET_RETIRED"
            : "ASSET_STATUS_CHANGED",
        actorId: ctx.userId,
        oldStatus: existing.status,
        newStatus: updated.status,
        notes: trimmedReason,
        dataClassification: updated.dataClassification,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action:
        input.toStatus === "RETIRED" ? "ASSET_RETIRED" : "ASSET_STATUS_CHANGED",
      entityType: "asset",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        assetTag: updated.assetTag,
        fromStatus: existing.status,
        toStatus: updated.status,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function listAssetEvents(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  assetId: string,
  params: { readonly page?: number; readonly pageSize?: number } = {},
) {
  requirePermission(ctx, "m2.assets.read");

  const asset = await prisma.asset.findFirst({
    where: {
      id: assetId,
      organizationId: ctx.organizationId,
      deletedAt: null,
    },
    select: { id: true, orgUnitId: true, status: true },
  });
  if (!asset) {
    throw new AppError({
      statusCode: 404,
      code: "ASSET_NOT_FOUND",
      message: "Aset tidak ditemukan.",
    });
  }

  assertUnitScope(ctx, asset.orgUnitId);

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 30));

  const [total, items] = await Promise.all([
    prisma.assetEvent.count({ where: { assetId: asset.id } }),
    prisma.assetEvent.findMany({
      where: { assetId: asset.id },
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { eventAt: "desc" },
      include: {
        actor: { select: { id: true, fullName: true } },
        relatedChange: {
          select: { id: true, changeNo: true, title: true, status: true },
        },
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
