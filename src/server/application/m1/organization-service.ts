import type { DataClassification, PriorityLevel, PrismaClient } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import {
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";

export async function getOrganizationProfile(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
) {
  requirePermission(ctx, "f0.org.read");

  const org = await prisma.organization.findUnique({
    where: { id: ctx.organizationId },
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      timezone: true,
      caseStudyMode: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  if (!org) {
    throw new AppError({
      statusCode: 404,
      code: "ORGANIZATION_NOT_FOUND",
      message: "Profil organisasi tidak ditemukan.",
    });
  }

  const allowedUnits = Array.from(
    new Set([
      ...ctx.roles.map((r) => r.unitId).filter((id): id is string => Boolean(id)),
      ...(ctx.defaultUnitId ? [ctx.defaultUnitId] : []),
    ]),
  );

  const [units, goals] = await Promise.all([
    prisma.organizationalUnit.findMany({
      where: {
        organizationId: ctx.organizationId,
        deletedAt: null,
        ...(!hasCrossUnitAccess(ctx) && allowedUnits.length > 0
          ? { id: { in: allowedUnits } }
          : {}),
      },
      orderBy: { code: "asc" },
      select: {
        id: true,
        code: true,
        name: true,
        location: true,
        status: true,
        parentId: true,
        createdAt: true,
      },
    }),
    prisma.organizationalGoal.findMany({
      where: {
        organizationId: ctx.organizationId,
      },
      orderBy: { goalCode: "asc" },
      select: {
        id: true,
        goalCode: true,
        title: true,
        description: true,
        priority: true,
        isActive: true,
        orgUnitId: true,
        dataClassification: true,
        orgUnit: { select: { id: true, code: true, name: true } },
        _count: { select: { governanceMappings: true } },
      },
    }),
  ]);

  return {
    organization: org,
    units,
    goals,
    containsSimulatedData: org.caseStudyMode === "SYNTHETIC_DEMO",
  };
}

export async function updateOrganizationProfile(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly name?: string;
    readonly description?: string | null;
    readonly timezone?: string;
    readonly caseStudyMode?: DataClassification;
  },
  correlationId: string,
) {
  requirePermission(ctx, "f0.org.manage");

  const existing = await prisma.organization.findUnique({
    where: { id: ctx.organizationId },
  });
  if (!existing) {
    throw new AppError({
      statusCode: 404,
      code: "ORGANIZATION_NOT_FOUND",
      message: "Profil organisasi tidak ditemukan.",
    });
  }

  const modeChanged =
    input.caseStudyMode !== undefined &&
    input.caseStudyMode !== existing.caseStudyMode;

  return prisma.$transaction(async (tx) => {
    const updated = await tx.organization.update({
      where: { id: ctx.organizationId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        ...(input.caseStudyMode !== undefined
          ? { caseStudyMode: input.caseStudyMode }
          : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        timezone: true,
        caseStudyMode: true,
        updatedAt: true,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: modeChanged ? "DATA_MODE_CHANGED" : "ORGANIZATION_UPDATED",
      entityType: "organization",
      entityId: updated.id,
      metadata: {
        before: {
          name: existing.name,
          timezone: existing.timezone,
          caseStudyMode: existing.caseStudyMode,
        },
        after: {
          name: updated.name,
          timezone: updated.timezone,
          caseStudyMode: updated.caseStudyMode,
        },
      },
      correlationId,
      dataClassification: updated.caseStudyMode,
    });

    return updated;
  });
}

export async function createOrgUnit(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly code: string;
    readonly name: string;
    readonly location?: string | null;
    readonly parentId?: string | null;
  },
  correlationId: string,
) {
  requirePermission(ctx, "f0.org.manage");

  const duplicate = await prisma.organizationalUnit.findUnique({
    where: {
      organizationId_code: {
        organizationId: ctx.organizationId,
        code: input.code,
      },
    },
    select: { id: true },
  });
  if (duplicate) {
    throw new AppError({
      statusCode: 409,
      code: "DUPLICATE_ORG_UNIT_CODE",
      message: `Kode unit organisasi "${input.code}" sudah terdaftar.`,
    });
  }

  if (input.parentId) {
    const parent = await prisma.organizationalUnit.findFirst({
      where: {
        id: input.parentId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!parent) {
      throw new AppError({
        statusCode: 404,
        code: "PARENT_UNIT_NOT_FOUND",
        message: "Unit induk tidak ditemukan dalam organisasi ini.",
      });
    }
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.organizationalUnit.create({
      data: {
        organizationId: ctx.organizationId,
        code: input.code,
        name: input.name,
        location: input.location ?? null,
        parentId: input.parentId ?? null,
        status: "ACTIVE",
      },
      select: {
        id: true,
        code: true,
        name: true,
        location: true,
        status: true,
        parentId: true,
        createdAt: true,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ORG_UNIT_CREATED",
      entityType: "organizational_unit",
      entityId: created.id,
      orgUnitId: created.id,
      metadata: {
        code: created.code,
        name: created.name,
        location: created.location,
        status: created.status,
      },
      correlationId,
    });

    return created;
  });
}

export async function updateOrgUnit(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  unitId: string,
  input: {
    readonly name?: string;
    readonly location?: string | null;
    readonly status?: "ACTIVE" | "INACTIVE";
  },
  correlationId: string,
) {
  requirePermission(ctx, "f0.org.manage");

  const existing = await prisma.organizationalUnit.findFirst({
    where: {
      id: unitId,
      organizationId: ctx.organizationId,
      deletedAt: null,
    },
  });
  if (!existing) {
    throw new AppError({
      statusCode: 404,
      code: "ORG_UNIT_NOT_FOUND",
      message: "Unit organisasi tidak ditemukan.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.organizationalUnit.update({
      where: { id: unitId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        location: true,
        status: true,
        parentId: true,
        updatedAt: true,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ORG_UNIT_UPDATED",
      entityType: "organizational_unit",
      entityId: updated.id,
      orgUnitId: updated.id,
      metadata: {
        before: {
          name: existing.name,
          location: existing.location,
          status: existing.status,
        },
        after: {
          name: updated.name,
          location: updated.location,
          status: updated.status,
        },
      },
      correlationId,
    });

    return updated;
  });
}

export async function updateOrganizationalGoal(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  goalId: string,
  input: {
    readonly title?: string;
    readonly description?: string | null;
    readonly priority?: PriorityLevel;
    readonly isActive?: boolean;
    readonly orgUnitId?: string | null;
  },
  correlationId: string,
) {
  // SOD-04: Super Admin teknis tidak mengelola substansi tujuan tata kelola
  if (
    ctx.roleCodes.includes("SUPER_ADMIN") &&
    !ctx.roleCodes.includes("GOVERNANCE_MANAGER")
  ) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message:
        "SOD-04: Super Admin teknis tidak berwenang memodifikasi tujuan tata kelola organisasi.",
    });
  }
  requirePermission(ctx, "m7.criteria.manage");

  const existing = await prisma.organizationalGoal.findFirst({
    where: {
      id: goalId,
      organizationId: ctx.organizationId,
    },
  });
  if (!existing) {
    throw new AppError({
      statusCode: 404,
      code: "ORG_GOAL_NOT_FOUND",
      message: "Tujuan organisasi tidak ditemukan.",
    });
  }

  if (input.orgUnitId) {
    const unit = await prisma.organizationalUnit.findFirst({
      where: {
        id: input.orgUnitId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!unit) {
      throw new AppError({
        statusCode: 404,
        code: "ORG_UNIT_NOT_FOUND",
        message: "Unit organisasi tidak ditemukan.",
      });
    }
  }

  return prisma.$transaction(async (tx) => {
    const updated = await tx.organizationalGoal.update({
      where: { id: goalId },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.orgUnitId !== undefined ? { orgUnitId: input.orgUnitId } : {}),
      },
      select: {
        id: true,
        goalCode: true,
        title: true,
        description: true,
        priority: true,
        isActive: true,
        orgUnitId: true,
        dataClassification: true,
        updatedAt: true,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "ORG_GOAL_UPDATED",
      entityType: "organizational_goal",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId ?? undefined,
      metadata: {
        before: {
          title: existing.title,
          priority: existing.priority,
          isActive: existing.isActive,
        },
        after: {
          title: updated.title,
          priority: updated.priority,
          isActive: updated.isActive,
        },
      },
      correlationId,
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}
