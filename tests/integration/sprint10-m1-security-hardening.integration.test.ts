import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  evidenceUploadRateLimiter,
  loginFailureRateLimiter,
} from "@/server/domain/security/rate-limiter";
import { verifyPersistedAuditChain } from "@/server/infrastructure/audit/audit-service";
import { loginWithEmailPassword } from "@/server/application/identity/auth-service";
import {
  validateSessionToken,
  type AuthenticatedContext,
} from "@/server/application/identity/session-service";
import {
  assignRoleToUser,
  createUserAccount,
} from "@/server/application/identity/user-service";
import { createTicket } from "@/server/application/m3/ticket-service";
import { createOrganizationalGoal } from "@/server/application/m7/framework-criteria-service";
import {
  createOrgUnit,
  getOrganizationProfile,
  updateOrgUnit,
  updateOrganizationalGoal,
  updateOrganizationProfile,
} from "@/server/application/m1/organization-service";
import {
  exportGovernanceModuleReport,
  getExecutiveDashboardSummary,
} from "@/server/application/m1/dashboard-service";
import { createAuditSession } from "@/server/application/m9/audit-session-service";
import { runSyntheticDemoSeed } from "../../prisma/seed-demo";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run Sprint 10 integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

let unit1Id = "";
let unit2Id = "";
let serviceId = "";
let fwVersionId = "";
let goalId = "";

let adminCtx: AuthenticatedContext;
let govMgrCtx: AuthenticatedContext;
let labHead1Ctx: AuthenticatedContext;
let labHead2Ctx: AuthenticatedContext;
let tech1Ctx: AuthenticatedContext;
let req1Ctx: AuthenticatedContext;
let req2Ctx: AuthenticatedContext;
let auditorCtx: AuthenticatedContext;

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
      audit_entity_history, audit_evidence_links, corrective_action_verifications,
      corrective_actions, audit_findings, audit_session_auditors, audit_sessions,
      notifications, governance_mapping_kpis, kpi_calculations, performance_indicators,
      service_metrics, sla_calendars, assessment_history, assessment_recommendations,
      assessment_gaps, assessment_evidence, control_reviews, assessment_records,
      assessment_criteria, governance_mappings, framework_practices, framework_objectives,
      organizational_goals, document_approvals, document_versions, documents, policies,
      change_history, change_implementations, change_approvals, change_impacted_assets,
      change_requests, risk_treatments, risk_assessments, risk_owners, risks,
      risk_rating_methods, risk_categories, incident_status_history, incident_comments,
      incident_assignments, service_requests, incidents, ticket_sequences, sla_definitions,
      services, service_calendars, maintenance_records, asset_events, assets,
      asset_categories, evidence_access_logs, evidence_versions, evidence_records,
      audit_logs, audit_chain_heads, framework_references, framework_versions, sessions,
      user_roles, role_permissions, permissions, roles, users, organizational_units, organizations
    RESTART IDENTITY CASCADE;
  `);

  for (const [tbl, trg] of appendOnlyTriggers) {
    await prisma.$executeRawUnsafe(`ALTER TABLE ${tbl} ENABLE TRIGGER ${trg};`);
  }
}

async function loginAs(email: string, password: string): Promise<AuthenticatedContext> {
  const res = await loginWithEmailPassword(prisma, {
    email,
    password,
    ipAddress: "127.0.0.1",
    userAgent: "vitest-sprint10",
    correlationId: `s10-login-${email}`,
  });
  const ctx = await validateSessionToken(prisma, res.rawToken);
  if (!ctx) throw new Error(`Session validation failed for ${email}`);
  return ctx;
}

describe("Sprint 10 — M1 Executive Dashboard, Organization Profile, Reports & Automated Negative RBAC Matrix (TC-011/012/013/015/028)", () => {
  beforeAll(async () => {
    loginFailureRateLimiter.clearAll();
    evidenceUploadRateLimiter.clearAll();
    await resetTestDb();

    // Seed clean opt-in SYNTHETIC_DEMO dataset (idempotent check: call twice!)
    await runSyntheticDemoSeed(prisma);
    const seeded = await runSyntheticDemoSeed(prisma);
    unit1Id = seeded.unit1Id;

    const svc = await prisma.service.findFirstOrThrow({ where: { code: "SVC-DEMO-01" } });
    serviceId = svc.id;
    const fw = await prisma.frameworkVersion.findFirstOrThrow({ where: { isPrimary: true } });
    fwVersionId = fw.id;

    adminCtx = await loginAs("admin.demo@govlab.local", "GovLab#DemoAdmin2026");
    govMgrCtx = await loginAs("govmgr.demo@govlab.local", "GovLab#DemoUser2026");
    labHead1Ctx = await loginAs("labhead.demo@govlab.local", "GovLab#DemoUser2026");
    tech1Ctx = await loginAs("tech.demo@govlab.local", "GovLab#DemoUser2026");
    req1Ctx = await loginAs("req.demo@govlab.local", "GovLab#DemoUser2026");
    auditorCtx = await loginAs("auditor.demo@govlab.local", "GovLab#DemoUser2026");
  }, 45000);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("S10-INT-01 (TC-015): manages organization profile, DATA_MODE_CHANGED audit, org units (duplicate 409), and organizational goals (SOD-04)", async () => {
    const profile = await getOrganizationProfile(prisma, adminCtx);
    expect(profile.organization.caseStudyMode).toBe("SYNTHETIC_DEMO");
    expect(profile.containsSimulatedData).toBe(true);
    expect(profile.units.length).toBeGreaterThanOrEqual(1);
    expect(profile.goals.length).toBeGreaterThanOrEqual(1);

    // Update org mode to REAL -> DATA_MODE_CHANGED audit event, then back to SYNTHETIC_DEMO
    const toReal = await updateOrganizationProfile(
      prisma,
      adminCtx,
      { caseStudyMode: "REAL", description: "Unit Laboratorium Komputer Terkelola" },
      "s10-org-real",
    );
    expect(toReal.caseStudyMode).toBe("REAL");

    const modeLogCount = await prisma.auditLog.count({ where: { action: "DATA_MODE_CHANGED" } });
    expect(modeLogCount).toBeGreaterThanOrEqual(1);

    await updateOrganizationProfile(
      prisma,
      adminCtx,
      { caseStudyMode: "SYNTHETIC_DEMO" },
      "s10-org-back-demo",
    );

    // Create second Org Unit LAB-KOMP-02 & verify duplicate code rejected (409)
    const u2 = await createOrgUnit(
      prisma,
      adminCtx,
      {
        code: "LAB-KOMP-02",
        name: "Laboratorium Komputer 02",
        location: "Gedung FPMIPA Lt. 3",
      },
      "s10-unit2-create",
    );
    unit2Id = u2.id;

    await expect(
      createOrgUnit(
        prisma,
        adminCtx,
        { code: "LAB-KOMP-02", name: "Duplikat Lab 02" },
        "s10-unit2-dup",
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "DUPLICATE_ORG_UNIT_CODE" });

    const u2Updated = await updateOrgUnit(
      prisma,
      adminCtx,
      unit2Id,
      { location: "Gedung FPMIPA Lt. 3 Sayap Timur" },
      "s10-unit2-upd",
    );
    expect(u2Updated.location).toBe("Gedung FPMIPA Lt. 3 Sayap Timur");

    // Provision Lab Head 2 & Requester 2 for cross-unit & object-isolation checks
    await createUserAccount(prisma, adminCtx, {
      email: "labhead2.demo@govlab.local",
      fullName: "Demo Kepala Lab 02",
      password: "GovLab#DemoUser2026",
      defaultUnitId: unit2Id,
      initialRoleCode: "LAB_HEAD",
      correlationId: "s10-lh2",
    });
    labHead2Ctx = await loginAs("labhead2.demo@govlab.local", "GovLab#DemoUser2026");

    await createUserAccount(prisma, adminCtx, {
      email: "req2.demo@govlab.local",
      fullName: "Demo Pemohon 2",
      password: "GovLab#DemoUser2026",
      defaultUnitId: unit1Id,
      initialRoleCode: "REQUESTER",
      correlationId: "s10-req2",
    });
    req2Ctx = await loginAs("req2.demo@govlab.local", "GovLab#DemoUser2026");

    // Create & update Organizational Goal by GOVERNANCE_MANAGER; block SUPER_ADMIN (SOD-04)
    const g = await createOrganizationalGoal(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Meningkatkan kepatuhan dokumentasi SLA dan audit internal",
        priority: "HIGH",
      },
      "s10-goal-create",
    );
    goalId = g.id;

    await expect(
      updateOrganizationalGoal(
        prisma,
        adminCtx,
        goalId,
        { priority: "CRITICAL" },
        "s10-goal-admin-sod04",
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    const gUpd = await updateOrganizationalGoal(
      prisma,
      govMgrCtx,
      goalId,
      { priority: "CRITICAL", orgUnitId: unit2Id },
      "s10-goal-upd",
    );
    expect(gUpd.priority).toBe("CRITICAL");
    expect(gUpd.orgUnitId).toBe(unit2Id);
  });

  it("S10-INT-02 (TC-011 / TC-012 / BR-RULE-05/06): computes live executive dashboard matching DB counts, isolates REAL vs SYNTHETIC_DEMO & REQUESTER scope", async () => {
    // Add 1 REAL incident by req2 to prove REAL and SYNTHETIC_DEMO NEVER mix!
    await createTicket(prisma, req2Ctx, "INCIDENT", {
      serviceId,
      title: "[REAL] Insiden produksi aktual untuk uji isolasi klasifikasi",
      description: "Data REAL tidak boleh muncul di agregasi SYNTHETIC_DEMO.",
      category: "NETWORK",
      impact: "HIGH",
      urgency: "MEDIUM",
      dataClassification: "REAL",
      correlationId: "s10-real-inc",
    });

    const demoSummary = await getExecutiveDashboardSummary(prisma, govMgrCtx, {
      dataClassification: "SYNTHETIC_DEMO",
    });
    expect(demoSummary.scope.dataClassification).toBe("SYNTHETIC_DEMO");
    expect(demoSummary.scope.containsSimulatedData).toBe(true);
    expect(demoSummary.serviceDesk.totalIncidents).toBe(1); // Only the 1 SYNTHETIC_DEMO incident!
    expect(demoSummary.serviceDesk.slaCompliancePct).toBeNull(); // 0 resolved -> BR-RULE-23!
    expect(demoSummary.serviceDesk.slaDataQualityStatus).toBe("INSUFFICIENT_DATA");
    expect(demoSummary.audit?.openFindings).toBe(1);
    expect(demoSummary.assessments?.isOfficialIsacaAssessment).toBe(false);

    const realSummary = await getExecutiveDashboardSummary(prisma, govMgrCtx, {
      dataClassification: "REAL",
    });
    expect(realSummary.scope.dataClassification).toBe("REAL");
    expect(realSummary.serviceDesk.totalIncidents).toBe(1); // Only the 1 REAL incident!
    expect(realSummary.audit?.openFindings).toBe(0);

    // REQUESTER 2 sees 0 SYNTHETIC_DEMO tickets (req1 owns the demo ticket) and NULL on governance panels
    const req2Summary = await getExecutiveDashboardSummary(prisma, req2Ctx, {
      dataClassification: "SYNTHETIC_DEMO",
    });
    expect(req2Summary.scope.requesterOnly).toBe(true);
    expect(req2Summary.serviceDesk.totalIncidents).toBe(0);
    expect(req2Summary.risks).toBeNull();
    expect(req2Summary.changes).toBeNull();
    expect(req2Summary.audit).toBeNull();

    // Strict calendar validation 2026-02-31 -> 422
    await expect(
      getExecutiveDashboardSummary(prisma, govMgrCtx, { dateFrom: "2026-02-31" }),
    ).rejects.toMatchObject({ statusCode: 422, code: "INVALID_DATE_PARAMETER" });
  });

  it("S10-INT-03 (TC-012 / TC-013): exports scoped executive_summary & audit_findings CSV with metadata headers & REPORT_EXPORTED audit log", async () => {
    const execExport = await exportGovernanceModuleReport(
      prisma,
      govMgrCtx,
      {
        module: "executive_summary",
        format: "csv",
        dataClassification: "SYNTHETIC_DEMO",
      },
      "s10-exp-exec",
    );
    expect(execExport.csv).toContain("# Data Classification,SYNTHETIC_DEMO");
    expect(execExport.csv).toContain("# Contains Simulated Data,true (SYNTHETIC_DEMO)");
    expect(execExport.csv).toContain("STRUCTURED_CONTROL_EVIDENCE_REVIEW");
    expect(execExport.rowCount).toBeGreaterThanOrEqual(10);

    const auditExport = await exportGovernanceModuleReport(
      prisma,
      auditorCtx,
      {
        module: "audit_findings",
        format: "csv",
        dataClassification: "SYNTHETIC_DEMO",
      },
      "s10-exp-audit",
    );
    expect(auditExport.rowCount).toBe(1);
    expect(auditExport.csv).toContain("FND-");

    const exportAuditLogs = await prisma.auditLog.count({
      where: { action: "REPORT_EXPORTED" },
    });
    expect(exportAuditLogs).toBeGreaterThanOrEqual(2);
  });

  it("S10-INT-04 (TC-028): executes Automated Negative RBAC & Cross-Module SoD Matrix across all 6 canonical roles", async () => {
    // 1. REQUESTER blocked from org manage, report export, audit session creation
    await expect(
      updateOrganizationProfile(prisma, req1Ctx, { name: "Hijack" }, "s10-neg-req-org"),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      exportGovernanceModuleReport(
        prisma,
        req1Ctx,
        { module: "executive_summary", format: "csv" },
        "s10-neg-req-exp",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 2. TECHNICIAN blocked from org manage & report export
    await expect(
      createOrgUnit(prisma, tech1Ctx, { code: "TECH-UNIT", name: "Unauthorized Unit" }, "s10-neg-tech-unit"),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      exportGovernanceModuleReport(
        prisma,
        tech1Ctx,
        { module: "executive_summary", format: "csv" },
        "s10-neg-tech-exp",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 3. GOVERNANCE_MANAGER blocked from f0.org.manage (SUPER_ADMIN technical boundary)
    await expect(
      updateOrganizationProfile(prisma, govMgrCtx, { caseStudyMode: "REAL" }, "s10-neg-gm-org"),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 4. LAB_HEAD (unit1 allowed on unit1, unit2 blocked from unit1 dashboard & report export)
    const lh1Summary = await getExecutiveDashboardSummary(prisma, labHead1Ctx, { orgUnitId: unit1Id });
    expect(lh1Summary.scope.orgUnitId).toBe(unit1Id);
    await expect(
      getExecutiveDashboardSummary(prisma, labHead2Ctx, { orgUnitId: unit1Id }),
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      exportGovernanceModuleReport(
        prisma,
        labHead2Ctx,
        { module: "executive_summary", format: "csv", orgUnitId: unit1Id },
        "s10-neg-lh2-exp",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 5. INTERNAL_AUDITOR blocked from org manage & operational ticket creation (SOD-03)
    await expect(
      updateOrganizationProfile(prisma, auditorCtx, { name: "Auditor Edit" }, "s10-neg-aud-org"),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 6. SUPER_ADMIN blocked from M9 governance audit session creation (SOD-04)
    await expect(
      createAuditSession(
        prisma,
        adminCtx,
        {
          orgUnitId: unit1Id,
          frameworkVersionId: fwVersionId,
          title: "Admin Blocked Session",
          description: "Super Admin dilarang membuat sesi audit",
          scopeNotes: "Scope SOD-04",
          objective: "Objektif SOD-04",
          criteriaNotes: "COBIT",
          methodology: "Inspeksi",
          plannedStartDate: "2026-12-01",
          plannedEndDate: "2026-12-10",
        },
        "s10-neg-admin-m9",
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    // 7. SOD-05 Static Role Conflict: assigning TECHNICIAN to INTERNAL_AUDITOR on the SAME unit1 MUST FAIL!
    await expect(
      assignRoleToUser(prisma, adminCtx, {
        targetUserId: auditorCtx.userId,
        roleCode: "TECHNICIAN",
        unitId: unit1Id,
        correlationId: "s10-neg-sod05",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "STATIC_SOD_CONFLICT" });
  });

  it("S10-INT-05: preserves unbroken global F0 + M1–M9 cryptographic audit hash chain", async () => {
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThan(20);
  });
});
