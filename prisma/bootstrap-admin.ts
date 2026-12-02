/**
 * GOVLAB — Secure One-Time Initial Super Admin Provisioning CLI (Sprint 1)
 *
 * Security Rules (intruksi4.md Part 7.5):
 * - No hardcoded default credentials.
 * - Requires explicit BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME, BOOTSTRAP_ADMIN_PASSWORD.
 * - Refuses execution if an active SUPER_ADMIN already exists.
 * - Never prints password or secrets to stdout/stderr/logs.
 * - Records ADMIN_BOOTSTRAPPED in the tamper-evident audit_logs table.
 */

import { PrismaClient } from "@prisma/client";
import { generateCorrelationId } from "../src/lib/errors/app-error";
import {
  assertPasswordPolicy,
  hashPassword,
} from "../src/server/domain/security/password";
import { recordAuditEvent } from "../src/server/infrastructure/audit/audit-service";

export async function bootstrapInitialAdmin(
  prisma: PrismaClient,
  params: {
    readonly email: string;
    readonly fullName: string;
    readonly password: string;
    readonly organizationCode?: string;
  },
): Promise<{ readonly userId: string; readonly email: string }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes("@")) {
    throw new Error("BOOTSTRAP_ADMIN_EMAIL must be a valid email address");
  }
  if (!params.fullName.trim()) {
    throw new Error("BOOTSTRAP_ADMIN_NAME must not be empty");
  }
  assertPasswordPolicy(params.password);

  const superAdminRole = await prisma.role.findUnique({
    where: { code: "SUPER_ADMIN" },
  });
  if (!superAdminRole) {
    throw new Error(
      "Canonical role SUPER_ADMIN not found. Run F0 seed (bun run db:seed) first.",
    );
  }

  const existingSuperAdmin = await prisma.userRole.findFirst({
    where: {
      roleId: superAdminRole.id,
      revokedAt: null,
      user: { status: "ACTIVE" },
    },
    select: { id: true },
  });

  if (existingSuperAdmin) {
    throw new Error(
      "Bootstrap refused: an active SUPER_ADMIN already exists. Use documented recovery procedure if locked out.",
    );
  }

  const org = await prisma.organization.findUnique({
    where: { code: params.organizationCode ?? "GOVLAB-LAB-PT" },
    include: { units: { take: 1, orderBy: { code: "asc" } } },
  });
  if (!org) {
    throw new Error("Base organization not found. Run F0 seed first.");
  }

  const passwordHash = await hashPassword(params.password);
  const correlationId = generateCorrelationId();

  const created = await prisma.$transaction(async (tx) => {
    const adminUser = await tx.user.create({
      data: {
        organizationId: org.id,
        defaultUnitId: org.units[0]?.id ?? null,
        fullName: params.fullName.trim(),
        email: normalizedEmail,
        passwordHash,
        status: "ACTIVE",
        dataClassification: org.caseStudyMode,
      },
    });

    await tx.userRole.create({
      data: {
        userId: adminUser.id,
        roleId: superAdminRole.id,
        unitId: null, // Cross-unit technical administrator
        assignedBy: adminUser.id,
      },
    });

    await recordAuditEvent(tx, {
      actorId: adminUser.id,
      actorRoleContext: "SUPER_ADMIN",
      action: "ADMIN_BOOTSTRAPPED",
      entityType: "user",
      entityId: adminUser.id,
      orgUnitId: adminUser.defaultUnitId,
      correlationId,
      metadata: {
        email: adminUser.email,
        organizationCode: org.code,
      },
      dataClassification: org.caseStudyMode,
    });

    return adminUser;
  });

  return { userId: created.id, email: created.email };
}

if (import.meta.main) {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL ?? "";
  const fullName = process.env.BOOTSTRAP_ADMIN_NAME ?? "";
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? "";

  if (!email || !fullName || !password) {
    process.stderr.write(
      "Error: BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_NAME, and BOOTSTRAP_ADMIN_PASSWORD are required.\n",
    );
    process.exit(1);
  }

  const prisma = new PrismaClient();
  bootstrapInitialAdmin(prisma, { email, fullName, password })
    .then(async (res) => {
      await prisma.$disconnect();
      process.stdout.write(
        `Initial SUPER_ADMIN provisioned safely (id=${res.userId}, email=${res.email}).\n`,
      );
    })
    .catch(async (err) => {
      await prisma.$disconnect();
      process.stderr.write(
        `Bootstrap failed: ${err instanceof Error ? err.message : "Unknown error"}\n`,
      );
      process.exit(1);
    });
}
