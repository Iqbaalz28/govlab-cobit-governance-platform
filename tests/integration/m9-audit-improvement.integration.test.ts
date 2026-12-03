import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  evidenceUploadRateLimiter,
  loginFailureRateLimiter,
} from "@/server/domain/security/rate-limiter";
import { verifyPersistedAuditChain } from "@/server/infrastructure/audit/audit-service";
import { LocalPrivateStorageAdapter } from "@/server/infrastructure/storage/storage-adapter";
import { loginWithEmailPassword } from "@/server/application/identity/auth-service";
import {
  validateSessionToken,
  type AuthenticatedContext,
} from "@/server/application/identity/session-service";
import {
  assignRoleToUser,
  createUserAccount,
} from "@/server/application/identity/user-service";
import { createFrameworkReference } from "@/server/application/framework/framework-service";
import { uploadEvidence } from "@/server/application/storage/evidence-service";
import {
  createService,
  createSlaDefinition,
  transitionServiceStatus,
} from "@/server/application/m2/service-catalog-service";
import {
  assignTicket,
  createTicket,
  transitionTicketStatus,
} from "@/server/application/m3/ticket-service";
import {
  calculateKpi,
  computeServiceMetric,
  createKpi,
  listUserNotifications,
} from "@/server/application/m8/performance-service";
import {
  createAuditSession,
  getAuditOverview,
  getAuditSessionDetail,
  getAuditSessionHistory,
  linkSessionEvidence,
  listAuditSessions,
  manageSessionAuditor,
  transitionAuditSession,
  updateAuditSession,
} from "@/server/application/m9/audit-session-service";
import {
  assignAuditFindingOwner,
  createAuditFinding,
  getAuditFindingDetail,
  linkFindingEvidence,
  listAuditFindings,
  reviewAuditFinding,
  transitionAuditFinding,
  updateAuditFinding,
} from "@/server/application/m9/audit-finding-service";
import {
  assignCorrectiveActionVerifier,
  getCorrectiveActionDetail,
  listCorrectiveActions,
  proposeCorrectiveAction,
  submitCorrectiveActionForVerification,
  updateCorrectiveAction,
  verifyCorrectiveAction,
} from "@/server/application/m9/corrective-action-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run M9 PostgreSQL integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

const tempUploadRoot = fs.mkdtempSync(path.join(os.tmpdir(), "govlab-m9-int-"));
const testStorage = new LocalPrivateStorageAdapter(tempUploadRoot);
const MINIMAL_PDF_BUFFER = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n",
  "utf8",
);

let orgId = "";
let org2Id = "";
let unit1Id = "";
let unit2Id = "";
let unitOrg2Id = "";
let cobitVersionId = "";
let frameworkRefId = "";

let adminCtx: AuthenticatedContext;
let govMgrCtx: AuthenticatedContext;
let labHead1Ctx: AuthenticatedContext;
let labHead2Ctx: AuthenticatedContext;
let tech1Ctx: AuthenticatedContext;
let tech2Ctx: AuthenticatedContext;
let req1Ctx: AuthenticatedContext;
let auditor1Ctx: AuthenticatedContext;
let auditor2Ctx: AuthenticatedContext;
let conflictedAuditorCtx: AuthenticatedContext;
let org2AuditorCtx: AuthenticatedContext;

// Fixtures from M2/M3/M7/M8
let incidentId = "";
let m7AssessmentId = "";
let m7GapId = "";
let m7RecommendationId = "";
let m8KpiCalcId = "";
let m8ServiceMetricId = "";

// M9 lifecycle IDs
let sessionId = "";
let finding1Id = "";
let finding2Id = "";
let action1Id = "";
let action2Id = "";
let realEvidenceId = "";
let syntheticEvidenceId = "";

async function resetTestDb(): Promise<void> {
  const appendOnlyTriggers: Array<[string, string]> = [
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
    ["corrective_action_verifications", "trg_corrective_action_verifications_append_only"],
    ["audit_entity_history", "trg_audit_entity_history_append_only"],
  ];

  for (const [tbl, trg] of appendOnlyTriggers) {
    await prisma.$executeRawUnsafe(`ALTER TABLE ${tbl} DISABLE TRIGGER ${trg};`);
  }

  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      audit_entity_history,
      audit_evidence_links,
      corrective_action_verifications,
      corrective_actions,
      audit_findings,
      audit_session_auditors,
      audit_sessions,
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

  for (const [tbl, trg] of appendOnlyTriggers) {
    await prisma.$executeRawUnsafe(`ALTER TABLE ${tbl} ENABLE TRIGGER ${trg};`);
  }
}

async function loginContext(email: string, password: string): Promise<AuthenticatedContext> {
  const res = await loginWithEmailPassword(prisma, {
    email,
    password,
    ipAddress: "127.0.0.1",
    userAgent: "vitest-m9-integration",
    correlationId: `login-${email}`,
  });
  const ctx = await validateSessionToken(prisma, res.rawToken);
  if (!ctx) throw new Error(`Session validation failed for ${email}`);
  return ctx;
}

describe("Sprint 9 — M9 Audit & Continuous Improvement (End-to-End Integration, Security & SoD)", () => {
  beforeAll(async () => {
    loginFailureRateLimiter.clearAll();
    evidenceUploadRateLimiter.clearAll();
    await resetTestDb();
  }, 30000);

  afterAll(async () => {
    await prisma.$disconnect();
    fs.rmSync(tempUploadRoot, { recursive: true, force: true });
  });

  it("M9-INT-01: verifies idempotent F0-M9 seed (115 perms, 0 fake M9 rows) and prepares 6-role + multi-unit + M2/M3/M7/M8 fixtures", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    expect(await prisma.role.count()).toBe(6);
    expect(await prisma.permission.count()).toBe(115);
    expect(await prisma.auditSession.count()).toBe(0);
    expect(await prisma.auditFinding.count()).toBe(0);
    expect(await prisma.correctiveAction.count()).toBe(0);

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
      },
    });
    unit2Id = u2.id;

    // Second tenant org for strict cross-organization isolation checks
    const org2 = await prisma.organization.create({
      data: { code: "EXT-ORG-2", name: "External Tenant Org 2" },
    });
    org2Id = org2.id;
    const uOrg2 = await prisma.organizationalUnit.create({
      data: {
        organizationId: org2Id,
        code: "EXT-LAB",
        name: "External Lab Unit",
      },
    });
    unitOrg2Id = uOrg2.id;

    const fw = await prisma.frameworkVersion.findFirstOrThrow({
      where: { isPrimary: true },
    });
    cobitVersionId = fw.id;

    await bootstrapInitialAdmin(prisma, {
      email: "admin.m9@govlab.local",
      fullName: "Super Admin M9",
      password: "GovLab#M9Admin2026",
    });
    adminCtx = await loginContext("admin.m9@govlab.local", "GovLab#M9Admin2026");

    const createActor = async (
      email: string,
      fullName: string,
      roleCode:
        | "GOVERNANCE_MANAGER"
        | "LAB_HEAD"
        | "TECHNICIAN"
        | "REQUESTER"
        | "INTERNAL_AUDITOR",
      unitId: string,
      extraUnitRole?: { roleCode: "LAB_HEAD" | "TECHNICIAN"; unitId: string },
    ) => {
      const created = await createUserAccount(prisma, adminCtx, {
        email,
        fullName,
        password: "GovLab#M9UserPass2026",
        defaultUnitId: unitId,
        initialRoleCode: roleCode,
        correlationId: `seed-${email}`,
      });
      if (extraUnitRole) {
        await assignRoleToUser(prisma, adminCtx, {
          targetUserId: created.id,
          roleCode: extraUnitRole.roleCode,
          unitId: extraUnitRole.unitId,
          correlationId: `extra-role-${email}`,
        });
      }
      return loginContext(email, "GovLab#M9UserPass2026");
    };

    govMgrCtx = await createActor("govmgr.m9@govlab.local", "Governance Manager M9", "GOVERNANCE_MANAGER", unit1Id);
    labHead1Ctx = await createActor("labhead1.m9@govlab.local", "Kepala Lab 01", "LAB_HEAD", unit1Id);
    labHead2Ctx = await createActor("labhead2.m9@govlab.local", "Kepala Lab 02", "LAB_HEAD", unit2Id);
    tech1Ctx = await createActor("tech1.m9@govlab.local", "Teknisi Lab 01 A", "TECHNICIAN", unit1Id);
    tech2Ctx = await createActor("tech2.m9@govlab.local", "Teknisi Lab 01 B", "TECHNICIAN", unit1Id);
    req1Ctx = await createActor("req1.m9@govlab.local", "Pemohon Layanan M9", "REQUESTER", unit1Id);
    auditor1Ctx = await createActor("auditor1.m9@govlab.local", "Lead Auditor Independen 1", "INTERNAL_AUDITOR", unit1Id);
    auditor2Ctx = await createActor("auditor2.m9@govlab.local", "Team Auditor Independen 2", "INTERNAL_AUDITOR", unit1Id);

    // Cross-unit conflicted auditor: INTERNAL_AUDITOR (unit2) + TECHNICIAN (unit1)
    // Allowed by F0 SOD-01 (different units), but MUST be blocked by M9 SOD-02 when auditing/verifying unit1!
    conflictedAuditorCtx = await createActor(
      "auditor.conflict@govlab.local",
      "Auditor Dengan Konflik Lintas Unit",
      "INTERNAL_AUDITOR",
      unit2Id,
      { roleCode: "TECHNICIAN", unitId: unit1Id },
    );

    // Second organization auditor for cross-org DB & service isolation test
    const auditorRole = await prisma.role.findFirstOrThrow({ where: { code: "INTERNAL_AUDITOR" } });
    const org2User = await prisma.user.create({
      data: {
        organizationId: org2Id,
        defaultUnitId: unitOrg2Id,
        email: "auditor.org2@ext.local",
        fullName: "External Org2 Auditor",
        passwordHash: (await prisma.user.findUniqueOrThrow({ where: { id: auditor1Ctx.userId } })).passwordHash,
        status: "ACTIVE",
      },
    });
    await prisma.userRole.create({
      data: {
        userId: org2User.id,
        roleId: auditorRole.id,
        unitId: unitOrg2Id,
        assignedBy: org2User.id,
      },
    });
    org2AuditorCtx = await loginContext("auditor.org2@ext.local", "GovLab#M9UserPass2026");

    // Framework reference
    const fwRef = await createFrameworkReference(prisma, govMgrCtx, {
      frameworkVersionId: cobitVersionId,
      referenceCode: "COBIT7-M9-REF-01",
      title: "Managed Compliance With Audit & CAPA",
      summaryOriginal: "Meninjau kepatuhan kontrol operasional dan tindakan korektif audit internal.",
      officialSourceUrl: "https://www.isaca.org/resources/cobit",
      verificationStatus: "PARTIALLY_VERIFIED",
      correlationId: "m9-fw-ref",
    });
    frameworkRefId = fwRef.id;

    // M2 Service + SLA + M3 Incident fixture (REAL classification so it matches M9 REAL audit!)
    const cal = await prisma.serviceCalendar.findFirstOrThrow();
    const svc = await createService(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      code: "SVC-M9-001",
      name: "Layanan Server Lab 01",
      category: "Infrastruktur",
      description: "Layanan server praktikum lab 01 untuk pengujian audit M9.",
      ownerId: labHead1Ctx.userId,
      defaultCalendarId: cal.id,
      correlationId: "m9-svc",
    });
    await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: svc.id,
      calendarId: cal.id,
      slaCode: "SLA-M9-HIGH",
      name: "SLA High Server Lab 01",
      priority: "HIGH",
      responseTargetMinutes: 30,
      resolutionTargetMinutes: 240,
      correlationId: "m9-sla",
    });
    await transitionServiceStatus(prisma, labHead1Ctx, {
      serviceId: svc.id,
      toStatus: "ACTIVE",
      version: svc.version,
      correlationId: "m9-svc-act",
    });

    const inc = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: svc.id,
      title: "Kegagalan backup otomatis server praktikum",
      description: "Backup harian gagal selama 2 malam berturut-turut.",
      category: "INFRASTRUCTURE",
      impact: "HIGH",
      urgency: "MEDIUM",
      dataClassification: "REAL",
      correlationId: "m9-inc",
    });
    incidentId = inc.id;
    await assignTicket(prisma, labHead1Ctx, "INCIDENT", {
      ticketId: inc.id,
      assignedToId: tech1Ctx.userId,
      version: inc.version,
      correlationId: "m9-inc-assign",
    });
    const incAsg = await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "INCIDENT", {
      ticketId: inc.id,
      toStatus: "IN_PROGRESS",
      version: incAsg.version,
      correlationId: "m9-inc-ip",
    });
    const incIp = await prisma.incident.findUniqueOrThrow({ where: { id: inc.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "INCIDENT", {
      ticketId: inc.id,
      toStatus: "RESOLVED",
      resolutionCategory: "CONFIG_FIX",
      resolutionSummary: "Perbaikan izin direktori backup dan verifikasi dump berhasil.",
      version: incIp.version,
      correlationId: "m9-inc-res",
    });

    // Finalized M7 Assessment + Criterion + ControlReview + Gap + Recommendation read-only fixture
    const m7Criterion = await prisma.assessmentCriterion.create({
      data: {
        organizationId: orgId,
        orgUnitId: unit1Id,
        criteriaCode: "CRIT-M9-9001",
        title: "Verifikasi Backup Berkala Lab 01",
        description: "Backup harian wajib diuji restore secara berkala dan terdokumentasi.",
        sourceType: "LOCAL_CONTROL_CRITERIA",
        frameworkVersionId: cobitVersionId,
        frameworkReferenceId: frameworkRefId,
        verificationStatus: "PROPOSED_MAPPING",
        ownerId: govMgrCtx.userId,
        createdById: govMgrCtx.userId,
        dataClassification: "REAL",
      },
    });

    const asm = await prisma.assessmentRecord.create({
      data: {
        organizationId: orgId,
        orgUnitId: unit1Id,
        frameworkVersionId: cobitVersionId,
        assessmentCode: "ASM-2026-9001",
        title: "Asesmen Kontrol Kepatuhan Lab 01 Q4",
        purpose: "Evaluasi kesiapan kontrol operasional dan backup",
        reviewType: "STRUCTURED_CONTROL_EVIDENCE_REVIEW",
        isOfficialIsacaAssessment: false,
        scopeDescription: "Evaluasi kontrol operasional dan backup Lab 01",
        status: "FINALIZED",
        periodStart: new Date("2026-10-01T00:00:00Z"),
        periodEnd: new Date("2026-11-30T00:00:00Z"),
        coordinatorId: govMgrCtx.userId,
        assessorId: govMgrCtx.userId,
        createdById: govMgrCtx.userId,
        finalizedAt: new Date("2026-11-30T10:00:00Z"),
        finalizedById: govMgrCtx.userId,
        dataClassification: "REAL",
      },
    });
    m7AssessmentId = asm.id;

    const ctrlReview = await prisma.controlReview.create({
      data: {
        assessmentId: m7AssessmentId,
        criterionId: m7Criterion.id,
        frameworkReferenceId: frameworkRefId,
        readinessStatus: "PARTIALLY_EVIDENCED",
        evidenceSufficiency: "PARTIAL",
        assessorNotes: "Uji restore belum konsisten dijalankan setiap bulan.",
        rationale: "Bukti uji restore tidak lengkap.",
        reviewedById: govMgrCtx.userId,
        reviewedAt: new Date("2026-11-29T10:00:00Z"),
        dataClassification: "REAL",
      },
    });

    const gap = await prisma.assessmentGap.create({
      data: {
        assessmentId: m7AssessmentId,
        controlReviewId: ctrlReview.id,
        criterionId: m7Criterion.id,
        gapCode: "GAP-2026-9001",
        gapCategory: "CONTROL_EXECUTION",
        expectedCondition: "Uji restore terdokumentasi setiap bulan",
        observedCondition: "Backup berjalan tanpa uji restore rutin",
        explanation: "Uji restore belum dijalankan rutin setiap bulan.",
        potentialImpact: "Risiko kehilangan data praktikum saat kegagalan storage",
        status: "OPEN",
        identifiedById: govMgrCtx.userId,
        dataClassification: "REAL",
      },
    });
    m7GapId = gap.id;

    const rec = await prisma.assessmentRecommendation.create({
      data: {
        assessmentId: m7AssessmentId,
        gapId: m7GapId,
        recommendationCode: "REC-2026-9001",
        title: "Tetapkan SOP uji restore backup bulanan",
        description: "Buat jadwal dan formulir bukti uji restore bulanan oleh teknisi.",
        rationale: "Memastikan kesiapan pemulihan data praktikum",
        suggestedPriority: "HIGH",
        createdById: govMgrCtx.userId,
        dataClassification: "REAL",
      },
    });
    m7RecommendationId = rec.id;

    // M8 ServiceMetric + KPI Calculation fixture (REAL classification)
    const periodStartIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const periodEndIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const svcMetric = await computeServiceMetric(
      prisma,
      govMgrCtx,
      {
        serviceId: svc.id,
        periodStart: periodStartIso,
        periodEnd: periodEndIso,
        referenceTimestamp: periodEndIso,
        dataClassification: "REAL",
      },
      "m9-m8-sm",
    );
    m8ServiceMetricId = svcMetric.id;

    const kpi = await createKpi(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        kpiCode: "KPI-M9-SLA",
        name: "Kepatuhan SLA Insiden Lab 01",
        description: "Persentase kepatuhan resolusi SLA insiden",
        category: "SLA_COMPLIANCE",
        formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
        periodType: "MONTHLY",
        targetValue: 90,
        warningThreshold: 80,
        criticalThreshold: 70,
        ownerId: labHead1Ctx.userId,
        isActive: true,
      },
      "m9-m8-kpi",
    );
    const kpiCalc = await calculateKpi(
      prisma,
      govMgrCtx,
      {
        kpiId: kpi.id,
        periodStart: periodStartIso,
        periodEnd: periodEndIso,
        referenceTimestamp: periodEndIso,
        dataClassification: "REAL",
      },
      "m9-m8-calc",
    );
    m8KpiCalcId = kpiCalc.id;

    // Verify M7 disclaimer remains strictly intact
    const finalizedM7 = await prisma.assessmentRecord.findUniqueOrThrow({
      where: { id: m7AssessmentId },
    });
    expect(finalizedM7.status).toBe("FINALIZED");
    expect(finalizedM7.reviewType).toBe("STRUCTURED_CONTROL_EVIDENCE_REVIEW");
    expect(finalizedM7.isOfficialIsacaAssessment).toBe(false);
  }, 45000);

  it("M9-INT-02: runs Audit Session full lifecycle, team assignment/revocation, optimistic locking, and closure guard", async () => {
    const created = await createAuditSession(
      prisma,
      auditor1Ctx,
      {
        orgUnitId: unit1Id,
        frameworkVersionId: cobitVersionId,
        relatedAssessmentId: m7AssessmentId,
        title: "Audit Internal Kepatuhan Operasional Lab 01 2026",
        description: "Audit internal menyeluruh terhadap kepatuhan kontrol operasional dan backup",
        auditType: "INTERNAL_COMPLIANCE_REVIEW",
        scopeNotes: "Seluruh prosedur backup, manajemen insiden, dan kontrol M7 di Lab 01",
        objective: "Memverifikasi efektivitas kontrol operasional dan kepatuhan SLA",
        criteriaNotes: "COBIT 2019 MEA03 & SOP Operasional Lab 01",
        methodology: "Inspeksi dokumen, wawancara, dan sampling bukti operasional",
        plannedStartDate: "2026-12-01",
        plannedEndDate: "2026-12-20",
        dataClassification: "REAL",
      },
      "m9-sess-create",
    );
    sessionId = created.id;
    expect(created.status).toBe("DRAFT");
    expect(created.version).toBe(1);
    expect(created.sessionCode).toMatch(/^AUD-\d{4}-/);

    // Update DRAFT metadata
    const updated = await updateAuditSession(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        version: 1,
        objective: "Memverifikasi efektivitas kontrol operasional, backup, dan tindak lanjut M7",
      },
      "m9-sess-upd",
    );
    expect(updated.version).toBe(2);

    // Optimistic locking 409 on stale version
    await expect(
      updateAuditSession(
        prisma,
        auditor1Ctx,
        sessionId,
        {
          version: 1,
          title: "Stale Update Attempt",
        },
        "m9-sess-stale",
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "CONCURRENT_MODIFICATION" });

    // Assign independent team auditor2
    await manageSessionAuditor(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        action: "ASSIGN",
        auditorId: auditor2Ctx.userId,
        teamRole: "TEAM_AUDITOR",
      },
      "m9-aud-assign",
    );

    // Reject assigning non-auditor (tech1) to audit team (422) AND conflicted auditor (403 SOD_VIOLATION)
    await expect(
      manageSessionAuditor(
        prisma,
        auditor1Ctx,
        sessionId,
        {
          action: "ASSIGN",
          auditorId: tech1Ctx.userId,
          teamRole: "TEAM_AUDITOR",
        },
        "m9-aud-reject-tech",
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "INVALID_AUDITOR_ASSIGNMENT" });

    await expect(
      manageSessionAuditor(
        prisma,
        auditor1Ctx,
        sessionId,
        {
          action: "ASSIGN",
          auditorId: conflictedAuditorCtx.userId,
          teamRole: "TEAM_AUDITOR",
        },
        "m9-aud-reject-conflict",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Reject revoking auditor without valid reason (<5 chars)
    await expect(
      manageSessionAuditor(
        prisma,
        auditor1Ctx,
        sessionId,
        {
          action: "REVOKE",
          auditorId: auditor2Ctx.userId,
          reason: "no",
        },
        "m9-aud-revoke-short",
      ),
    ).rejects.toMatchObject({ statusCode: 422 });

    // Soft-revoke and re-assign auditor2 cleanly
    await manageSessionAuditor(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        action: "REVOKE",
        auditorId: auditor2Ctx.userId,
        reason: "Penyesuaian jadwal penugasan auditor internal",
      },
      "m9-aud-revoke-ok",
    );
    await manageSessionAuditor(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        action: "ASSIGN",
        auditorId: auditor2Ctx.userId,
        teamRole: "TEAM_AUDITOR",
      },
      "m9-aud-reassign",
    );

    // Lifecycle transitions: DRAFT -> PLANNED -> IN_PROGRESS -> ON_HOLD -> IN_PROGRESS
    let s = await transitionAuditSession(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        targetStatus: "PLANNED",
        version: 2,
      },
      "m9-sess-plan",
    );
    expect(s.status).toBe("PLANNED");
    expect(s.version).toBe(3);

    s = await transitionAuditSession(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        targetStatus: "IN_PROGRESS",
        version: 3,
      },
      "m9-sess-ip",
    );
    expect(s.status).toBe("IN_PROGRESS");
    expect(s.actualStartDate).not.toBeNull();

    s = await transitionAuditSession(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        targetStatus: "ON_HOLD",
        version: 4,
        reason: "Menunggu ketersediaan log backup dari server praktikum",
      },
      "m9-sess-hold",
    );
    expect(s.status).toBe("ON_HOLD");

    s = await transitionAuditSession(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        targetStatus: "IN_PROGRESS",
        version: 5,
      },
      "m9-sess-resume",
    );
    expect(s.status).toBe("IN_PROGRESS");

    const history = await getAuditSessionHistory(prisma, auditor1Ctx, sessionId);
    expect(history.length).toBeGreaterThanOrEqual(5);
  });

  it("M9-INT-03: creates findings (including M7 gap/recommendation conversion), enforces post-OPEN lock & operational owner SoD", async () => {
    // Finding 1 converted from finalized M7 gap + recommendation
    const f1 = await createAuditFinding(
      prisma,
      auditor1Ctx,
      {
        auditSessionId: sessionId,
        assessmentId: m7AssessmentId,
        assessmentGapId: m7GapId,
        assessmentRecommendationId: m7RecommendationId,
        frameworkReferenceId: frameworkRefId,
        title: "Ketiadaan uji restore backup bulanan terdokumentasi",
        description: "Uji restore backup belum dijalankan dan dicatat secara rutin sesuai SOP Lab 01",
        criteriaReference: "COBIT 2019 MEA03.01 & SOP Backup Lab 01 Bab 4",
        classification: "NON_CONFORMITY",
        severity: "HIGH",
        rootCause: "Belum ditetapkan jadwal tetap dan penanggung jawab uji restore bulanan",
        impact: "Risiko data praktikum tidak dapat dipulihkan saat terjadi kegagalan disk",
        recommendation: "Tetapkan SOP dan jadwal uji restore bulanan beserta log verifikasi",
        dueDate: "2026-12-28",
      },
      "m9-f1-create",
    );
    finding1Id = f1.id;
    expect(f1.status).toBe("DRAFT");
    expect(f1.assessmentGapId).toBe(m7GapId);
    expect(f1.assessmentRecommendationId).toBe(m7RecommendationId);

    // Session enters REVIEW cleanly, then CANNOT transition to COMPLETED while DRAFT finding exists
    const sessBefore = await getAuditSessionDetail(prisma, auditor1Ctx, sessionId);
    const sessInReview = await transitionAuditSession(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        targetStatus: "REVIEW",
        version: sessBefore.version,
      },
      "m9-sess-enter-review",
    );
    expect(sessInReview.status).toBe("REVIEW");

    await expect(
      transitionAuditSession(
        prisma,
        auditor1Ctx,
        sessionId,
        {
          targetStatus: "COMPLETED",
          version: sessInReview.version,
          closureSummary: "Mencoba menutup sesi padahal masih ada temuan DRAFT",
        },
        "m9-sess-complete-blocked",
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "SESSION_CLOSURE_BLOCKED" });

    // Edit DRAFT finding allowed
    const f1Edited = await updateAuditFinding(
      prisma,
      auditor1Ctx,
      finding1Id,
      {
        version: 1,
        severity: "CRITICAL",
      },
      "m9-f1-edit",
    );
    expect(f1Edited.version).toBe(2);
    expect(f1Edited.severity).toBe("CRITICAL");

    // Review/Publish DRAFT -> OPEN
    const f1Open = await reviewAuditFinding(
      prisma,
      auditor1Ctx,
      finding1Id,
      {
        decision: "APPROVE_PUBLISH",
        version: 2,
        reviewNotes: "Temuan diverifikasi dan siap ditindaklanjuti unit operasional",
      },
      "m9-f1-open",
    );
    expect(f1Open.status).toBe("OPEN");
    expect(f1Open.version).toBe(3);

    // Post-OPEN core field edit must be locked (BR-M9-FND-03)
    await expect(
      updateAuditFinding(
        prisma,
        auditor1Ctx,
        finding1Id,
        {
          version: f1Open.version,
          title: "Coba ubah judul setelah OPEN",
        },
        "m9-f1-lock",
      ),
    ).rejects.toMatchObject({ statusCode: 422 });

    // Assign finding owner: MUST block assigning INTERNAL_AUDITOR (SoD)
    await expect(
      assignAuditFindingOwner(
        prisma,
        govMgrCtx,
        finding1Id,
        {
          ownerId: auditor2Ctx.userId,
          version: f1Open.version,
        },
        "m9-f1-assign-auditor-blocked",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Assign finding owner to LAB_HEAD (valid operational owner)
    const f1Assigned = await assignAuditFindingOwner(
      prisma,
      govMgrCtx,
      finding1Id,
      {
        ownerId: labHead1Ctx.userId,
        version: f1Open.version,
        assignmentNotes: "Ditugaskan kepada Kepala Lab 01 untuk tindak lanjut CAPA",
      },
      "m9-f1-assign-ok",
    );
    expect(f1Assigned.status).toBe("ASSIGNED");
    expect(f1Assigned.ownerId).toBe(labHead1Ctx.userId);

    // Create Finding 2 for DEC-M9-05 opt-in closure test
    const f2 = await createAuditFinding(
      prisma,
      auditor1Ctx,
      {
        auditSessionId: sessionId,
        title: "Pencatatan perubahan konfigurasi firewall belum konsisten",
        description: "Beberapa perubahan aturan firewall tidak mencantumkan nomor tiket perubahan",
        criteriaReference: "COBIT 2019 BAI06 & SOP Perubahan Jaringan",
        classification: "OBSERVATION",
        severity: "MEDIUM",
        rootCause: "Form perubahan darurat belum terintegrasi dengan checklist teknisi",
        impact: "Sulit melacak histori perubahan firewall saat audit insiden",
        recommendation: "Wajibkan tautan nomor RFC M5 pada setiap perubahan konfigurasi firewall",
        dueDate: "2026-12-29",
      },
      "m9-f2-create",
    );
    finding2Id = f2.id;
    await reviewAuditFinding(
      prisma,
      auditor1Ctx,
      finding2Id,
      { decision: "APPROVE_PUBLISH", version: 1 },
      "m9-f2-open",
    );
    await assignAuditFindingOwner(
      prisma,
      govMgrCtx,
      finding2Id,
      { ownerId: labHead1Ctx.userId, version: 2 },
      "m9-f2-assign",
    );

    // Verify M7 finalized assessment remained completely untouched (read-only)
    const m7After = await prisma.assessmentRecord.findUniqueOrThrow({
      where: { id: m7AssessmentId },
    });
    expect(m7After.status).toBe("FINALIZED");
    expect(m7After.isOfficialIsacaAssessment).toBe(false);
  });

  it("M9-INT-04: proposes/executes CAPA, enforces BR-RULE-25 evidence gate, uploads real F0 evidence (BR-RULE-24), and submits", async () => {
    // Auditor CANNOT propose corrective action (SOD-03)
    await expect(
      proposeCorrectiveAction(
        prisma,
        auditor1Ctx,
        finding1Id,
        {
          actionDescription: "Auditor mencoba membuat rencana perbaikan operasional",
          rootCauseReference: "Jadwal uji restore",
          actionPlan: "Langkah 1 sampai 3",
          ownerId: tech1Ctx.userId,
          dueDate: "2026-12-26",
        },
        "m9-ca-aud-blocked",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Lab Head proposes CAPA 1 assigned to Technician 1
    const ca1 = await proposeCorrectiveAction(
      prisma,
      labHead1Ctx,
      finding1Id,
      {
        actionDescription: "Menyusun SOP dan menjalankan uji restore backup bulanan perdana",
        rootCauseReference: "Ketiadaan jadwal dan prosedur uji restore bulanan",
        actionPlan: "1. Susun SOP uji restore. 2. Eksekusi uji restore. 3. Unggah berita acara PDF.",
        ownerId: tech1Ctx.userId,
        plannedStartDate: "2026-12-03",
        dueDate: "2026-12-25",
      },
      "m9-ca1-propose",
    );
    action1Id = ca1.id;
    expect(ca1.status).toBe("PROPOSED");

    // Governance Manager approves CAPA 1
    const ca1Approved = await updateCorrectiveAction(
      prisma,
      govMgrCtx,
      action1Id,
      { version: 1, action: "APPROVE" },
      "m9-ca1-approve",
    );
    expect(ca1Approved.status).toBe("APPROVED");

    // Technician 1 starts CAPA 1
    const ca1Started = await updateCorrectiveAction(
      prisma,
      tech1Ctx,
      action1Id,
      { version: ca1Approved.version, action: "START", progressPct: 30 },
      "m9-ca1-start",
    );
    expect(ca1Started.status).toBe("IN_PROGRESS");

    // Technician 1 attempts self-closure via PATCH status -> 403 SOD_VIOLATION + ACTION_SOD_BLOCKED
    await expect(
      updateCorrectiveAction(
        prisma,
        tech1Ctx,
        action1Id,
        { version: ca1Started.version, status: "VERIFIED_EFFECTIVE" },
        "m9-ca1-self-close-patch",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Submit without completion evidence MUST fail (BR-RULE-25)
    await expect(
      submitCorrectiveActionForVerification(
        prisma,
        tech1Ctx,
        action1Id,
        {
          version: ca1Started.version,
          completionNotes: "Mencoba mengajukan verifikasi tanpa mengunggah bukti penyelesaian",
        },
        "m9-ca1-submit-no-ev",
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "COMPLETION_EVIDENCE_REQUIRED" });

    // Upload real F0 private evidence (BR-RULE-24)
    const ev = await uploadEvidence(
      prisma,
      tech1Ctx,
      {
        title: "Berita Acara Uji Restore Backup Lab 01 Desember 2026",
        evidenceType: "COMPLETION_PROOF",
        entityType: "corrective_action",
        entityId: action1Id,
        orgUnitId: unit1Id,
        dataClassification: "REAL",
        fileName: "uji-restore-des-2026.pdf",
        mimeType: "application/pdf",
        buffer: MINIMAL_PDF_BUFFER,
        correlationId: "m9-ca1-ev-upload",
      },
      testStorage,
    );
    realEvidenceId = ev.record.id;
    expect(ev.version.sha256Checksum).toMatch(/^[a-f0-9]{64}$/);

    // Also upload SYNTHETIC_DEMO evidence to verify dataClassification isolation
    const synEv = await uploadEvidence(
      prisma,
      tech1Ctx,
      {
        title: "Bukti Simulasi Synthetic Demo",
        evidenceType: "COMPLETION_PROOF",
        entityType: "corrective_action",
        entityId: action1Id,
        orgUnitId: unit1Id,
        dataClassification: "SYNTHETIC_DEMO",
        fileName: "synthetic-demo.pdf",
        mimeType: "application/pdf",
        buffer: MINIMAL_PDF_BUFFER,
        correlationId: "m9-syn-ev",
      },
      testStorage,
    );
    syntheticEvidenceId = synEv.record.id;

    // Cross-classification evidence must fail with 422
    await expect(
      submitCorrectiveActionForVerification(
        prisma,
        tech1Ctx,
        action1Id,
        {
          version: ca1Started.version,
          completionNotes: "Mencoba tautkan bukti SYNTHETIC_DEMO ke CAPA REAL",
          completionEvidenceId: syntheticEvidenceId,
        },
        "m9-ca1-submit-syn-blocked",
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "DATA_CLASSIFICATION_MISMATCH" });

    // Valid submit with real F0 evidence
    const ca1Submitted = await submitCorrectiveActionForVerification(
      prisma,
      tech1Ctx,
      action1Id,
      {
        version: ca1Started.version,
        completionNotes: "SOP uji restore telah disahkan dan uji restore perdana berhasil 100%",
        completionEvidenceId: realEvidenceId,
        actualCompletionDate: "2026-12-03",
      },
      "m9-ca1-submit-ok",
    );
    expect(ca1Submitted.status).toBe("SUBMITTED_FOR_VERIFICATION");
    expect(ca1Submitted.submittedById).toBe(tech1Ctx.userId);
    expect(ca1Submitted.completionEvidenceId).toBe(realEvidenceId);

    // Finding 1 auto-moves to PENDING_VERIFICATION
    const f1State = await getAuditFindingDetail(prisma, auditor1Ctx, finding1Id);
    expect(f1State.status).toBe("PENDING_VERIFICATION");

    // Assign independent verifier (auditor2) and verify notification inbox reuse (M8 notifications)
    const ca1AssignedVer = await assignCorrectiveActionVerifier(
      prisma,
      auditor1Ctx,
      action1Id,
      {
        verifierId: auditor2Ctx.userId,
        version: ca1Submitted.version,
      },
      "m9-ca1-assign-ver",
    );
    expect(ca1AssignedVer.assignedVerifierId).toBe(auditor2Ctx.userId);

    const aud2Notifs = await listUserNotifications(prisma, auditor2Ctx, { unreadOnly: true });
    expect(aud2Notifs.length).toBeGreaterThanOrEqual(1);
  });

  it("M9-INT-05: verifies PARTIALLY_EFFECTIVE -> REVISION_REQUIRED, INEFFECTIVE -> REOPENED, EFFECTIVE + DEC-M9-05 explicit & opt-in closure, and finding REOPEN", async () => {
    const caDetail1 = await getCorrectiveActionDetail(prisma, auditor2Ctx, action1Id);

    // 1) PARTIALLY_EFFECTIVE -> REVISION_REQUIRED (requires rejectionReason)
    const v1 = await verifyCorrectiveAction(
      prisma,
      auditor2Ctx,
      action1Id,
      {
        version: caDetail1.version,
        verificationMethod: "DOCUMENT_REVIEW",
        verificationCriteria: "Kelengkapan tanda tangan Kepala Lab dan hash log restore",
        effectivenessResult: "PARTIALLY_EFFECTIVE",
        verificationNotes: "Berita acara tersedia namun belum mencantumkan waktu pemulihan RTO aktual",
        rejectionReason: "Tambahkan catatan durasi RTO aktual uji restore pada lampiran berita acara",
        followUpRecommendation: "Lampirkan log timestamp mulai dan selesai pemulihan pada berita acara",
      },
      "m9-v1-partial",
    );
    expect(v1.verification.verificationCode).toMatch(/^VER-\d{4}-/);
    expect(v1.action.status).toBe("REVISION_REQUIRED");

    // Technician 1 restarts & re-submits after revision (REVISION_REQUIRED -> IN_PROGRESS -> SUBMITTED_FOR_VERIFICATION)
    const caRevStart = await updateCorrectiveAction(
      prisma,
      tech1Ctx,
      action1Id,
      { version: v1.action.version, action: "START", progressPct: 80 },
      "m9-ca1-rev-start",
    );
    const caResub1 = await submitCorrectiveActionForVerification(
      prisma,
      tech1Ctx,
      action1Id,
      {
        version: caRevStart.version,
        completionNotes: "Lampiran durasi RTO aktual 14 menit telah ditambahkan dan diverifikasi",
        completionEvidenceId: realEvidenceId,
      },
      "m9-ca1-resub1",
    );
    expect(caResub1.status).toBe("SUBMITTED_FOR_VERIFICATION");

    // 2) INEFFECTIVE -> REOPENED
    const v2 = await verifyCorrectiveAction(
      prisma,
      auditor2Ctx,
      action1Id,
      {
        version: caResub1.version,
        verificationMethod: "RETESTING",
        verificationCriteria: "Uji ulang restore di server staging dengan checksum terverifikasi",
        effectivenessResult: "INEFFECTIVE",
        verificationNotes: "Checksum tabel transaksi pada uji ulang masih menunjukkan selisih 1 file",
        rejectionReason: "Perbaiki script pg_dump untuk menyertakan seluruh skema secara konsisten",
        followUpRecommendation: "Gunakan pg_dump --format=custom dengan verifikasi SHA-256 otomatis",
      },
      "m9-v2-ineffective",
    );
    expect(v2.verification.verificationCode).toMatch(/^VER-\d{4}-/);
    expect(v2.action.status).toBe("REOPENED");

    // Technician 1 starts & re-submits again
    const caRestart = await updateCorrectiveAction(
      prisma,
      tech1Ctx,
      action1Id,
      { version: v2.action.version, action: "START", progressPct: 90 },
      "m9-ca1-restart",
    );
    const caResub2 = await submitCorrectiveActionForVerification(
      prisma,
      tech1Ctx,
      action1Id,
      {
        version: caRestart.version,
        completionNotes: "Script pg_dump diperbaiki dan verifikasi ulang checksum cocok 100%",
        completionEvidenceId: realEvidenceId,
      },
      "m9-ca1-resub2",
    );

    // 3) EFFECTIVE WITHOUT opt-in (DEC-M9-05 default = false) -> Finding MUST STAY PENDING_VERIFICATION!
    const v3 = await verifyCorrectiveAction(
      prisma,
      auditor2Ctx,
      action1Id,
      {
        version: caResub2.version,
        verificationMethod: "RETESTING",
        verificationCriteria: "Uji ulang restore dan kecocokan checksum 100%",
        effectivenessResult: "EFFECTIVE",
        verificationNotes: "Seluruh skema berhasil dipulihkan dalam 12 menit dengan checksum identik",
      },
      "m9-v3-effective",
    );
    expect(v3.verification.verificationCode).toMatch(/^VER-\d{4}-/);
    expect(v3.action.status).toBe("VERIFIED_EFFECTIVE");
    expect(v3.findingStatus).toBe("PENDING_VERIFICATION");

    const f1AfterVerify = await getAuditFindingDetail(prisma, auditor1Ctx, finding1Id);
    expect(f1AfterVerify.status).toBe("PENDING_VERIFICATION");

    // Explicit Finding 1 CLOSE by auditor1
    const f1Closed = await transitionAuditFinding(
      prisma,
      auditor1Ctx,
      finding1Id,
      {
        action: "CLOSE",
        version: f1AfterVerify.version,
        reason: "Seluruh tindakan korektif terverifikasi efektif melalui pengujian ulang independen",
      },
      "m9-f1-close",
    );
    expect(f1Closed.status).toBe("CLOSED");
    expect(f1Closed.closedById).toBe(auditor1Ctx.userId);

    // Finding 1 REOPEN with explicit reason -> direct CLOSE from REOPENED blocked (BR-RULE-25)!
    const f1Reopened = await transitionAuditFinding(
      prisma,
      auditor1Ctx,
      finding1Id,
      {
        action: "REOPEN",
        version: f1Closed.version,
        reason: "Perlu verifikasi tambahan untuk backup node replika sekunder",
      },
      "m9-f1-reopen",
    );
    expect(f1Reopened.status).toBe("REOPENED");

    await expect(
      transitionAuditFinding(
        prisma,
        auditor1Ctx,
        finding1Id,
        {
          action: "CLOSE",
          version: f1Reopened.version,
          reason: "Mencoba tutup langsung tanpa CAPA tindak lanjut pasca reopen",
        },
        "m9-f1-reclose-blocked",
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "FINDING_CLOSURE_PRECONDITIONS_UNMET" });

    // Follow-up CAPA on reopened Finding 1 -> verified effective -> explicit CLOSE succeeds!
    const ca1Follow = await proposeCorrectiveAction(
      prisma,
      labHead1Ctx,
      finding1Id,
      {
        actionDescription: "Eksekusi uji restore node replika sekunder Lab 01",
        rootCauseReference: "Node replika sekunder belum tercakup dalam pengujian perdana",
        actionPlan: "Jalankan restore replika sekunder dan unggah log verifikasi",
        ownerId: tech1Ctx.userId,
        dueDate: "2026-12-28",
      },
      "m9-ca1f-propose",
    );
    const ca1fApp = await updateCorrectiveAction(
      prisma,
      govMgrCtx,
      ca1Follow.id,
      { version: 1, action: "APPROVE" },
      "m9-ca1f-app",
    );
    const ca1fStart = await updateCorrectiveAction(
      prisma,
      tech1Ctx,
      ca1Follow.id,
      { version: ca1fApp.version, action: "START", progressPct: 100 },
      "m9-ca1f-start",
    );
    const ca1fSub = await submitCorrectiveActionForVerification(
      prisma,
      tech1Ctx,
      ca1Follow.id,
      {
        version: ca1fStart.version,
        completionNotes: "Uji restore node replika sekunder lulus 100% sesuai target RTO",
        completionEvidenceId: realEvidenceId,
      },
      "m9-ca1f-sub",
    );
    const ca1fVer = await verifyCorrectiveAction(
      prisma,
      auditor2Ctx,
      ca1Follow.id,
      {
        version: ca1fSub.version,
        verificationMethod: "RETESTING",
        verificationCriteria: "Checksum replika sekunder cocok 100%",
        effectivenessResult: "EFFECTIVE",
        verificationNotes: "Verifikasi independen node replika sekunder dinyatakan efektif",
        closeFindingIfAllEffective: true,
      },
      "m9-ca1f-ver",
    );
    expect(ca1fVer.findingStatus).toBe("CLOSED");

    // 4) Finding 2: DEC-M9-05 OPT-IN explicit closure (`closeFindingIfAllEffective: true`)
    const ca2 = await proposeCorrectiveAction(
      prisma,
      labHead1Ctx,
      finding2Id,
      {
        actionDescription: "Integrasi kolom nomor RFC M5 pada SOP perubahan firewall",
        rootCauseReference: "Checklist firewall belum mencantumkan RFC",
        actionPlan: "Perbarui template checklist firewall dan sosialisasikan ke teknisi",
        ownerId: tech2Ctx.userId,
        dueDate: "2026-12-27",
      },
      "m9-ca2-propose",
    );
    action2Id = ca2.id;
    const ca2App = await updateCorrectiveAction(
      prisma,
      govMgrCtx,
      action2Id,
      { version: 1, action: "APPROVE" },
      "m9-ca2-approve",
    );
    const ca2Start = await updateCorrectiveAction(
      prisma,
      tech2Ctx,
      action2Id,
      { version: ca2App.version, action: "START", progressPct: 80 },
      "m9-ca2-start",
    );
    const ca2Sub = await submitCorrectiveActionForVerification(
      prisma,
      tech2Ctx,
      action2Id,
      {
        version: ca2Start.version,
        completionNotes: "Template checklist firewall telah diperbarui dengan kolom wajib RFC M5",
        completionEvidenceId: realEvidenceId,
      },
      "m9-ca2-submit",
    );

    const v2OptIn = await verifyCorrectiveAction(
      prisma,
      auditor1Ctx,
      action2Id,
      {
        version: ca2Sub.version,
        verificationMethod: "SAMPLING",
        verificationCriteria: "Sampling 3 perubahan firewall terakhir memuat referensi RFC",
        effectivenessResult: "EFFECTIVE",
        verificationNotes: "Seluruh sampel perubahan firewall telah mencantumkan nomor RFC M5",
        closeFindingIfAllEffective: true,
      },
      "m9-ca2-verify-optin",
    );
    expect(v2OptIn.action.status).toBe("VERIFIED_EFFECTIVE");
    expect(v2OptIn.findingStatus).toBe("CLOSED");

    const f2After = await getAuditFindingDetail(prisma, auditor1Ctx, finding2Id);
    expect(f2After.status).toBe("CLOSED");
  });

  it("M9-INT-06: verifies 5-class evidence linking (zero fake SHA-256 on non-file classes), duplicate 409, and DB CHECK/hardening constraints", async () => {
    // 1. FILE_EVIDENCE (real SHA-256 snapshot from F0)
    const linkFile = await linkSessionEvidence(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        sourceClass: "FILE_EVIDENCE",
        sourceModule: "F0",
        sourceEntityType: "evidence_record",
        evidenceRecordId: realEvidenceId,
        relationNotes: "Bukti PDF uji restore backup",
      },
      "m9-ev-file",
    );
    expect(linkFile.fileSha256Snapshot).toMatch(/^[a-f0-9]{64}$/);
    expect(linkFile.sourceSnapshotSignature).toBe("v1");

    // Duplicate evidence link -> 409 DUPLICATE_EVIDENCE_LINK
    await expect(
      linkSessionEvidence(
        prisma,
        auditor1Ctx,
        sessionId,
        {
          sourceClass: "FILE_EVIDENCE",
          sourceModule: "F0",
          sourceEntityType: "evidence_record",
          evidenceRecordId: realEvidenceId,
        },
        "m9-ev-dup",
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "DUPLICATE_EVIDENCE_LINK" });

    // Cross-classification evidence link -> 422
    await expect(
      linkSessionEvidence(
        prisma,
        auditor1Ctx,
        sessionId,
        {
          sourceClass: "FILE_EVIDENCE",
          sourceModule: "F0",
          sourceEntityType: "evidence_record",
          evidenceRecordId: syntheticEvidenceId,
        },
        "m9-ev-class-mismatch",
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "DATA_CLASSIFICATION_MISMATCH" });

    // CLOSED finding must block new evidence links (422 FINDING_LOCKED)
    await expect(
      linkFindingEvidence(
        prisma,
        auditor1Ctx,
        finding1Id,
        {
          sourceClass: "OPERATIONAL_RECORD",
          sourceModule: "M3",
          sourceEntityType: "incident",
          sourceEntityId: incidentId,
        },
        "m9-ev-closed-finding-blocked",
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "FINDING_LOCKED" });

    // 2. OPERATIONAL_RECORD (M3 incident — NO fake SHA-256!)
    const linkOps = await linkSessionEvidence(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        sourceClass: "OPERATIONAL_RECORD",
        sourceModule: "M3",
        sourceEntityType: "incident",
        sourceEntityId: incidentId,
        relationNotes: "Insiden kegagalan backup terkait audit",
      },
      "m9-ev-ops",
    );
    expect(linkOps.fileSha256Snapshot).toBeNull();
    expect(linkOps.sourceReferenceCode).toBeTruthy();

    // 3. ASSESSMENT_EVIDENCE (M7 assessment_gap — NO fake SHA-256!)
    const linkAsm = await linkSessionEvidence(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        sourceClass: "ASSESSMENT_EVIDENCE",
        sourceModule: "M7",
        sourceEntityType: "assessment_gap",
        sourceEntityId: m7GapId,
        relationNotes: "Referensi gap asesmen M7 yang dikonversi",
      },
      "m9-ev-m7",
    );
    expect(linkAsm.fileSha256Snapshot).toBeNull();
    expect(linkAsm.sourceReferenceCode).toBe("GAP-2026-9001");

    // 4. KPI_METRIC_SNAPSHOT (M8 kpi_calculation + service_metric — preserves inputSignature, NO fake SHA-256!)
    const linkKpi = await linkSessionEvidence(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        sourceClass: "KPI_METRIC_SNAPSHOT",
        sourceModule: "M8",
        sourceEntityType: "kpi_calculation",
        sourceEntityId: m8KpiCalcId,
        relationNotes: "Snapshot kalkulasi KPI SLA Q4",
      },
      "m9-ev-m8-kpi",
    );
    expect(linkKpi.fileSha256Snapshot).toBeNull();
    expect(linkKpi.sourceSnapshotSignature).toBeTruthy();

    const linkSm = await linkSessionEvidence(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        sourceClass: "KPI_METRIC_SNAPSHOT",
        sourceModule: "M8",
        sourceEntityType: "service_metric",
        sourceEntityId: m8ServiceMetricId,
        relationNotes: "Snapshot metrik layanan Lab 01",
      },
      "m9-ev-m8-sm",
    );
    expect(linkSm.fileSha256Snapshot).toBeNull();
    expect(linkSm.sourceSnapshotSignature).toBeTruthy();

    // 5. EXTERNAL_REFERENCE (citation — NO fake SHA-256!)
    const linkExt = await linkSessionEvidence(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        sourceClass: "EXTERNAL_REFERENCE",
        sourceModule: "EXTERNAL",
        sourceEntityType: "standard_citation",
        sourceReferenceCode: "ISO-27001:2022-A.8.13",
        externalUrlOrCitation: "ISO/IEC 27001:2022 Annex A.8.13 Information Backup",
        relationNotes: "Acuan standar keamanan backup",
      },
      "m9-ev-ext",
    );
    expect(linkExt.fileSha256Snapshot).toBeNull();

    // Negative DB CHECK constraint verification (remaining Phase 1 + Phase 2 hardening CHECKs)
    // A. chk_audit_sessions_planned_dates
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO audit_sessions (
          id, organization_id, org_unit_id, session_code, title, description,
          audit_type, status, framework_version_id, scope_notes, objective,
          criteria_notes, methodology, planned_start_date, planned_end_date,
          lead_auditor_id, created_by, updated_at
        ) VALUES (
          $1::uuid, $2::uuid, $3::uuid, 'AUD-BAD-DATE', 'Bad Date Session', 'Testing date check constraint',
          'INTERNAL_COMPLIANCE_REVIEW', 'DRAFT', $4::uuid, 'scope', 'objective',
          'criteria', 'methodology', '2026-12-20'::date, '2026-12-10'::date,
          $5::uuid, $5::uuid, NOW()
        )`,
        crypto.randomUUID(),
        orgId,
        unit1Id,
        cobitVersionId,
        auditor1Ctx.userId,
      ),
    ).rejects.toThrow(/chk_audit_sessions_planned_dates/);

    // B. chk_audit_session_auditors_revocation_reason (AUD-M9P1-03 Phase 2 hardening)
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO audit_session_auditors (
          id, audit_session_id, auditor_id, team_role, assigned_by, revoked_at, revocation_reason
        ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'OBSERVER', $4::uuid, NOW(), 'ab')`,
        crypto.randomUUID(),
        sessionId,
        auditor1Ctx.userId,
        auditor1Ctx.userId,
      ),
    ).rejects.toThrow(/chk_audit_session_auditors_revocation_reason/);

    // C. chk_audit_evidence_links_source_requirements (AUD-M9P1-03 Phase 2 hardening)
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO audit_evidence_links (
          id, organization_id, org_unit_id, audit_session_id, source_class,
          source_module, source_entity_type, source_entity_id, source_reference_code, captured_by
        ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'OPERATIONAL_RECORD', 'M3', 'incident', NULL, 'INC-NULL', $5::uuid)`,
        crypto.randomUUID(),
        orgId,
        unit1Id,
        sessionId,
        auditor1Ctx.userId,
      ),
    ).rejects.toThrow(/chk_audit_evidence_links_source_requirements/);

    // D. chk_corrective_actions_progress (> 100)
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE corrective_actions SET progress_pct = 150 WHERE id = $1::uuid`,
        action1Id,
      ),
    ).rejects.toThrow(/chk_corrective_actions_progress/);

    // E. chk_audit_findings_closed_at (CLOSED without closed_at/closed_by)
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE audit_findings SET closed_at = NULL WHERE id = $1::uuid`,
        finding1Id,
      ),
    ).rejects.toThrow(/chk_audit_findings_closed_at/);

    // Complete session now that all findings are published & closed: REVIEW -> COMPLETED
    const sCurr = await getAuditSessionDetail(prisma, auditor1Ctx, sessionId);
    const sDone = await transitionAuditSession(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        targetStatus: "COMPLETED",
        version: sCurr.version,
        closureSummary: "Seluruh temuan dan CAPA audit Q4 2026 telah ditindaklanjuti dan diverifikasi efektif",
      },
      "m9-sess-complete",
    );
    expect(sDone.status).toBe("COMPLETED");
    expect(sDone.actualEndDate).not.toBeNull();
  });

  it("M9-INT-07: enforces full Security & SoD Matrix (M9-SEC-01..09), rollback-safe ACTION_SOD_BLOCKED, cross-org DB trigger hardening (AUD-M9P1-01), and intact F0-M9 audit hash chain", async () => {
    // M9-SEC-01: REQUESTER has zero access to M9
    await expect(getAuditOverview(prisma, req1Ctx)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listAuditSessions(prisma, req1Ctx)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listAuditFindings(prisma, req1Ctx)).rejects.toMatchObject({ statusCode: 403 });
    await expect(listCorrectiveActions(prisma, req1Ctx)).rejects.toMatchObject({ statusCode: 403 });

    // M9-SEC-02: SUPER_ADMIN read-only on M9, strictly blocked from governance mutations (SOD-04)
    const adminOverview = await getAuditOverview(prisma, adminCtx);
    expect(adminOverview.summary.totalSessions).toBeGreaterThanOrEqual(1);
    await expect(
      createAuditSession(
        prisma,
        adminCtx,
        {
          orgUnitId: unit1Id,
          frameworkVersionId: cobitVersionId,
          title: "Admin Attempt Session",
          description: "Super Admin tidak boleh membuat sesi audit",
          scopeNotes: "Scope test admin",
          objective: "Objective test admin",
          criteriaNotes: "COBIT",
          methodology: "Inspection",
          plannedStartDate: "2026-12-01",
          plannedEndDate: "2026-12-10",
        },
        "m9-sec-admin-sess",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // M9-SEC-03: TECHNICIAN object-level isolation (tech1 cannot see tech2's CAPA action2Id)
    const tech1List = await listCorrectiveActions(prisma, tech1Ctx);
    expect(tech1List.items.every((a) => a.ownerId === tech1Ctx.userId)).toBe(true);
    await expect(getCorrectiveActionDetail(prisma, tech1Ctx, action2Id)).rejects.toMatchObject({
      statusCode: 403,
    });

    // M9-SEC-04: LAB_HEAD unit-scope isolation (labHead2 in LAB-KOMP-02 cannot see LAB-KOMP-01 session/finding)
    await expect(getAuditSessionDetail(prisma, labHead2Ctx, sessionId)).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(getAuditFindingDetail(prisma, labHead2Ctx, finding1Id)).rejects.toMatchObject({
      statusCode: 403,
    });

    // M9-SEC-05: Cross-organization isolation (org2Auditor cannot see org1 session)
    await expect(getAuditSessionDetail(prisma, org2AuditorCtx, sessionId)).rejects.toMatchObject({
      statusCode: 404,
    });

    // M9-SEC-06: Rollback-safe ACTION_SOD_BLOCKED persisted in audit_logs via real verifyCorrectiveAction!
    const sCurr = await getAuditSessionDetail(prisma, auditor1Ctx, sessionId);
    const sReopen = await transitionAuditSession(
      prisma,
      auditor1Ctx,
      sessionId,
      {
        targetStatus: "REOPENED",
        version: sCurr.version,
        reason: "Pengujian verifikasi lanjutan untuk memastikan penegakan SoD lintas unit",
      },
      "m9-sec-sess-reopen",
    );
    const f3 = await createAuditFinding(
      prisma,
      auditor1Ctx,
      {
        auditSessionId: sReopen.id,
        title: "Verifikasi kontrol akses ruang server praktikum",
        description: "Buku tamu fisik dan log kartu akses perlu disinkronkan setiap minggu",
        criteriaReference: "COBIT 2019 DSS05.05 Physical Access",
        classification: "OBSERVATION",
        severity: "LOW",
        rootCause: "Belum ada rekonsiliasi mingguan antara log kartu akses dan buku tamu",
        impact: "Sulit mengaudit akses fisik insidental ke rak server",
        recommendation: "Lakukan rekonsiliasi log akses fisik setiap hari Jumat",
        dueDate: "2026-12-30",
      },
      "m9-sec-f3",
    );
    await reviewAuditFinding(
      prisma,
      auditor1Ctx,
      f3.id,
      { decision: "APPROVE_PUBLISH", version: 1 },
      "m9-sec-f3-pub",
    );
    await assignAuditFindingOwner(
      prisma,
      govMgrCtx,
      f3.id,
      { ownerId: labHead1Ctx.userId, version: 2 },
      "m9-sec-f3-own",
    );
    const ca3 = await proposeCorrectiveAction(
      prisma,
      labHead1Ctx,
      f3.id,
      {
        actionDescription: "Menjalankan rekonsiliasi mingguan log akses fisik server",
        rootCauseReference: "Rekonsiliasi mingguan belum terjadwal",
        actionPlan: "Susun checklist rekonsiliasi mingguan dan unggah hasil bulan Desember",
        ownerId: tech1Ctx.userId,
        dueDate: "2026-12-29",
      },
      "m9-sec-ca3",
    );
    const ca3App = await updateCorrectiveAction(
      prisma,
      govMgrCtx,
      ca3.id,
      { version: 1, action: "APPROVE" },
      "m9-sec-ca3-app",
    );
    const ca3Start = await updateCorrectiveAction(
      prisma,
      tech1Ctx,
      ca3.id,
      { version: ca3App.version, action: "START", progressPct: 70 },
      "m9-sec-ca3-start",
    );
    const ca3Sub = await submitCorrectiveActionForVerification(
      prisma,
      tech1Ctx,
      ca3.id,
      {
        version: ca3Start.version,
        completionNotes: "Checklist rekonsiliasi mingguan telah dijalankan dan dilampirkan",
        completionEvidenceId: realEvidenceId,
      },
      "m9-sec-ca3-sub",
    );

    const sodLogsBefore = await prisma.auditLog.count({
      where: { action: "ACTION_SOD_BLOCKED" },
    });

    // Attempt 1: Conflicted auditor (holds INTERNAL_AUDITOR unit1 + TECHNICIAN unit2) -> BLOCKED & AUDITED!
    await expect(
      verifyCorrectiveAction(
        prisma,
        conflictedAuditorCtx,
        ca3.id,
        {
          version: ca3Sub.version,
          verificationMethod: "INSPECTION",
          verificationCriteria: "Pemeriksaan checklist rekonsiliasi",
          effectivenessResult: "EFFECTIVE",
          verificationNotes: "Mencoba verifikasi dengan akun auditor yang memiliki peran operasional",
        },
        "m9-sec-conflict-verify",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Attempt 2: SUPER_ADMIN attempts verify -> BLOCKED (SOD-04) & AUDITED!
    await expect(
      verifyCorrectiveAction(
        prisma,
        adminCtx,
        ca3.id,
        {
          version: ca3Sub.version,
          verificationMethod: "INSPECTION",
          verificationCriteria: "Pemeriksaan checklist rekonsiliasi",
          effectivenessResult: "EFFECTIVE",
          verificationNotes: "Super Admin mencoba memverifikasi CAPA secara langsung",
        },
        "m9-sec-admin-verify",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // Attempt 3: TECHNICIAN owner attempts self-verify -> BLOCKED & AUDITED!
    await expect(
      verifyCorrectiveAction(
        prisma,
        tech1Ctx,
        ca3.id,
        {
          version: ca3Sub.version,
          verificationMethod: "INSPECTION",
          verificationCriteria: "Pemeriksaan checklist rekonsiliasi",
          effectivenessResult: "EFFECTIVE",
          verificationNotes: "Teknisi pemilik mencoba memverifikasi tindakannya sendiri",
        },
        "m9-sec-tech-self-verify",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const sodLogsAfter = await prisma.auditLog.count({
      where: { action: "ACTION_SOD_BLOCKED" },
    });
    // +2 from conflictedAuditorCtx (Layer 2 SoD) & adminCtx (SOD-04); tech1Ctx blocked at Layer 1 RBAC (403 FORBIDDEN)
    expect(sodLogsAfter).toBeGreaterThanOrEqual(sodLogsBefore + 2);

    // M9-SEC-07 (AUD-M9P1-01 Phase 2 Hardening DB Trigger):
    // 1) Cross-organization verifier blocked directly at PostgreSQL trigger level!
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO corrective_action_verifications (
          id, verification_code, organization_id, org_unit_id, corrective_action_id,
          verifier_id, verification_method, verification_criteria,
          effectiveness_result, verification_notes, data_classification
        ) VALUES (
          $1::uuid, 'VER-XORG-01', $2::uuid, $3::uuid, $4::uuid,
          $5::uuid, 'INSPECTION', 'Direct DB cross-org bypass attempt',
          'EFFECTIVE', 'Attempting verification from external organization auditor', 'REAL'
        )`,
        crypto.randomUUID(),
        orgId,
        unit1Id,
        ca3.id,
        org2AuditorCtx.userId,
      ),
    ).rejects.toThrow(/TENANT_ISOLATION_VIOLATION/);

    // 2) Verifying an action NOT in SUBMITTED_FOR_VERIFICATION (e.g. action1Id already VERIFIED_EFFECTIVE) blocked at DB trigger!
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO corrective_action_verifications (
          id, verification_code, organization_id, org_unit_id, corrective_action_id,
          verifier_id, verification_method, verification_criteria,
          effectiveness_result, verification_notes, data_classification
        ) VALUES (
          $1::uuid, 'VER-BADST-01', $2::uuid, $3::uuid, $4::uuid,
          $5::uuid, 'INSPECTION', 'Direct DB non-submitted bypass attempt',
          'EFFECTIVE', 'Attempting verification on already verified action', 'REAL'
        )`,
        crypto.randomUUID(),
        orgId,
        unit1Id,
        action1Id,
        auditor2Ctx.userId,
      ),
    ).rejects.toThrow(/ACTION_STATUS_ERROR/);

    // M9-SEC-08: Strict calendar date validation on GET overview (2026-02-31 -> 422)
    await expect(
      getAuditOverview(prisma, auditor1Ctx, { periodStart: "2026-02-31" }),
    ).rejects.toMatchObject({ statusCode: 422 });

    // M9-SEC-09: Live overview metrics & unbroken global F0-M9 cryptographic audit hash chain!
    const overview = await getAuditOverview(prisma, auditor1Ctx);
    expect(overview.summary.totalSessions).toBe(1);
    expect(overview.summary.totalFindings).toBe(3);
    expect(overview.summary.openFindings).toBe(1);
    expect(overview.summary.pendingVerificationActions).toBe(1);
    expect(overview.summary.effectiveVerifications).toBe(3);

    const chainCheck = await verifyPersistedAuditChain(prisma);
    expect(chainCheck.valid).toBe(true);
    expect(chainCheck.checkedCount).toBeGreaterThan(40);
  });
});
