import crypto from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { cookies } from "next/headers";
import { getEnv } from "@/lib/config/env";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";

export const SESSION_COOKIE_NAME = "govlab_session";
export const SESSION_IDLE_MS = 30 * 60 * 1000; // 30 minutes
export const SESSION_ABSOLUTE_MS = 8 * 60 * 60 * 1000; // 8 hours

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function generateSessionToken(): {
  readonly rawToken: string;
  readonly tokenHash: string;
} {
  const rawToken = crypto.randomBytes(32).toString("hex");
  return { rawToken, tokenHash: hashSessionToken(rawToken) };
}

export function buildSessionCookieOptions(expiresAt: Date) {
  const isProd = getEnv().NODE_ENV === "production";
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: isProd,
    path: "/",
    expires: expiresAt,
  };
}

export interface AuthenticatedContext {
  readonly sessionId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly defaultUnitId: string | null;
  readonly fullName: string;
  readonly email: string;
  readonly roles: ReadonlyArray<{
    readonly code: CanonicalRoleCode;
    readonly name: string;
    readonly unitId: string | null;
  }>;
  readonly roleCodes: ReadonlyArray<CanonicalRoleCode>;
  readonly permissions: ReadonlySet<string>;
}

export async function createDatabaseSession(
  prisma: PrismaClient,
  params: {
    readonly userId: string;
    readonly ipAddress?: string | null;
    readonly userAgent?: string | null;
  },
): Promise<{ readonly sessionId: string; readonly rawToken: string; readonly expiresAt: Date }> {
  const { rawToken, tokenHash } = generateSessionToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_ABSOLUTE_MS);

  const session = await prisma.session.create({
    data: {
      userId: params.userId,
      tokenHash,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent?.slice(0, 300) ?? null,
      expiresAt,
      lastActiveAt: now,
    },
  });

  return { sessionId: session.id, rawToken, expiresAt };
}

export async function validateSessionToken(
  prisma: PrismaClient,
  rawToken: string,
  now = new Date(),
): Promise<AuthenticatedContext | null> {
  if (!rawToken || rawToken.length < 32) {
    return null;
  }

  const tokenHash = hashSessionToken(rawToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          userRoles: {
            where: { revokedAt: null },
            include: {
              role: {
                include: {
                  rolePermissions: {
                    include: { permission: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!session || session.revokedAt !== null) {
    return null;
  }

  if (session.expiresAt.getTime() <= now.getTime()) {
    return null;
  }

  if (now.getTime() - session.lastActiveAt.getTime() > SESSION_IDLE_MS) {
    await prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: now },
    });
    return null;
  }

  if (session.user.status !== "ACTIVE") {
    await prisma.session.update({
      where: { id: session.id },
      data: { revokedAt: now },
    });
    return null;
  }

  await prisma.session.update({
    where: { id: session.id },
    data: { lastActiveAt: now },
  });

  const roles = session.user.userRoles.map((ur) => ({
    code: ur.role.code as CanonicalRoleCode,
    name: ur.role.name,
    unitId: ur.unitId,
  }));

  const roleCodes = Array.from(new Set(roles.map((r) => r.code)));
  const permissions = new Set<string>();
  for (const ur of session.user.userRoles) {
    for (const rp of ur.role.rolePermissions) {
      permissions.add(rp.permission.code);
    }
  }

  return {
    sessionId: session.id,
    userId: session.user.id,
    organizationId: session.user.organizationId,
    defaultUnitId: session.user.defaultUnitId,
    fullName: session.user.fullName,
    email: session.user.email,
    roles,
    roleCodes,
    permissions,
  };
}

export async function revokeSessionById(
  prisma: PrismaClient,
  sessionId: string,
): Promise<void> {
  await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllUserSessions(
  prisma: PrismaClient,
  userId: string,
): Promise<number> {
  const result = await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return result.count;
}

export async function readSessionCookieFromRequest(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
}
