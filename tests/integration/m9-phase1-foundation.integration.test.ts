import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";
import { assignRoleToUser, createUserAccount } from "../../src/server/application/identity/user-service";
import type { AuthenticatedContext } from "../../src/server/application/identity/session-service";
import {
  recordAuditEvent,
  verifyPersistedAuditChain,
} from "../../src/server/infrastructure/audit/audit-service";
import { assertM9VerificationSoD } from "../../src/server/domain/m9/sod-guard";
import type { CanonicalRoleCode } from "../../src/server/domain/rbac/catalog";

const TEST_DB_URL =
  process.env.DATABASE_URL ??
  "postgresql://govlab_dev:govlab_local_dev_only@localhost:5432/govlab_test?schema=public";

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

async function resetDatabase() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      audit_entity_history,
      audit_evidence_links,
      corrective_action_verifications,
      corrective_actions,
      audit_findings,
      audit_session_auditors,
      audit_sessions,
      audit_logs,
      audit_chain_heads,
      framework_versions,
      organizations,
      permissions,
      roles
    CASCADE;
  `);
}

async function buildContext(userId: string): Promise<AuthenticatedContext> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: {
      userRoles: {
        where: { revokedAt: null },
        include: {
          role: {
            include: {
              rolePermissions: { include: { permission: true } },
            },
          },
        },
      },
    },
  });
  const roleCodes = Array.from(
    new Set(user.userRoles.map((ur) => ur.role.code as CanonicalRoleCode)),
  );
  const permissions = new Set<string>();
  for (const ur of user.userRoles) {
    for (const rp of ur.role.rolePermissions) {
      permissions.add(rp.permission.code);
    }
  }
  return {
    sessionId: `test-sess-${userId}`,
    userId: user.id,
    email: user.email,
    fullName: user.fullName,
    organizationId: user.organizationId,
    defaultUnitId: user.defaultUnitId,
    roles: user.userRoles.map((ur) => ({
      code: ur.role.code as CanonicalRoleCode,
      name: ur.role.name,
      unitId: ur.unitId,
    })),
    roleCodes,
    permissions,
  };
}

describe("Sprint 9 Fase 1 — M9 Database Schema, RBAC, Triggers & SoD Foundation (PostgreSQL)", () => {
  let orgId = "";
  let unit1Id = "";
  let unit2Id = "";
  let frameworkVersionId = "";

  let adminId = "";
  let auditor1Id = "";
  let auditor2Id = "";
  let conflictedAuditorId = "";
  let govMgrId = "";
  let labHead1Id = "";
  let tech1Id = "";
  let tech2Id = "";

  let sessionId = "";
  let findingId = "";
  let actionId = "";
  let verificationId = "";
  let historyId = "";
  let evidenceRecordId = "";

  beforeAll(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("M9-P1-INT-01: verifies idempotent F0-M9 seed (6 roles, 115 permissions, 13 m9.*, 0 fake M9 rows) and prepares actors", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    expect(await prisma.role.count()).toBe(6);
    expect(await prisma.permission.count()).toBe(115);
    expect(await prisma.permission.count({ where: { module: "M9" } })).toBe(13);

    // 0 fake M9 business records in baseline seed
    expect(await prisma.auditSession.count()).toBe(0);
    expect(await prisma.auditSessionAuditor.count()).toBe(0);
    expect(await prisma.auditFinding.count()).toBe(0);
    expect(await prisma.correctiveAction.count()).toBe(0);
    expect(await prisma.correctiveActionVerification.count()).toBe(0);
    expect(await prisma.auditEvidenceLink.count()).toBe(0);
    expect(await prisma.auditEntityHistory.count()).toBe(0);

    const org = await prisma.organization.findFirstOrThrow({
      where: { code: "GOVLAB-LAB-PT" },
    });
    orgId = org.id;
    const u1 = await prisma.organizationalUnit.findFirstOrThrow({
      where: { organizationId: orgId, code: "LAB-KOMP-01" },
    });
    unit1Id = u1.id;
    const u2 = await prisma.organizationalUnit.create({
      data: {
        organizationId: orgId,
        code: "LAB-KOMP-02",
        name: "Laboratorium Komputer 02",
        location: "Gedung B",
        status: "ACTIVE",
      },
    });
    unit2Id = u2.id;

    const fw = await prisma.frameworkVersion.findFirstOrThrow({
      where: { versionLabel: "COBIT 7" },
    });
    frameworkVersionId = fw.id;

    const admin = await bootstrapInitialAdmin(prisma, {
      fullName: "Admin M9 Phase 1",
      email: "admin.m9p1@govlab.local",
      password: "GovLab#M9P1Admin2026",
    });
    adminId = admin.userId;
    const adminCtx = await buildContext(adminId);

    const makeUser = async (
      fullName: string,
      email: string,
      roleCode: CanonicalRoleCode,
      unitId: string | null,
    ) => {
      const u = await createUserAccount(prisma, adminCtx, {
        fullName,
        email,
        password: "GovLab#M9P1User2026",
        defaultUnitId: unitId ?? unit1Id,
        initialRoleCode: roleCode,
        correlationId: `m9p1-u-${email}`,
      });
      return u.id;
    };

    auditor1Id = await makeUser("Auditor Independen 1", "aud1.m9p1@govlab.local", "INTERNAL_AUDITOR", null);
    auditor2Id = await makeUser("Auditor Independen 2", "aud2.m9p1@govlab.local", "INTERNAL_AUDITOR", null);
    govMgrId = await makeUser("Gov Manager M9", "govmgr.m9p1@govlab.local", "GOVERNANCE_MANAGER", null);
    labHead1Id = await makeUser("Lab Head 1 M9", "lh1.m9p1@govlab.local", "LAB_HEAD", unit1Id);
    tech1Id = await makeUser("Teknisi 1 M9", "tech1.m9p1@govlab.local", "TECHNICIAN", unit1Id);
    tech2Id = await makeUser("Teknisi 2 M9", "tech2.m9p1@govlab.local", "TECHNICIAN", unit1Id);

    // Cross-unit indirect conflict actor: INTERNAL_AUDITOR on Unit 2 + TECHNICIAN on Unit 1!
    conflictedAuditorId = await makeUser(
      "Auditor Konflik Lintas Unit",
      "conflict.m9p1@govlab.local",
      "INTERNAL_AUDITOR",
      unit2Id,
    );
    await assignRoleToUser(prisma, adminCtx, {
      targetUserId: conflictedAuditorId,
      roleCode: "TECHNICIAN",
      unitId: unit1Id,
      correlationId: "m9p1-cross-unit-conflict-role",
    });
  });

  it("M9-P1-INT-02: verifies all 7 M9 tables & partial unique index uq_audit_session_auditors_active", async () => {
    const session = await prisma.auditSession.create({
      data: {
        sessionCode: "AUD-2026-0001",
        organizationId: orgId,
        orgUnitId: unit1Id,
        frameworkVersionId,
        leadAuditorId: auditor1Id,
        title: "Audit Internal Kontrol Layanan Lab 01",
        description: "Evaluasi kepatuhan operasional & dokumentasi layanan.",
        scopeNotes: "Seluruh layanan aktif Lab 01 semester berjalan.",
        objective: "Memverifikasi efektivitas kontrol operasional & perbaikan.",
        criteriaNotes: "SOP Internal Lab 01 & kriteria kontrol lokal M7.",
        methodology: "Pemeriksaan bukti privat, log sistem, dan sampel tiket.",
        plannedStartDate: new Date("2026-12-01"),
        plannedEndDate: new Date("2026-12-15"),
        status: "IN_PROGRESS",
        actualStartDate: new Date("2026-12-01"),
        createdById: auditor1Id,
      },
    });
    sessionId = session.id;

    // Assign auditor1 actively -> succeeds
    const team1 = await prisma.auditSessionAuditor.create({
      data: {
        auditSessionId: sessionId,
        auditorId: auditor1Id,
        teamRole: "LEAD_AUDITOR",
        assignedById: auditor1Id,
      },
    });

    // Duplicate active assignment -> MUST be blocked by partial unique index uq_audit_session_auditors_active!
    await expect(
      prisma.auditSessionAuditor.create({
        data: {
          auditSessionId: sessionId,
          auditorId: auditor1Id,
          teamRole: "TEAM_AUDITOR",
          assignedById: auditor1Id,
        },
      }),
    ).rejects.toThrow(/uq_audit_session_auditors_active|Unique constraint/i);

    // Soft-revoke then re-assign -> succeeds while preserving history!
    await prisma.auditSessionAuditor.update({
      where: { id: team1.id },
      data: {
        revokedAt: new Date(),
        revokedById: auditor1Id,
        revocationReason: "Rotasi jadwal sementara",
      },
    });
    const team1Reassigned = await prisma.auditSessionAuditor.create({
      data: {
        auditSessionId: sessionId,
        auditorId: auditor1Id,
        teamRole: "LEAD_AUDITOR",
        assignedById: auditor1Id,
      },
    });
    expect(team1Reassigned.revokedAt).toBeNull();

    const finding = await prisma.auditFinding.create({
      data: {
        findingCode: "FND-2026-0001",
        organizationId: orgId,
        orgUnitId: unit1Id,
        auditSessionId: sessionId,
        title: "Prosedur backup switch inti belum terdokumentasi rutin",
        description: "Ditemukan 3 insiden jaringan tanpa catatan konfigurasi pasca-pemulihan.",
        criteriaReference: "SOP-LAB-01 Pasal 4 & M5 Configuration History",
        classification: "NON_CONFORMITY",
        severity: "HIGH",
        rootCause: "Belum ada checklist wajib verifikasi konfigurasi setelah insiden.",
        impact: "Risiko drift konfigurasi dan waktu pemulihan berkepanjangan.",
        recommendation: "Terapkan checklist verifikasi konfigurasi dan bukti backup berkala.",
        ownerId: labHead1Id,
        dueDate: new Date("2026-12-20"),
        status: "PENDING_VERIFICATION",
        createdById: auditor1Id,
      },
    });
    findingId = finding.id;

    const ev = await prisma.evidenceRecord.create({
      data: {
        evidenceCode: "EV-2026-M9P101",
        orgUnitId: unit1Id,
        title: "Bukti Backup Konfigurasi Switch",
        evidenceType: "CORRECTIVE_ACTION_PROOF",
        entityType: "corrective_action",
        entityId: findingId,
        uploaderId: tech1Id,
        sensitivityLevel: "RESTRICTED",
      },
    });
    evidenceRecordId = ev.id;

    const action = await prisma.correctiveAction.create({
      data: {
        actionCode: "CA-2026-0001",
        organizationId: orgId,
        orgUnitId: unit1Id,
        findingId,
        actionDescription: "Menyusun & menjalankan checklist backup konfigurasi switch rutin.",
        rootCauseReference: "Menutup ketiadaan checklist pasca-insiden.",
        actionPlan: "1) Buat template SOP; 2) Jalankan backup & unggah bukti privat.",
        ownerId: tech1Id,
        plannedStartDate: new Date("2026-12-03"),
        dueDate: new Date("2026-12-18"),
        progressPct: 100,
        status: "SUBMITTED_FOR_VERIFICATION",
        completionNotes: "Checklist diterapkan dan log backup telah diunggah ke repositori privat.",
        completionEvidenceId: evidenceRecordId,
        createdById: govMgrId,
        approvedById: labHead1Id,
        approvedAt: new Date(),
        submittedById: tech2Id, // Deliberately distinct from ownerId to prove submitted_by SoD!
        submittedAt: new Date(),
      },
    });
    actionId = action.id;

    // Valid FILE_EVIDENCE link with real 64-char SHA-256
    const validFileSha = crypto.createHash("sha256").update("proof-file").digest("hex");
    const fileLink = await prisma.auditEvidenceLink.create({
      data: {
        organizationId: orgId,
        orgUnitId: unit1Id,
        auditFindingId: findingId,
        sourceClass: "FILE_EVIDENCE",
        sourceModule: "F0",
        sourceEntityType: "evidence_record",
        sourceEntityId: evidenceRecordId,
        sourceReferenceCode: ev.evidenceCode,
        evidenceRecordId,
        fileSha256Snapshot: validFileSha,
        capturedById: auditor1Id,
      },
    });
    expect(fileLink.fileSha256Snapshot).toBe(validFileSha);

    // Valid KPI_METRIC_SNAPSHOT link with NULL fileSha256Snapshot & NULL evidenceRecordId
    const kpiLink = await prisma.auditEvidenceLink.create({
      data: {
        organizationId: orgId,
        orgUnitId: unit1Id,
        auditFindingId: findingId,
        sourceClass: "KPI_METRIC_SNAPSHOT",
        sourceModule: "M8",
        sourceEntityType: "kpi_calculation",
        sourceEntityId: crypto.randomUUID(),
        sourceReferenceCode: "KPI-CALC-2026-0001",
        evidenceRecordId: null,
        fileSha256Snapshot: null,
        sourceSnapshotSignature: "sig-m8-reproducible-snapshot",
        capturedById: auditor1Id,
      },
    });
    expect(kpiLink.fileSha256Snapshot).toBeNull();

    const hist = await prisma.auditEntityHistory.create({
      data: {
        organizationId: orgId,
        orgUnitId: unit1Id,
        entityType: "audit_session",
        entityId: sessionId,
        auditSessionId: sessionId,
        eventType: "STATUS_CHANGED",
        fromStatus: "PLANNED",
        toStatus: "IN_PROGRESS",
        actorId: auditor1Id,
      },
    });
    historyId = hist.id;
  });

  it("M9-P1-INT-03: enforces DB-level CHECK constraints including NO fake SHA-256 on non-file evidence", async () => {
    const fakeSha = "a".repeat(64);

    // Non-file KPI_METRIC_SNAPSHOT with fake SHA-256 -> REJECTED by DB constraint!
    await expect(
      prisma.auditEvidenceLink.create({
        data: {
          organizationId: orgId,
          orgUnitId: unit1Id,
          auditFindingId: findingId,
          sourceClass: "KPI_METRIC_SNAPSHOT",
          sourceModule: "M8",
          sourceEntityType: "kpi_calculation",
          sourceEntityId: crypto.randomUUID(),
          sourceReferenceCode: "KPI-FAKE-SHA",
          fileSha256Snapshot: fakeSha,
          capturedById: auditor1Id,
        },
      }),
    ).rejects.toThrow(/chk_audit_evidence_links_file_checksum/i);

    // FILE_EVIDENCE missing fileSha256Snapshot -> REJECTED by DB constraint!
    await expect(
      prisma.auditEvidenceLink.create({
        data: {
          organizationId: orgId,
          orgUnitId: unit1Id,
          auditFindingId: findingId,
          sourceClass: "FILE_EVIDENCE",
          sourceModule: "F0",
          sourceEntityType: "evidence_record",
          sourceEntityId: evidenceRecordId,
          sourceReferenceCode: "EV-NO-SHA",
          evidenceRecordId,
          fileSha256Snapshot: null,
          capturedById: auditor1Id,
        },
      }),
    ).rejects.toThrow(/chk_audit_evidence_links_file_checksum/i);

    // Evidence link with no target (session/finding/action all null) -> REJECTED!
    await expect(
      prisma.auditEvidenceLink.create({
        data: {
          organizationId: orgId,
          orgUnitId: unit1Id,
          sourceClass: "EXTERNAL_REFERENCE",
          sourceModule: "EXTERNAL",
          sourceEntityType: "external_reference",
          sourceReferenceCode: "EXT-NO-TARGET",
          externalUrlOrCitation: "ISO/IEC 27001:2022 Clause 9.2",
          capturedById: auditor1Id,
        },
      }),
    ).rejects.toThrow(/chk_audit_evidence_links_target/i);

    // Session plannedEndDate < plannedStartDate -> REJECTED!
    await expect(
      prisma.auditSession.create({
        data: {
          sessionCode: "AUD-BAD-DATE",
          organizationId: orgId,
          orgUnitId: unit1Id,
          frameworkVersionId,
          leadAuditorId: auditor1Id,
          title: "Tanggal invalid",
          description: "Test check constraint",
          scopeNotes: "Test",
          objective: "Test",
          criteriaNotes: "Test",
          methodology: "Test",
          plannedStartDate: new Date("2026-12-20"),
          plannedEndDate: new Date("2026-12-10"),
          createdById: auditor1Id,
        },
      }),
    ).rejects.toThrow(/chk_audit_sessions_planned_dates/i);

    // Corrective action assigned_verifier_id = owner_id -> REJECTED!
    await expect(
      prisma.correctiveAction.update({
        where: { id: actionId },
        data: { assignedVerifierId: tech1Id },
      }),
    ).rejects.toThrow(/chk_corrective_actions_verifier_not_owner/i);

    // Verification INEFFECTIVE without rejection_reason -> REJECTED!
    await expect(
      prisma.correctiveActionVerification.create({
        data: {
          verificationCode: "VER-BAD-REJ",
          organizationId: orgId,
          orgUnitId: unit1Id,
          correctiveActionId: actionId,
          verifierId: auditor2Id,
          verificationMethod: "DOCUMENT_INSPECTION",
          verificationCriteria: "Checklist dan log backup terverifikasi",
          effectivenessResult: "INEFFECTIVE",
          verificationNotes: "Bukti belum memadai untuk menutup akar masalah.",
          rejectionReason: null,
          followUpRecommendation: "Lampirkan log konfigurasi 7 hari terakhir.",
        },
      }),
    ).rejects.toThrow(/chk_verifications_rejection_reason/i);
  });

  it("M9-P1-INT-04 & M9-P1-INT-05: enforces DB SoD trigger (direct + indirect conflict) & append-only triggers", async () => {
    const attemptInsert = (code: string, verifierId: string) =>
      prisma.correctiveActionVerification.create({
        data: {
          verificationCode: code,
          organizationId: orgId,
          orgUnitId: unit1Id,
          correctiveActionId: actionId,
          verifierId,
          verificationMethod: "SYSTEM_RETEST",
          verificationCriteria: "Backup switch aktif & terverifikasi",
          effectivenessResult: "EFFECTIVE",
          verificationNotes: "Verifikasi objektif atas bukti dan pengujian sistem.",
        },
      });

    // 1. Action owner self-verification -> BLOCKED by DB trigger!
    await expect(attemptInsert("VER-SOD-OWNER", tech1Id)).rejects.toThrow(/SOD-02/);
    // 2. Submitter (tech2Id != tech1Id) self-verification -> BLOCKED by DB trigger!
    await expect(attemptInsert("VER-SOD-SUB", tech2Id)).rejects.toThrow(/SOD-02/);
    // 3. Finding owner verification -> BLOCKED by DB trigger!
    await expect(attemptInsert("VER-SOD-FOWN", labHead1Id)).rejects.toThrow(/SOD-02/);
    // 4. Action creator (govMgrId) verification -> BLOCKED by DB trigger!
    await expect(attemptInsert("VER-SOD-CRE", govMgrId)).rejects.toThrow(/SOD-02/);
    // 5. Technical SUPER_ADMIN verification -> BLOCKED by DB trigger (SOD-04)!
    await expect(attemptInsert("VER-SOD-ADM", adminId)).rejects.toThrow(/SOD-04/);
    // 6. Cross-unit indirect conflict (INTERNAL_AUDITOR on Unit 2 + TECHNICIAN on Unit 1) -> BLOCKED by DB trigger!
    await expect(attemptInsert("VER-SOD-IND", conflictedAuditorId)).rejects.toThrow(
      /SOD-02 indirect conflict/i,
    );

    // 7. Independent ACTIVE INTERNAL_AUDITOR -> SUCCEEDS!
    const validVer = await attemptInsert("VER-2026-0001", auditor2Id);
    verificationId = validVer.id;
    expect(validVer.effectivenessResult).toBe("EFFECTIVE");

    // 8. Append-only triggers block UPDATE and DELETE on corrective_action_verifications & audit_entity_history!
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE corrective_action_verifications SET verification_notes = 'tampered' WHERE id = '${verificationId}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);

    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM corrective_action_verifications WHERE id = '${verificationId}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);

    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE audit_entity_history SET event_type = 'TAMPERED' WHERE id = '${historyId}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);

    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM audit_entity_history WHERE id = '${historyId}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);
  });

  it("M9-P1-INT-06: proves ACTION_SOD_BLOCKED persists outside rolled-back transaction and preserves unbroken audit hash chain", async () => {
    const beforeVerCount = await prisma.correctiveActionVerification.count();
    let blockedError: unknown = null;

    try {
      await prisma.$transaction(async (tx) => {
        // Application-layer SoD guard runs inside transaction before mutation
        assertM9VerificationSoD({
          actionOwnerId: tech1Id,
          findingOwnerId: labHead1Id,
          submittedById: tech2Id,
          actionCreatedById: govMgrId,
          actionApprovedById: labHead1Id,
          auditedOrgUnitId: unit1Id,
          verifierId: conflictedAuditorId,
          verifierStatus: "ACTIVE",
          verifierRoles: ["INTERNAL_AUDITOR", "TECHNICIAN"],
          verifierActiveAssignments: [
            { roleCode: "INTERNAL_AUDITOR", unitId: unit2Id },
            { roleCode: "TECHNICIAN", unitId: unit1Id },
          ],
        });
        await tx.correctiveAction.update({
          where: { id: actionId },
          data: { status: "VERIFIED_EFFECTIVE" },
        });
      });
    } catch (err) {
      blockedError = err;
      // Record ACTION_SOD_BLOCKED OUTSIDE the rolled-back transaction (DEC-M9-03)
      await recordAuditEvent(prisma, {
        actorId: conflictedAuditorId,
        actorRoleContext: "INTERNAL_AUDITOR,TECHNICIAN",
        action: "ACTION_SOD_BLOCKED",
        entityType: "corrective_action",
        entityId: actionId,
        orgUnitId: unit1Id,
        correlationId: "m9p1-sod-rollback-proof",
        metadata: {
          reason: "indirect_operational_role_conflict",
          auditedOrgUnitId: unit1Id,
        },
        dataClassification: "SYNTHETIC_DEMO",
      });
    }

    expect(blockedError).not.toBeNull();
    // Main transaction rolled back cleanly
    expect(await prisma.correctiveActionVerification.count()).toBe(beforeVerCount);
    const unchangedAction = await prisma.correctiveAction.findUniqueOrThrow({
      where: { id: actionId },
    });
    expect(unchangedAction.status).toBe("SUBMITTED_FOR_VERIFICATION");

    // ACTION_SOD_BLOCKED persisted despite rollback!
    const sodAudit = await prisma.auditLog.findFirst({
      where: {
        action: "ACTION_SOD_BLOCKED",
        entityId: actionId,
        correlationId: "m9p1-sod-rollback-proof",
      },
    });
    expect(sodAudit).not.toBeNull();

    // Cryptographic audit hash chain remains 100% valid
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.brokenAtSequence).toBeNull();
  });
});
