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
import { createAsset, transitionAssetStatus } from "@/server/application/m2/asset-service";
import {
  createService,
  createSlaDefinition,
  transitionServiceStatus,
} from "@/server/application/m2/service-catalog-service";
import { createTicket } from "@/server/application/m3/ticket-service";
import {
  assignRiskOwner,
  createRisk,
  createRiskCategory,
  createRiskRatingMethod,
  createRiskTreatment,
  getRiskById,
  getRiskOperationalReport,
  getRiskTreatmentById,
  listRiskAssessments,
  listRiskCategories,
  listRiskRatingMethods,
  listRisks,
  listRiskTreatments,
  recordRiskAssessment,
  transitionRiskStatus,
  updateRisk,
  updateRiskCategory,
  updateRiskRatingMethod,
  updateRiskTreatment,
  uploadRiskEvidence,
} from "@/server/application/m4/risk-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run M4 PostgreSQL integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

let tempStorageDir = "";
let storageAdapter: LocalPrivateStorageAdapter;
let unit1Id = "";
let unit2Id = "";
let defaultMethodId = "";
let secCategoryId = "";
let activeAssetUnit1Id = "";
let retiredAssetUnit1Id = "";
let activeAssetUnit2Id = "";
let activeServiceUnit1Id = "";
let incidentUnit1Id = "";

let adminCtx: AuthenticatedContext;
let govMgrCtx: AuthenticatedContext;
let labHead1Ctx: AuthenticatedContext;
let labHead2Ctx: AuthenticatedContext;
let tech1Ctx: AuthenticatedContext;
let tech2Ctx: AuthenticatedContext;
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
  ip: string,
): Promise<AuthenticatedContext> {
  const res = await loginWithEmailPassword(prisma, {
    email,
    password,
    ipAddress: ip,
    correlationId: `corr-m4-login-${email}`,
  });
  const ctx = await validateSessionToken(prisma, res.rawToken);
  if (!ctx) throw new Error(`Session validation failed for ${email}`);
  return ctx;
}

beforeAll(async () => {
  loginFailureRateLimiter.clearAll();
  evidenceUploadRateLimiter.clearAll();
  tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), "govlab-m4-storage-"));
  storageAdapter = new LocalPrivateStorageAdapter(tempStorageDir);
  await resetTestDb();
});

afterAll(async () => {
  if (tempStorageDir) {
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  }
  await prisma.$disconnect();
});

describe("Sprint 4 M4 IT Risk Management — Real PostgreSQL Integration & Security Suite", () => {
  let primaryRiskId = "";
  let treatmentId = "";
  let uploadedEvidenceId = "";

  it("M4-INT-01: seeds M4 baseline (5 categories, 1 5x5 method, 0 fake risks), creates multi-unit actors, and prepares linked M2/M3 entities", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    const [catCount, methodCount, riskCount] = await Promise.all([
      prisma.riskCategory.count(),
      prisma.riskRatingMethod.count(),
      prisma.risk.count(),
    ]);
    expect(catCount).toBe(5);
    expect(methodCount).toBe(1);
    expect(riskCount).toBe(0);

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
        status: "ACTIVE",
      },
    });
    unit2Id = u2.id;

    await bootstrapInitialAdmin(prisma, {
      email: "admin-m4@govlab.test",
      fullName: "Admin M4",
      password: "GovLab#M4Admin2026",
    });
    adminCtx = await loginAs("admin-m4@govlab.test", "GovLab#M4Admin2026", "10.4.0.1");

    const actors = [
      { email: "govmgr-m4@govlab.test", name: "Gov Manager M4", role: "GOVERNANCE_MANAGER", unit: unit1Id },
      { email: "labhead1-m4@govlab.test", name: "Lab Head Unit 1", role: "LAB_HEAD", unit: unit1Id },
      { email: "labhead2-m4@govlab.test", name: "Lab Head Unit 2", role: "LAB_HEAD", unit: unit2Id },
      { email: "tech1-m4@govlab.test", name: "Teknisi 1 Unit 1", role: "TECHNICIAN", unit: unit1Id },
      { email: "tech2-m4@govlab.test", name: "Teknisi 2 Unit 1", role: "TECHNICIAN", unit: unit1Id },
      { email: "req1-m4@govlab.test", name: "Requester 1", role: "REQUESTER", unit: unit1Id },
      { email: "auditor-m4@govlab.test", name: "Auditor Independen", role: "INTERNAL_AUDITOR", unit: unit1Id },
    ] as const;

    for (const a of actors) {
      await createUserAccount(prisma, adminCtx, {
        fullName: a.name,
        email: a.email,
        password: "GovLab#UserPass2026",
        defaultUnitId: a.unit,
        initialRoleCode: a.role,
        correlationId: `corr-create-${a.email}`,
      });
    }

    govMgrCtx = await loginAs("govmgr-m4@govlab.test", "GovLab#UserPass2026", "10.4.0.2");
    labHead1Ctx = await loginAs("labhead1-m4@govlab.test", "GovLab#UserPass2026", "10.4.0.3");
    labHead2Ctx = await loginAs("labhead2-m4@govlab.test", "GovLab#UserPass2026", "10.4.0.4");
    tech1Ctx = await loginAs("tech1-m4@govlab.test", "GovLab#UserPass2026", "10.4.0.5");
    tech2Ctx = await loginAs("tech2-m4@govlab.test", "GovLab#UserPass2026", "10.4.0.6");
    req1Ctx = await loginAs("req1-m4@govlab.test", "GovLab#UserPass2026", "10.4.0.7");
    auditorCtx = await loginAs("auditor-m4@govlab.test", "GovLab#UserPass2026", "10.4.0.8");

    const cats = await listRiskCategories(prisma, govMgrCtx);
    secCategoryId = cats.find((c) => c.code === "SEC")!.id;
    const methods = await listRiskRatingMethods(prisma, govMgrCtx);
    defaultMethodId = methods[0]!.id;

    // Seed M2 assets & service + M3 incident for cross-module linkage tests
    const srvCat = await prisma.assetCategory.findFirstOrThrow({ where: { code: "SRV" } });
    const cal = await prisma.serviceCalendar.findFirstOrThrow({ where: { organizationId: org.id } });

    const asset1 = await createAsset(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      categoryId: srvCat.id,
      assetTag: "LAB01-SRV-UPS-01",
      name: "Server Praktikum & UPS Lab 01",
      ownerId: labHead1Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "corr-m4-asset1",
    });
    activeAssetUnit1Id = asset1.id;

    const retiredAsset = await createAsset(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      categoryId: srvCat.id,
      assetTag: "LAB01-SRV-OLD-99",
      name: "Server Lama Nonaktif",
      ownerId: labHead1Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "corr-m4-asset-ret",
    });
    await transitionAssetStatus(prisma, labHead1Ctx, {
      assetId: retiredAsset.id,
      toStatus: "RETIRED",
      reason: "Dihentikan dari operasional.",
      version: retiredAsset.version,
      correlationId: "corr-m4-asset-ret-r",
    });
    retiredAssetUnit1Id = retiredAsset.id;

    const asset2 = await createAsset(prisma, labHead2Ctx, {
      orgUnitId: unit2Id,
      categoryId: srvCat.id,
      assetTag: "LAB02-SRV-01",
      name: "Server Unit 2",
      ownerId: labHead2Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "corr-m4-asset2",
    });
    activeAssetUnit2Id = asset2.id;

    const svc1 = await createService(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      code: "SVC-LAB01-LMS",
      name: "Layanan Portal Praktikum Lab 01",
      category: "INFRASTRUCTURE",
      description: "Layanan aplikasi praktikum laboratorium komputer.",
      ownerId: labHead1Ctx.userId,
      defaultCalendarId: cal.id,
      correlationId: "corr-m4-svc1",
    });
    await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: svc1.id,
      calendarId: cal.id,
      slaCode: "SLA-LMS-HIGH",
      name: "SLA High Portal Lab",
      priority: "HIGH",
      responseTargetMinutes: 30,
      resolutionTargetMinutes: 240,
      correlationId: "corr-m4-sla1",
    });
    await transitionServiceStatus(prisma, labHead1Ctx, {
      serviceId: svc1.id,
      toStatus: "ACTIVE",
      version: svc1.version,
      correlationId: "corr-m4-svc1-act",
    });
    activeServiceUnit1Id = svc1.id;

    const inc1 = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: activeServiceUnit1Id,
      assetId: activeAssetUnit1Id,
      title: "UPS server praktikum padam saat beban puncak",
      description: "Server mati mendadak ketika listrik gedung berkedip 2 detik.",
      category: "INFRASTRUCTURE",
      impact: "HIGH",
      urgency: "MEDIUM",
      correlationId: "corr-m4-inc1",
    });
    incidentUnit1Id = inc1.id;
  });

  it("M4-INT-02: manages risk categories & rating methods, enforces BR-RULE-13 inactive rejection and formula immutability once in use", async () => {
    const customCat = await createRiskCategory(prisma, govMgrCtx, {
      code: "prv",
      name: "Risiko Privasi Data Praktikum",
      description: "Perlindungan data pribadi mahasiswa di lab.",
      correlationId: "corr-m4-cat-new",
    });
    expect(customCat.code).toBe("PRV");

    const updatedCat = await updateRiskCategory(prisma, govMgrCtx, customCat.id, {
      name: "Risiko Privasi & Data Praktikum",
      version: customCat.version,
      correlationId: "corr-m4-cat-upd",
    });
    expect(updatedCat.version).toBe(2);

    // Versioned 3x3 method created inactive -> rejected by BR-RULE-13
    const inactiveMethod = await createRiskRatingMethod(prisma, govMgrCtx, {
      name: "Matriks 3x3 Uji",
      version: "1.0",
      likelihoodScaleJson: [
        { score: 1, label: "Rendah" },
        { score: 2, label: "Sedang" },
        { score: 3, label: "Tinggi" },
      ],
      impactScaleJson: [
        { score: 1, label: "Rendah" },
        { score: 2, label: "Sedang" },
        { score: 3, label: "Tinggi" },
      ],
      matrixFormula: {
        operation: "MULTIPLY",
        minLikelihood: 1,
        maxLikelihood: 3,
        minImpact: 1,
        maxImpact: 3,
        thresholds: [
          { level: "LOW", minScore: 1, maxScore: 2 },
          { level: "MEDIUM", minScore: 3, maxScore: 4 },
          { level: "HIGH", minScore: 5, maxScore: 6 },
          { level: "CRITICAL", minScore: 7, maxScore: 9 },
        ],
      },
      isActive: false,
      correlationId: "corr-m4-method-inact",
    });

    await expect(
      createRisk(prisma, govMgrCtx, {
        orgUnitId: unit1Id,
        riskCode: "RSK-INACT-01",
        categoryId: secCategoryId,
        ratingMethodId: inactiveMethod.id,
        title: "Uji metode nonaktif harus ditolak",
        cause: "Metode nonaktif",
        riskEvent: "Penilaian dengan metode tidak aktif",
        impactDescription: "Skor tidak terstandar",
        inherentLikelihood: 2,
        inherentImpact: 2,
        assessmentRationale: "Harus ditolak BR-RULE-13",
        correlationId: "corr-m4-reject-inact",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "RATING_METHOD_INACTIVE" });
  });

  it("M4-INT-03: creates risk linked to M2 Asset, M2 Service, and M3 Incident; enforces cross-unit/retired rejection and BR-RULE-14 gap flagging", async () => {
    // Reject cross-unit asset link
    await expect(
      createRisk(prisma, labHead1Ctx, {
        orgUnitId: unit1Id,
        riskCode: "RSK-XUNIT-01",
        categoryId: secCategoryId,
        ratingMethodId: defaultMethodId,
        relatedAssetId: activeAssetUnit2Id,
        title: "Tautan aset lintas unit",
        cause: "Unit berbeda",
        riskEvent: "Kebocoran referensi unit",
        impactDescription: "Pelanggaran isolasi unit",
        inherentLikelihood: 3,
        inherentImpact: 3,
        assessmentRationale: "Harus ditolak",
        correlationId: "corr-m4-xunit-link",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "CROSS_UNIT_LINK_FORBIDDEN" });

    // Reject RETIRED asset link
    await expect(
      createRisk(prisma, labHead1Ctx, {
        orgUnitId: unit1Id,
        riskCode: "RSK-RET-01",
        categoryId: secCategoryId,
        ratingMethodId: defaultMethodId,
        relatedAssetId: retiredAssetUnit1Id,
        title: "Tautan aset retired",
        cause: "Aset sudah tidak aktif",
        riskEvent: "Tautan tidak sah",
        impactDescription: "Data tidak konsisten",
        inherentLikelihood: 2,
        inherentImpact: 2,
        assessmentRationale: "Harus ditolak",
        correlationId: "corr-m4-ret-link",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "ASSET_RETIRED" });

    // Create CRITICAL risk WITHOUT owner or treatment -> isGovernanceGap MUST be true
    const created = await createRisk(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      riskCode: "rsk-lab01-001",
      categoryId: secCategoryId,
      ratingMethodId: defaultMethodId,
      relatedAssetId: activeAssetUnit1Id,
      relatedServiceId: activeServiceUnit1Id,
      relatedIncidentId: incidentUnit1Id,
      title: "Kegagalan UPS server praktikum memicu downtime layanan lab",
      cause: "Baterai UPS melewati usia pakai dan belum ada pemantauan kapasitas rutin",
      riskEvent: "Server praktikum mati mendadak saat fluktuasi listrik kampus",
      impactDescription: "Seluruh kelas praktikum terhenti dan risiko korupsi basis data",
      inherentLikelihood: 4,
      inherentImpact: 4,
      assessmentRationale: "Insiden pemadaman berulang tercatat pada tiket insiden M3",
      dueDate: "2027-01-15",
      correlationId: "corr-m4-create-primary",
    });

    primaryRiskId = created.risk.id;
    expect(created.risk.riskCode).toBe("RSK-LAB01-001");
    expect(created.risk.inherentScore).toBe(16);
    expect(created.risk.inherentLevel).toBe("CRITICAL");
    expect(created.risk.currentLevel).toBe("CRITICAL");
    expect(created.risk.residualScore).toBeNull();
    expect(created.risk.isGovernanceGap).toBe(true);
    expect(created.initialAssessment.assessmentStage).toBe("INHERENT");
    expect(created.initialAssessment.methodVersionSnapshot).toContain("v1.0");

    // Rating method is now in use -> mutating matrixFormula must return 409 RATING_METHOD_IN_USE
    await expect(
      updateRiskRatingMethod(prisma, govMgrCtx, defaultMethodId, {
        matrixFormula: { operation: "MULTIPLY" },
        correlationId: "corr-m4-immutable-method",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "RATING_METHOD_IN_USE" });

    // Update risk metadata cleanly with optimistic lock
    const updated = await updateRisk(prisma, labHead1Ctx, primaryRiskId, {
      title: "Kegagalan UPS server praktikum & downtime layanan Lab 01",
      version: created.risk.version,
      correlationId: "corr-m4-upd-primary",
    });
    expect(updated.version).toBe(2);
    expect(updated.isGovernanceGap).toBe(true);
  });

  it("M4-INT-04: assigns/reassigns risk owners, creates treatment, enforces mandatory private evidence on COMPLETED, and verifies residual risk is NOT auto-lowered", async () => {
    // Assign primary owner -> CRITICAL risk with 0 treatments MUST STILL have isGovernanceGap = true
    const assigned1 = await assignRiskOwner(prisma, labHead1Ctx, primaryRiskId, {
      userId: labHead1Ctx.userId,
      isPrimary: true,
      correlationId: "corr-m4-own1",
    });
    expect(assigned1.isGovernanceGap).toBe(true);

    // Reassign primary owner -> previous primary soft-unassigned, partial unique index intact
    await assignRiskOwner(prisma, govMgrCtx, primaryRiskId, {
      userId: govMgrCtx.userId,
      isPrimary: true,
      correlationId: "corr-m4-own2",
    });
    const activePrimaries = await prisma.riskOwner.count({
      where: { riskId: primaryRiskId, isPrimary: true, unassignedAt: null },
    });
    expect(activePrimaries).toBe(1);

    // Create treatment assigned to tech1 -> now CRITICAL risk has active owner + 1 treatment -> isGovernanceGap flips to FALSE!
    const createdTr = await createRiskTreatment(prisma, labHead1Ctx, primaryRiskId, {
      treatmentOption: "MITIGATE",
      actionPlan: "Ganti modul baterai UPS dan aktifkan uji beban bulanan terdokumentasi",
      ownerId: tech1Ctx.userId,
      dueDate: "2026-12-20",
      correlationId: "corr-m4-tr-create",
    });
    treatmentId = createdTr.treatment.id;
    expect(createdTr.isGovernanceGap).toBe(false);

    // Move treatment PLANNED -> IN_PROGRESS -> IMPLEMENTED by assigned tech1
    const inProg = await updateRiskTreatment(prisma, tech1Ctx, treatmentId, {
      status: "IN_PROGRESS",
      implementationNotes: "Pengadaan baterai UPS baru dimulai.",
      version: createdTr.treatment.version,
      correlationId: "corr-m4-tr-inprog",
    });
    const impl = await updateRiskTreatment(prisma, tech1Ctx, treatmentId, {
      status: "IMPLEMENTED",
      implementationNotes: "Baterai terpasang dan uji beban berhasil.",
      version: inProg.version,
      correlationId: "corr-m4-tr-impl",
    });

    // Attempting COMPLETED without evidence_id MUST fail with 422 TREATMENT_EVIDENCE_REQUIRED
    await expect(
      updateRiskTreatment(prisma, tech1Ctx, treatmentId, {
        status: "COMPLETED",
        version: impl.version,
        correlationId: "corr-m4-tr-no-ev",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "TREATMENT_EVIDENCE_REQUIRED" });

    // Upload real PDF private evidence linked to risk + treatment
    const fakePdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF", "utf-8");
    const uploaded = await uploadRiskEvidence(
      prisma,
      tech1Ctx,
      primaryRiskId,
      {
        title: "Berita Acara Penggantian & Uji Beban UPS Lab 01",
        treatmentId,
        fileName: "ba-uji-ups-lab01.pdf",
        mimeType: "application/pdf",
        buffer: fakePdf,
        correlationId: "corr-m4-ev-upload",
      },
      storageAdapter,
    );
    uploadedEvidenceId = uploaded.record.id;
    expect(uploaded.version.sha256Checksum).toHaveLength(64);

    // Fetch updated treatment version (incremented by evidence link) and complete it
    const trBeforeComplete = await getRiskTreatmentById(prisma, tech1Ctx, treatmentId);
    const completed = await updateRiskTreatment(prisma, tech1Ctx, treatmentId, {
      status: "COMPLETED",
      evidenceId: uploadedEvidenceId,
      version: trBeforeComplete.version,
      correlationId: "corr-m4-tr-complete",
    });
    expect(completed.status).toBe("COMPLETED");
    expect(completed.completedAt).not.toBeNull();

    // CRITICAL NON-OVERCLAIM VERIFICATION: Completing treatment must NOT auto-lower residual/current risk!
    const riskAfterTreatment = await getRiskById(prisma, labHead1Ctx, primaryRiskId);
    expect(riskAfterTreatment.residualScore).toBeNull();
    expect(riskAfterTreatment.residualLevel).toBeNull();
    expect(riskAfterTreatment.currentLevel).toBe("CRITICAL");
  });

  it("M4-INT-05: records explicit RESIDUAL reassessment preserving INHERENT history and verifies PostgreSQL append-only trigger", async () => {
    const reassessed = await recordRiskAssessment(prisma, govMgrCtx, primaryRiskId, {
      assessmentStage: "RESIDUAL",
      likelihood: 2,
      impact: 3,
      rationale: "Setelah penggantian baterai UPS terverifikasi bukti BA, kemungkinan padam turun ke 2.",
      correlationId: "corr-m4-residual",
    });

    expect(reassessed.assessment.assessmentStage).toBe("RESIDUAL");
    expect(reassessed.assessment.score).toBe(6);
    expect(reassessed.assessment.ratingLevel).toBe("MEDIUM");
    expect(reassessed.risk.inherentScore).toBe(16);
    expect(reassessed.risk.inherentLevel).toBe("CRITICAL");
    expect(reassessed.risk.residualScore).toBe(6);
    expect(reassessed.risk.residualLevel).toBe("MEDIUM");
    expect(reassessed.risk.currentLevel).toBe("MEDIUM");

    const history = await listRiskAssessments(prisma, auditorCtx, primaryRiskId);
    expect(history).toHaveLength(2);
    expect(history.map((h) => h.assessmentStage).sort()).toEqual(["INHERENT", "RESIDUAL"]);

    // Verify PostgreSQL append-only trigger rejects direct UPDATE & DELETE on risk_assessments
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE risk_assessments SET score = 1 WHERE id = '${reassessed.assessment.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);

    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM risk_assessments WHERE id = '${reassessed.assessment.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);
  });

  it("M4-INT-06: enforces RBAC, unit isolation, object ownership, SOD-03 (Auditor read-only), SOD-04 (Super Admin blocked from risk acceptance), and private evidence isolation", async () => {
    // 1. REQUESTER completely blocked from M4 and private risk evidence
    await expect(listRisks(prisma, req1Ctx)).rejects.toMatchObject({ statusCode: 403 });
    await expect(getRiskById(prisma, req1Ctx, primaryRiskId)).rejects.toMatchObject({ statusCode: 403 });
    await expect(getRiskOperationalReport(prisma, req1Ctx)).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      downloadEvidence(
        prisma,
        req1Ctx,
        { evidenceId: uploadedEvidenceId, correlationId: "corr-m4-req-ev-deny" },
        storageAdapter,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 2. INTERNAL_AUDITOR has cross-unit read & evidence download, but SOD-03 blocks all mutations
    const auditView = await getRiskById(prisma, auditorCtx, primaryRiskId);
    expect(auditView.id).toBe(primaryRiskId);
    const auditDownload = await downloadEvidence(
      prisma,
      auditorCtx,
      { evidenceId: uploadedEvidenceId, correlationId: "corr-m4-aud-ev-ok" },
      storageAdapter,
    );
    expect(auditDownload.mimeType).toBe("application/pdf");

    await expect(
      recordRiskAssessment(prisma, auditorCtx, primaryRiskId, {
        assessmentStage: "RESIDUAL",
        likelihood: 1,
        impact: 1,
        rationale: "Auditor tidak boleh mengubah penilaian operasional",
        correlationId: "corr-m4-aud-sod3",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    // 3. Cross-unit LAB_HEAD (Unit 2) blocked from Unit 1 risk & treatments
    await expect(getRiskById(prisma, labHead2Ctx, primaryRiskId)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listRiskTreatments(prisma, labHead2Ctx, primaryRiskId)).rejects.toMatchObject({ statusCode: 403 });

    // 4. Technician object-ownership guard: tech2 cannot update treatment assigned to tech1
    const tr2 = await createRiskTreatment(prisma, labHead1Ctx, primaryRiskId, {
      treatmentOption: "MITIGATE",
      actionPlan: "Aktifkan pemantauan tegangan berkala mingguan",
      ownerId: tech1Ctx.userId,
      dueDate: "2025-01-10", // intentionally past-due to test overdue reporting
      correlationId: "corr-m4-tr2-create",
    });
    await expect(
      updateRiskTreatment(prisma, tech2Ctx, tr2.treatment.id, {
        status: "IN_PROGRESS",
        version: tr2.treatment.version,
        correlationId: "corr-m4-tech2-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "TREATMENT_OWNER_MISMATCH" });

    // tech1 cannot DEFER own treatment (requires m4.treatments.manage)
    await expect(
      updateRiskTreatment(prisma, tech1Ctx, tr2.treatment.id, {
        status: "DEFERRED",
        version: tr2.treatment.version,
        correlationId: "corr-m4-tech1-defer-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "TREATMENT_GOVERNANCE_FORBIDDEN" });

    // 5. SOD-04: Pure SUPER_ADMIN blocked from accepting/closing risk
    const currentRisk = await getRiskById(prisma, govMgrCtx, primaryRiskId);
    await expect(
      transitionRiskStatus(prisma, adminCtx, primaryRiskId, {
        targetStatus: "ACCEPTED",
        rationale: "Super admin mencoba menyetujui penerimaan risiko secara langsung.",
        version: currentRisk.version,
        correlationId: "corr-m4-sod4-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    // 6. GOVERNANCE_MANAGER validly transitions ASSESSED -> MONITORING -> ACCEPTED
    const mon = await transitionRiskStatus(prisma, govMgrCtx, primaryRiskId, {
      targetStatus: "MONITORING",
      rationale: "Kontrol utama terpasang; memasuki fase pemantauan rutin.",
      version: currentRisk.version,
      correlationId: "corr-m4-to-mon",
    });
    const acc = await transitionRiskStatus(prisma, govMgrCtx, primaryRiskId, {
      targetStatus: "ACCEPTED",
      rationale: "Risiko residual MEDIUM diterima berdasarkan evaluasi bukti BA UPS.",
      version: mon.version,
      correlationId: "corr-m4-to-acc",
    });
    expect(acc.status).toBe("ACCEPTED");
    expect(acc.isGovernanceGap).toBe(false);
  });

  it("M4-INT-07: computes live operational risk report from DB without hardcoded figures and preserves unbroken F0+M2+M3+M4 audit hash chain", async () => {
    const report = await getRiskOperationalReport(prisma, govMgrCtx);
    expect(report.totals.totalRisks).toBe(1);
    expect(report.totals.withResidualAssessmentCount).toBe(1);
    expect(report.totals.totalTreatments).toBe(2);
    expect(report.totals.completedTreatments).toBe(1);
    expect(report.totals.overdueTreatments).toBe(1);
    expect(report.totals.linkedAssetCount).toBe(1);
    expect(report.totals.linkedServiceCount).toBe(1);
    expect(report.totals.linkedIncidentCount).toBe(1);
    expect(report.byLevel.MEDIUM).toBe(1);
    expect(report.byStatus.ACCEPTED).toBe(1);

    // Data classification isolation (BR-RULE-04): REAL filter returns 0 while SYNTHETIC_DEMO has 1
    const realOnly = await getRiskOperationalReport(prisma, govMgrCtx, {
      dataClassification: "REAL",
    });
    expect(realOnly.totals.totalRisks).toBe(0);

    // Verify full tamper-evident audit chain across F0 + M2 + M3 + M4
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThanOrEqual(20);
  });

  it("M4-INT-08: verifies risk listing filters, optimistic lock conflicts, duplicate codes, secondary owner assignment, and unused method updates", async () => {
    const filtered = await listRisks(prisma, govMgrCtx, {
      orgUnitId: unit1Id,
      categoryId: secCategoryId,
      status: "ACCEPTED",
      currentLevel: "MEDIUM",
      isGovernanceGap: false,
      relatedAssetId: activeAssetUnit1Id,
      relatedServiceId: activeServiceUnit1Id,
      relatedIncidentId: incidentUnit1Id,
      search: "RSK-LAB01-001",
      page: 1,
      pageSize: 10,
    });
    expect(filtered.items).toHaveLength(1);
    expect(filtered.pagination.total).toBe(1);

    // Duplicate risk code in same unit -> 409
    await expect(
      createRisk(prisma, labHead1Ctx, {
        orgUnitId: unit1Id,
        riskCode: "RSK-LAB01-001",
        categoryId: secCategoryId,
        ratingMethodId: defaultMethodId,
        title: "Duplikat kode risiko unit 1",
        cause: "Duplikasi",
        riskEvent: "Kode sudah ada",
        impactDescription: "Konflik unik",
        inherentLikelihood: 2,
        inherentImpact: 2,
        assessmentRationale: "Harus ditolak 409",
        correlationId: "corr-m4-dup-code",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "RISK_CODE_CONFLICT" });

    // Secondary owner assignment + duplicate secondary owner -> 409
    await assignRiskOwner(prisma, govMgrCtx, primaryRiskId, {
      userId: labHead1Ctx.userId,
      isPrimary: false,
      correlationId: "corr-m4-sec-owner",
    });
    await expect(
      assignRiskOwner(prisma, govMgrCtx, primaryRiskId, {
        userId: labHead1Ctx.userId,
        isPrimary: false,
        correlationId: "corr-m4-sec-owner-dup",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "RISK_OWNER_ALREADY_ASSIGNED" });

    // Stale version conflict on updateRisk -> 409
    await expect(
      updateRisk(prisma, labHead1Ctx, primaryRiskId, {
        title: "Stale update attempt",
        version: 1,
        correlationId: "corr-m4-stale",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "VERSION_CONFLICT" });

    // Toggle active on unused method succeeds cleanly
    const allMethods = await listRiskRatingMethods(prisma, govMgrCtx, {
      includeInactive: true,
    });
    const unused = allMethods.find((m) => m.id !== defaultMethodId)!;
    const toggled = await updateRiskRatingMethod(prisma, govMgrCtx, unused.id, {
      description: "Deskripsi diperbarui sebelum dipakai",
      isActive: true,
      correlationId: "corr-m4-toggle-unused",
    });
    expect(toggled.isActive).toBe(true);
  });
});
