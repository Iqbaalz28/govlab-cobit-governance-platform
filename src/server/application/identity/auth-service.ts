import type { PrismaClient } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import { verifyPassword } from "@/server/domain/security/password";
import { loginFailureRateLimiter } from "@/server/domain/security/rate-limiter";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import {
  createDatabaseSession,
  revokeSessionById,
  type AuthenticatedContext,
} from "@/server/application/identity/session-service";

export interface LoginInput {
  readonly email: string;
  readonly password: string;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly correlationId: string;
}

export interface LoginResult {
  readonly rawToken: string;
  readonly expiresAt: Date;
  readonly user: {
    readonly id: string;
    readonly fullName: string;
    readonly email: string;
    readonly organizationId: string;
    readonly roleCodes: ReadonlyArray<string>;
  };
}

export async function loginWithEmailPassword(
  prisma: PrismaClient,
  input: LoginInput,
): Promise<LoginResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const rateKey = `${normalizedEmail}::${input.ipAddress ?? "unknown"}`;

  const rateStatus = loginFailureRateLimiter.check(rateKey);
  if (!rateStatus.allowed) {
    await recordAuditEvent(prisma, {
      action: "AUTH_RATE_LIMITED",
      entityType: "session",
      correlationId: input.correlationId,
      metadata: {
        emailDomain: normalizedEmail.split("@")[1] ?? "unknown",
        retryAfterSeconds: rateStatus.retryAfterSeconds,
      },
    });
    throw new AppError({
      statusCode: 429,
      code: "RATE_LIMITED",
      message: `Terlalu banyak percobaan masuk gagal. Coba lagi dalam ${rateStatus.retryAfterSeconds} detik.`,
    });
  }

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    include: {
      userRoles: {
        where: { revokedAt: null },
        include: { role: true },
      },
    },
  });

  if (!user) {
    loginFailureRateLimiter.recordAttempt(rateKey);
    await recordAuditEvent(prisma, {
      action: "AUTH_LOGIN_FAILED",
      entityType: "session",
      correlationId: input.correlationId,
      metadata: { reason: "INVALID_CREDENTIALS" },
    });
    throw new AppError({
      statusCode: 401,
      code: "INVALID_CREDENTIALS",
      message: "Email atau kata sandi tidak valid.",
    });
  }

  if (user.status !== "ACTIVE") {
    loginFailureRateLimiter.recordAttempt(rateKey);
    await recordAuditEvent(prisma, {
      actorId: user.id,
      action: "AUTH_LOGIN_BLOCKED_INACTIVE",
      entityType: "user",
      entityId: user.id,
      orgUnitId: user.defaultUnitId,
      correlationId: input.correlationId,
      metadata: { status: user.status },
      dataClassification: user.dataClassification,
    });
    throw new AppError({
      statusCode: 403,
      code: "ACCOUNT_INACTIVE",
      message: "Akun tidak aktif. Hubungi administrator sistem.",
    });
  }

  const passwordMatches = await verifyPassword(
    input.password,
    user.passwordHash,
  );
  if (!passwordMatches) {
    loginFailureRateLimiter.recordAttempt(rateKey);
    await recordAuditEvent(prisma, {
      actorId: user.id,
      action: "AUTH_LOGIN_FAILED",
      entityType: "session",
      entityId: user.id,
      orgUnitId: user.defaultUnitId,
      correlationId: input.correlationId,
      metadata: { reason: "INVALID_CREDENTIALS" },
      dataClassification: user.dataClassification,
    });
    throw new AppError({
      statusCode: 401,
      code: "INVALID_CREDENTIALS",
      message: "Email atau kata sandi tidak valid.",
    });
  }

  loginFailureRateLimiter.reset(rateKey);
  const roleCodes = Array.from(
    new Set(user.userRoles.map((ur) => ur.role.code)),
  );

  const session = await createDatabaseSession(prisma, {
    userId: user.id,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    await recordAuditEvent(tx, {
      actorId: user.id,
      actorRoleContext: roleCodes.join(","),
      action: "AUTH_LOGIN_SUCCESS",
      entityType: "session",
      entityId: session.sessionId,
      orgUnitId: user.defaultUnitId,
      correlationId: input.correlationId,
      metadata: { sessionId: session.sessionId },
      dataClassification: user.dataClassification,
    });
  });

  return {
    rawToken: session.rawToken,
    expiresAt: session.expiresAt,
    user: {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      organizationId: user.organizationId,
      roleCodes,
    },
  };
}

export async function logoutCurrentSession(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  correlationId: string,
): Promise<void> {
  await revokeSessionById(prisma, ctx.sessionId);
  await recordAuditEvent(prisma, {
    actorId: ctx.userId,
    actorRoleContext: ctx.roleCodes.join(","),
    action: "AUTH_LOGOUT",
    entityType: "session",
    entityId: ctx.sessionId,
    orgUnitId: ctx.defaultUnitId,
    correlationId,
    metadata: { sessionId: ctx.sessionId },
  });
}
