import type { DataClassification, PrismaClient, UserStatus } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";
import { assertStaticRoleAssignmentSoD } from "@/server/domain/rbac/sod-policy";
import {
  assertPasswordPolicy,
  hashPassword,
} from "@/server/domain/security/password";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";

export interface SafeUserDto {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly status: UserStatus;
  readonly version: number;
  readonly organizationId: string;
  readonly defaultUnitId: string | null;
  readonly dataClassification: DataClassification;
  readonly lastLoginAt: string | null;
  readonly createdAt: string;
  readonly roles: ReadonlyArray<{
    readonly assignmentId: string;
    readonly roleCode: string;
    readonly roleName: string;
    readonly unitId: string | null;
    readonly unitName: string | null;
    readonly assignedAt: string;
  }>;
}

function toSafeUserDto(user: {
  id: string;
  fullName: string;
  email: string;
  status: UserStatus;
  version: number;
  organizationId: string;
  defaultUnitId: string | null;
  dataClassification: DataClassification;
  lastLoginAt: Date | null;
  createdAt: Date;
  userRoles: Array<{
    id: string;
    unitId: string | null;
    assignedAt: Date;
    role: { code: string; name: string };
    unit: { name: string } | null;
  }>;
}): SafeUserDto {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    status: user.status,
    version: user.version,
    organizationId: user.organizationId,
    defaultUnitId: user.defaultUnitId,
    dataClassification: user.dataClassification,
    lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    roles: user.userRoles.map((ur) => ({
      assignmentId: ur.id,
      roleCode: ur.role.code,
      roleName: ur.role.name,
      unitId: ur.unitId,
      unitName: ur.unit?.name ?? null,
      assignedAt: ur.assignedAt.toISOString(),
    })),
  };
}

export async function listUsers(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly page?: number;
    readonly pageSize?: number;
    readonly search?: string;
    readonly status?: UserStatus;
  },
) {
  requirePermission(ctx, "f0.users.read");
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
  const search = params.search?.trim();

  const where = {
    organizationId: ctx.organizationId,
    ...(!hasCrossUnitAccess(ctx) && ctx.defaultUnitId
      ? { defaultUnitId: ctx.defaultUnitId }
      : {}),
    ...(params.status ? { status: params.status } : {}),
    ...(search
      ? {
          OR: [
            { fullName: { contains: search, mode: "insensitive" as const } },
            { email: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        userRoles: {
          where: { revokedAt: null },
          include: { role: true, unit: true },
        },
      },
    }),
  ]);

  return {
    items: items.map(toSafeUserDto),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function getUserDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  userId: string,
): Promise<SafeUserDto> {
  if (ctx.userId !== userId) {
    requirePermission(ctx, "f0.users.read");
  }

  const user = await prisma.user.findFirst({
    where: { id: userId, organizationId: ctx.organizationId },
    include: {
      userRoles: {
        where: { revokedAt: null },
        include: { role: true, unit: true },
      },
    },
  });

  if (!user) {
    throw new AppError({
      statusCode: 404,
      code: "USER_NOT_FOUND",
      message: "Pengguna tidak ditemukan.",
    });
  }

  if (ctx.userId !== userId) {
    assertUnitScope(ctx, user.defaultUnitId);
  }

  return toSafeUserDto(user);
}

export async function createUserAccount(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly fullName: string;
    readonly email: string;
    readonly password: string;
    readonly defaultUnitId?: string | null;
    readonly initialRoleCode?: CanonicalRoleCode;
    readonly dataClassification?: DataClassification;
    readonly correlationId: string;
  },
): Promise<SafeUserDto> {
  requirePermission(ctx, "f0.users.create");
  assertPasswordPolicy(input.password);

  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });
  if (existing) {
    throw new AppError({
      statusCode: 409,
      code: "EMAIL_ALREADY_EXISTS",
      message: "Alamat email sudah terdaftar.",
      details: [{ field: "email", issue: "Email must be unique" }],
    });
  }

  const passwordHash = await hashPassword(input.password);

  const created = await prisma.$transaction(async (tx) => {
    const newUser = await tx.user.create({
      data: {
        organizationId: ctx.organizationId,
        defaultUnitId: input.defaultUnitId ?? null,
        fullName: input.fullName.trim(),
        email: normalizedEmail,
        passwordHash,
        status: "ACTIVE",
        dataClassification: input.dataClassification ?? "SYNTHETIC_DEMO",
      },
    });

    if (input.initialRoleCode) {
      const role = await tx.role.findUnique({
        where: { code: input.initialRoleCode },
      });
      if (!role) {
        throw new AppError({
          statusCode: 404,
          code: "ROLE_NOT_FOUND",
          message: "Peran kanonik tidak ditemukan.",
        });
      }

      await tx.userRole.create({
        data: {
          userId: newUser.id,
          roleId: role.id,
          unitId: input.defaultUnitId ?? null,
          assignedBy: ctx.userId,
        },
      });
    }

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "USER_CREATED",
      entityType: "user",
      entityId: newUser.id,
      orgUnitId: newUser.defaultUnitId,
      correlationId: input.correlationId,
      metadata: {
        createdEmail: newUser.email,
        initialRole: input.initialRoleCode ?? null,
      },
      dataClassification: newUser.dataClassification,
    });

    return tx.user.findUniqueOrThrow({
      where: { id: newUser.id },
      include: {
        userRoles: {
          where: { revokedAt: null },
          include: { role: true, unit: true },
        },
      },
    });
  });

  return toSafeUserDto(created);
}

export async function updateUserStatus(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly targetUserId: string;
    readonly status: UserStatus;
    readonly expectedVersion?: number;
    readonly correlationId: string;
  },
): Promise<SafeUserDto> {
  requirePermission(ctx, "f0.users.update");

  if (input.targetUserId === ctx.userId && input.status === "INACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "CANNOT_DEACTIVATE_SELF",
      message: "Administrator tidak dapat menonaktifkan akunnya sendiri.",
    });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.user.findFirst({
      where: { id: input.targetUserId, organizationId: ctx.organizationId },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "USER_NOT_FOUND",
        message: "Pengguna tidak ditemukan.",
      });
    }

    if (
      input.expectedVersion !== undefined &&
      existing.version !== input.expectedVersion
    ) {
      throw new AppError({
        statusCode: 409,
        code: "VERSION_CONFLICT",
        message: "Data pengguna telah diperbarui oleh proses lain. Muat ulang halaman.",
      });
    }

    const saved = await tx.user.update({
      where: { id: existing.id },
      data: {
        status: input.status,
        version: { increment: 1 },
      },
      include: {
        userRoles: {
          where: { revokedAt: null },
          include: { role: true, unit: true },
        },
      },
    });

    let revokedSessions = 0;
    if (input.status === "INACTIVE") {
      const revoked = await tx.session.updateMany({
        where: { userId: existing.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      revokedSessions = revoked.count;
    }

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action:
        input.status === "INACTIVE" ? "USER_DEACTIVATED" : "USER_ACTIVATED",
      entityType: "user",
      entityId: existing.id,
      orgUnitId: existing.defaultUnitId,
      correlationId: input.correlationId,
      metadata: {
        previousStatus: existing.status,
        newStatus: input.status,
        revokedSessions,
      },
      dataClassification: existing.dataClassification,
    });

    return saved;
  });

  return toSafeUserDto(updated);
}

export async function assignRoleToUser(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly targetUserId: string;
    readonly roleCode: CanonicalRoleCode;
    readonly unitId?: string | null;
    readonly correlationId: string;
  },
) {
  requirePermission(ctx, "f0.roles.assign");

  return prisma.$transaction(async (tx) => {
    const targetUser = await tx.user.findFirst({
      where: { id: input.targetUserId, organizationId: ctx.organizationId },
      include: {
        userRoles: {
          where: { revokedAt: null },
          include: { role: true },
        },
      },
    });
    if (!targetUser) {
      throw new AppError({
        statusCode: 404,
        code: "USER_NOT_FOUND",
        message: "Pengguna tidak ditemukan.",
      });
    }

    const role = await tx.role.findUnique({ where: { code: input.roleCode } });
    if (!role) {
      throw new AppError({
        statusCode: 404,
        code: "ROLE_NOT_FOUND",
        message: "Peran kanonik tidak ditemukan.",
      });
    }

    const targetUnitId = input.unitId ?? targetUser.defaultUnitId ?? null;
    const sameScopeAssignments = targetUser.userRoles.filter(
      (ur) => ur.unitId === targetUnitId || ur.unitId === null || targetUnitId === null,
    );
    const existingRolesInScope = sameScopeAssignments.map(
      (ur) => ur.role.code as CanonicalRoleCode,
    );

    if (existingRolesInScope.includes(input.roleCode)) {
      throw new AppError({
        statusCode: 409,
        code: "ROLE_ALREADY_ASSIGNED",
        message: "Pengguna sudah memiliki peran tersebut pada unit ini.",
      });
    }

    // Hard Static SoD Enforcement (SOD-05)
    try {
      assertStaticRoleAssignmentSoD({
        existingActiveRolesInScope: existingRolesInScope,
        proposedRole: input.roleCode,
      });
    } catch (sodErr) {
      await recordAuditEvent(prisma, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "ROLE_ASSIGNMENT_SOD_BLOCKED",
        entityType: "user_role",
        entityId: targetUser.id,
        orgUnitId: targetUnitId,
        correlationId: input.correlationId,
        metadata: {
          targetUserId: targetUser.id,
          proposedRole: input.roleCode,
          existingRolesInScope,
        },
        dataClassification: targetUser.dataClassification,
      });
      throw sodErr;
    }

    const assignment = await tx.userRole.create({
      data: {
        userId: targetUser.id,
        roleId: role.id,
        unitId: targetUnitId,
        assignedBy: ctx.userId,
      },
      include: { role: true, unit: true },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "USER_ROLE_ASSIGNED",
      entityType: "user_role",
      entityId: assignment.id,
      orgUnitId: targetUnitId,
      correlationId: input.correlationId,
      metadata: {
        targetUserId: targetUser.id,
        roleCode: role.code,
        unitId: targetUnitId,
      },
      dataClassification: targetUser.dataClassification,
    });

    return assignment;
  });
}

export async function revokeRoleAssignment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly assignmentId: string;
    readonly correlationId: string;
  },
) {
  requirePermission(ctx, "f0.roles.assign");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.userRole.findUnique({
      where: { id: input.assignmentId },
      include: { role: true, user: true },
    });
    if (
      !existing ||
      existing.revokedAt !== null ||
      existing.user.organizationId !== ctx.organizationId
    ) {
      throw new AppError({
        statusCode: 404,
        code: "ROLE_ASSIGNMENT_NOT_FOUND",
        message: "Penugasan peran aktif tidak ditemukan.",
      });
    }

    const updated = await tx.userRole.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "USER_ROLE_REVOKED",
      entityType: "user_role",
      entityId: existing.id,
      orgUnitId: existing.unitId,
      correlationId: input.correlationId,
      metadata: {
        targetUserId: existing.userId,
        roleCode: existing.role.code,
      },
      dataClassification: existing.user.dataClassification,
    });

    return updated;
  });
}
