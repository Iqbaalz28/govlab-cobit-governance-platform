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
import { createFrameworkReference } from "@/server/application/framework/framework-service";
import { uploadEvidence } from "@/server/application/storage/evidence-service";
import { createAsset } from "@/server/application/m2/asset-service";
import {
  createService,
  createSlaDefinition,
  transitionServiceStatus,
} from "@/server/application/m2/service-catalog-service";
import { createTicket } from "@/server/application/m3/ticket-service";
import {
  createRisk,
  listRiskCategories,
  listRiskRatingMethods,
} from "@/server/application/m4/risk-service";
import { createChangeRequest } from "@/server/application/m5/change-service";
import {
  createDocumentWithInitialVersion,
  createPolicy,
  decideVersionApproval,
  publishDocumentVersion,
  submitVersionForReview,
} from "@/server/application/m6/policy-service";
import {
  createAssessmentCriterion,
  createFrameworkObjective,
  createFrameworkPractice,
  createGovernanceMapping,
  createOrganizationalGoal,
  listAssessmentCriteria,
  listFrameworkObjectives,
  listFrameworkPractices,
  listGovernanceMappings,
  listOrganizationalGoals,
  updateAssessmentCriterion,
  updateGovernanceMapping,
} from "@/server/application/m7/framework-criteria-service";
import {
  addCriteriaToAssessmentScope,
  attachAssessmentEvidence,
  createAssessment,
  createAssessmentGap,
  createAssessmentRecommendation,
  evaluateControlReview,
  finalizeAssessment,
  generateAssessmentReport,
  getAssessmentDetail,
  listAssessments,
  reviewAssessment,
  submitAssessmentForReview,
  updateAssessmentGapStatus,
  updateAssessmentMetadata,
  verifyAssessmentEvidence,
} from "@/server/application/m7/assessment-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run M7 PostgreSQL integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

const SAMPLE_POLICY_PDF = Buffer.from(
  "%PDF-1.4\n% GOVLAB M7 EVIDENCE POLICY\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n",
);

let tempStorageDir = "";
let storageAdapter: LocalPrivateStorageAdapter;
let unit1Id = "";
let unit2Id = "";
let cobit7VersionId = "";
let cobit2019VersionId = "";

let adminCtx: AuthenticatedContext;
let govMgrCtx: AuthenticatedContext;
let labHead1Ctx: AuthenticatedContext;
let labHead2Ctx: AuthenticatedContext;
let tech1Ctx: AuthenticatedContext;
let req1Ctx: AuthenticatedContext;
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
    userAgent: "vitest-m7-integration",
    correlationId: "m7-login",
  });
  const ctx = await validateSessionToken(prisma, login.rawToken);
  if (!ctx) throw new Error(`Failed to validate session for ${email}`);
  return ctx;
}

beforeAll(async () => {
  loginFailureRateLimiter.clearAll();
  evidenceUploadRateLimiter.clearAll();
  tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), "govlab-m7-test-"));
  storageAdapter = new LocalPrivateStorageAdapter(tempStorageDir);
  await resetTestDb();
});

afterAll(async () => {
  await prisma.$disconnect();
  if (tempStorageDir) {
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  }
});

describe("Sprint 7 M7 Governance Assessment — Real PostgreSQL Integration & Security Suite", () => {
  let assetId = "";
  let unit2AssetId = "";
  let incidentId = "";
  let riskId = "";
  let changeId = "";
  let publishedDocVersionId = "";
  let publishedEvidenceId = "";
  let confidentialF0EvidenceId = "";
  let draftPolicyId = "";
  let draftDocVersionId = "";
  let draftDocEvidenceId = "";
  let confidentialDocVersionId = "";

  let verifiedRefId = "";
  let unverifiedRefId = "";
  let cobit2019CriterionId = "";
  let localCriterion1Id = "";
  let localCriterion2Id = "";
  let mappingId = "";

  let assessmentId = "";
  let review1Id = "";
  let review2Id = "";
  let gapId = "";

  it("M7-INT-01: verifies F0-M9 seed (115 permissions, 0 fake assessments) and prepares M2-M6 operational evidence records", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    expect(await prisma.role.count()).toBe(6);
    expect(await prisma.permission.count()).toBe(115);
    expect(await prisma.assessmentRecord.count()).toBe(0);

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
        name: "Laboratorium Komputer 02",
      },
    });
    unit2Id = u2.id;

    const fwVersions = await prisma.frameworkVersion.findMany();
    const c7 = fwVersions.find((f) => f.isPrimary);
    const c2019 = fwVersions.find((f) => f.isHistoricalComparator);
    expect(c7).toBeDefined();
    expect(c2019).toBeDefined();
    cobit7VersionId = c7!.id;
    cobit2019VersionId = c2019!.id;

    await bootstrapInitialAdmin(prisma, {
      email: "admin.m7@govlab.local",
      fullName: "Super Admin M7",
      password: "GovLab#M7Admin2026",
    });
    adminCtx = await loginAs("admin.m7@govlab.local", "GovLab#M7Admin2026");

    const actors = [
      { email: "govmgr.m7@govlab.local", name: "Gov Manager M7", role: "GOVERNANCE_MANAGER", unit: unit1Id },
      { email: "labhead1.m7@govlab.local", name: "Lab Head 01 M7", role: "LAB_HEAD", unit: unit1Id },
      { email: "labhead2.m7@govlab.local", name: "Lab Head 02 M7", role: "LAB_HEAD", unit: unit2Id },
      { email: "tech1.m7@govlab.local", name: "Teknisi 01 M7", role: "TECHNICIAN", unit: unit1Id },
      { email: "req1.m7@govlab.local", name: "Requester 01 M7", role: "REQUESTER", unit: unit1Id },
      { email: "auditor.m7@govlab.local", name: "Auditor Independen M7", role: "INTERNAL_AUDITOR", unit: unit1Id },
    ] as const;

    for (const a of actors) {
      await createUserAccount(prisma, adminCtx, {
        fullName: a.name,
        email: a.email,
        password: "GovLab#M7UserPass2026",
        defaultUnitId: a.unit,
        initialRoleCode: a.role,
        correlationId: `m7-seed-${a.email}`,
      });
    }

    govMgrCtx = await loginAs("govmgr.m7@govlab.local", "GovLab#M7UserPass2026");
    labHead1Ctx = await loginAs("labhead1.m7@govlab.local", "GovLab#M7UserPass2026");
    labHead2Ctx = await loginAs("labhead2.m7@govlab.local", "GovLab#M7UserPass2026");
    tech1Ctx = await loginAs("tech1.m7@govlab.local", "GovLab#M7UserPass2026");
    req1Ctx = await loginAs("req1.m7@govlab.local", "GovLab#M7UserPass2026");
    auditorCtx = await loginAs("auditor.m7@govlab.local", "GovLab#M7UserPass2026");

    // Seed real operational M2, M3, M4, M5, M6 artifacts in Unit 1 to attach as evidence!
    const cat = await prisma.assetCategory.findFirstOrThrow();
    const cal = await prisma.serviceCalendar.findFirstOrThrow();
    const asset = await createAsset(
      prisma,
      labHead1Ctx,
      {
        orgUnitId: unit1Id,
        categoryId: cat.id,
        assetTag: "AST-M7-001",
        name: "Server Praktikum Utama Lab 01",
        serialNo: "SN-M7-001",
        ownerId: labHead1Ctx.userId,
        initialStatus: "ACTIVE",
        correlationId: "m7-prep-ast",
      },
    );
    assetId = asset.id;

    const svc = await createService(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      code: "SVC-M7-001",
      name: "Layanan Jaringan Praktikum Lab 01",
      category: "Jaringan",
      description: "Layanan jaringan laboratorium komputer.",
      ownerId: labHead1Ctx.userId,
      defaultCalendarId: cal.id,
      correlationId: "m7-prep-svc",
    });
    await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: svc.id,
      calendarId: cal.id,
      slaCode: "SLA-M7-HIGH",
      name: "SLA High Jaringan M7",
      priority: "HIGH",
      responseTargetMinutes: 30,
      resolutionTargetMinutes: 240,
      correlationId: "m7-prep-sla",
    });
    await transitionServiceStatus(prisma, labHead1Ctx, {
      serviceId: svc.id,
      toStatus: "ACTIVE",
      version: svc.version,
      correlationId: "m7-prep-svc-act",
    });

    const inc = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: svc.id,
      assetId,
      title: "Switch ruang lab 01 terputus",
      description: "Koneksi praktikum terputus selama 10 menit.",
      category: "NETWORK",
      impact: "HIGH",
      urgency: "MEDIUM",
      correlationId: "m7-prep-inc",
    });
    incidentId = inc.id;

    const [rCats, rMethods] = await Promise.all([
      listRiskCategories(prisma, govMgrCtx),
      listRiskRatingMethods(prisma, govMgrCtx),
    ]);
    const createdRisk = await createRisk(prisma, govMgrCtx, {
      orgUnitId: unit1Id,
      riskCode: "RSK-M7-001",
      categoryId: rCats[0]!.id,
      ratingMethodId: rMethods[0]!.id,
      title: "Risiko Gangguan Ketersediaan Server Lab 01",
      cause: "Tidak ada redundansi switch",
      riskEvent: "Gangguan perangkat jaringan mengganggu praktikum",
      impactDescription: "Praktikum tertunda",
      inherentLikelihood: 3,
      inherentImpact: 4,
      assessmentRationale: "Analisis baseline M7",
      ownerId: labHead1Ctx.userId,
      relatedAssetId: assetId,
      correlationId: "m7-prep-rsk",
    });
    riskId = createdRisk.risk.id;

    const chg = await createChangeRequest(prisma, tech1Ctx, {
      orgUnitId: unit1Id,
      changeType: "NORMAL",
      riskLevel: "MEDIUM",
      title: "Penggantian Patch Firmware Switch Lab 01",
      reason: "Menutup celah kestabilan jaringan.",
      scopeDescription: "Switch inti ruang lab 01",
      impactAnalysis: "Downtime 15 menit di luar jam praktikum",
      implementationPlan: "Backup config lalu upgrade firmware",
      testPlan: "Uji ping dan throughput",
      rollbackPlan: "Kembalikan firmware versi lama",
      impactedResources: [{ assetId }],
      correlationId: "m7-prep-chg",
    });
    changeId = chg.id;

    const pol = await createPolicy(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Kebijakan Operasional Keamanan Lab 01",
        category: "Keamanan",
      },
      "m7-prep-pol",
    );
    const doc = await createDocumentWithInitialVersion(
      prisma,
      govMgrCtx,
      {
        policyId: pol.id,
        title: "SOP Keamanan Akses Lab 01",
        docType: "SOP",
        sensitivityLevel: "PUBLIC_INTERNAL",
        changeSummary: "Rilis awal SOP keamanan lab untuk bukti M7",
        fileName: "sop-keamanan-m7.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_POLICY_PDF,
      },
      "m7-prep-doc",
      storageAdapter,
    );
    await submitVersionForReview(prisma, govMgrCtx, doc.version.id, "Review", "m7-p-sub");
    await decideVersionApproval(
      prisma,
      labHead1Ctx,
      doc.version.id,
      { decision: "APPROVED", comment: "Disetujui secara resmi untuk dasar bukti M7." },
      "m7-p-app",
    );
    await publishDocumentVersion(prisma, govMgrCtx, doc.version.id, {}, "m7-p-pub");
    publishedDocVersionId = doc.version.id;
    publishedEvidenceId = doc.evidenceRecord.id;

    // Additional operational artifacts for AUD-S7-07 sensitivity/publication/cross-unit security tests
    const unit2Asset = await createAsset(prisma, labHead2Ctx, {
      orgUnitId: unit2Id,
      categoryId: cat.id,
      assetTag: "AST-M7-U2-001",
      name: "Server Lab Unit 02 Terisolasi",
      serialNo: "SN-M7-U2-001",
      ownerId: labHead2Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "m7-prep-ast-u2",
    });
    unit2AssetId = unit2Asset.id;

    const confF0 = await uploadEvidence(
      prisma,
      govMgrCtx,
      {
        title: "Laporan Insiden Keamanan Rahasia Lab 01",
        evidenceType: "SECURITY_REPORT",
        entityType: "assessment_artifact",
        entityId: assetId,
        orgUnitId: unit1Id,
        sensitivityLevel: "CONFIDENTIAL",
        fileName: "rahasia-lab01.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_POLICY_PDF,
        correlationId: "m7-prep-conf-f0",
      },
      storageAdapter,
    );
    confidentialF0EvidenceId = confF0.record.id;

    const draftPol = await createPolicy(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Kebijakan Draf Internal Belum Terbit",
        category: "Internal",
      },
      "m7-prep-draft-pol",
    );
    draftPolicyId = draftPol.id;
    const draftDoc = await createDocumentWithInitialVersion(
      prisma,
      govMgrCtx,
      {
        policyId: draftPol.id,
        title: "Draf SOP Rahasia Belum Terbit",
        docType: "SOP",
        sensitivityLevel: "PUBLIC_INTERNAL",
        changeSummary: "Masih dalam penyusunan internal",
        fileName: "draft-sop-m7.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_POLICY_PDF,
      },
      "m7-prep-draft-doc",
      storageAdapter,
    );
    draftDocVersionId = draftDoc.version.id;
    draftDocEvidenceId = draftDoc.evidenceRecord.id;

    const confDoc = await createDocumentWithInitialVersion(
      prisma,
      govMgrCtx,
      {
        policyId: pol.id,
        title: "SOP Akses Server Rahasia (CONFIDENTIAL)",
        docType: "SOP",
        sensitivityLevel: "CONFIDENTIAL",
        changeSummary: "SOP rahasia terbatas untuk pimpinan lab dan tata kelola",
        fileName: "sop-confidential-m7.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_POLICY_PDF,
      },
      "m7-prep-conf-doc",
      storageAdapter,
    );
    await submitVersionForReview(prisma, govMgrCtx, confDoc.version.id, "Review", "m7-cp-sub");
    await decideVersionApproval(
      prisma,
      labHead1Ctx,
      confDoc.version.id,
      { decision: "APPROVED", comment: "Disetujui khusus akses terbatas CONFIDENTIAL." },
      "m7-cp-app",
    );
    await publishDocumentVersion(prisma, govMgrCtx, confDoc.version.id, {}, "m7-cp-pub");
    confidentialDocVersionId = confDoc.version.id;
  });

  it("M7-INT-02: manages objectives, goals, governance mappings, and enforces DEC-008 criteria provenance gate", async () => {
    const obj = await createFrameworkObjective(
      prisma,
      govMgrCtx,
      {
        frameworkVersionId: cobit7VersionId,
        domainCode: "DSS",
        objectiveCode: "DSS-SYN-01",
        objectiveName: "Synthetic Operational Support Objective (DEC-008 Open)",
        verificationStatus: "UNVERIFIED",
      },
      "m7-obj-1",
    );
    expect(obj.verificationStatus).toBe("UNVERIFIED");

    await createFrameworkPractice(
      prisma,
      govMgrCtx,
      {
        frameworkObjectiveId: obj.id,
        practiceCode: "DSS-SYN-01.01",
        practiceName: "Synthetic Practice Placeholder",
        verificationStatus: "UNVERIFIED",
      },
      "m7-prc-1",
    );

    // Create a VERIFIED public metadata reference + an UNVERIFIED reference on COBIT 7
    const verRef = await createFrameworkReference(prisma, govMgrCtx, {
      frameworkVersionId: cobit7VersionId,
      referenceCode: "COBIT7-PUB-META-01",
      title: "ISACA COBIT 7 Public Framework Architecture Overview",
      summaryOriginal:
        "Ringkasan orisinal publik tentang struktur 5 domain tata kelola COBIT 7.",
      officialSourceUrl: "https://www.isaca.org/resources/cobit",
      pageOrSection: "Public Product Page",
      verificationStatus: "VERIFIED",
      correlationId: "m7-ref-ver",
    });
    verifiedRefId = verRef.id;

    const unvRef = await createFrameworkReference(prisma, govMgrCtx, {
      frameworkVersionId: cobit7VersionId,
      referenceCode: "COBIT7-BASIC-PENDING-01",
      title: "Pending Manual Verification Objective Reference",
      summaryOriginal: "Menunggu verifikasi manual ISACA Basic Access (DEC-008).",
      officialSourceUrl: "https://www.isaca.org/resources/cobit",
      verificationStatus: "UNVERIFIED",
      correlationId: "m7-ref-unv",
    });
    unverifiedRefId = unvRef.id;

    // Goal & Governance Mapping (blocks VERIFIED mapping when underlying ref is UNVERIFIED)
    const goal = await createOrganizationalGoal(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Menjamin keandalan layanan praktikum laboratorium komputer",
        priority: "HIGH",
      },
      "m7-goal-1",
    );
    expect(goal.goalCode).toMatch(/^OG-\d{4}-0001$/);

    await expect(
      createGovernanceMapping(
        prisma,
        govMgrCtx,
        {
          orgGoalId: goal.id,
          frameworkReferenceId: unverifiedRefId,
          moduleCode: "M3",
          requirementCodes: "FR-015",
          controlMechanism: "Pencatatan insiden dengan SLA terukur",
          mappingStatus: "VERIFIED",
        },
        "m7-map-bad",
      ),
    ).rejects.toThrow(/DEC-008/);

    const mapping = await createGovernanceMapping(
      prisma,
      govMgrCtx,
      {
        orgGoalId: goal.id,
        frameworkReferenceId: verifiedRefId,
        moduleCode: "M6",
        requirementCodes: "FR-022,FR-023",
        controlMechanism: "Publikasi SOP disetujui dengan kontrol versi SHA-256",
        mappingStatus: "PROPOSED_MAPPING",
      },
      "m7-map-ok",
    );
    mappingId = mapping.id;
    expect(mapping.mappingStatus).toBe("PROPOSED_MAPPING");

    // DEC-008 Criteria Gate: Reject OFFICIAL_FRAMEWORK_REFERENCE pointing to UNVERIFIED reference!
    await expect(
      createAssessmentCriterion(
        prisma,
        govMgrCtx,
        {
          orgUnitId: unit1Id,
          title: "Kriteria Resmi Belum Terverifikasi (Harus Ditolak)",
          description: "Mencoba membuat kriteria resmi memakai referensi UNVERIFIED.",
          sourceType: "OFFICIAL_FRAMEWORK_REFERENCE",
          frameworkVersionId: cobit7VersionId,
          frameworkReferenceId: unverifiedRefId,
          verificationStatus: "UNVERIFIED",
        },
        "m7-crit-reject",
      ),
    ).rejects.toThrow(/DEC-008|UNVERIFIED/);

    // Create 2 valid criteria on COBIT 7: 1 LOCAL_CONTROL_CRITERIA + 1 SYNTHETIC_DEMO_CRITERIA
    const crit1 = await createAssessmentCriterion(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Kriteria Lokal: Kebijakan & SOP Terpublikasi dan Perubahan Terkendali",
        description:
          "Memastikan operasional lab didukung SOP PUBLISHED (M6) serta catatan perubahan (M5) dan aset (M2).",
        sourceType: "LOCAL_CONTROL_CRITERIA",
        frameworkVersionId: cobit7VersionId,
        frameworkReferenceId: verifiedRefId,
        referenceLocation: "SOP Lab Pasal 1-3",
        verificationStatus: "PROPOSED_MAPPING",
      },
      "m7-crit-1",
    );
    localCriterion1Id = crit1.id;

    const crit2 = await createAssessmentCriterion(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Kriteria Sintetik: Penanganan Insiden dan Penilaian Risiko Lab",
        description:
          "Memastikan insiden (M3) dan risiko (M4) ditindaklanjuti serta dievaluasi secara berkala.",
        sourceType: "SYNTHETIC_DEMO_CRITERIA",
        frameworkVersionId: cobit7VersionId,
        verificationStatus: "PROPOSED_MAPPING",
      },
      "m7-crit-2",
    );
    localCriterion2Id = crit2.id;

    // Create 1 criterion on COBIT 2019 (Historical Comparator) to verify cross-version rejection!
    const crit2019 = await createAssessmentCriterion(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Kriteria Pembanding COBIT 2019 (Historical Comparator)",
        description: "Kriteria terikat khusus pada versi pembanding COBIT 2019.",
        sourceType: "LOCAL_CONTROL_CRITERIA",
        frameworkVersionId: cobit2019VersionId,
        verificationStatus: "PROPOSED_MAPPING",
      },
      "m7-crit-2019",
    );
    cobit2019CriterionId = crit2019.id;

    const allCriteria = await listAssessmentCriteria(prisma, govMgrCtx, {});
    expect(allCriteria.length).toBeGreaterThanOrEqual(3);

    // AUD-S7-03 & OI-S7-02: Verify list/update secondary endpoints & DEC-008 provenance guards
    const objectives = await listFrameworkObjectives(prisma, govMgrCtx, {
      frameworkVersionId: cobit7VersionId,
    });
    expect(objectives.some((o) => o.objectiveCode === "DSS-SYN-01")).toBe(true);

    const practices = await listFrameworkPractices(prisma, govMgrCtx, {
      frameworkObjectiveId: obj.id,
    });
    expect(practices).toHaveLength(1);
    expect(practices[0]!.practiceCode).toBe("DSS-SYN-01.01");

    await expect(
      createFrameworkObjective(
        prisma,
        govMgrCtx,
        {
          frameworkVersionId: cobit7VersionId,
          domainCode: "EDM",
          objectiveCode: "EDM-ILLEGAL-VER",
          objectiveName: "Illegal Verified Objective Without Provenance",
          verificationStatus: "VERIFIED",
        },
        "m7-obj-bad-ver",
      ),
    ).rejects.toThrow(/sourceSection|VERIFIED/);

    const goals = await listOrganizationalGoals(prisma, govMgrCtx);
    expect(goals.some((g) => g.id === goal.id)).toBe(true);

    const mappings = await listGovernanceMappings(prisma, govMgrCtx, {
      frameworkVersionId: cobit7VersionId,
    });
    expect(mappings.some((m) => m.id === mappingId)).toBe(true);

    // Create PROPOSED_MAPPING on UNVERIFIED reference, then verify PATCH rejects upgrading it to VERIFIED (DEC-008)
    const unverifiedMapping = await createGovernanceMapping(
      prisma,
      govMgrCtx,
      {
        orgGoalId: goal.id,
        frameworkReferenceId: unverifiedRefId,
        moduleCode: "M3",
        requirementCodes: "FR-015",
        controlMechanism: "Pencatatan insiden (menunggu verifikasi DEC-008)",
        mappingStatus: "PROPOSED_MAPPING",
      },
      "m7-map-unv-prop",
    );
    await expect(
      updateGovernanceMapping(
        prisma,
        govMgrCtx,
        unverifiedMapping.id,
        { mappingStatus: "VERIFIED" },
        "m7-map-upd-bad",
      ),
    ).rejects.toThrow(/DEC-008/);

    const updatedMap = await updateGovernanceMapping(
      prisma,
      govMgrCtx,
      mappingId,
      {
        controlMechanism: "Publikasi SOP disetujui dengan kontrol versi SHA-256 (diperbarui)",
        mappingStatus: "VERIFIED",
      },
      "m7-map-upd-ok",
    );
    expect(updatedMap.mappingStatus).toBe("VERIFIED");
    expect(updatedMap.controlMechanism).toContain("diperbarui");
  });

  it("M7-INT-03: creates assessment program, enforces BR-RULE-21, assessor capability, and framework version separation", async () => {
    // BR-RULE-21: Reject isOfficialIsacaAssessment = true
    await expect(
      createAssessment(
        prisma,
        govMgrCtx,
        {
          orgUnitId: unit1Id,
          frameworkVersionId: cobit7VersionId,
          title: "Asesmen Resmi ISACA Palsu",
          purpose: "Harus ditolak sesuai BR-RULE-21.",
          scopeDescription: "Lab 01",
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
          isOfficialIsacaAssessment: true,
        },
        "m7-asm-overclaim",
      ),
    ).rejects.toThrow(/ISACA/i);

    // Reject assigning user without m7.assessment.execute (e.g. TECHNICIAN or SUPER_ADMIN or INTERNAL_AUDITOR)
    await expect(
      createAssessment(
        prisma,
        govMgrCtx,
        {
          orgUnitId: unit1Id,
          frameworkVersionId: cobit7VersionId,
          title: "Asesmen dengan Assessor Tidak Sah",
          purpose: "Menguji validasi kapabilitas m7.assessment.execute.",
          scopeDescription: "Lab 01",
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
          assessorId: tech1Ctx.userId,
        },
        "m7-asm-bad-assessor",
      ),
    ).rejects.toThrow(/m7\.assessment\.execute/);

    const asm = await createAssessment(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        frameworkVersionId: cobit7VersionId,
        title: "Tinjauan Kesiapan Kontrol & Bukti Lab Komputer 01 (2026)",
        purpose:
          "Mengevaluasi kelengkapan bukti operasional F0-M6 pada Laboratorium Komputer 01.",
        scopeDescription:
          "Mencakup aset, layanan, insiden, risiko, perubahan TI, dan SOP terbit pada Lab 01.",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        assessorId: labHead1Ctx.userId,
        criterionIds: [localCriterion1Id],
      },
      "m7-asm-create",
    );
    assessmentId = asm.id;
    expect(asm.assessmentCode).toMatch(/^ASM-\d{4}-0001$/);
    expect(asm.isOfficialIsacaAssessment).toBe(false);

    // Reject mixing COBIT 2019 criterion into COBIT 7 assessment!
    await expect(
      addCriteriaToAssessmentScope(
        prisma,
        govMgrCtx,
        assessmentId,
        { criterionId: cobit2019CriterionId },
        "m7-mix-fw",
      ),
    ).rejects.toThrow(/COBIT 7 dan COBIT 2019/);

    // Add second COBIT 7 criterion with governance mapping link
    const added = await addCriteriaToAssessmentScope(
      prisma,
      govMgrCtx,
      assessmentId,
      {
        criterionId: localCriterion2Id,
        frameworkReferenceId: verifiedRefId,
        governanceMappingId: mappingId,
      },
      "m7-add-c2",
    );
    review2Id = added.id;

    const detail = await getAssessmentDetail(prisma, labHead1Ctx, assessmentId);
    review1Id = detail.controlReviews.find(
      (r) => r.criterionId === localCriterion1Id,
    )!.id;
    expect(detail.controlReviews).toHaveLength(2);
  });

  it("M7-INT-04: links M2-M6 evidence without file duplication, verifies SHA-256 integrity vs relevance separation, and detects tampering", async () => {
    // Attach M2 Asset, M5 Change, M6 Published DocumentVersion to Review 1
    const evAsset = await attachAssessmentEvidence(
      prisma,
      tech1Ctx,
      assessmentId,
      review1Id,
      {
        sourceModule: "M2",
        sourceEntityType: "asset",
        sourceEntityId: assetId,
        relationNotes: "Aset server utama terkelola",
      },
      "m7-ev-ast",
      storageAdapter,
    );
    expect(evAsset.sourceReferenceCode).toBe("AST-M7-001");

    const evChange = await attachAssessmentEvidence(
      prisma,
      labHead1Ctx,
      assessmentId,
      review1Id,
      {
        sourceModule: "M5",
        sourceEntityType: "change_request",
        sourceEntityId: changeId,
        relationNotes: "Catatan perubahan firmware switch",
      },
      "m7-ev-chg",
      storageAdapter,
    );
    expect(evChange.sourceReferenceCode).toMatch(/^CHG-/);

    const evPolicyDoc = await attachAssessmentEvidence(
      prisma,
      labHead1Ctx,
      assessmentId,
      review1Id,
      {
        sourceModule: "M6",
        sourceEntityType: "document_version",
        sourceEntityId: publishedDocVersionId,
        relationNotes: "SOP Keamanan Akses Lab v1.0 PUBLISHED",
      },
      "m7-ev-doc",
      storageAdapter,
    );
    expect(evPolicyDoc.evidenceRecordId).toBe(publishedEvidenceId);
    expect(evPolicyDoc.integrityVerified).toBe(true);

    // Attach M3 Incident & M4 Risk to Review 2
    const evInc = await attachAssessmentEvidence(
      prisma,
      labHead1Ctx,
      assessmentId,
      review2Id,
      {
        sourceModule: "M3",
        sourceEntityType: "incident",
        sourceEntityId: incidentId,
      },
      "m7-ev-inc",
      storageAdapter,
    );
    const evRisk = await attachAssessmentEvidence(
      prisma,
      labHead1Ctx,
      assessmentId,
      review2Id,
      {
        sourceModule: "M4",
        sourceEntityType: "risk",
        sourceEntityId: riskId,
      },
      "m7-ev-rsk",
      storageAdapter,
    );

    // Cannot mark Review 1 EVIDENCED before verifying at least 1 evidence as VERIFIED_RELEVANT!
    await expect(
      evaluateControlReview(
        prisma,
        labHead1Ctx,
        assessmentId,
        review1Id,
        {
          version: 1,
          readinessStatus: "EVIDENCED",
          evidenceSufficiency: "SUFFICIENT",
          rationale: "Mencoba menandai evidenced sebelum bukti diverifikasi relevan.",
        },
        "m7-eval-premature",
      ),
    ).rejects.toThrow(/VERIFIED_RELEVANT/);

    // Verify integrity vs relevance separation:
    // Mark M6 PDF as VERIFIED_RELEVANT, M5 Change as INTEGRITY_ONLY_NOT_RELEVANT
    const verPolicy = await verifyAssessmentEvidence(
      prisma,
      govMgrCtx,
      assessmentId,
      evPolicyDoc.id,
      {
        relevanceStatus: "VERIFIED_RELEVANT",
        verificationNotes:
          "Checksum SHA-256 cocok dan SOP PUBLISHED langsung mendukung kriteria keamanan lab.",
      },
      "m7-ver-pol",
      storageAdapter,
    );
    expect(verPolicy.integrityVerified).toBe(true);
    expect(verPolicy.relevanceStatus).toBe("VERIFIED_RELEVANT");

    const verChange = await verifyAssessmentEvidence(
      prisma,
      govMgrCtx,
      assessmentId,
      evChange.id,
      {
        relevanceStatus: "INTEGRITY_ONLY_NOT_RELEVANT",
        verificationNotes:
          "Rekaman perubahan sah secara data namun masih DRAFT sehingga belum membuktikan pelaksanaan kontrol.",
      },
      "m7-ver-chg",
      storageAdapter,
    );
    expect(verChange.integrityVerified).toBe(true);
    expect(verChange.relevanceStatus).toBe("INTEGRITY_ONLY_NOT_RELEVANT");

    await verifyAssessmentEvidence(
      prisma,
      govMgrCtx,
      assessmentId,
      evInc.id,
      {
        relevanceStatus: "VERIFIED_RELEVANT",
        verificationNotes: "Insiden M3 relevan menunjukkan mekanisme pencatatan gangguan.",
      },
      "m7-ver-inc",
      storageAdapter,
    );
    await verifyAssessmentEvidence(
      prisma,
      govMgrCtx,
      assessmentId,
      evRisk.id,
      {
        relevanceStatus: "VERIFIED_RELEVANT",
        verificationNotes: "Risiko M4 relevan menunjukkan analisis risiko ketersediaan server.",
      },
      "m7-ver-rsk",
      storageAdapter,
    );
  });

  it("M7-INT-04B: enforces AUD-S7-07 object/sensitivity/publication authorization on evidence attachment and detects physical SHA-256 tampering", async () => {
    // Dedicated secondary assessment for security matrix & tamper testing (keeps primary assessment counts clean)
    const secAsm = await createAssessment(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        frameworkVersionId: cobit7VersionId,
        title: "Asesmen Uji Keamanan Otorisasi Bukti & Integritas SHA-256",
        purpose: "Memverifikasi AUD-S7-07 serta deteksi modifikasi file fisik.",
        scopeDescription: "Lab 01 security verification",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        assessorId: labHead1Ctx.userId,
        criterionIds: [localCriterion1Id],
      },
      "m7-sec-asm-create",
    );
    const secDetail = await getAssessmentDetail(prisma, labHead1Ctx, secAsm.id);
    const secReviewId = secDetail.controlReviews[0]!.id;

    // 1. TECHNICIAN MUST BE DENIED attaching CONFIDENTIAL F0 evidence_record in own unit
    await expect(
      attachAssessmentEvidence(
        prisma,
        tech1Ctx,
        secAsm.id,
        secReviewId,
        {
          sourceModule: "F0",
          sourceEntityType: "evidence_record",
          sourceEntityId: confidentialF0EvidenceId,
        },
        "m7-sec-tech-conf-f0",
        storageAdapter,
      ),
    ).rejects.toThrow(/akses|sensitivitas|CONFIDENTIAL/i);

    // 2. TECHNICIAN MUST BE DENIED attaching unpublished DRAFT M6 document_version directly
    await expect(
      attachAssessmentEvidence(
        prisma,
        tech1Ctx,
        secAsm.id,
        secReviewId,
        {
          sourceModule: "M6",
          sourceEntityType: "document_version",
          sourceEntityId: draftDocVersionId,
        },
        "m7-sec-tech-draft-dv",
        storageAdapter,
      ),
    ).rejects.toThrow(/akses|terbit|PUBLISHED/i);

    // 3. TECHNICIAN MUST BE DENIED bypassing M6 draft restriction via raw F0 evidence_record UUID!
    await expect(
      attachAssessmentEvidence(
        prisma,
        tech1Ctx,
        secAsm.id,
        secReviewId,
        {
          sourceModule: "F0",
          sourceEntityType: "evidence_record",
          sourceEntityId: draftDocEvidenceId,
        },
        "m7-sec-tech-draft-f0-bypass",
        storageAdapter,
      ),
    ).rejects.toThrow(/akses|terbit|PUBLISHED/i);

    // 4. TECHNICIAN MUST BE DENIED attaching CONFIDENTIAL PUBLISHED M6 document_version
    await expect(
      attachAssessmentEvidence(
        prisma,
        tech1Ctx,
        secAsm.id,
        secReviewId,
        {
          sourceModule: "M6",
          sourceEntityType: "document_version",
          sourceEntityId: confidentialDocVersionId,
        },
        "m7-sec-tech-conf-dv",
        storageAdapter,
      ),
    ).rejects.toThrow(/akses|sensitivitas|PUBLISHED/i);

    // 5. TECHNICIAN MUST BE DENIED attaching unpublished M6 policy (no PUBLISHED document version)
    await expect(
      attachAssessmentEvidence(
        prisma,
        tech1Ctx,
        secAsm.id,
        secReviewId,
        {
          sourceModule: "M6",
          sourceEntityType: "policy",
          sourceEntityId: draftPolicyId,
        },
        "m7-sec-tech-draft-pol",
        storageAdapter,
      ),
    ).rejects.toThrow(/akses|terbit|PUBLISHED/i);

    // 6. Verify DENIED audit trail rows were written
    const deniedAudits = await prisma.auditLog.findMany({
      where: {
        action: "ASSESSMENT_EVIDENCE_ATTACH_DENIED",
        actorId: tech1Ctx.userId,
      },
    });
    expect(deniedAudits.length).toBeGreaterThanOrEqual(5);

    // 7. Cross-unit isolation & module-entity mismatch guard
    await expect(
      attachAssessmentEvidence(
        prisma,
        tech1Ctx,
        secAsm.id,
        secReviewId,
        {
          sourceModule: "M2",
          sourceEntityType: "asset",
          sourceEntityId: unit2AssetId,
        },
        "m7-sec-tech-u2",
        storageAdapter,
      ),
    ).rejects.toThrow(/tidak ditemukan|unit/i);

    await expect(
      attachAssessmentEvidence(
        prisma,
        labHead1Ctx,
        secAsm.id,
        secReviewId,
        {
          sourceModule: "M6",
          sourceEntityType: "asset",
          sourceEntityId: assetId,
        },
        "m7-sec-mismatch",
        storageAdapter,
      ),
    ).rejects.toThrow(/harus berasal dari modul M2/i);

    // 8. Positive authorization checks:
    // TECHNICIAN CAN attach PUBLISHED PUBLIC_INTERNAL M6 document_version
    const techPubDoc = await attachAssessmentEvidence(
      prisma,
      tech1Ctx,
      secAsm.id,
      secReviewId,
      {
        sourceModule: "M6",
        sourceEntityType: "document_version",
        sourceEntityId: publishedDocVersionId,
      },
      "m7-sec-tech-pub-ok",
      storageAdapter,
    );
    expect(techPubDoc.integrityVerified).toBe(true);

    // LAB_HEAD CAN attach CONFIDENTIAL F0 evidence_record in own unit
    const lhConfF0 = await attachAssessmentEvidence(
      prisma,
      labHead1Ctx,
      secAsm.id,
      secReviewId,
      {
        sourceModule: "F0",
        sourceEntityType: "evidence_record",
        sourceEntityId: confidentialF0EvidenceId,
      },
      "m7-sec-lh-conf-ok",
      storageAdapter,
    );
    expect(lhConfF0.integrityVerified).toBe(true);

    // GOVERNANCE_MANAGER CAN attach CONFIDENTIAL PUBLISHED M6 document_version
    const gmConfDv = await attachAssessmentEvidence(
      prisma,
      govMgrCtx,
      secAsm.id,
      secReviewId,
      {
        sourceModule: "M6",
        sourceEntityType: "document_version",
        sourceEntityId: confidentialDocVersionId,
      },
      "m7-sec-gm-conf-ok",
      storageAdapter,
    );
    expect(gmConfDv.integrityVerified).toBe(true);

    // 9. Physical file SHA-256 tamper detection test!
    const tamperUpload = await uploadEvidence(
      prisma,
      govMgrCtx,
      {
        title: "File Bukti Uji Tamper SHA-256",
        evidenceType: "OPERATIONAL_LOG",
        entityType: "assessment_artifact",
        entityId: assetId,
        orgUnitId: unit1Id,
        sensitivityLevel: "PUBLIC_INTERNAL",
        fileName: "tamper-check.pdf",
        mimeType: "application/pdf",
        buffer: SAMPLE_POLICY_PDF,
        correlationId: "m7-tamper-up",
      },
      storageAdapter,
    );
    const linkedTamper = await attachAssessmentEvidence(
      prisma,
      govMgrCtx,
      secAsm.id,
      secReviewId,
      {
        sourceModule: "F0",
        sourceEntityType: "evidence_record",
        sourceEntityId: tamperUpload.record.id,
      },
      "m7-tamper-attach",
      storageAdapter,
    );
    expect(linkedTamper.integrityVerified).toBe(true);

    // Corrupt physical bytes on disk without updating DB checksum
    const diskPath = path.join(tempStorageDir, tamperUpload.version.storageKey);
    await fs.writeFile(diskPath, Buffer.from("%PDF-1.4\n% CORRUPTED BYTES\n%%EOF\n"));

    // Marking VERIFIED_RELEVANT MUST fail because SHA-256 checksum no longer matches!
    await expect(
      verifyAssessmentEvidence(
        prisma,
        govMgrCtx,
        secAsm.id,
        linkedTamper.id,
        {
          relevanceStatus: "VERIFIED_RELEVANT",
          verificationNotes: "Mencoba menandai relevan pada file yang telah dimodifikasi.",
        },
        "m7-tamper-verify-fail",
        storageAdapter,
      ),
    ).rejects.toThrow(/SHA-256|integritas/i);
  });

  it("M7-INT-05: evaluates controls, records gaps & recommendations, completes review -> finalization, and locks history + criteria", async () => {
    // Evaluate Review 1 (EVIDENCED) & Review 2 (PARTIALLY_EVIDENCED)
    await evaluateControlReview(
      prisma,
      labHead1Ctx,
      assessmentId,
      review1Id,
      {
        version: 1,
        readinessStatus: "EVIDENCED",
        evidenceSufficiency: "SUFFICIENT",
        rationale:
          "SOP keamanan terbit dan diverifikasi SHA-256 disertai inventaris aset server terdata.",
      },
      "m7-eval-r1",
    );

    // Cannot submit yet while Review 2 is still NOT_EVALUATED
    await expect(
      submitAssessmentForReview(prisma, labHead1Ctx, assessmentId, "Ajukan dini", "m7-sub-early"),
    ).rejects.toThrow(/belum dievaluasi/);

    await evaluateControlReview(
      prisma,
      labHead1Ctx,
      assessmentId,
      review2Id,
      {
        version: 1,
        readinessStatus: "PARTIALLY_EVIDENCED",
        evidenceSufficiency: "PARTIAL",
        rationale:
          "Insiden dan risiko tercatat tetapi bukti rencana pemulihan berkala belum lengkap.",
        limitations: "Pengujian pemulihan semester ini belum dilaksanakan.",
      },
      "m7-eval-r2",
    );

    // Identify Gap & Evidence-Based Recommendation (M7 scope, NOT M9 corrective action!)
    const gap = await createAssessmentGap(
      prisma,
      labHead1Ctx,
      assessmentId,
      {
        controlReviewId: review2Id,
        gapCategory: "INSUFFICIENT_EVIDENCE",
        expectedCondition: "Terdapat bukti uji pemulihan berkala terhadap risiko server lab.",
        observedCondition: "Baru tersedia register risiko dan tiket insiden tanpa bukti uji pemulihan.",
        explanation:
          "Meskipun pencatatan risiko dan insiden berjalan, bukti pelaksanaan mitigasi uji pemulihan belum tersedia.",
        potentialImpact: "Pemulihan layanan praktikum berisiko melampaui target SLA saat gangguan besar.",
      },
      "m7-gap-1",
    );
    gapId = gap.id;
    expect(gap.gapCode).toMatch(/^GAP-\d{4}-0001$/);

    // AUD-S7-03: Update gap status before finalization (OPEN -> ACKNOWLEDGED)
    const ackGap = await updateAssessmentGapStatus(
      prisma,
      labHead1Ctx,
      assessmentId,
      gapId,
      { status: "ACKNOWLEDGED" },
      "m7-gap-ack",
    );
    expect(ackGap.status).toBe("ACKNOWLEDGED");

    const rec = await createAssessmentRecommendation(
      prisma,
      labHead1Ctx,
      assessmentId,
      {
        gapId,
        title: "Laksanakan simulasi pemulihan server lab per semester",
        description:
          "Jadwalkan uji pemulihan konfigurasi switch dan server lab setiap akhir semester dan simpan hasilnya di repositori bukti F0.",
        rationale:
          "Menutup celah bukti pelaksanaan mitigasi pada GAP-2026-0001 sebagai masukan untuk tindak lanjut operasional.",
        suggestedPriority: "HIGH",
      },
      "m7-rec-1",
    );
    expect(rec.recommendationCode).toMatch(/^REC-\d{4}-0001$/);

    // Submit -> REVISION_REQUIRED -> Resubmit -> REVIEWED -> FINALIZED
    await submitAssessmentForReview(
      prisma,
      labHead1Ctx,
      assessmentId,
      "Seluruh kriteria wajib telah dievaluasi.",
      "m7-sub-1",
    );

    const revReq = await reviewAssessment(
      prisma,
      govMgrCtx,
      assessmentId,
      {
        decision: "REVISION_REQUIRED",
        comment: "Mohon tambahkan rincian cakupan keterbatasan pada metadata sebelum finalisasi.",
      },
      "m7-rev-req",
    );
    expect(revReq.status).toBe("REVISION_REQUIRED");

    const snap = await getAssessmentDetail(prisma, govMgrCtx, assessmentId);
    await updateAssessmentMetadata(
      prisma,
      govMgrCtx,
      assessmentId,
      {
        version: snap.version,
        limitationsNote:
          "Evaluasi ini merupakan Structured Control-Evidence Review lokal dengan data SYNTHETIC_DEMO (DEC-008 terbuka).",
      },
      "m7-upd-lim",
    );

    await submitAssessmentForReview(prisma, labHead1Ctx, assessmentId, "Revisi lengkap", "m7-sub-2");
    const reviewed = await reviewAssessment(
      prisma,
      govMgrCtx,
      assessmentId,
      {
        decision: "REVIEWED",
        comment: "Hasil tinjauan, bukti, celah, dan rekomendasi telah konsisten dan siap difinalisasi.",
      },
      "m7-rev-ok",
    );
    expect(reviewed.status).toBe("REVIEWED");

    const finalized = await finalizeAssessment(
      prisma,
      govMgrCtx,
      assessmentId,
      {
        limitationsNote:
          "Evaluasi ini merupakan Structured Control-Evidence Review lokal (non-ISACA official assessment; DEC-008 terbuka).",
      },
      "m7-fin-1",
    );
    expect(finalized.status).toBe("FINALIZED");
    expect(finalized.finalizedAt).not.toBeNull();

    // Post-finalization locks: modifying assessment OR criterion title is rejected with 409!
    await expect(
      updateAssessmentMetadata(
        prisma,
        govMgrCtx,
        assessmentId,
        { version: finalized.version, title: "Mencoba ubah asesmen final" },
        "m7-post-fin-upd",
      ),
    ).rejects.toThrow(/FINALIZED/);

    await expect(
      updateAssessmentCriterion(
        prisma,
        govMgrCtx,
        localCriterion1Id,
        { title: "Mencoba ubah judul kriteria setelah final" },
        "m7-post-fin-crit",
      ),
    ).rejects.toThrow(/FINALIZED/);

    await expect(
      updateAssessmentGapStatus(
        prisma,
        govMgrCtx,
        assessmentId,
        gapId,
        { status: "ADDRESSED_IN_PLAN" },
        "m7-post-fin-gap",
      ),
    ).rejects.toThrow(/FINALIZED/);

    // PostgreSQL append-only trigger protects assessment_history!
    const histRow = await prisma.assessmentHistory.findFirstOrThrow({
      where: { assessmentId },
    });
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM assessment_history WHERE id = '${histRow.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);
  });

  it("M7-INT-06: enforces RBAC, SOD-03 (Auditor read-only), SOD-04 (Super Admin), unit isolation, live report, and unbroken audit hash chain", async () => {
    // REQUESTER denied all M7 access
    await expect(listAssessments(prisma, req1Ctx, {})).rejects.toThrow();

    // Cross-unit isolation: Lab Head Unit 2 cannot read Unit 1 assessment
    await expect(
      getAssessmentDetail(prisma, labHead2Ctx, assessmentId),
    ).rejects.toThrow();

    // SOD-03: INTERNAL_AUDITOR cannot create/mutate, CAN read & export report!
    await expect(
      createAssessment(
        prisma,
        auditorCtx,
        {
          orgUnitId: unit1Id,
          frameworkVersionId: cobit7VersionId,
          title: "Auditor ilegal create",
          purpose: "Harus ditolak SOD-03.",
          scopeDescription: "Lab 01",
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
        },
        "m7-aud-deny",
      ),
    ).rejects.toThrow(/SOD-03/);

    // SOD-04: SUPER_ADMIN cannot create/execute/finalize governance assessment
    await expect(
      createAssessment(
        prisma,
        adminCtx,
        {
          orgUnitId: unit1Id,
          frameworkVersionId: cobit7VersionId,
          title: "Super Admin ilegal create",
          purpose: "Harus ditolak SOD-04.",
          scopeDescription: "Lab 01",
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
        },
        "m7-admin-deny",
      ),
    ).rejects.toThrow(/SOD-04/);

    // Auditor generates live DB report cleanly
    const report = await generateAssessmentReport(
      prisma,
      auditorCtx,
      assessmentId,
      "m7-rep-aud",
    );
    expect(report.reportLabel).toBe("STRUCTURED CONTROL-EVIDENCE REVIEW");
    expect(report.assessment.isOfficialIsacaAssessment).toBe(false);
    expect(report.summaryCounts.totalCriteria).toBe(2);
    expect(report.summaryCounts.readinessBreakdown.EVIDENCED).toBe(1);
    expect(report.summaryCounts.readinessBreakdown.PARTIALLY_EVIDENCED).toBe(1);
    expect(report.summaryCounts.evidence.totalLinked).toBe(5);
    expect(report.summaryCounts.evidence.verifiedRelevantCount).toBe(3);
    expect(report.summaryCounts.evidence.integrityOnlyNotRelevantCount).toBe(1);
    expect(report.summaryCounts.totalGaps).toBe(1);
    expect(report.summaryCounts.totalRecommendations).toBe(1);

    // Unbroken F0-M7 global cryptographic audit hash chain!
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThan(35);
  });
});
