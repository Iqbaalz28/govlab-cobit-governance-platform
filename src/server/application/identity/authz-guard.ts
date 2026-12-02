import type { PrismaClient } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import { CROSS_UNIT_ROLES } from "@/server/domain/rbac/catalog";
import {
  readSessionCookieFromRequest,
  validateSessionToken,
  type AuthenticatedContext,
} from "@/server/application/identity/session-service";

/**
 * 5-Stage Server-Side Deny-By-Default Authorization Guards
 * (design/05_RBAC_AND_SOD_DESIGN.md Section 4)
 */

export async function requireAuthenticatedContext(
  prisma: PrismaClient,
  rawTokenOverride?: string | null,
): Promise<AuthenticatedContext> {
  const token =
    rawTokenOverride !== undefined
      ? rawTokenOverride
      : await readSessionCookieFromRequest();

  if (!token) {
    throw new AppError({
      statusCode: 401,
      code: "UNAUTHENTICATED",
      message: "Sesi tidak ditemukan. Silakan masuk terlebih dahulu.",
    });
  }

  const context = await validateSessionToken(prisma, token);
  if (!context) {
    throw new AppError({
      statusCode: 401,
      code: "SESSION_INVALID",
      message: "Sesi tidak valid atau telah kedaluwarsa.",
    });
  }

  return context;
}

export function hasPermission(
  ctx: AuthenticatedContext,
  permissionCode: string,
): boolean {
  return ctx.permissions.has(permissionCode);
}

export function requirePermission(
  ctx: AuthenticatedContext,
  permissionCode: string,
): void {
  if (!hasPermission(ctx, permissionCode)) {
    throw new AppError({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "Anda tidak memiliki izin untuk menjalankan tindakan ini.",
      details: [{ issue: `Missing required permission: ${permissionCode}` }],
    });
  }
}

export function hasCrossUnitAccess(ctx: AuthenticatedContext): boolean {
  return ctx.roleCodes.some((role) => CROSS_UNIT_ROLES.has(role));
}

export function assertUnitScope(
  ctx: AuthenticatedContext,
  targetUnitId: string | null | undefined,
): void {
  if (!targetUnitId || hasCrossUnitAccess(ctx)) {
    return;
  }

  const assignedUnits = new Set(
    ctx.roles.map((r) => r.unitId).filter((id): id is string => Boolean(id)),
  );
  if (ctx.defaultUnitId) {
    assignedUnits.add(ctx.defaultUnitId);
  }

  if (!assignedUnits.has(targetUnitId)) {
    throw new AppError({
      statusCode: 403,
      code: "UNIT_SCOPE_DENIED",
      message: "Akses lintas unit laboratorium ditolak.",
    });
  }
}

export function assertObjectOwnershipOrElevated(
  ctx: AuthenticatedContext,
  ownerId: string,
  elevatedPermission?: string,
): void {
  if (ctx.userId === ownerId) {
    return;
  }
  if (elevatedPermission && ctx.permissions.has(elevatedPermission)) {
    return;
  }
  throw new AppError({
    statusCode: 403,
    code: "OBJECT_ACCESS_DENIED",
    message: "Anda tidak berhak mengakses sumber daya milik pengguna lain.",
  });
}
