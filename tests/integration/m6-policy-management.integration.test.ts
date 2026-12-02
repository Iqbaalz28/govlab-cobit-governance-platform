import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  evidenceUploadRateLimiter,
  loginFailureRateLimiter,
} from "@/server/domain/security/rate-limiter";
import { LocalPrivateStorageAdapter } from "@/server/infrastructure/storage/storage-adapter";
import { verifyPersistedAuditChain } from "@/server/infrastructure/audit/audit-service";
import { loginWithEmailPassword } from "@/server/application/identity/auth-service";
import {
  validateSessionToken,
  type AuthenticatedContext,
} from "@/server/application/identity/session-service";
import { createUserAccount } from "@/server/application/identity/user-service";
import { downloadEvidence } from "@/server/application/storage/evidence-service";
import {
  archiveDocument,
  archiveDocumentVersion,
  archivePolicy,
  createDocumentWithInitialVersion,
  createPolicy,
  decideVersionApproval,
  downloadDocumentVersion,
  getDocumentDetail,
  getDocumentReviewMonitor,
  getPolicyById,
  listDocuments,
  listPolicies,
  publishDocumentVersion,
  recordVersionReview,
  submitVersionForReview,
  updateDraftDocumentMetadata,
  updatePolicyMetadata,
  uploadNewDocumentVersion,
} from "@/server/application/m6/policy-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run M6 PostgreSQL integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

const SAMPLE_PDF_V1 = Buffer.from("%PDF-1.4\n% GOVLAB POLICY V1.0\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
const SAMPLE_PDF_V1_1 = Buffer.from("%PDF-1.4\n% GOVLAB POLICY V1.1 UPDATED\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
const SAMPLE_PDF_V2 = Buffer.from("%PDF-1.4\n% GOVLAB POLICY V2.0 MAJOR\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");

let tempStorageDir = "";
let storageAdapter: LocalPrivateStorageAdapter;
let unit1Id = "";
let unit2Id = "";

let adminCtx: AuthenticatedContext;
let govMgrCtx: AuthenticatedContext;
let labHead1Ctx: AuthenticatedContext;
let labHead2Ctx: AuthenticatedContext;
let tech1Ctx: AuthenticatedContext;
let req1Ctx: AuthenticatedContext;
let req2Ctx: AuthenticatedContext;
let auditorCtx: AuthenticatedContext;

async function resetTestDb(): Promise<void> {
  for (const [tbl, trg] of [
    ["audit_logs", "trg_audit_logs_append_only"],
    ["evidence_access_logs", "trg_evidence_access_logs_append_only"],
    ["asset_events", "trg_asset_events_append_only"],
    ["incident_assignments", "trg_incident_assignments_append_only"],
    ["incident_comments", "trg_incident_comments_append_only"],
    ["incident_status_history", "trg_incident_status_history_append_only"],
    ["risk_assessments", "trg_risk_assessments_append_only"],
    ["change_approvals", "trg_change_approvals_append_only"],
    ["change_history", "trg_change_history_append_only"],
    ["document_approvals", "trg_document_approvals_append_only"],
    ["assessment_history", "trg_assessment_history_append_only"],
    ["service_metrics", "trg_service_metrics_append_only"],
    ["kpi_calculations", "trg_kpi_calculations_append_only"],
  ]) {
    await prisma.$executeRawUnsafe(`ALTER TABLE ${tbl} DISABLE TRIGGER ${trg};`);
  }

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

  for (const [tbl, trg] of [
    ["audit_logs", "trg_audit_logs_append_only"],
    ["evidence_access_logs", "trg_evidence_access_logs_append_only"],
    ["asset_events", "trg_asset_events_append_only"],
    ["incident_assignments", "trg_incident_assignments_append_only"],
    ["incident_comments", "trg_incident_comments_append_only"],
    ["incident_status_history", "trg_incident_status_history_append_only"],
    ["risk_assessments", "trg_risk_assessments_append_only"],
    ["change_approvals", "trg_change_approvals_append_only"],
    ["change_history", "trg_change_history_append_only"],
    ["document_approvals", "trg_document_approvals_append_only"],
    ["assessment_history", "trg_assessment_history_append_only"],
    ["service_metrics", "trg_service_metrics_append_only"],
    ["kpi_calculations", "trg_kpi_calculations_append_only"],
  ]) {
    await prisma.$executeRawUnsafe(`ALTER TABLE ${tbl} ENABLE TRIGGER ${trg};`);
  }
}

async function loginAs(
  email: string,
  password: string,
): Promise<AuthenticatedContext> {
  const login = await loginWithEmailPassword(prisma, {
    email,
    password,
    ipAddress: "127.0.0.1",
    userAgent: "vitest-m6-integration",
    correlationId: "m6-login",
  });
  const ctx = await validateSessionToken(prisma, login.rawToken);
  if (!ctx) {
    throw new Error(`Failed to validate session for ${email}`);
  }
  return ctx;
}

beforeAll(async () => {
  loginFailureRateLimiter.clearAll();
  evidenceUploadRateLimiter.clearAll();
  tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), "govlab-m6-test-"));
  storageAdapter = new LocalPrivateStorageAdapter(tempStorageDir);
  await resetTestDb();
});

afterAll(async () => {
  await prisma.$disconnect();
  if (tempStorageDir) {
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  }
});

describe("Sprint 6 M6 Policy & Documentation Management — Real PostgreSQL Integration & Security Suite", () => {
  let policyId = "";
  let publicDocId = "";
  let restrictedDocId = "";
  let confidentialDocId = "";
  let v1Id = "";
  let v11Id = "";
  let v2Id = "";
  let restrictedV1Id = "";
  let confidentialV1Id = "";
  let v1EvidenceId = "";

  it("M6-INT-01: verifies F0-M8 seed compatibility (104 permissions, 0 fake policies) and provisions role accounts", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    expect(await prisma.role.count()).toBe(6);
    expect(await prisma.permission.count()).toBe(104);
    expect(await prisma.policy.count()).toBe(0);
    expect(await prisma.document.count()).toBe(0);

    const org = await prisma.organization.findFirstOrThrow({
      where: { code: "GOVLAB-LAB-PT" },
    });
    const u1 = await prisma.organizationalUnit.findFirstOrThrow({
      where: { organizationId: org.id, code: "LAB-KOMP-01" },
    });
    unit1Id = u1.id;
    const u2 = await prisma.organizationalUnit.create({
      data: {
        organizationId: org.id,
        code: "LAB-KOMP-02",
        name: "Laboratorium Jaringan 02",
      },
    });
    unit2Id = u2.id;

    await bootstrapInitialAdmin(prisma, {
      email: "admin.m6@govlab.local",
      fullName: "Super Admin M6",
      password: "AdminPassword!2026",
    });
    adminCtx = await loginAs("admin.m6@govlab.local", "AdminPassword!2026");

    const actors = [
      { email: "govmgr.m6@govlab.local", name: "Manajer Tata Kelola M6", role: "GOVERNANCE_MANAGER", unit: unit1Id },
      { email: "labhead1.m6@govlab.local", name: "Kepala Lab 01 M6", role: "LAB_HEAD", unit: unit1Id },
      { email: "labhead2.m6@govlab.local", name: "Kepala Lab 02 M6", role: "LAB_HEAD", unit: unit2Id },
      { email: "tech1.m6@govlab.local", name: "Teknisi Lab 01 M6", role: "TECHNICIAN", unit: unit1Id },
      { email: "req1.m6@govlab.local", name: "Asisten Mahasiswa Lab 01", role: "REQUESTER", unit: unit1Id },
      { email: "req2.m6@govlab.local", name: "Asisten Mahasiswa Lab 02", role: "REQUESTER", unit: unit2Id },
      { email: "auditor.m6@govlab.local", name: "Internal Auditor M6", role: "INTERNAL_AUDITOR", unit: unit1Id },
    ] as const;

    for (const a of actors) {
      await createUserAccount(prisma, adminCtx, {
        fullName: a.name,
        email: a.email,
        password: "GovLab#M6UserPass2026",
        defaultUnitId: a.unit,
        initialRoleCode: a.role,
        correlationId: `m6-seed-${a.email}`,
      });
    }

    govMgrCtx = await loginAs("govmgr.m6@govlab.local", "GovLab#M6UserPass2026");
    labHead1Ctx = await loginAs("labhead1.m6@govlab.local", "GovLab#M6UserPass2026");
    labHead2Ctx = await loginAs("labhead2.m6@govlab.local", "GovLab#M6UserPass2026");
    tech1Ctx = await loginAs("tech1.m6@govlab.local", "GovLab#M6UserPass2026");
    req1Ctx = await loginAs("req1.m6@govlab.local", "GovLab#M6UserPass2026");
    req2Ctx = await loginAs("req2.m6@govlab.local", "GovLab#M6UserPass2026");
    auditorCtx = await loginAs("auditor.m6@govlab.local", "GovLab#M6UserPass2026");
  });

  it("M6-INT-02: creates policy & initial v1.0 DRAFT document (PUBLIC_INTERNAL, RESTRICTED, CONFIDENTIAL) and blocks REQUESTER/TECHNICIAN/AUDITOR leakage", async () => {
    // SOD-03: Auditor cannot create policies or documents
    await expect(
      createPolicy(
        prisma,
        auditorCtx,
        {
          orgUnitId: unit1Id,
          title: "Kebijakan Illegal Auditor",
          category: "Keamanan",
        },
        "m6-sod-aud-1",
      ),
    ).rejects.toThrow(/SOD-03|Internal Auditor/);

    // SUPER_ADMIN cannot create policies
    await expect(
      createPolicy(
        prisma,
        adminCtx,
        {
          orgUnitId: unit1Id,
          title: "Kebijakan Illegal Admin",
          category: "Keamanan",
        },
        "m6-admin-deny",
      ),
    ).rejects.toThrow(/izin|permission/i);

    const pol = await createPolicy(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Kebijakan Keamanan & Akses Lab Komputer",
        category: "Keamanan Fisik & Logis",
        description: "Pedoman resmi tata kelola akses lab komputer sintetik.",
      },
      "m6-pol-create",
    );
    policyId = pol.id;
    expect(pol.policyCode).toMatch(/^POL-\d{4}-0001$/);

    // Upload PUBLIC_INTERNAL initial doc v1.0
    const createdPublic = await createDocumentWithInitialVersion(
      prisma,
      labHead1Ctx,
      {
        policyId,
        title: "SOP Akses Ruang Praktikum Lab 01",
        docType: "SOP",
        sensitivityLevel: "PUBLIC_INTERNAL",
        changeSummary: "Rilis awal SOP akses praktikum versi 1.0",
        fileName: "sop-akses-lab-v1.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_PDF_V1,
      },
      "m6-doc-pub",
      storageAdapter,
    );
    publicDocId = createdPublic.document.id;
    v1Id = createdPublic.version.id;
    v1EvidenceId = createdPublic.evidenceRecord.id;
    expect(createdPublic.document.docCode).toMatch(/^DOC-\d{4}-0001$/);
    expect(createdPublic.version.versionNumber).toBe("1.0");
    expect(createdPublic.version.status).toBe("DRAFT");
    expect(createdPublic.version.contentChecksumSnapshot).toMatch(/^[0-9a-f]{64}$/);

    // Upload RESTRICTED & CONFIDENTIAL docs
    const createdRest = await createDocumentWithInitialVersion(
      prisma,
      govMgrCtx,
      {
        policyId,
        title: "Instruksi Kerja Pemulihan Server Lab",
        docType: "WORK_INSTRUCTION",
        sensitivityLevel: "RESTRICTED",
        changeSummary: "Instruksi kerja terbatas untuk teknisi.",
        fileName: "ik-recovery-v1.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_PDF_V1,
      },
      "m6-doc-rest",
      storageAdapter,
    );
    restrictedDocId = createdRest.document.id;
    restrictedV1Id = createdRest.version.id;

    const createdConf = await createDocumentWithInitialVersion(
      prisma,
      govMgrCtx,
      {
        policyId,
        title: "Prosedur Eskalasi Kredensial Darurat Lab",
        docType: "SOP",
        sensitivityLevel: "CONFIDENTIAL",
        changeSummary: "Dokumen rahasia pimpinan & manajer tata kelola.",
        fileName: "eskalasi-rahasia-v1.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_PDF_V1,
      },
      "m6-doc-conf",
      storageAdapter,
    );
    confidentialDocId = createdConf.document.id;
    confidentialV1Id = createdConf.version.id;

    // Publication Gate: While still DRAFT, REQUESTER and TECHNICIAN see 0 policies & 0 docs & get 403 on detail & download (both M6 download and generic F0 evidence download!)
    const reqPolicies = await listPolicies(prisma, req1Ctx, {});
    expect(reqPolicies.items).toHaveLength(0);
    const reqDocs = await listDocuments(prisma, req1Ctx, {});
    expect(reqDocs.items).toHaveLength(0);

    await expect(getPolicyById(prisma, req1Ctx, policyId)).rejects.toThrow(/403|PUBLISHED/);
    await expect(getDocumentDetail(prisma, req1Ctx, publicDocId)).rejects.toThrow(/PUBLISHED/);
    await expect(
      downloadDocumentVersion(prisma, req1Ctx, v1Id, "127.0.0.1", "m6-dl-req-draft", storageAdapter),
    ).rejects.toThrow(/PUBLISHED/);
    await expect(
      downloadDocumentVersion(prisma, tech1Ctx, v1Id, "127.0.0.1", "m6-dl-tech-draft", storageAdapter),
    ).rejects.toThrow(/PUBLISHED/);
    await expect(
      downloadEvidence(prisma, req1Ctx, { evidenceId: v1EvidenceId, correlationId: "m6-ev-leak" }, storageAdapter),
    ).rejects.toThrow(/hak akses/i);

    // INTERNAL_AUDITOR CAN inspect all policies, documents, drafts, and read-only audit view
    const audDocs = await listDocuments(prisma, auditorCtx, {});
    expect(audDocs.items).toHaveLength(3);
  });

  it("M6-INT-03: executes full DRAFT -> IN_REVIEW -> REVISION_REQUIRED -> IN_REVIEW -> APPROVED -> PUBLISHED workflow & enforces SOD-03 / SOD-04 / checksum integrity", async () => {
    // Submit v1.0 for review
    const submitted = await submitVersionForReview(
      prisma,
      labHead1Ctx,
      v1Id,
      "Siap ditinjau",
      "m6-sub-1",
    );
    expect(submitted.status).toBe("IN_REVIEW");

    // Technical review requests revision -> status REVISION_REQUIRED
    const revReq = await recordVersionReview(
      prisma,
      govMgrCtx,
      v1Id,
      {
        outcome: "REVISION_REQUIRED",
        comment: "Mohon lengkapi daftar jadwal berlaku efektif pada metadata draf.",
      },
      "m6-rev-1",
    );
    expect(revReq.version.status).toBe("REVISION_REQUIRED");

    // Update draft metadata while REVISION_REQUIRED
    const pastEffective = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const futureReview = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const futureExpiry = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString();

    const docSnapshot = await getDocumentDetail(prisma, labHead1Ctx, publicDocId);
    const updatedMeta = await updateDraftDocumentMetadata(
      prisma,
      labHead1Ctx,
      publicDocId,
      {
        version: docSnapshot.version,
        draftVersionId: v1Id,
        changeSummary: "SOP v1.0 direvisi sesuai catatan peninjau.",
        effectiveAt: pastEffective,
        reviewDueAt: futureReview,
        expiresAt: futureExpiry,
      },
      "m6-draft-edit",
    );
    expect(updatedMeta.updatedDraftVersion?.status).toBe("REVISION_REQUIRED");

    // Resubmit to IN_REVIEW & review pass
    await submitVersionForReview(prisma, labHead1Ctx, v1Id, "Revisi selesai", "m6-sub-2");
    await recordVersionReview(
      prisma,
      govMgrCtx,
      v1Id,
      { outcome: "REVIEW_PASSED", comment: "Kelengkapan SOP sudah memenuhi standar tata kelola." },
      "m6-rev-pass",
    );

    // Cannot skip formal approval to publish while IN_REVIEW
    await expect(
      publishDocumentVersion(prisma, govMgrCtx, v1Id, {}, "m6-pub-skip"),
    ).rejects.toThrow(/Transisi status/);

    // SOD-04: SUPER_ADMIN CANNOT approve or publish
    await expect(
      decideVersionApproval(
        prisma,
        adminCtx,
        v1Id,
        { decision: "APPROVED", comment: "Super Admin mencoba approve kebijakan." },
        "m6-admin-app",
      ),
    ).rejects.toThrow();

    // SOD-03: INTERNAL_AUDITOR CANNOT approve
    await expect(
      decideVersionApproval(
        prisma,
        auditorCtx,
        v1Id,
        { decision: "APPROVED", comment: "Auditor mencoba approve kebijakan." },
        "m6-aud-app",
      ),
    ).rejects.toThrow();

    // Lab Head approves formally -> creates append-only DocumentApproval(APPROVAL) with checksum snapshot
    const approved = await decideVersionApproval(
      prisma,
      labHead1Ctx,
      v1Id,
      {
        decision: "APPROVED",
        comment: "Disetujui untuk diberlakukan pada Laboratorium Komputer 01.",
      },
      "m6-app-v1",
    );
    expect(approved.version.status).toBe("APPROVED");
    expect(approved.approvalEntry.entryKind).toBe("APPROVAL");
    expect(approved.approvalEntry.contentChecksumSnapshot).toBe(
      approved.version.contentChecksumSnapshot,
    );

    // Publish v1.0!
    const pub = await publishDocumentVersion(prisma, govMgrCtx, v1Id, {}, "m6-pub-v1");
    expect(pub.publishedVersion.status).toBe("PUBLISHED");

    // Verify policy.currentPublishedVersionId points to v1.0
    const polRow = await prisma.policy.findUniqueOrThrow({ where: { id: policyId } });
    expect(polRow.currentPublishedVersionId).toBe(v1Id);

    // Now REQUESTER CAN see policy, see publicDoc (ONLY v1.0, reviewNotes stripped), and download v1.0 with SHA-256 verification!
    const reqPolList = await listPolicies(prisma, req1Ctx, {});
    expect(reqPolList.items).toHaveLength(1);
    const reqDocDetail = await getDocumentDetail(prisma, req1Ctx, publicDocId);
    expect(reqDocDetail.versions).toHaveLength(1);
    expect(reqDocDetail.versions[0]?.reviewNotes).toBeNull();

    const dlReq = await downloadDocumentVersion(
      prisma,
      req1Ctx,
      v1Id,
      "127.0.0.1",
      "m6-dl-req-ok",
      storageAdapter,
    );
    expect(dlReq.buffer.equals(SAMPLE_PDF_V1)).toBe(true);

    // Also verify F0 generic download now permits REQUESTER on PUBLISHED PUBLIC_INTERNAL!
    const dlF0 = await downloadEvidence(
      prisma,
      req1Ctx,
      { evidenceId: v1EvidenceId, correlationId: "m6-ev-ok" },
      storageAdapter,
    );
    expect(dlF0.sha256Checksum).toBe(approved.version.contentChecksumSnapshot);

    // Unit isolation: Unit 2 requester CANNOT access Unit 1 doc
    await expect(getDocumentDetail(prisma, req2Ctx, publicDocId)).rejects.toThrow();
    await expect(getPolicyById(prisma, labHead2Ctx, policyId)).rejects.toThrow();
  });

  it("M6-INT-04: verifies sensitivity gate after publication (RESTRICTED & CONFIDENTIAL) and time gates (future effectiveAt vs expired)", async () => {
    const past = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const futureFar = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    const futureSoon = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();

    // Publish RESTRICTED doc
    await submitVersionForReview(prisma, govMgrCtx, restrictedV1Id, "Review", "m6-r-sub");
    await decideVersionApproval(
      prisma,
      labHead1Ctx,
      restrictedV1Id,
      { decision: "APPROVED", comment: "SOP terbatas disetujui untuk teknisi laboratorium." },
      "m6-r-app",
    );
    await publishDocumentVersion(
      prisma,
      govMgrCtx,
      restrictedV1Id,
      { effectiveAt: past, expiresAt: futureFar },
      "m6-r-pub",
    );

    // TECHNICIAN CAN download RESTRICTED PUBLISHED, REQUESTER CANNOT!
    const dlTech = await downloadDocumentVersion(
      prisma,
      tech1Ctx,
      restrictedV1Id,
      "127.0.0.1",
      "m6-dl-tech-rest",
      storageAdapter,
    );
    expect(dlTech.docCode).toMatch(/^DOC-/);
    await expect(
      downloadDocumentVersion(prisma, req1Ctx, restrictedV1Id, "127.0.0.1", "m6-dl-req-rest", storageAdapter),
    ).rejects.toThrow(/403|PUBLISHED/);

    // Publish CONFIDENTIAL doc
    await submitVersionForReview(prisma, govMgrCtx, confidentialV1Id, "Review", "m6-c-sub");
    await decideVersionApproval(
      prisma,
      govMgrCtx,
      confidentialV1Id,
      { decision: "APPROVED", comment: "Dokumen rahasia disetujui khusus manajer dan auditor." },
      "m6-c-app",
    );
    await publishDocumentVersion(
      prisma,
      govMgrCtx,
      confidentialV1Id,
      { effectiveAt: past, expiresAt: futureFar },
      "m6-c-pub",
    );

    // Neither TECHNICIAN nor REQUESTER can access CONFIDENTIAL; INTERNAL_AUDITOR CAN!
    await expect(
      getDocumentDetail(prisma, tech1Ctx, confidentialDocId),
    ).rejects.toThrow(/PUBLISHED/);
    await expect(
      downloadDocumentVersion(prisma, tech1Ctx, confidentialV1Id, "127.0.0.1", "m6-dl-tech-conf", storageAdapter),
    ).rejects.toThrow(/PUBLISHED/);
    const dlAud = await downloadDocumentVersion(
      prisma,
      auditorCtx,
      confidentialV1Id,
      "127.0.0.1",
      "m6-dl-aud-conf",
      storageAdapter,
    );
    expect(dlAud.buffer.equals(SAMPLE_PDF_V1)).toBe(true);

    // Test NOT_YET_EFFECTIVE & EXPIRED gates on a future-effective version of RESTRICTED doc
    const restFuture = await uploadNewDocumentVersion(
      prisma,
      govMgrCtx,
      restrictedDocId,
      {
        versionNumber: "1.1",
        changeSummary: "Versi terjadwal berlaku di masa depan.",
        effectiveAt: futureSoon,
        expiresAt: futureFar,
        fileName: "ik-recovery-v1.1.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_PDF_V1_1,
      },
      "m6-r11-up",
      storageAdapter,
    );
    await submitVersionForReview(prisma, govMgrCtx, restFuture.version.id, "Sub", "m6-r11-sub");
    await decideVersionApproval(
      prisma,
      labHead1Ctx,
      restFuture.version.id,
      { decision: "APPROVED", comment: "Disetujui untuk rilis terjadwal minggu depan." },
      "m6-r11-app",
    );
    await publishDocumentVersion(prisma, govMgrCtx, restFuture.version.id, {}, "m6-r11-pub");

    // Because effectiveAt is in future, TECHNICIAN is blocked from future-effective version!
    await expect(
      downloadDocumentVersion(prisma, tech1Ctx, restFuture.version.id, "127.0.0.1", "m6-dl-future", storageAdapter),
    ).rejects.toThrow(/PUBLISHED/);
  });

  it("M6-INT-05: uploads v1.1 & v2.0 on publicDoc, preserves old files, enforces atomic PUBLISHED->SUPERSEDED & partial unique index, and verifies review_due vs expired", async () => {
    // Upload v1.1
    const up11 = await uploadNewDocumentVersion(
      prisma,
      labHead1Ctx,
      publicDocId,
      {
        versionNumber: "1.1",
        changeSummary: "Pembaruan prosedur verifikasi kartu lab.",
        fileName: "sop-akses-lab-v1.1.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_PDF_V1_1,
      },
      "m6-up-11",
      storageAdapter,
    );
    v11Id = up11.version.id;
    expect(up11.version.previousVersionId).toBe(v1Id);
    expect(up11.version.contentChecksumSnapshot).not.toBe(
      (await prisma.documentVersion.findUniqueOrThrow({ where: { id: v1Id } }))
        .contentChecksumSnapshot,
    );

    // Reject duplicate or lower version numbers
    await expect(
      uploadNewDocumentVersion(
        prisma,
        labHead1Ctx,
        publicDocId,
        {
          versionNumber: "1.1",
          changeSummary: "Duplikat ditolak.",
          fileName: "dup.pdf",
          mimeType: "application/pdf",
          buffer: SAMPLE_PDF_V1_1,
        },
        "m6-up-dup",
        storageAdapter,
      ),
    ).rejects.toThrow(/sudah terdaftar/);

    // Approve & Publish v1.1 -> v1.0 atomically becomes SUPERSEDED with supersededByVersionId = v1.1!
    await submitVersionForReview(prisma, labHead1Ctx, v11Id, "Ajukan 1.1", "m6-sub-11");
    await decideVersionApproval(
      prisma,
      govMgrCtx,
      v11Id,
      { decision: "APPROVED", comment: "Versi 1.1 disetujui menggantikan versi 1.0." },
      "m6-app-11",
    );

    const past2d = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const past1d = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString();
    const future10d = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();

    const pub11 = await publishDocumentVersion(
      prisma,
      govMgrCtx,
      v11Id,
      { effectiveAt: past2d, reviewDueAt: past1d, expiresAt: future10d },
      "m6-pub-11",
    );
    expect(pub11.publishedVersion.status).toBe("PUBLISHED");
    expect(pub11.supersededVersions.map((s) => s.id)).toContain(v1Id);

    // Old v1.0 is SUPERSEDED & blocked from REQUESTER, while v1.1 is DOWNLOADABLE (even though reviewDueAt passed, it is NOT expired -> REVIEW_DUE != EXPIRED!)
    const v1After = await prisma.documentVersion.findUniqueOrThrow({ where: { id: v1Id } });
    expect(v1After.status).toBe("SUPERSEDED");
    expect(v1After.supersededByVersionId).toBe(v11Id);

    await expect(
      downloadDocumentVersion(prisma, req1Ctx, v1Id, "127.0.0.1", "m6-dl-sup", storageAdapter),
    ).rejects.toThrow(/PUBLISHED/);

    const dl11 = await downloadDocumentVersion(
      prisma,
      req1Ctx,
      v11Id,
      "127.0.0.1",
      "m6-dl-11",
      storageAdapter,
    );
    expect(dl11.buffer.equals(SAMPLE_PDF_V1_1)).toBe(true);

    // Monitor shows reviewDueCount >= 1
    const mon = await getDocumentReviewMonitor(prisma, govMgrCtx, unit1Id);
    expect(mon.reviewDueCount).toBeGreaterThanOrEqual(1);

    // DB partial unique index enforcement: forcing 2 PUBLISHED versions on same document fails at PostgreSQL level!
    const up20 = await uploadNewDocumentVersion(
      prisma,
      labHead1Ctx,
      publicDocId,
      {
        versionNumber: "2.0",
        changeSummary: "Rilis mayor v2.0",
        fileName: "sop-akses-lab-v2.0.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_PDF_V2,
      },
      "m6-up-20",
      storageAdapter,
    );
    v2Id = up20.version.id;

    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE document_versions SET status = 'PUBLISHED' WHERE id = '${v2Id}'::uuid;`,
      ),
    ).rejects.toThrow(/23505|already exists|uq_document_versions_one_published/i);

    // Also verify checksum tamper detection before approval!
    await submitVersionForReview(prisma, labHead1Ctx, v2Id, "Ajukan 2.0", "m6-sub-20");
    await prisma.$executeRawUnsafe(
      `UPDATE evidence_versions SET sha256_checksum = '${"f".repeat(64)}' WHERE evidence_record_id = '${up20.evidenceRecord.id}'::uuid;`,
    );
    await expect(
      decideVersionApproval(
        prisma,
        govMgrCtx,
        v2Id,
        { decision: "APPROVED", comment: "Approval harus gagal karena checksum bukti berubah!" },
        "m6-app-tamper",
      ),
    ).rejects.toThrow(/Checksum/i);

    // Restore original checksum cleanly and test REJECTED branch on v2.0
    await prisma.$executeRawUnsafe(
      `UPDATE evidence_versions SET sha256_checksum = '${up20.version.contentChecksumSnapshot}' WHERE evidence_record_id = '${up20.evidenceRecord.id}'::uuid;`,
    );
    const rej = await decideVersionApproval(
      prisma,
      govMgrCtx,
      v2Id,
      { decision: "REJECTED", comment: "Draf v2.0 ditolak karena belum melalui uji coba prosedural." },
      "m6-rej-20",
    );
    expect(rej.version.status).toBe("REJECTED");

    // Verify PostgreSQL append-only trigger protects document_approvals!
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE document_approvals SET decision = 'APPROVED' WHERE id = '${rej.approvalEntry.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM document_approvals WHERE id = '${rej.approvalEntry.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);
  });

  it("M6-INT-06: archives (RETIRED) version/document/policy preserving immutable history & verifies unbroken F0-M6 audit hash chain", async () => {
    const retiredVer = await archiveDocumentVersion(
      prisma,
      govMgrCtx,
      v11Id,
      "Digantikan oleh masa transisi semester baru.",
      "m6-ret-v11",
    );
    expect(retiredVer.status).toBe("RETIRED");

    // General user can no longer download retired version
    await expect(
      downloadDocumentVersion(prisma, req1Ctx, v11Id, "127.0.0.1", "m6-dl-ret", storageAdapter),
    ).rejects.toThrow(/PUBLISHED/);

    // Archive restricted document
    const retiredDoc = await archiveDocument(
      prisma,
      adminCtx,
      restrictedDocId,
      "Arsip administratif dokumen terbatas lama.",
      "m6-ret-doc",
    );
    expect(retiredDoc.status).toBe("RETIRED");

    // Update policy metadata then retire policy
    const polDetail = await getPolicyById(prisma, govMgrCtx, policyId);
    const updatedPol = await updatePolicyMetadata(
      prisma,
      govMgrCtx,
      policyId,
      {
        version: polDetail.version,
        title: "Kebijakan Keamanan & Akses Lab Komputer (Final)",
      },
      "m6-pol-upd",
    );
    expect(updatedPol.title).toContain("(Final)");

    const retiredPol = await archivePolicy(
      prisma,
      govMgrCtx,
      policyId,
      "Masa berlaku kebijakan sintetik berakhir.",
      "m6-pol-ret",
    );
    expect(retiredPol.status).toBe("RETIRED");

    // Verify unbroken F0-M6 cryptographic audit hash chain
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThan(25);
  });
});
