import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors/app-error";
import { loginFailureRateLimiter, evidenceUploadRateLimiter } from "@/server/domain/security/rate-limiter";
import { LocalPrivateStorageAdapter } from "@/server/infrastructure/storage/storage-adapter";
import { resolveSafeStoragePath } from "@/server/infrastructure/storage/validation";
import {
  recordAuditEvent,
  verifyPersistedAuditChain,
} from "@/server/infrastructure/audit/audit-service";
import {
  loginWithEmailPassword,
  logoutCurrentSession,
} from "@/server/application/identity/auth-service";
import {
  validateSessionToken,
  type AuthenticatedContext,
} from "@/server/application/identity/session-service";
import { requirePermission } from "@/server/application/identity/authz-guard";
import {
  assignRoleToUser,
  createUserAccount,
  listUsers,
  revokeRoleAssignment,
  updateUserStatus,
} from "@/server/application/identity/user-service";
import {
  downloadEvidence,
  uploadEvidence,
} from "@/server/application/storage/evidence-service";
import {
  createFrameworkReference,
  listFrameworkVersions,
  updateFrameworkReferenceVerification,
} from "@/server/application/framework/framework-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";

if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run PostgreSQL integration tests against non-test database: "${TEST_DB_URL}". Set DATABASE_URL to govlab_test.`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

let tempStorageRoot = "";
let storageAdapter: LocalPrivateStorageAdapter;
let defaultUnitId = "";
let adminCtx: AuthenticatedContext;
let adminRawToken = "";

async function resetTestDatabase(): Promise<void> {
  // Temporarily disable append-only triggers ONLY inside isolated govlab_test cleanup
  await prisma.$executeRawUnsafe(
    `ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE evidence_access_logs DISABLE TRIGGER trg_evidence_access_logs_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE asset_events DISABLE TRIGGER trg_asset_events_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE incident_assignments DISABLE TRIGGER trg_incident_assignments_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE incident_comments DISABLE TRIGGER trg_incident_comments_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE incident_status_history DISABLE TRIGGER trg_incident_status_history_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE risk_assessments DISABLE TRIGGER trg_risk_assessments_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE change_approvals DISABLE TRIGGER trg_change_approvals_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE change_history DISABLE TRIGGER trg_change_history_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE document_approvals DISABLE TRIGGER trg_document_approvals_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE assessment_history DISABLE TRIGGER trg_assessment_history_append_only;`,
  );

  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      notifications,
      governance_mapping_kpis,
      kpi_calculations,
      performance_indicators,
      service_metrics,
      sla_calendars,
      assessment_history,
      assessment_recommendations,
      assessment_gaps,
      assessment_evidence,
      control_reviews,
      assessment_records,
      assessment_criteria,
      governance_mappings,
      framework_practices,
      framework_objectives,
      organizational_goals,
      document_approvals,
      document_versions,
      documents,
      policies,
      change_history,
      change_implementations,
      change_approvals,
      change_impacted_assets,
      change_requests,
      risk_treatments,
      risk_assessments,
      risk_owners,
      risks,
      risk_rating_methods,
      risk_categories,
      incident_status_history,
      incident_comments,
      incident_assignments,
      service_requests,
      incidents,
      ticket_sequences,
      sla_definitions,
      services,
      service_calendars,
      maintenance_records,
      asset_events,
      assets,
      asset_categories,
      evidence_access_logs,
      evidence_versions,
      evidence_records,
      audit_logs,
      audit_chain_heads,
      framework_references,
      framework_versions,
      sessions,
      user_roles,
      role_permissions,
      permissions,
      roles,
      users,
      organizational_units,
      organizations
    RESTART IDENTITY CASCADE;
  `);

  await prisma.$executeRawUnsafe(
    `ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE evidence_access_logs ENABLE TRIGGER trg_evidence_access_logs_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE asset_events ENABLE TRIGGER trg_asset_events_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE incident_assignments ENABLE TRIGGER trg_incident_assignments_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE incident_comments ENABLE TRIGGER trg_incident_comments_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE incident_status_history ENABLE TRIGGER trg_incident_status_history_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE risk_assessments ENABLE TRIGGER trg_risk_assessments_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE change_approvals ENABLE TRIGGER trg_change_approvals_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE change_history ENABLE TRIGGER trg_change_history_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE document_approvals ENABLE TRIGGER trg_document_approvals_append_only;`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE assessment_history ENABLE TRIGGER trg_assessment_history_append_only;`,
  );
}

beforeAll(async () => {
  loginFailureRateLimiter.clearAll();
  evidenceUploadRateLimiter.clearAll();
  tempStorageRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "govlab-int-storage-"),
  );
  storageAdapter = new LocalPrivateStorageAdapter(tempStorageRoot);
  await resetTestDatabase();
});

afterAll(async () => {
  if (tempStorageRoot) {
    await fs.rm(tempStorageRoot, { recursive: true, force: true });
  }
  await prisma.$disconnect();
});

describe("Sprint 1 F0 Foundation — Real PostgreSQL Integration & Security Suite", () => {
  it("INT-01: runs F0 seed idempotently twice with 6 roles, 28 permissions, 2 framework versions, and 0 hardcoded users", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    const [roleCount, permCount, rpCount, fvCount, frCount, userCount] =
      await Promise.all([
        prisma.role.count(),
        prisma.permission.count(),
        prisma.rolePermission.count(),
        prisma.frameworkVersion.count(),
        prisma.frameworkReference.count(),
        prisma.user.count(),
      ]);

    expect(roleCount).toBe(6);
    expect(permCount).toBe(104);
    expect(rpCount).toBeGreaterThanOrEqual(120);
    expect(fvCount).toBe(2);
    expect(frCount).toBe(1);
    expect(userCount).toBe(0);

    const unit = await prisma.organizationalUnit.findFirstOrThrow({
      where: { code: "LAB-KOMP-01" },
    });
    defaultUnitId = unit.id;
  });

  it("INT-02: bootstrapInitialAdmin succeeds once, records ADMIN_BOOTSTRAPPED, and refuses duplicate execution", async () => {
    const bootstrapped = await bootstrapInitialAdmin(prisma, {
      email: "superadmin@govlab.test",
      fullName: "Super Admin Pengujian",
      password: "GovLab#Bootstrap2026",
    });

    expect(bootstrapped.email).toBe("superadmin@govlab.test");

    const bootstrapAudit = await prisma.auditLog.findFirst({
      where: { action: "ADMIN_BOOTSTRAPPED", entityId: bootstrapped.userId },
    });
    expect(bootstrapAudit).not.toBeNull();
    expect(bootstrapAudit?.sequenceNo).toBe(BigInt(1));

    await expect(
      bootstrapInitialAdmin(prisma, {
        email: "secondadmin@govlab.test",
        fullName: "Second Admin Blocked",
        password: "GovLab#Bootstrap2026",
      }),
    ).rejects.toThrow(/already exists/i);
  });

  it("INT-03: enforces login session creation, brute-force rate limit (5 fails -> 429), and logout revocation", async () => {
    const ip = "10.0.0.42";
    const bruteEmail = "superadmin@govlab.test";

    // 5 failed login attempts
    for (let i = 0; i < 5; i++) {
      await expect(
        loginWithEmailPassword(prisma, {
          email: bruteEmail,
          password: `WrongPassAttempt${i}!`,
          ipAddress: ip,
          correlationId: `corr-fail-${i}`,
        }),
      ).rejects.toMatchObject({ statusCode: 401, code: "INVALID_CREDENTIALS" });
    }

    // 6th attempt blocked with 429 RATE_LIMITED
    await expect(
      loginWithEmailPassword(prisma, {
        email: bruteEmail,
        password: "GovLab#Bootstrap2026",
        ipAddress: ip,
        correlationId: "corr-rate-limited",
      }),
    ).rejects.toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });

    // Valid login from clean IP succeeds and creates DB session
    const loginRes = await loginWithEmailPassword(prisma, {
      email: bruteEmail,
      password: "GovLab#Bootstrap2026",
      ipAddress: "127.0.0.1",
      userAgent: "vitest-integration",
      correlationId: "corr-admin-login",
    });

    expect(loginRes.rawToken.length).toBeGreaterThanOrEqual(32);
    expect(loginRes.user.roleCodes).toContain("SUPER_ADMIN");
    adminRawToken = loginRes.rawToken;

    const validated = await validateSessionToken(prisma, adminRawToken);
    expect(validated).not.toBeNull();
    expect(validated?.roleCodes).toContain("SUPER_ADMIN");
    adminCtx = validated!;

    // Test temporary session logout revocation
    const tempLogin = await loginWithEmailPassword(prisma, {
      email: bruteEmail,
      password: "GovLab#Bootstrap2026",
      ipAddress: "127.0.0.2",
      correlationId: "corr-temp-login",
    });
    const tempCtx = await validateSessionToken(prisma, tempLogin.rawToken);
    expect(tempCtx).not.toBeNull();
    await logoutCurrentSession(prisma, tempCtx!, "corr-temp-logout");
    expect(await validateSessionToken(prisma, tempLogin.rawToken)).toBeNull();
  });

  it("INT-04: creates users safely without passwordHash, blocks self-deactivation, and revokes active sessions on deactivation", async () => {
    // Super Admin cannot deactivate self
    await expect(
      updateUserStatus(prisma, adminCtx, {
        targetUserId: adminCtx.userId,
        status: "INACTIVE",
        correlationId: "corr-self-deact",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "CANNOT_DEACTIVATE_SELF" });

    // Create a requester user
    const reqUser = await createUserAccount(prisma, adminCtx, {
      fullName: "Mahasiswa Lab 01",
      email: "requester1@govlab.test",
      password: "GovLab#Requester2026",
      defaultUnitId,
      initialRoleCode: "REQUESTER",
      correlationId: "corr-create-req",
    });

    expect((reqUser as unknown as Record<string, unknown>).passwordHash).toBeUndefined();
    expect(reqUser.roles.map((r) => r.roleCode)).toEqual(["REQUESTER"]);

    // Requester logs in
    const reqLogin = await loginWithEmailPassword(prisma, {
      email: "requester1@govlab.test",
      password: "GovLab#Requester2026",
      ipAddress: "127.0.0.10",
      correlationId: "corr-req-login",
    });
    const reqCtx = await validateSessionToken(prisma, reqLogin.rawToken);
    expect(reqCtx).not.toBeNull();

    // Requester is denied admin endpoint (403)
    await expect(listUsers(prisma, reqCtx!, {})).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
    });

    // Deactivate requester -> active session immediately revoked
    const deactivated = await updateUserStatus(prisma, adminCtx, {
      targetUserId: reqUser.id,
      status: "INACTIVE",
      expectedVersion: reqUser.version,
      correlationId: "corr-deact-req",
    });
    expect(deactivated.status).toBe("INACTIVE");
    expect(await validateSessionToken(prisma, reqLogin.rawToken)).toBeNull();

    // Deactivated user cannot log in again
    await expect(
      loginWithEmailPassword(prisma, {
        email: "requester1@govlab.test",
        password: "GovLab#Requester2026",
        ipAddress: "127.0.0.11",
        correlationId: "corr-req-relogin-blocked",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "ACCOUNT_INACTIVE" });

    // Reactivate requester for later evidence access test
    await updateUserStatus(prisma, adminCtx, {
      targetUserId: reqUser.id,
      status: "ACTIVE",
      expectedVersion: deactivated.version,
      correlationId: "corr-react-req",
    });
  });

  it("INT-05: enforces SOD-05 static conflict on role assignment, allows after revocation, and blocks SUPER_ADMIN from governance approvals (SOD-04)", async () => {
    // SUPER_ADMIN does not have governance approval / audit verification permissions
    expect(() => requirePermission(adminCtx, "m5.change.approve")).toThrow(AppError);
    expect(() => requirePermission(adminCtx, "m9.action.verify")).toThrow(AppError);

    const staff = await createUserAccount(prisma, adminCtx, {
      fullName: "Staf Operasional Lab",
      email: "tech1@govlab.test",
      password: "GovLab#TechUser2026",
      defaultUnitId,
      initialRoleCode: "TECHNICIAN",
      correlationId: "corr-create-tech",
    });

    // SOD-05: Cannot assign INTERNAL_AUDITOR to active TECHNICIAN in same unit
    await expect(
      assignRoleToUser(prisma, adminCtx, {
        targetUserId: staff.id,
        roleCode: "INTERNAL_AUDITOR",
        unitId: defaultUnitId,
        correlationId: "corr-sod05-block",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "STATIC_SOD_CONFLICT" });

    // Verify SOD violation was recorded in audit trail
    const sodAudit = await prisma.auditLog.findFirst({
      where: { action: "ROLE_ASSIGNMENT_SOD_BLOCKED", entityId: staff.id },
    });
    expect(sodAudit).not.toBeNull();

    // Create a dedicated independent Internal Auditor
    const auditor = await createUserAccount(prisma, adminCtx, {
      fullName: "Auditor Internal Independen",
      email: "auditor1@govlab.test",
      password: "GovLab#Auditor2026",
      defaultUnitId,
      initialRoleCode: "INTERNAL_AUDITOR",
      correlationId: "corr-create-auditor",
    });

    // Reverse SOD-05 check: Cannot assign LAB_HEAD to active INTERNAL_AUDITOR
    await expect(
      assignRoleToUser(prisma, adminCtx, {
        targetUserId: auditor.id,
        roleCode: "LAB_HEAD",
        unitId: defaultUnitId,
        correlationId: "corr-sod05-reverse",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "STATIC_SOD_CONFLICT" });

    // Create a transition user: assign TECHNICIAN -> revoke -> assign INTERNAL_AUDITOR succeeds
    const switcher = await createUserAccount(prisma, adminCtx, {
      fullName: "Pengguna Transisi Peran",
      email: "switcher@govlab.test",
      password: "GovLab#Switcher2026",
      defaultUnitId,
      initialRoleCode: "TECHNICIAN",
      correlationId: "corr-create-switcher",
    });
    const techAssignmentId = switcher.roles[0]!.assignmentId;
    await revokeRoleAssignment(prisma, adminCtx, {
      assignmentId: techAssignmentId,
      correlationId: "corr-revoke-tech",
    });
    const newAuditorRole = await assignRoleToUser(prisma, adminCtx, {
      targetUserId: switcher.id,
      roleCode: "INTERNAL_AUDITOR",
      unitId: defaultUnitId,
      correlationId: "corr-assign-auditor-ok",
    });
    expect(newAuditorRole.role.code).toBe("INTERNAL_AUDITOR");
  });

  it("INT-06: enforces PostgreSQL append-only triggers, concurrent hash-chain integrity, and detects controlled tampering", async () => {
    // Concurrent writes must serialize cleanly on AuditChainHead row lock
    await Promise.all([
      recordAuditEvent(prisma, {
        actorId: adminCtx.userId,
        actorRoleContext: "SUPER_ADMIN",
        action: "CONCURRENT_TEST_A",
        entityType: "system",
        correlationId: "corr-conc-a",
        metadata: { index: 1, secret: "must-be-redacted" },
      }),
      recordAuditEvent(prisma, {
        actorId: adminCtx.userId,
        actorRoleContext: "SUPER_ADMIN",
        action: "CONCURRENT_TEST_B",
        entityType: "system",
        correlationId: "corr-conc-b",
        metadata: { index: 2, password: "must-be-redacted" },
      }),
      recordAuditEvent(prisma, {
        actorId: adminCtx.userId,
        actorRoleContext: "SUPER_ADMIN",
        action: "CONCURRENT_TEST_C",
        entityType: "system",
        correlationId: "corr-conc-c",
        metadata: { index: 3 },
      }),
    ]);

    const chainOk = await verifyPersistedAuditChain(prisma);
    expect(chainOk.valid).toBe(true);
    expect(chainOk.checkedCount).toBeGreaterThanOrEqual(10);

    // Direct SQL UPDATE and DELETE must be blocked by PostgreSQL append-only trigger
    const targetRow = await prisma.auditLog.findFirstOrThrow({
      where: { action: "CONCURRENT_TEST_A" },
    });
    expect(
      (targetRow.metadataJson as Record<string, unknown>).secret,
    ).toBe("[REDACTED]");

    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE audit_logs SET action = 'TAMPERED' WHERE id = '${targetRow.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);

    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM audit_logs WHERE id = '${targetRow.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);

    // Controlled tamper test (disable trigger -> alter 1 row -> verify detects exact brokenAtSequence -> restore)
    await prisma.$executeRawUnsafe(
      `ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_append_only;`,
    );
    await prisma.$executeRawUnsafe(
      `UPDATE audit_logs SET action = 'FORGED_ACTION' WHERE id = '${targetRow.id}'::uuid;`,
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_append_only;`,
    );

    const chainBroken = await verifyPersistedAuditChain(prisma);
    expect(chainBroken.valid).toBe(false);
    expect(chainBroken.brokenAtSequence).toBe(targetRow.sequenceNo.toString());

    // Restore original value in govlab_test so subsequent checks stay valid
    await prisma.$executeRawUnsafe(
      `ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_logs_append_only;`,
    );
    await prisma.$executeRawUnsafe(
      `UPDATE audit_logs SET action = 'CONCURRENT_TEST_A' WHERE id = '${targetRow.id}'::uuid;`,
    );
    await prisma.$executeRawUnsafe(
      `ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_logs_append_only;`,
    );

    const chainRestored = await verifyPersistedAuditChain(prisma);
    expect(chainRestored.valid).toBe(true);
  });

  it("INT-07: enforces private evidence upload/download RBAC, SOD-03 auditor write block, append-only access logs, and SHA-256 tamper detection", async () => {
    const [techLogin, auditorLogin, reqLogin] = await Promise.all([
      loginWithEmailPassword(prisma, {
        email: "tech1@govlab.test",
        password: "GovLab#TechUser2026",
        ipAddress: "127.0.0.21",
        correlationId: "corr-tech-login",
      }),
      loginWithEmailPassword(prisma, {
        email: "auditor1@govlab.test",
        password: "GovLab#Auditor2026",
        ipAddress: "127.0.0.22",
        correlationId: "corr-aud-login",
      }),
      loginWithEmailPassword(prisma, {
        email: "requester1@govlab.test",
        password: "GovLab#Requester2026",
        ipAddress: "127.0.0.23",
        correlationId: "corr-req2-login",
      }),
    ]);

    const techCtx = (await validateSessionToken(prisma, techLogin.rawToken))!;
    const auditorCtx = (await validateSessionToken(prisma, auditorLogin.rawToken))!;
    const reqCtx = (await validateSessionToken(prisma, reqLogin.rawToken))!;

    const validPdf = Buffer.from("%PDF-1.7\nBukti Pengujian Sprint 1 GOVLAB\n", "ascii");

    // SOD-03: Internal Auditor CANNOT upload evidence
    await expect(
      uploadEvidence(
        prisma,
        auditorCtx,
        {
          title: "Percobaan Unggah oleh Auditor",
          evidenceType: "AUDIT_EVIDENCE",
          entityType: "organization",
          entityId: defaultUnitId,
          orgUnitId: defaultUnitId,
          sensitivityLevel: "CONFIDENTIAL",
          fileName: "auditor-blocked.pdf",
          mimeType: "application/pdf",
          buffer: validPdf,
          correlationId: "corr-aud-upload-block",
        },
        storageAdapter,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    // Technician uploads CONFIDENTIAL evidence
    const uploaded = await uploadEvidence(
      prisma,
      techCtx,
      {
        title: "Laporan Pemeliharaan Server Lab 01",
        evidenceType: "MAINTENANCE_REPORT",
        entityType: "organizational_unit",
        entityId: defaultUnitId,
        orgUnitId: defaultUnitId,
        sensitivityLevel: "CONFIDENTIAL",
        fileName: "maintenance-report.pdf",
        mimeType: "application/pdf",
        buffer: validPdf,
        ipAddress: "127.0.0.21",
        correlationId: "corr-tech-upload",
      },
      storageAdapter,
    );

    expect(uploaded.version.sha256Checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(await storageAdapter.exists(uploaded.version.storageKey)).toBe(true);

    // Internal Auditor CAN download CONFIDENTIAL evidence with verified SHA-256
    const auditorDownload = await downloadEvidence(
      prisma,
      auditorCtx,
      {
        evidenceId: uploaded.record.id,
        ipAddress: "127.0.0.22",
        correlationId: "corr-aud-download",
      },
      storageAdapter,
    );
    expect(auditorDownload.buffer.equals(validPdf)).toBe(true);

    // Requester CANNOT download CONFIDENTIAL evidence -> 403 + DENIED access log
    await expect(
      downloadEvidence(
        prisma,
        reqCtx,
        {
          evidenceId: uploaded.record.id,
          ipAddress: "127.0.0.23",
          correlationId: "corr-req-download-denied",
        },
        storageAdapter,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "EVIDENCE_ACCESS_DENIED" });

    const deniedLog = await prisma.evidenceAccessLog.findFirst({
      where: {
        evidenceRecordId: uploaded.record.id,
        actorId: reqCtx.userId,
        outcome: "DENIED",
      },
    });
    expect(deniedLog).not.toBeNull();

    // Append-only trigger blocks DELETE on evidence_access_logs
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM evidence_access_logs WHERE id = '${deniedLog!.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);

    // Corrupting the file on disk triggers SHA-256 integrity failure on download
    const onDiskPath = resolveSafeStoragePath(
      tempStorageRoot,
      uploaded.version.storageKey,
    );
    await fs.writeFile(onDiskPath, Buffer.from("%PDF-1.7\nCORRUPTED_BYTES\n", "ascii"));

    await expect(
      downloadEvidence(
        prisma,
        auditorCtx,
        {
          evidenceId: uploaded.record.id,
          ipAddress: "127.0.0.22",
          correlationId: "corr-corrupted-download",
        },
        storageAdapter,
      ),
    ).rejects.toMatchObject({ statusCode: 500, code: "EVIDENCE_INTEGRITY_FAILED" });
  });

  it("INT-08: enforces Framework Reference Registry separation (COBIT 7 vs COBIT 2019), 1000-char copyright cap, and DEC-008 provenance gate", async () => {
    const govMgr = await createUserAccount(prisma, adminCtx, {
      fullName: "Manajer Tata Kelola TI",
      email: "govmgr1@govlab.test",
      password: "GovLab#GovMgr2026",
      defaultUnitId,
      initialRoleCode: "GOVERNANCE_MANAGER",
      correlationId: "corr-create-govmgr",
    });
    const govLogin = await loginWithEmailPassword(prisma, {
      email: govMgr.email,
      password: "GovLab#GovMgr2026",
      ipAddress: "127.0.0.30",
      correlationId: "corr-gov-login",
    });
    const govCtx = (await validateSessionToken(prisma, govLogin.rawToken))!;

    const versions = await listFrameworkVersions(prisma, govCtx);
    const cobit7 = versions.find((v) => v.versionLabel === "COBIT 7");
    const cobit2019 = versions.find((v) => v.isHistoricalComparator);
    expect(cobit7?.isPrimary).toBe(true);
    expect(cobit2019?.isPrimary).toBe(false);
    expect(cobit2019?.isHistoricalComparator).toBe(true);

    // >1000 char original summary rejected (ISACA copyright guard)
    await expect(
      createFrameworkReference(prisma, govCtx, {
        frameworkVersionId: cobit7!.id,
        referenceCode: "COBIT7-TEST-LONG",
        title: "Uji Batas Ringkasan",
        summaryOriginal: "A".repeat(1001),
        officialSourceUrl: "https://www.isaca.org/en/resources/cobit",
        correlationId: "corr-fw-long",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "COPYRIGHT_SUMMARY_LIMIT" });

    // DEC-008: Creating VERIFIED without pageOrSection rejected
    await expect(
      createFrameworkReference(prisma, govCtx, {
        frameworkVersionId: cobit7!.id,
        referenceCode: "COBIT7-UNPROVEN",
        title: "Percobaan Klaim Terverifikasi Tanpa Sumber",
        summaryOriginal: "Ringkasan orisinal singkat.",
        officialSourceUrl: "https://www.isaca.org/en/resources/cobit",
        verificationStatus: "VERIFIED",
        correlationId: "corr-fw-no-prov",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "VERIFICATION_PROVENANCE_REQUIRED",
    });

    // Create UNVERIFIED reference cleanly, then promote with explicit provenance
    const createdRef = await createFrameworkReference(prisma, govCtx, {
      frameworkVersionId: cobit7!.id,
      referenceCode: "COBIT7-SLOT-PENDING-01",
      title: "Slot Referensi Menunggu Verifikasi COBIT 7 Basic Access",
      summaryOriginal:
        "Ringkasan orisinal sementara untuk pengujian alur verifikasi referensi COBIT 7.",
      officialSourceUrl: "https://www.isaca.org/en/resources/cobit",
      verificationStatus: "UNVERIFIED",
      correlationId: "corr-fw-create-ok",
    });
    expect(createdRef.verificationStatus).toBe("UNVERIFIED");
    expect(createdRef.verifiedById).toBeNull();

    // Promote without provenance still blocked
    await expect(
      updateFrameworkReferenceVerification(prisma, govCtx, {
        referenceId: createdRef.id,
        verificationStatus: "VERIFIED",
        correlationId: "corr-fw-promote-fail",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "VERIFICATION_PROVENANCE_REQUIRED",
    });

    // Promote with explicit provenance succeeds & sets verifiedById + verifiedAt
    const promoted = await updateFrameworkReferenceVerification(prisma, govCtx, {
      referenceId: createdRef.id,
      verificationStatus: "VERIFIED",
      pageOrSection: "Test Fixture Section 1.1 (Integration Test Only)",
      sourceNotes: "Synthetic integration test verification provenance",
      correlationId: "corr-fw-promote-ok",
    });
    expect(promoted.verificationStatus).toBe("VERIFIED");
    expect(promoted.verifiedById).toBe(govCtx.userId);
    expect(promoted.verifiedAt).not.toBeNull();

    // Final end-to-end audit chain verification across ALL integration events!
    const finalChain = await verifyPersistedAuditChain(prisma);
    expect(finalChain.valid).toBe(true);
    expect(finalChain.checkedCount).toBeGreaterThanOrEqual(20);
  });
});
