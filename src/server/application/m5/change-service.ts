import type {
  ChangeApprovalDecision,
  ChangeStatus,
  ChangeType,
  DataClassification,
  PriorityLevel,
  Prisma,
  PrismaClient,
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
import { assertOptimisticVersion } from "@/server/domain/m2/asset-rules";
import {
  assertChangeSubmissionReadiness,
  assertClosureReadiness,
  assertImplementationReadiness,
  assertImplementationResultValid,
  assertValidChangeClassification,
  assertValidChangeTransition,
  assertValidScheduleWindow,
  formatChangeNumber,
} from "@/server/domain/m5/change-rules";
import {
  assertAdminGovernanceSeparation,
  assertAuditorIndependence,
  assertChangeApprovalSoD,
} from "@/server/domain/rbac/sod-policy";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import {
  createStorageAdapter,
  type StorageAdapter,
} from "@/server/infrastructure/storage/storage-adapter";

export interface ImpactedResourceInput {
  readonly assetId?: string | null;
  readonly serviceId?: string | null;
  readonly impactNotes?: string | null;
}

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

function parseOptionalTimestamp(raw?: string | null): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TIMESTAMP",
      message: "Format tanggal dan waktu jadwal tidak valid.",
    });
  }
  return parsed;
}

async function nextChangeNumber(
  tx: Prisma.TransactionClient,
  now: Date,
): Promise<string> {
  const year = now.getUTCFullYear();
  const prefix = `CHG-${year}`;

  await tx.ticketSequence.upsert({
    where: { prefix },
    update: {},
    create: { prefix, lastNumber: 0 },
  });

  const rows = await tx.$queryRaw<Array<{ last_number: number }>>`
    SELECT last_number FROM ticket_sequences WHERE prefix = ${prefix} FOR UPDATE
  `;
  const nextSeq = (rows[0]?.last_number ?? 0) + 1;

  await tx.ticketSequence.update({
    where: { prefix },
    data: { lastNumber: nextSeq },
  });

  return formatChangeNumber(year, nextSeq);
}

async function validateAndNormalizeImpactedResources(
  tx: Prisma.TransactionClient,
  params: {
    readonly organizationId: string;
    readonly orgUnitId: string;
    readonly resources: ReadonlyArray<ImpactedResourceInput>;
  },
): Promise<
  ReadonlyArray<{
    readonly assetId: string | null;
    readonly serviceId: string | null;
    readonly impactNotes: string | null;
  }>
> {
  const seenAssets = new Set<string>();
  const seenServices = new Set<string>();
  const normalized: Array<{
    assetId: string | null;
    serviceId: string | null;
    impactNotes: string | null;
  }> = [];

  for (const item of params.resources) {
    const assetId = item.assetId ?? null;
    const serviceId = item.serviceId ?? null;
    if (!assetId && !serviceId) {
      throw new AppError({
        statusCode: 422,
        code: "IMPACTED_TARGET_REQUIRED",
        message: "Setiap entri dampak wajib merujuk minimal satu aset atau layanan.",
      });
    }

    if (assetId) {
      if (seenAssets.has(assetId)) continue;
      const asset = await tx.asset.findUnique({
        where: { id: assetId },
        select: {
          id: true,
          organizationId: true,
          orgUnitId: true,
          status: true,
          deletedAt: true,
        },
      });
      if (!asset || asset.deletedAt || asset.organizationId !== params.organizationId) {
        throw new AppError({
          statusCode: 404,
          code: "ASSET_NOT_FOUND",
          message: "Aset terdampak tidak ditemukan.",
        });
      }
      if (asset.orgUnitId !== params.orgUnitId) {
        throw new AppError({
          statusCode: 422,
          code: "CROSS_UNIT_ASSET_FORBIDDEN",
          message:
            "Aset terdampak harus berada pada unit organisasi yang sama dengan permintaan perubahan.",
        });
      }
      if (asset.status === "RETIRED") {
        throw new AppError({
          statusCode: 422,
          code: "ASSET_RETIRED",
          message: "Aset berstatus RETIRED tidak dapat ditautkan ke perubahan baru.",
        });
      }
      seenAssets.add(assetId);
    }

    if (serviceId) {
      if (seenServices.has(serviceId)) continue;
      const service = await tx.service.findUnique({
        where: { id: serviceId },
        select: {
          id: true,
          organizationId: true,
          orgUnitId: true,
          status: true,
        },
      });
      if (!service || service.organizationId !== params.organizationId) {
        throw new AppError({
          statusCode: 404,
          code: "SERVICE_NOT_FOUND",
          message: "Layanan terdampak tidak ditemukan.",
        });
      }
      if (service.orgUnitId !== params.orgUnitId) {
        throw new AppError({
          statusCode: 422,
          code: "CROSS_UNIT_SERVICE_FORBIDDEN",
          message:
            "Layanan terdampak harus berada pada unit organisasi yang sama dengan permintaan perubahan.",
        });
      }
      if (service.status === "RETIRED") {
        throw new AppError({
          statusCode: 422,
          code: "SERVICE_RETIRED",
          message: "Layanan berstatus RETIRED tidak dapat ditautkan ke perubahan baru.",
        });
      }
      seenServices.add(serviceId);
    }

    normalized.push({
      assetId,
      serviceId,
      impactNotes: item.impactNotes?.trim() || null,
    });
  }

  return normalized;
}

async function validateLinkedRiskAndIncident(
  tx: Prisma.TransactionClient,
  params: {
    readonly organizationId: string;
    readonly orgUnitId: string;
    readonly relatedRiskId?: string | null;
    readonly relatedIncidentId?: string | null;
    readonly ownerId?: string | null;
  },
): Promise<void> {
  if (params.relatedRiskId) {
    const risk = await tx.risk.findUnique({
      where: { id: params.relatedRiskId },
      select: { id: true, organizationId: true, orgUnitId: true },
    });
    if (!risk || risk.organizationId !== params.organizationId) {
      throw new AppError({
        statusCode: 404,
        code: "RELATED_RISK_NOT_FOUND",
        message: "Risiko terkait (M4) tidak ditemukan.",
      });
    }
    if (risk.orgUnitId !== params.orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "CROSS_UNIT_RISK_FORBIDDEN",
        message: "Risiko terkait harus berada pada unit organisasi yang sama.",
      });
    }
  }

  if (params.relatedIncidentId) {
    const inc = await tx.incident.findUnique({
      where: { id: params.relatedIncidentId },
      select: { id: true, organizationId: true, orgUnitId: true },
    });
    if (!inc || inc.organizationId !== params.organizationId) {
      throw new AppError({
        statusCode: 404,
        code: "RELATED_INCIDENT_NOT_FOUND",
        message: "Insiden terkait (M3) tidak ditemukan.",
      });
    }
    if (inc.orgUnitId !== params.orgUnitId) {
      throw new AppError({
        statusCode: 422,
        code: "CROSS_UNIT_INCIDENT_FORBIDDEN",
        message: "Insiden terkait harus berada pada unit organisasi yang sama.",
      });
    }
  }

  if (params.ownerId) {
    const owner = await tx.user.findUnique({
      where: { id: params.ownerId },
      select: { id: true, organizationId: true, status: true },
    });
    if (!owner || owner.organizationId !== params.organizationId || owner.status !== "ACTIVE") {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_CHANGE_OWNER",
        message: "Pemilik atau pelaksana perubahan harus merupakan pengguna aktif.",
      });
    }
  }
}

// ============================================================================
// 1. List, Summary & Detail
// ============================================================================

export async function listChangeRequests(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly orgUnitId?: string;
    readonly status?: ChangeStatus;
    readonly changeType?: ChangeType;
    readonly riskLevel?: PriorityLevel;
    readonly relatedRiskId?: string;
    readonly dataClassification?: DataClassification;
    readonly search?: string;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m5.change.read");

  const unitFilter = buildUnitFilter(ctx, params.orgUnitId);
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
  const search = params.search?.trim();

  const where: Prisma.ChangeRequestWhereInput = {
    organizationId: ctx.organizationId,
    ...(unitFilter !== undefined ? { orgUnitId: unitFilter } : {}),
    ...(params.status ? { status: params.status } : {}),
    ...(params.changeType ? { changeType: params.changeType } : {}),
    ...(params.riskLevel ? { riskLevel: params.riskLevel } : {}),
    ...(params.relatedRiskId ? { relatedRiskId: params.relatedRiskId } : {}),
    ...(params.dataClassification
      ? { dataClassification: params.dataClassification }
      : {}),
    ...(search
      ? {
          OR: [
            { changeNo: { contains: search, mode: "insensitive" } },
            { title: { contains: search, mode: "insensitive" } },
            { reason: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.changeRequest.count({ where }),
    prisma.changeRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        proposer: { select: { id: true, fullName: true, email: true } },
        owner: { select: { id: true, fullName: true, email: true } },
        relatedRisk: {
          select: { id: true, riskCode: true, title: true, currentLevel: true },
        },
        relatedIncident: {
          select: { id: true, incidentNo: true, title: true },
        },
        _count: {
          select: { impactedAssets: true, approvals: true, implementations: true },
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

export async function getChangeOperationalSummary(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly orgUnitId?: string;
    readonly dataClassification?: DataClassification;
  } = {},
) {
  requirePermission(ctx, "m5.change.read");

  const unitFilter = buildUnitFilter(ctx, params.orgUnitId);
  const classification =
    params.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  const where: Prisma.ChangeRequestWhereInput = {
    organizationId: ctx.organizationId,
    dataClassification: classification,
    ...(unitFilter !== undefined ? { orgUnitId: unitFilter } : {}),
  };

  const [rows, configEventCount] = await Promise.all([
    prisma.changeRequest.findMany({
      where,
      select: { id: true, status: true, changeType: true, riskLevel: true },
    }),
    prisma.assetEvent.count({
      where: {
        eventType: "CONFIGURATION_CHANGE",
        relatedChange: where,
      },
    }),
  ]);

  const byStatus: Record<ChangeStatus, number> = {
    DRAFT: 0,
    SUBMITTED: 0,
    UNDER_REVIEW: 0,
    APPROVED: 0,
    REJECTED: 0,
    REVISION_REQUIRED: 0,
    SCHEDULED: 0,
    IMPLEMENTING: 0,
    IMPLEMENTED: 0,
    FAILED: 0,
    ROLLED_BACK: 0,
    CLOSED: 0,
  };
  for (const r of rows) {
    byStatus[r.status] += 1;
  }

  return {
    dataClassification: classification,
    generatedAtUtc: new Date().toISOString(),
    totals: {
      totalChanges: rows.length,
      awaitingApprovalCount: byStatus.SUBMITTED + byStatus.UNDER_REVIEW,
      activeImplementationCount: byStatus.SCHEDULED + byStatus.IMPLEMENTING,
      rolledBackCount: byStatus.ROLLED_BACK,
      closedCount: byStatus.CLOSED,
      configurationEventCount: configEventCount,
    },
    byStatus,
  };
}

export async function getChangeRequestById(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
) {
  requirePermission(ctx, "m5.change.read");

  const change = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      proposer: { select: { id: true, fullName: true, email: true } },
      owner: { select: { id: true, fullName: true, email: true } },
      updatedBy: { select: { id: true, fullName: true } },
      relatedRisk: {
        select: {
          id: true,
          riskCode: true,
          title: true,
          currentLevel: true,
          status: true,
        },
      },
      relatedIncident: {
        select: {
          id: true,
          incidentNo: true,
          title: true,
          priority: true,
          status: true,
        },
      },
      impactedAssets: {
        include: {
          asset: { select: { id: true, assetTag: true, name: true, status: true } },
          service: { select: { id: true, code: true, name: true, status: true } },
        },
      },
      approvals: {
        orderBy: { decidedAt: "desc" },
        include: {
          approver: { select: { id: true, fullName: true, email: true } },
        },
      },
      implementations: {
        orderBy: { startedAt: "desc" },
        include: {
          implementer: { select: { id: true, fullName: true, email: true } },
          verifiedBy: { select: { id: true, fullName: true, email: true } },
          pirReviewer: { select: { id: true, fullName: true, email: true } },
          testEvidence: {
            select: { id: true, evidenceCode: true, title: true, sensitivityLevel: true },
          },
          rollbackEvidence: {
            select: { id: true, evidenceCode: true, title: true, sensitivityLevel: true },
          },
        },
      },
      history: {
        orderBy: { changedAt: "asc" },
        include: {
          actor: { select: { id: true, fullName: true, email: true } },
        },
      },
      assetEvents: {
        orderBy: { eventAt: "desc" },
        include: {
          asset: { select: { id: true, assetTag: true, name: true } },
          actor: { select: { id: true, fullName: true } },
        },
      },
    },
  });

  if (!change || change.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, change.orgUnitId);

  const evidenceRecords = await prisma.evidenceRecord.findMany({
    where: {
      orgUnitId: change.orgUnitId,
      entityType: "change_request",
      entityId: change.id,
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
    ...change,
    evidenceRecords,
  };
}

// ============================================================================
// 2. Create, Update, Impacted Assets & Submission
// ============================================================================

export async function createChangeRequest(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId: string;
    readonly ownerId?: string | null;
    readonly relatedRiskId?: string | null;
    readonly relatedIncidentId?: string | null;
    readonly changeType?: ChangeType;
    readonly title: string;
    readonly reason: string;
    readonly scopeDescription: string;
    readonly impactAnalysis: string;
    readonly implementationPlan?: string | null;
    readonly riskLevel: PriorityLevel;
    readonly scheduledStart?: string | null;
    readonly scheduledEnd?: string | null;
    readonly testPlan?: string | null;
    readonly rollbackPlan?: string | null;
    readonly impactedResources?: ReadonlyArray<ImpactedResourceInput>;
    readonly dataClassification?: DataClassification;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_requests",
    action: "create",
  });
  requirePermission(ctx, "m5.change.create");
  assertUnitScope(ctx, input.orgUnitId);

  const changeType = input.changeType ?? "NORMAL";
  assertValidChangeClassification(changeType, input.riskLevel);

  const scheduledStart = parseOptionalTimestamp(input.scheduledStart);
  const scheduledEnd = parseOptionalTimestamp(input.scheduledEnd);
  assertValidScheduleWindow(scheduledStart, scheduledEnd);

  const orgUnit = await prisma.organizationalUnit.findUnique({
    where: { id: input.orgUnitId },
    select: { id: true, organizationId: true, deletedAt: true },
  });
  if (!orgUnit || orgUnit.deletedAt || orgUnit.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "ORG_UNIT_NOT_FOUND",
      message: "Unit organisasi tidak ditemukan.",
    });
  }

  const classification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    await validateLinkedRiskAndIncident(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: input.orgUnitId,
      relatedRiskId: input.relatedRiskId,
      relatedIncidentId: input.relatedIncidentId,
      ownerId: input.ownerId,
    });

    const normalizedImpacts = await validateAndNormalizeImpactedResources(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: input.orgUnitId,
      resources: input.impactedResources ?? [],
    });

    const now = new Date();
    const changeNo = await nextChangeNumber(tx, now);

    const created = await tx.changeRequest.create({
      data: {
        changeNo,
        organizationId: ctx.organizationId,
        orgUnitId: input.orgUnitId,
        proposerId: ctx.userId,
        ownerId: input.ownerId ?? null,
        relatedRiskId: input.relatedRiskId ?? null,
        relatedIncidentId: input.relatedIncidentId ?? null,
        changeType,
        title: input.title.trim(),
        reason: input.reason.trim(),
        scopeDescription: input.scopeDescription.trim(),
        impactAnalysis: input.impactAnalysis.trim(),
        implementationPlan: input.implementationPlan?.trim() || null,
        riskLevel: input.riskLevel,
        scheduledStart,
        scheduledEnd,
        testPlan: input.testPlan?.trim() || null,
        rollbackPlan: input.rollbackPlan?.trim() || null,
        status: "DRAFT",
        dataClassification: classification,
      },
    });

    if (normalizedImpacts.length > 0) {
      await tx.changeImpactedAsset.createMany({
        data: normalizedImpacts.map((imp) => ({
          changeRequestId: created.id,
          assetId: imp.assetId,
          serviceId: imp.serviceId,
          impactNotes: imp.impactNotes,
        })),
      });
    }

    await tx.changeHistory.create({
      data: {
        changeRequestId: created.id,
        actorId: ctx.userId,
        fromStatus: null,
        toStatus: "DRAFT",
        comment: `Draft permintaan perubahan (${changeType}, risiko ${created.riskLevel}) dibuat.`,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_CREATED",
      entityType: "change_request",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: created.changeNo,
        changeType: created.changeType,
        riskLevel: created.riskLevel,
        relatedRiskId: created.relatedRiskId,
        impactedCount: normalizedImpacts.length,
      },
      dataClassification: classification,
    });

    return created;
  });
}

export async function updateChangeRequest(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly ownerId?: string | null;
    readonly relatedRiskId?: string | null;
    readonly relatedIncidentId?: string | null;
    readonly changeType?: ChangeType;
    readonly title?: string;
    readonly reason?: string;
    readonly scopeDescription?: string;
    readonly impactAnalysis?: string;
    readonly implementationPlan?: string | null;
    readonly riskLevel?: PriorityLevel;
    readonly scheduledStart?: string | null;
    readonly scheduledEnd?: string | null;
    readonly testPlan?: string | null;
    readonly rollbackPlan?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_requests",
    action: "update",
  });
  requirePermission(ctx, "m5.change.update");

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "permintaan perubahan");

  if (existing.status !== "DRAFT" && existing.status !== "REVISION_REQUIRED") {
    throw new AppError({
      statusCode: 422,
      code: "CHANGE_NOT_EDITABLE",
      message: `Permintaan perubahan berstatus ${existing.status} tidak dapat disunting langsung.`,
    });
  }

  const nextType = input.changeType ?? existing.changeType;
  const nextRiskLevel = input.riskLevel ?? existing.riskLevel;
  assertValidChangeClassification(nextType, nextRiskLevel);

  const nextStart =
    input.scheduledStart !== undefined
      ? parseOptionalTimestamp(input.scheduledStart)
      : existing.scheduledStart;
  const nextEnd =
    input.scheduledEnd !== undefined
      ? parseOptionalTimestamp(input.scheduledEnd)
      : existing.scheduledEnd;
  assertValidScheduleWindow(nextStart, nextEnd);

  return prisma.$transaction(async (tx) => {
    await validateLinkedRiskAndIncident(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      relatedRiskId:
        input.relatedRiskId !== undefined ? input.relatedRiskId : undefined,
      relatedIncidentId:
        input.relatedIncidentId !== undefined ? input.relatedIncidentId : undefined,
      ownerId: input.ownerId !== undefined ? input.ownerId : undefined,
    });

    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
        ...(input.relatedRiskId !== undefined
          ? { relatedRiskId: input.relatedRiskId }
          : {}),
        ...(input.relatedIncidentId !== undefined
          ? { relatedIncidentId: input.relatedIncidentId }
          : {}),
        changeType: nextType,
        riskLevel: nextRiskLevel,
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.reason !== undefined ? { reason: input.reason.trim() } : {}),
        ...(input.scopeDescription !== undefined
          ? { scopeDescription: input.scopeDescription.trim() }
          : {}),
        ...(input.impactAnalysis !== undefined
          ? { impactAnalysis: input.impactAnalysis.trim() }
          : {}),
        ...(input.implementationPlan !== undefined
          ? { implementationPlan: input.implementationPlan?.trim() || null }
          : {}),
        scheduledStart: nextStart,
        scheduledEnd: nextEnd,
        ...(input.testPlan !== undefined
          ? { testPlan: input.testPlan?.trim() || null }
          : {}),
        ...(input.rollbackPlan !== undefined
          ? { rollbackPlan: input.rollbackPlan?.trim() || null }
          : {}),
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_UPDATED",
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: updated.changeNo,
        version: updated.version,
        changeType: updated.changeType,
        riskLevel: updated.riskLevel,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function updateChangeImpactAnalysis(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly impactAnalysis?: string;
    readonly relatedRiskId?: string | null;
    readonly relatedIncidentId?: string | null;
    readonly impactedResources: ReadonlyArray<ImpactedResourceInput>;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_impacted_assets",
    action: "update",
  });
  requirePermission(ctx, "m5.change.update");

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "analisis dampak perubahan");

  if (existing.status !== "DRAFT" && existing.status !== "REVISION_REQUIRED") {
    throw new AppError({
      statusCode: 422,
      code: "IMPACT_LOCKED_AFTER_SUBMISSION",
      message:
        "Analisis dampak dan objek terdampak hanya dapat diubah saat status DRAFT atau REVISION_REQUIRED.",
    });
  }

  return prisma.$transaction(async (tx) => {
    await validateLinkedRiskAndIncident(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      relatedRiskId:
        input.relatedRiskId !== undefined ? input.relatedRiskId : undefined,
      relatedIncidentId:
        input.relatedIncidentId !== undefined ? input.relatedIncidentId : undefined,
    });

    const normalized = await validateAndNormalizeImpactedResources(tx, {
      organizationId: ctx.organizationId,
      orgUnitId: existing.orgUnitId,
      resources: input.impactedResources,
    });

    await tx.changeImpactedAsset.deleteMany({
      where: { changeRequestId: existing.id },
    });

    if (normalized.length > 0) {
      await tx.changeImpactedAsset.createMany({
        data: normalized.map((imp) => ({
          changeRequestId: existing.id,
          assetId: imp.assetId,
          serviceId: imp.serviceId,
          impactNotes: imp.impactNotes,
        })),
      });
    }

    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        ...(input.impactAnalysis !== undefined
          ? { impactAnalysis: input.impactAnalysis.trim() }
          : {}),
        ...(input.relatedRiskId !== undefined
          ? { relatedRiskId: input.relatedRiskId }
          : {}),
        ...(input.relatedIncidentId !== undefined
          ? { relatedIncidentId: input.relatedIncidentId }
          : {}),
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
      include: {
        impactedAssets: {
          include: {
            asset: { select: { id: true, assetTag: true, name: true } },
            service: { select: { id: true, code: true, name: true } },
          },
        },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_IMPACT_UPDATED",
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: updated.changeNo,
        impactedCount: normalized.length,
        relatedRiskId: updated.relatedRiskId,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function submitChangeRequest(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly comment?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_requests",
    action: "update",
  });
  requirePermission(ctx, "m5.change.submit");

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: { _count: { select: { impactedAssets: true } } },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "permintaan perubahan");

  assertValidChangeTransition(existing.status, "SUBMITTED");

  assertChangeSubmissionReadiness({
    changeType: existing.changeType,
    riskLevel: existing.riskLevel,
    reason: existing.reason,
    scopeDescription: existing.scopeDescription,
    impactAnalysis: existing.impactAnalysis,
    implementationPlan: existing.implementationPlan,
    testPlan: existing.testPlan,
    rollbackPlan: existing.rollbackPlan,
    relatedRiskId: existing.relatedRiskId,
    impactedCount: existing._count.impactedAssets,
  });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        status: "SUBMITTED",
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await tx.changeHistory.create({
      data: {
        changeRequestId: updated.id,
        actorId: ctx.userId,
        fromStatus: existing.status,
        toStatus: "SUBMITTED",
        comment:
          input.comment?.trim() ||
          "Permintaan perubahan memenuhi syarat kelengkapan dan diajukan untuk persetujuan.",
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_SUBMITTED",
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: updated.changeNo,
        fromStatus: existing.status,
        riskLevel: updated.riskLevel,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

// ============================================================================
// 3. Review, Approval & SoD Enforcement (SOD-01 & SOD-04)
// ============================================================================

export async function beginChangeReview(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly comment?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_requests",
    action: "update",
  });
  assertAdminGovernanceSeparation({
    actorRoles: ctx.roleCodes,
    action: "change.approve",
  });
  requirePermission(ctx, "m5.change.approve");

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "permintaan perubahan");
  assertValidChangeTransition(existing.status, "UNDER_REVIEW");

  return prisma.$transaction(async (tx) => {
    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        status: "UNDER_REVIEW",
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await tx.changeHistory.create({
      data: {
        changeRequestId: updated.id,
        actorId: ctx.userId,
        fromStatus: existing.status,
        toStatus: "UNDER_REVIEW",
        comment:
          input.comment?.trim() || "Penelaahan persetujuan perubahan dimulai.",
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_UNDER_REVIEW",
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: { changeNo: updated.changeNo, version: updated.version },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function decideChangeApproval(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly decision: ChangeApprovalDecision;
    readonly comment: string;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_approvals",
    action: "create",
  });

  // SOD-04: Pure SUPER_ADMIN cannot execute governance change approval decisions
  assertAdminGovernanceSeparation({
    actorRoles: ctx.roleCodes,
    action: "change.approve",
  });
  requirePermission(ctx, "m5.change.approve");

  const commentTrimmed = input.comment.trim();
  if (commentTrimmed.length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "APPROVAL_COMMENT_REQUIRED",
      message: "Keputusan persetujuan wajib disertai catatan alasan minimal 10 karakter.",
      details: [{ field: "comment", issue: "Minimal 10 karakter diperlukan" }],
    });
  }

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: { _count: { select: { impactedAssets: true } } },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "permintaan perubahan");

  // Hard SoD Guard (SOD-01): Record persistent CHANGE_SOD_BLOCKED audit before throwing 403
  if (ctx.userId === existing.proposerId) {
    await recordAuditEvent(prisma, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_SOD_BLOCKED",
      entityType: "change_request",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: existing.changeNo,
        attemptedDecision: input.decision,
        rule: "SOD-01",
      },
      dataClassification: existing.dataClassification,
    });
  }

  assertChangeApprovalSoD({
    proposerId: existing.proposerId,
    approverId: ctx.userId,
    approverRoles: ctx.roleCodes,
  });

  const targetStatus: ChangeStatus = input.decision;
  assertValidChangeTransition(existing.status, targetStatus);

  // Double-check BR-RULE-15 completeness before granting APPROVED
  if (input.decision === "APPROVED") {
    assertChangeSubmissionReadiness({
      changeType: existing.changeType,
      riskLevel: existing.riskLevel,
      reason: existing.reason,
      scopeDescription: existing.scopeDescription,
      impactAnalysis: existing.impactAnalysis,
      implementationPlan: existing.implementationPlan,
      testPlan: existing.testPlan,
      rollbackPlan: existing.rollbackPlan,
      relatedRiskId: existing.relatedRiskId,
      impactedCount: existing._count.impactedAssets,
    });
  }

  return prisma.$transaction(async (tx) => {
    const approval = await tx.changeApproval.create({
      data: {
        changeRequestId: existing.id,
        approverId: ctx.userId,
        decision: input.decision,
        comment: commentTrimmed,
        changeVersion: existing.version,
      },
      include: {
        approver: { select: { id: true, fullName: true, email: true } },
      },
    });

    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        status: targetStatus,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await tx.changeHistory.create({
      data: {
        changeRequestId: updated.id,
        actorId: ctx.userId,
        fromStatus: existing.status,
        toStatus: targetStatus,
        comment: `${input.decision}: ${commentTrimmed}`,
      },
    });

    const action =
      input.decision === "APPROVED"
        ? "CHANGE_APPROVED"
        : input.decision === "REJECTED"
          ? "CHANGE_REJECTED"
          : "CHANGE_REVISION_REQUIRED";

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action,
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: updated.changeNo,
        approvalId: approval.id,
        decision: input.decision,
        reviewedChangeVersion: existing.version,
        newVersion: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return { change: updated, approval };
  });
}

// ============================================================================
// 4. Scheduling, Implementation, Verification, Rollback, PIR & Config History
// ============================================================================

export async function scheduleChangeRequest(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly scheduledStart: string;
    readonly scheduledEnd: string;
    readonly ownerId?: string | null;
    readonly comment?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_requests",
    action: "update",
  });
  requirePermission(ctx, "m5.change.schedule");

  const scheduledStart = parseOptionalTimestamp(input.scheduledStart);
  const scheduledEnd = parseOptionalTimestamp(input.scheduledEnd);
  assertValidScheduleWindow(scheduledStart, scheduledEnd);
  if (!scheduledStart || !scheduledEnd) {
    throw new AppError({
      statusCode: 422,
      code: "SCHEDULE_REQUIRED",
      message: "Jadwal mulai dan selesai wajib diisi.",
    });
  }

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: {
      approvals: { orderBy: { decidedAt: "desc" }, take: 1 },
    },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "permintaan perubahan");

  assertValidChangeTransition(existing.status, "SCHEDULED");
  assertImplementationReadiness({
    status: existing.status,
    currentVersion: existing.version,
    scheduledStart,
    scheduledEnd,
    latestApproval: existing.approvals[0],
    requireScheduleWindow: false,
  });

  return prisma.$transaction(async (tx) => {
    if (input.ownerId !== undefined) {
      await validateLinkedRiskAndIncident(tx, {
        organizationId: ctx.organizationId,
        orgUnitId: existing.orgUnitId,
        ownerId: input.ownerId,
      });
    }

    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        scheduledStart,
        scheduledEnd,
        ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
        status: "SCHEDULED",
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await tx.changeHistory.create({
      data: {
        changeRequestId: updated.id,
        actorId: ctx.userId,
        fromStatus: existing.status,
        toStatus: "SCHEDULED",
        comment:
          input.comment?.trim() ||
          `Dijadwalkan ${scheduledStart.toISOString()} s.d. ${scheduledEnd.toISOString()}.`,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_SCHEDULED",
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: updated.changeNo,
        scheduledStart: scheduledStart.toISOString(),
        scheduledEnd: scheduledEnd.toISOString(),
        ownerId: updated.ownerId,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function startChangeImplementation(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly preChangeTestNotes?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_implementations",
    action: "create",
  });
  requirePermission(ctx, "m5.change.implement");

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: {
      approvals: { orderBy: { decidedAt: "desc" }, take: 1 },
    },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "permintaan perubahan");

  assertValidChangeTransition(existing.status, "IMPLEMENTING");
  assertImplementationReadiness({
    status: existing.status,
    currentVersion: existing.version,
    scheduledStart: existing.scheduledStart,
    scheduledEnd: existing.scheduledEnd,
    latestApproval: existing.approvals[0],
    requireScheduleWindow: true,
  });

  return prisma.$transaction(async (tx) => {
    const implementation = await tx.changeImplementation.create({
      data: {
        changeRequestId: existing.id,
        implementerId: ctx.userId,
        outcome: "IN_PROGRESS",
        preChangeTestNotes: input.preChangeTestNotes?.trim() || null,
        dataClassification: existing.dataClassification,
      },
    });

    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        status: "IMPLEMENTING",
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await tx.changeHistory.create({
      data: {
        changeRequestId: updated.id,
        actorId: ctx.userId,
        fromStatus: existing.status,
        toStatus: "IMPLEMENTING",
        comment: "Pelaksanaan implementasi perubahan dimulai.",
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_IMPLEMENTATION_STARTED",
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: updated.changeNo,
        implementationId: implementation.id,
        implementerId: ctx.userId,
      },
      dataClassification: updated.dataClassification,
    });

    return { change: updated, implementation };
  });
}

export async function recordChangeImplementationResult(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly outcome: "IMPLEMENTED" | "FAILED" | "ROLLED_BACK";
    readonly testResultNotes: string;
    readonly rollbackNotes?: string | null;
    readonly configurationSummary?: string | null;
    readonly testEvidenceId?: string | null;
    readonly rollbackEvidenceId?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_implementations",
    action: "update",
  });
  requirePermission(ctx, "m5.change.implement");

  assertImplementationResultValid({
    outcome: input.outcome,
    testResultNotes: input.testResultNotes,
    rollbackNotes: input.rollbackNotes,
  });

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: {
      impactedAssets: {
        include: {
          asset: { select: { id: true, assetTag: true, status: true } },
          service: { select: { id: true, code: true, name: true } },
        },
      },
      implementations: { orderBy: { startedAt: "desc" }, take: 1 },
    },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "permintaan perubahan");

  assertValidChangeTransition(existing.status, input.outcome);

  const activeImpl = existing.implementations[0];
  if (!activeImpl) {
    throw new AppError({
      statusCode: 422,
      code: "IMPLEMENTATION_NOT_STARTED",
      message: "Catatan mulai implementasi perubahan belum ditemukan.",
    });
  }

  for (const evId of [input.testEvidenceId, input.rollbackEvidenceId]) {
    if (evId) {
      const ev = await prisma.evidenceRecord.findUnique({
        where: { id: evId },
        select: { id: true, orgUnitId: true },
      });
      if (!ev || ev.orgUnitId !== existing.orgUnitId) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_CHANGE_EVIDENCE",
          message: "Bukti pengujian atau rollback tidak ditemukan pada unit ini.",
        });
      }
    }
  }

  return prisma.$transaction(async (tx) => {
    const finishedAt = new Date();
    const isRollback = input.outcome === "ROLLED_BACK";

    const updatedImpl = await tx.changeImplementation.update({
      where: { id: activeImpl.id },
      data: {
        finishedAt,
        outcome: input.outcome,
        testResultNotes: input.testResultNotes.trim(),
        rollbackExecuted: isRollback,
        ...(input.rollbackNotes !== undefined
          ? { rollbackNotes: input.rollbackNotes?.trim() || null }
          : {}),
        ...(input.testEvidenceId !== undefined
          ? { testEvidenceId: input.testEvidenceId }
          : {}),
        ...(input.rollbackEvidenceId !== undefined
          ? { rollbackEvidenceId: input.rollbackEvidenceId }
          : {}),
        version: { increment: 1 },
      },
    });

    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        status: input.outcome,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await tx.changeHistory.create({
      data: {
        changeRequestId: updated.id,
        actorId: ctx.userId,
        fromStatus: existing.status,
        toStatus: input.outcome,
        comment: isRollback
          ? `Rollback manual terdokumentasi: ${input.rollbackNotes?.trim()}`
          : `Hasil implementasi (${input.outcome}): ${input.testResultNotes.trim()}`,
      },
    });

    // BR-RULE-18: Lightweight Configuration History in append-only asset_events
    let configEventsCreated = 0;
    if (input.outcome === "IMPLEMENTED" || input.outcome === "ROLLED_BACK") {
      const seenAssetIds = new Set<string>();
      for (const imp of existing.impactedAssets) {
        if (!imp.asset || seenAssetIds.has(imp.asset.id)) continue;
        seenAssetIds.add(imp.asset.id);
        const configNote = isRollback
          ? `[${existing.changeNo}] ROLLBACK KONFIGURASI: ${input.rollbackNotes?.trim()}`
          : `[${existing.changeNo}] PERUBAHAN KONFIGURASI: ${input.configurationSummary?.trim() || existing.title} — ${input.testResultNotes.trim()}`;

        await tx.assetEvent.create({
          data: {
            assetId: imp.asset.id,
            eventType: "CONFIGURATION_CHANGE",
            actorId: ctx.userId,
            relatedChangeId: updated.id,
            oldStatus: imp.asset.status,
            newStatus: imp.asset.status,
            notes: configNote,
            dataClassification: updated.dataClassification,
          },
        });
        configEventsCreated += 1;
      }
    }

    const auditAction =
      input.outcome === "IMPLEMENTED"
        ? "CHANGE_IMPLEMENTED"
        : input.outcome === "ROLLED_BACK"
          ? "CHANGE_ROLLED_BACK"
          : "CHANGE_IMPLEMENTATION_FAILED";

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: auditAction,
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: updated.changeNo,
        implementationId: updatedImpl.id,
        outcome: input.outcome,
        rollbackExecuted: isRollback,
        configurationEventsCreated: configEventsCreated,
        testEvidenceId: updatedImpl.testEvidenceId,
        rollbackEvidenceId: updatedImpl.rollbackEvidenceId,
      },
      dataClassification: updated.dataClassification,
    });

    return {
      change: updated,
      implementation: updatedImpl,
      configurationEventsCreated: configEventsCreated,
    };
  });
}

export async function verifyChangeImplementation(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly verificationNotes: string;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_implementations",
    action: "verify",
  });
  assertAdminGovernanceSeparation({
    actorRoles: ctx.roleCodes,
    action: "change.approve",
  });
  requirePermission(ctx, "m5.change.verify");

  if (input.verificationNotes.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "VERIFICATION_NOTES_REQUIRED",
      message: "Catatan verifikasi pasca-implementasi wajib diisi minimal 10 karakter.",
      details: [{ field: "verificationNotes", issue: "Minimal 10 karakter" }],
    });
  }

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: { implementations: { orderBy: { startedAt: "desc" }, take: 1 } },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);

  if (
    existing.status !== "IMPLEMENTED" &&
    existing.status !== "ROLLED_BACK" &&
    existing.status !== "FAILED"
  ) {
    throw new AppError({
      statusCode: 422,
      code: "CHANGE_NOT_IMPLEMENTED",
      message:
        "Verifikasi implementasi hanya dapat dilakukan setelah status IMPLEMENTED, ROLLED_BACK, atau FAILED.",
    });
  }

  const latestImpl = existing.implementations[0];
  if (!latestImpl) {
    throw new AppError({
      statusCode: 404,
      code: "IMPLEMENTATION_NOT_FOUND",
      message: "Catatan implementasi tidak ditemukan.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const updatedImpl = await tx.changeImplementation.update({
      where: { id: latestImpl.id },
      data: {
        postChangeVerifyNotes: input.verificationNotes.trim(),
        verifiedById: ctx.userId,
        verifiedAt: new Date(),
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_VERIFIED",
      entityType: "change_request",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: existing.changeNo,
        implementationId: updatedImpl.id,
        verifiedById: ctx.userId,
      },
      dataClassification: existing.dataClassification,
    });

    return updatedImpl;
  });
}

export async function recordPostImplementationReview(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly pirSuccessful: boolean;
    readonly pirIncidentsCaused: boolean;
    readonly pirFollowUpRequired: boolean;
    readonly pirNotes: string;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_implementations",
    action: "verify",
  });
  assertAdminGovernanceSeparation({
    actorRoles: ctx.roleCodes,
    action: "change.approve",
  });
  requirePermission(ctx, "m5.change.verify");

  if (input.pirNotes.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "PIR_NOTES_REQUIRED",
      message: "Catatan Post-Implementation Review (PIR) wajib diisi minimal 10 karakter.",
      details: [{ field: "pirNotes", issue: "Minimal 10 karakter" }],
    });
  }

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: { implementations: { orderBy: { startedAt: "desc" }, take: 1 } },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);

  if (
    existing.status !== "IMPLEMENTED" &&
    existing.status !== "ROLLED_BACK" &&
    existing.status !== "FAILED"
  ) {
    throw new AppError({
      statusCode: 422,
      code: "PIR_STAGE_INVALID",
      message:
        "Post-Implementation Review hanya dapat dicatat pada status IMPLEMENTED, ROLLED_BACK, atau FAILED.",
    });
  }

  const latestImpl = existing.implementations[0];
  if (!latestImpl) {
    throw new AppError({
      statusCode: 404,
      code: "IMPLEMENTATION_NOT_FOUND",
      message: "Catatan implementasi tidak ditemukan.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const updatedImpl = await tx.changeImplementation.update({
      where: { id: latestImpl.id },
      data: {
        pirSuccessful: input.pirSuccessful,
        pirIncidentsCaused: input.pirIncidentsCaused,
        pirFollowUpRequired: input.pirFollowUpRequired,
        pirNotes: input.pirNotes.trim(),
        pirReviewerId: ctx.userId,
        pirReviewedAt: new Date(),
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_PIR_RECORDED",
      entityType: "change_request",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: existing.changeNo,
        implementationId: updatedImpl.id,
        pirSuccessful: input.pirSuccessful,
        pirIncidentsCaused: input.pirIncidentsCaused,
        pirFollowUpRequired: input.pirFollowUpRequired,
      },
      dataClassification: existing.dataClassification,
    });

    return updatedImpl;
  });
}

export async function closeChangeRequest(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly comment?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M5",
    targetResource: "change_requests",
    action: "update",
  });
  assertAdminGovernanceSeparation({
    actorRoles: ctx.roleCodes,
    action: "change.approve",
  });
  requirePermission(ctx, "m5.change.verify");

  const existing = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: { implementations: { orderBy: { startedAt: "desc" }, take: 1 } },
  });
  if (!existing || existing.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, existing.orgUnitId);
  assertOptimisticVersion(existing.version, input.version, "permintaan perubahan");

  assertValidChangeTransition(existing.status, "CLOSED");
  assertClosureReadiness({
    status: existing.status,
    latestImplementation: existing.implementations[0],
  });

  return prisma.$transaction(async (tx) => {
    const updated = await tx.changeRequest.update({
      where: { id: existing.id },
      data: {
        status: "CLOSED",
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
    });

    await tx.changeHistory.create({
      data: {
        changeRequestId: updated.id,
        actorId: ctx.userId,
        fromStatus: existing.status,
        toStatus: "CLOSED",
        comment:
          input.comment?.trim() ||
          "Perubahan ditutup setelah verifikasi implementasi dan Post-Implementation Review selesai.",
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CHANGE_CLOSED",
      entityType: "change_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        changeNo: updated.changeNo,
        fromStatus: existing.status,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function uploadChangeEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  changeId: string,
  input: {
    readonly title: string;
    readonly evidencePurpose: "TEST_RESULT" | "ROLLBACK" | "PROPOSAL";
    readonly sensitivityLevel?: SensitivityLevel;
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
    targetModule: "M5",
    targetResource: "evidence",
    action: "create",
  });

  const canAttach =
    ctx.permissions.has("m5.change.create") ||
    ctx.permissions.has("m5.change.update") ||
    ctx.permissions.has("m5.change.implement");
  if (!canAttach) {
    throw new AppError({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk mengunggah bukti perubahan.",
    });
  }

  const change = await prisma.changeRequest.findUnique({
    where: { id: changeId },
    include: { implementations: { orderBy: { startedAt: "desc" }, take: 1 } },
  });
  if (!change || change.organizationId !== ctx.organizationId) {
    throw new AppError({
      statusCode: 404,
      code: "CHANGE_NOT_FOUND",
      message: "Permintaan perubahan tidak ditemukan.",
    });
  }
  assertUnitScope(ctx, change.orgUnitId);

  const uploaded = await uploadEvidence(
    prisma,
    ctx,
    {
      title: input.title,
      evidenceType: `CHANGE_${input.evidencePurpose}`,
      entityType: "change_request",
      entityId: change.id,
      orgUnitId: change.orgUnitId,
      sensitivityLevel: input.sensitivityLevel ?? "RESTRICTED",
      fileName: input.fileName,
      mimeType: input.mimeType,
      buffer: input.buffer,
      ipAddress: input.ipAddress,
      dataClassification: change.dataClassification,
      correlationId: input.correlationId,
    },
    storage,
  );

  const latestImpl = change.implementations[0];
  if (latestImpl && input.evidencePurpose === "TEST_RESULT") {
    await prisma.changeImplementation.update({
      where: { id: latestImpl.id },
      data: {
        testEvidenceId: uploaded.record.id,
        version: { increment: 1 },
      },
    });
  } else if (latestImpl && input.evidencePurpose === "ROLLBACK") {
    await prisma.changeImplementation.update({
      where: { id: latestImpl.id },
      data: {
        rollbackEvidenceId: uploaded.record.id,
        version: { increment: 1 },
      },
    });
  }

  return uploaded;
}

export async function listConfigurationHistory(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly assetId?: string;
    readonly changeId?: string;
    readonly orgUnitId?: string;
    readonly dataClassification?: DataClassification;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m5.configuration.read");

  const unitFilter = buildUnitFilter(ctx, params.orgUnitId);
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));

  const where: Prisma.AssetEventWhereInput = {
    eventType: "CONFIGURATION_CHANGE",
    asset: {
      organizationId: ctx.organizationId,
      ...(unitFilter !== undefined ? { orgUnitId: unitFilter } : {}),
    },
    ...(params.assetId ? { assetId: params.assetId } : {}),
    ...(params.changeId ? { relatedChangeId: params.changeId } : {}),
    ...(params.dataClassification
      ? { dataClassification: params.dataClassification }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.assetEvent.count({ where }),
    prisma.assetEvent.findMany({
      where,
      orderBy: { eventAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        asset: {
          select: {
            id: true,
            assetTag: true,
            name: true,
            status: true,
            orgUnit: { select: { id: true, code: true, name: true } },
          },
        },
        actor: { select: { id: true, fullName: true, email: true } },
        relatedChange: {
          select: {
            id: true,
            changeNo: true,
            title: true,
            changeType: true,
            riskLevel: true,
            status: true,
          },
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
