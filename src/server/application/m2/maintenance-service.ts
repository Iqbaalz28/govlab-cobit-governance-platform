import type { MaintenanceStatus, Prisma, PrismaClient } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import { assertAuditorIndependence } from "@/server/domain/rbac/sod-policy";
import {
  assertAssetNotRetired,
  assertOptimisticVersion,
  assertValidMaintenanceTransition,
} from "@/server/domain/m2/asset-rules";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";

function getActorAllowedUnitIds(ctx: AuthenticatedContext): string[] {
  const units = new Set<string>();
  for (const r of ctx.roles) {
    if (r.unitId) units.add(r.unitId);
  }
  if (ctx.defaultUnitId) units.add(ctx.defaultUnitId);
  return Array.from(units);
}

export async function listMaintenanceRecords(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly assetId?: string;
    readonly status?: MaintenanceStatus;
    readonly technicianId?: string;
    readonly unitId?: string;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m2.maintenance.read");
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));

  if (params.unitId) {
    assertUnitScope(ctx, params.unitId);
  }

  const crossUnit = hasCrossUnitAccess(ctx);
  const allowedUnits = getActorAllowedUnitIds(ctx);
  if (!crossUnit && allowedUnits.length === 0) {
    return { items: [], pagination: { page, pageSize, total: 0, totalPages: 1 } };
  }

  const where: Prisma.MaintenanceRecordWhereInput = {
    asset: { organizationId: ctx.organizationId },
    ...(params.unitId
      ? { orgUnitId: params.unitId }
      : !crossUnit
        ? { orgUnitId: { in: allowedUnits } }
        : {}),
    ...(params.assetId ? { assetId: params.assetId } : {}),
    ...(params.status ? { status: params.status } : {}),
    ...(params.technicianId ? { technicianId: params.technicianId } : {}),
  };

  const [total, items] = await Promise.all([
    prisma.maintenanceRecord.count({ where }),
    prisma.maintenanceRecord.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        asset: {
          select: { id: true, assetTag: true, name: true, status: true },
        },
        orgUnit: { select: { id: true, code: true, name: true } },
        technician: { select: { id: true, fullName: true, email: true } },
        evidence: { select: { id: true, evidenceCode: true, title: true } },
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

export async function getMaintenanceDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  maintenanceId: string,
) {
  requirePermission(ctx, "m2.maintenance.read");

  const record = await prisma.maintenanceRecord.findFirst({
    where: {
      id: maintenanceId,
      asset: { organizationId: ctx.organizationId },
    },
    include: {
      asset: {
        select: {
          id: true,
          assetTag: true,
          name: true,
          status: true,
          condition: true,
          orgUnitId: true,
        },
      },
      orgUnit: { select: { id: true, code: true, name: true } },
      technician: { select: { id: true, fullName: true, email: true } },
      createdBy: { select: { id: true, fullName: true } },
      evidence: { select: { id: true, evidenceCode: true, title: true } },
    },
  });

  if (!record) {
    throw new AppError({
      statusCode: 404,
      code: "MAINTENANCE_NOT_FOUND",
      message: "Catatan pemeliharaan aset tidak ditemukan.",
    });
  }

  assertUnitScope(ctx, record.orgUnitId);
  return record;
}

export async function createMaintenanceRecord(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly assetId: string;
    readonly technicianId?: string;
    readonly maintenanceType: "PREVENTIVE" | "CORRECTIVE" | "INSPECTION";
    readonly scheduledFor?: string | null;
    readonly summary: string;
    readonly nextDueDate?: string | null;
    readonly evidenceId?: string | null;
    readonly startImmediately?: boolean;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "maintenance",
    action: "create",
  });
  requirePermission(ctx, "m2.maintenance.create");

  const summary = input.summary.trim();
  if (summary.length < 5) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_MAINTENANCE_SUMMARY",
      message: "Deskripsi pemeliharaan wajib diisi minimal 5 karakter.",
      details: [{ field: "summary", issue: "Minimum 5 characters" }],
    });
  }

  const targetTechnicianId = input.technicianId ?? ctx.userId;
  if (targetTechnicianId !== ctx.userId) {
    requirePermission(ctx, "m2.maintenance.assign");
  }

  return prisma.$transaction(async (tx) => {
    const asset = await tx.asset.findFirst({
      where: {
        id: input.assetId,
        organizationId: ctx.organizationId,
        deletedAt: null,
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
    assertAssetNotRetired(asset.status);

    const technician = await tx.user.findFirst({
      where: {
        id: targetTechnicianId,
        organizationId: ctx.organizationId,
        status: "ACTIVE",
      },
    });
    if (!technician) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TECHNICIAN",
        message: "Teknisi yang ditugaskan harus pengguna aktif pada organisasi yang sama.",
      });
    }

    if (input.evidenceId) {
      const ev = await tx.evidenceRecord.findFirst({
        where: { id: input.evidenceId, orgUnitId: asset.orgUnitId },
        select: { id: true },
      });
      if (!ev) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_EVIDENCE_REFERENCE",
          message: "Bukti pendukung tidak ditemukan pada unit yang sesuai.",
        });
      }
    }

    const now = new Date();
    const initialStatus: MaintenanceStatus = input.startImmediately
      ? "IN_PROGRESS"
      : "SCHEDULED";

    const record = await tx.maintenanceRecord.create({
      data: {
        assetId: asset.id,
        orgUnitId: asset.orgUnitId,
        technicianId: technician.id,
        maintenanceType: input.maintenanceType,
        status: initialStatus,
        scheduledFor: input.scheduledFor ? new Date(input.scheduledFor) : now,
        performedAt: input.startImmediately ? now : null,
        summary,
        resultStatus: input.startImmediately ? "IN_PROGRESS" : "SCHEDULED",
        nextDueDate: input.nextDueDate ? new Date(input.nextDueDate) : null,
        evidenceId: input.evidenceId ?? null,
        dataClassification: asset.dataClassification,
        createdById: ctx.userId,
      },
      include: {
        asset: { select: { id: true, assetTag: true, name: true, status: true } },
        technician: { select: { id: true, fullName: true, email: true } },
      },
    });

    // If maintenance starts immediately on an ACTIVE asset, move asset to IN_REPAIR deterministically
    let newAssetStatus = asset.status;
    if (input.startImmediately && asset.status === "ACTIVE") {
      await tx.asset.update({
        where: { id: asset.id },
        data: {
          status: "IN_REPAIR",
          updatedById: ctx.userId,
          version: { increment: 1 },
        },
      });
      newAssetStatus = "IN_REPAIR";
    }

    await tx.assetEvent.create({
      data: {
        assetId: asset.id,
        eventType: input.startImmediately
          ? "MAINTENANCE_STARTED"
          : "MAINTENANCE_SCHEDULED",
        actorId: ctx.userId,
        oldStatus: asset.status,
        newStatus: newAssetStatus,
        notes: `[${input.maintenanceType}] ${summary}`,
        dataClassification: asset.dataClassification,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ASSET_MAINTENANCE_LOGGED",
      entityType: "maintenance_record",
      entityId: record.id,
      orgUnitId: asset.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        assetId: asset.id,
        assetTag: asset.assetTag,
        maintenanceType: record.maintenanceType,
        status: record.status,
        technicianId: technician.id,
      },
      dataClassification: asset.dataClassification,
    });

    return record;
  });
}

export async function assignMaintenanceTechnician(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly maintenanceId: string;
    readonly technicianId: string;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "maintenance",
    action: "update",
  });
  requirePermission(ctx, "m2.maintenance.assign");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.maintenanceRecord.findFirst({
      where: {
        id: input.maintenanceId,
        asset: { organizationId: ctx.organizationId },
      },
      include: { asset: true },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "MAINTENANCE_NOT_FOUND",
        message: "Catatan pemeliharaan aset tidak ditemukan.",
      });
    }

    assertUnitScope(ctx, existing.orgUnitId);
    assertOptimisticVersion(existing.version, input.version, "pemeliharaan");

    if (existing.status === "COMPLETED" || existing.status === "CANCELLED") {
      throw new AppError({
        statusCode: 422,
        code: "MAINTENANCE_CLOSED",
        message: "Pemeliharaan yang sudah selesai atau dibatalkan tidak dapat ditugaskan ulang.",
      });
    }

    const technician = await tx.user.findFirst({
      where: {
        id: input.technicianId,
        organizationId: ctx.organizationId,
        status: "ACTIVE",
      },
    });
    if (!technician) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TECHNICIAN",
        message: "Teknisi yang dipilih tidak aktif atau di luar organisasi.",
      });
    }

    const updated = await tx.maintenanceRecord.update({
      where: { id: existing.id },
      data: {
        technicianId: technician.id,
        version: { increment: 1 },
      },
      include: {
        asset: { select: { id: true, assetTag: true, name: true, status: true } },
        technician: { select: { id: true, fullName: true, email: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "MAINTENANCE_ASSIGNED",
      entityType: "maintenance_record",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        assetTag: existing.asset.assetTag,
        previousTechnicianId: existing.technicianId,
        newTechnicianId: technician.id,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function updateMaintenanceStatus(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly maintenanceId: string;
    readonly toStatus: MaintenanceStatus;
    readonly resultNotes?: string | null;
    readonly resultStatus?: string | null;
    readonly nextDueDate?: string | null;
    readonly evidenceId?: string | null;
    readonly assetConditionAfter?: string | null;
    readonly restoreAssetToActive?: boolean;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "maintenance",
    action: "update",
  });
  requirePermission(ctx, "m2.maintenance.update");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.maintenanceRecord.findFirst({
      where: {
        id: input.maintenanceId,
        asset: { organizationId: ctx.organizationId },
      },
      include: { asset: true },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "MAINTENANCE_NOT_FOUND",
        message: "Catatan pemeliharaan aset tidak ditemukan.",
      });
    }

    assertUnitScope(ctx, existing.orgUnitId);
    assertOptimisticVersion(existing.version, input.version, "pemeliharaan");

    // Non-assigners (pure Technicians) may only progress/complete their own assigned maintenance
    const canManageAny = ctx.permissions.has("m2.maintenance.assign");
    if (!canManageAny && existing.technicianId !== ctx.userId) {
      throw new AppError({
        statusCode: 403,
        code: "MAINTENANCE_NOT_ASSIGNED_TO_ACTOR",
        message:
          "Hanya teknisi yang ditugaskan atau Kepala Lab yang berwenang memperbarui pemeliharaan ini.",
      });
    }

    assertValidMaintenanceTransition(existing.status, input.toStatus);

    if (input.toStatus === "COMPLETED") {
      const notes = input.resultNotes?.trim() ?? "";
      if (notes.length < 5) {
        throw new AppError({
          statusCode: 422,
          code: "RESULT_NOTES_REQUIRED",
          message:
            "Penyelesaian pemeliharaan wajib menyertakan catatan hasil minimal 5 karakter.",
          details: [{ field: "resultNotes", issue: "Minimum 5 characters" }],
        });
      }
    }

    if (input.evidenceId) {
      const ev = await tx.evidenceRecord.findFirst({
        where: { id: input.evidenceId, orgUnitId: existing.orgUnitId },
        select: { id: true },
      });
      if (!ev) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_EVIDENCE_REFERENCE",
          message: "Bukti pendukung tidak ditemukan pada unit yang sesuai.",
        });
      }
    }

    const now = new Date();
    const updated = await tx.maintenanceRecord.update({
      where: { id: existing.id },
      data: {
        status: input.toStatus,
        performedAt:
          input.toStatus === "IN_PROGRESS"
            ? existing.performedAt ?? now
            : existing.performedAt,
        completedAt: input.toStatus === "COMPLETED" ? now : existing.completedAt,
        resultNotes:
          input.resultNotes !== undefined
            ? input.resultNotes?.trim() || null
            : existing.resultNotes,
        resultStatus:
          input.resultStatus?.trim().toUpperCase() ??
          (input.toStatus === "COMPLETED"
            ? "SUCCESS"
            : input.toStatus === "CANCELLED"
              ? "CANCELLED"
              : "IN_PROGRESS"),
        nextDueDate:
          input.nextDueDate !== undefined
            ? input.nextDueDate
              ? new Date(input.nextDueDate)
              : null
            : existing.nextDueDate,
        evidenceId:
          input.evidenceId !== undefined ? input.evidenceId : existing.evidenceId,
        version: { increment: 1 },
      },
      include: {
        asset: { select: { id: true, assetTag: true, name: true, status: true } },
        technician: { select: { id: true, fullName: true, email: true } },
      },
    });

    // Synchronize asset status through validated business rules
    const prevAssetStatus = existing.asset.status;
    let nextAssetStatus = prevAssetStatus;
    const assetUpdateData: Prisma.AssetUpdateInput = {};

    if (input.toStatus === "IN_PROGRESS" && prevAssetStatus === "ACTIVE") {
      nextAssetStatus = "IN_REPAIR";
      assetUpdateData.status = "IN_REPAIR";
    } else if (
      input.toStatus === "COMPLETED" &&
      prevAssetStatus === "IN_REPAIR" &&
      (input.restoreAssetToActive ?? true)
    ) {
      nextAssetStatus = "ACTIVE";
      assetUpdateData.status = "ACTIVE";
    }

    if (input.assetConditionAfter && prevAssetStatus !== "RETIRED") {
      assetUpdateData.condition = input.assetConditionAfter.trim().toUpperCase();
    }

    if (Object.keys(assetUpdateData).length > 0) {
      await tx.asset.update({
        where: { id: existing.assetId },
        data: {
          ...assetUpdateData,
          updatedBy: { connect: { id: ctx.userId } },
          version: { increment: 1 },
        },
      });
    }

    const eventType =
      input.toStatus === "IN_PROGRESS"
        ? "MAINTENANCE_STARTED"
        : input.toStatus === "COMPLETED"
          ? "MAINTENANCE_COMPLETED"
          : "MAINTENANCE_CANCELLED";

    await tx.assetEvent.create({
      data: {
        assetId: existing.assetId,
        eventType,
        actorId: ctx.userId,
        oldStatus: prevAssetStatus,
        newStatus: nextAssetStatus,
        notes:
          input.resultNotes?.trim() ||
          `Status pemeliharaan berubah: ${existing.status} -> ${input.toStatus}.`,
        dataClassification: existing.dataClassification,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action:
        input.toStatus === "COMPLETED"
          ? "MAINTENANCE_COMPLETED"
          : "MAINTENANCE_STATUS_UPDATED",
      entityType: "maintenance_record",
      entityId: updated.id,
      orgUnitId: existing.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        assetTag: existing.asset.assetTag,
        fromStatus: existing.status,
        toStatus: updated.status,
        assetStatusTransition:
          prevAssetStatus !== nextAssetStatus
            ? `${prevAssetStatus}->${nextAssetStatus}`
            : null,
      },
      dataClassification: existing.dataClassification,
    });

    return updated;
  });
}
