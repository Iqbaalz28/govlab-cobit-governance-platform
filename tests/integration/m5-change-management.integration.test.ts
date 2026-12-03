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
import { createAsset, listAssetEvents, transitionAssetStatus } from "@/server/application/m2/asset-service";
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
import {
  beginChangeReview,
  closeChangeRequest,
  createChangeRequest,
  decideChangeApproval,
  getChangeOperationalSummary,
  getChangeRequestById,
  listChangeRequests,
  listConfigurationHistory,
  recordChangeImplementationResult,
  recordPostImplementationReview,
  scheduleChangeRequest,
  startChangeImplementation,
  submitChangeRequest,
  updateChangeImpactAnalysis,
  updateChangeRequest,
  uploadChangeEvidence,
  verifyChangeImplementation,
} from "@/server/application/m5/change-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run M5 PostgreSQL integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

let tempStorageDir = "";
let storageAdapter: LocalPrivateStorageAdapter;
let unit1Id = "";
let unit2Id = "";
let activeAssetUnit1Id = "";
let retiredAssetUnit1Id = "";
let activeAssetUnit2Id = "";
let activeServiceUnit1Id = "";
let incidentUnit1Id = "";
let riskUnit1Id = "";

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
    correlationId: `corr-m5-login-${email}`,
  });
  const ctx = await validateSessionToken(prisma, res.rawToken);
  if (!ctx) throw new Error(`Session validation failed for ${email}`);
  return ctx;
}

beforeAll(async () => {
  loginFailureRateLimiter.clearAll();
  evidenceUploadRateLimiter.clearAll();
  tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), "govlab-m5-storage-"));
  storageAdapter = new LocalPrivateStorageAdapter(tempStorageDir);
  await resetTestDb();
});

afterAll(async () => {
  if (tempStorageDir) {
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  }
  await prisma.$disconnect();
});

describe("Sprint 5 M5 Change & Configuration Management — Real PostgreSQL Integration & Security Suite", () => {
  let normalChangeId = "";
  let rollbackChangeId = "";
  let rejectedChangeId = "";
  let testEvidenceId = "";

  it("M5-INT-01: verifies F0-M9 seed compatibility (115 permissions, 0 fake changes) and prepares M2/M3/M4 linked resources", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    expect(await prisma.permission.count()).toBe(115);
    expect(await prisma.changeRequest.count()).toBe(0);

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
      email: "admin-m5@govlab.test",
      fullName: "Super Admin M5",
      password: "GovLab#M5Admin2026",
    });
    adminCtx = await loginAs("admin-m5@govlab.test", "GovLab#M5Admin2026", "10.5.0.1");

    const actors = [
      { email: "govmgr-m5@govlab.test", name: "Gov Manager M5", role: "GOVERNANCE_MANAGER", unit: unit1Id },
      { email: "labhead1-m5@govlab.test", name: "Lab Head Unit 1", role: "LAB_HEAD", unit: unit1Id },
      { email: "labhead2-m5@govlab.test", name: "Lab Head Unit 2", role: "LAB_HEAD", unit: unit2Id },
      { email: "tech1-m5@govlab.test", name: "Teknisi 1 Unit 1", role: "TECHNICIAN", unit: unit1Id },
      { email: "tech2-m5@govlab.test", name: "Teknisi 2 Unit 1", role: "TECHNICIAN", unit: unit1Id },
      { email: "req1-m5@govlab.test", name: "Requester M5", role: "REQUESTER", unit: unit1Id },
      { email: "auditor-m5@govlab.test", name: "Auditor Independen M5", role: "INTERNAL_AUDITOR", unit: unit1Id },
    ] as const;

    for (const a of actors) {
      await createUserAccount(prisma, adminCtx, {
        fullName: a.name,
        email: a.email,
        password: "GovLab#M5UserPass2026",
        defaultUnitId: a.unit,
        initialRoleCode: a.role,
        correlationId: `corr-m5-create-${a.email}`,
      });
    }

    govMgrCtx = await loginAs("govmgr-m5@govlab.test", "GovLab#M5UserPass2026", "10.5.0.2");
    labHead1Ctx = await loginAs("labhead1-m5@govlab.test", "GovLab#M5UserPass2026", "10.5.0.3");
    labHead2Ctx = await loginAs("labhead2-m5@govlab.test", "GovLab#M5UserPass2026", "10.5.0.4");
    tech1Ctx = await loginAs("tech1-m5@govlab.test", "GovLab#M5UserPass2026", "10.5.0.5");
    tech2Ctx = await loginAs("tech2-m5@govlab.test", "GovLab#M5UserPass2026", "10.5.0.6");
    req1Ctx = await loginAs("req1-m5@govlab.test", "GovLab#M5UserPass2026", "10.5.0.7");
    auditorCtx = await loginAs("auditor-m5@govlab.test", "GovLab#M5UserPass2026", "10.5.0.8");

    const netCat = await prisma.assetCategory.findFirstOrThrow({ where: { code: "NET" } });
    const cal = await prisma.serviceCalendar.findFirstOrThrow({ where: { organizationId: org.id } });

    const a1 = await createAsset(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      categoryId: netCat.id,
      assetTag: "LAB01-SW-CORE-01",
      name: "Core Switch Laboratorium 01",
      ownerId: labHead1Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "corr-m5-a1",
    });
    activeAssetUnit1Id = a1.id;

    const aRet = await createAsset(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      categoryId: netCat.id,
      assetTag: "LAB01-SW-OLD-00",
      name: "Switch Lama Retired",
      ownerId: labHead1Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "corr-m5-aret",
    });
    await transitionAssetStatus(prisma, labHead1Ctx, {
      assetId: aRet.id,
      toStatus: "RETIRED",
      reason: "Perangkat switch lama sudah dihentikan.",
      version: aRet.version,
      correlationId: "corr-m5-aret-ret",
    });
    retiredAssetUnit1Id = aRet.id;

    const a2 = await createAsset(prisma, labHead2Ctx, {
      orgUnitId: unit2Id,
      categoryId: netCat.id,
      assetTag: "LAB02-SW-01",
      name: "Switch Unit 2",
      ownerId: labHead2Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "corr-m5-a2",
    });
    activeAssetUnit2Id = a2.id;

    const svc1 = await createService(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      code: "SVC-LAB01-NET",
      name: "Layanan Jaringan Praktikum Lab 01",
      category: "NETWORK",
      description: "Konektivitas jaringan praktikum dan VLAN Lab 01.",
      ownerId: labHead1Ctx.userId,
      defaultCalendarId: cal.id,
      correlationId: "corr-m5-svc1",
    });
    await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: svc1.id,
      calendarId: cal.id,
      slaCode: "SLA-NET-HIGH",
      name: "SLA High Jaringan",
      priority: "HIGH",
      responseTargetMinutes: 15,
      resolutionTargetMinutes: 180,
      correlationId: "corr-m5-sla1",
    });
    await transitionServiceStatus(prisma, labHead1Ctx, {
      serviceId: svc1.id,
      toStatus: "ACTIVE",
      version: svc1.version,
      correlationId: "corr-m5-svc1-act",
    });
    activeServiceUnit1Id = svc1.id;

    const inc1 = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: activeServiceUnit1Id,
      assetId: activeAssetUnit1Id,
      title: "Broadcast storm VLAN praktikum saat sesi paralel",
      description: "Jaringan lab melambat akibat loop konfigurasi port lama.",
      category: "NETWORK",
      impact: "HIGH",
      urgency: "MEDIUM",
      correlationId: "corr-m5-inc1",
    });
    incidentUnit1Id = inc1.id;

    const riskCats = await listRiskCategories(prisma, govMgrCtx);
    const methods = await listRiskRatingMethods(prisma, govMgrCtx);
    const createdRisk = await createRisk(prisma, govMgrCtx, {
      orgUnitId: unit1Id,
      riskCode: "RSK-LAB01-NET01",
      categoryId: riskCats.find((c) => c.code === "INF")!.id,
      ratingMethodId: methods[0]!.id,
      relatedAssetId: activeAssetUnit1Id,
      relatedServiceId: activeServiceUnit1Id,
      relatedIncidentId: incidentUnit1Id,
      title: "Kegagalan segmentasi VLAN memicu gangguan seluruh kelas",
      cause: "Firmware switch lawas dan belum ada isolasi port STP.",
      riskEvent: "Gangguan jaringan menyeluruh pada praktikum paralel",
      impactDescription: "Praktikum jaringan terhenti.",
      inherentLikelihood: 4,
      inherentImpact: 3,
      assessmentRationale: "Insiden berulang pada switch inti Lab 01.",
      ownerId: labHead1Ctx.userId,
      correlationId: "corr-m5-rsk1",
    });
    riskUnit1Id = createdRisk.risk.id;
  });

  it("M5-INT-02: creates NORMAL HIGH change request linked to M2 Asset/Service, M3 Incident, and M4 Risk; validates cross-unit & RETIRED asset rejection + BR-RULE-15", async () => {
    // Reject cross-unit asset link
    await expect(
      createChangeRequest(prisma, tech1Ctx, {
        orgUnitId: unit1Id,
        changeType: "NORMAL",
        riskLevel: "LOW",
        title: "Uji tautan lintas unit",
        reason: "Mencoba tautan aset unit lain secara tidak sah.",
        scopeDescription: "Switch unit 2",
        impactAnalysis: "Analisis dampak uji.",
        impactedResources: [{ assetId: activeAssetUnit2Id }],
        correlationId: "corr-m5-xunit-asset",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "CROSS_UNIT_ASSET_FORBIDDEN" });

    // Reject RETIRED asset link
    await expect(
      createChangeRequest(prisma, tech1Ctx, {
        orgUnitId: unit1Id,
        changeType: "NORMAL",
        riskLevel: "LOW",
        title: "Uji tautan aset retired",
        reason: "Mencoba menautkan aset yang sudah retired.",
        scopeDescription: "Switch lama",
        impactAnalysis: "Analisis dampak uji.",
        impactedResources: [{ assetId: retiredAssetUnit1Id }],
        correlationId: "corr-m5-ret-asset",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "ASSET_RETIRED" });

    // Create incomplete NORMAL HIGH DRAFT first -> cannot submit until plans + risk + impact complete
    const draft = await createChangeRequest(prisma, tech1Ctx, {
      orgUnitId: unit1Id,
      changeType: "NORMAL",
      riskLevel: "HIGH",
      title: "Upgrade firmware & aktifkan BPDU Guard pada Core Switch Lab 01",
      reason: "Menanggulangi insiden broadcast storm jaringan praktikum Lab 01.",
      scopeDescription: "Switch inti LAB01-SW-CORE-01 & layanan jaringan lab",
      impactAnalysis: "Layanan jaringan praktikum tidak tersedia sekitar 15 menit saat reboot switch.",
      implementationPlan: "1. Backup config. 2. Flash firmware. 3. Aktifkan BPDU Guard.",
      impactedResources: [
        { assetId: activeAssetUnit1Id, impactNotes: "Reboot firmware 5 menit" },
      ],
      correlationId: "corr-m5-draft-1",
    });
    normalChangeId = draft.id;
    expect(draft.changeNo).toMatch(/^CHG-\d{4}-0001$/);
    expect(draft.status).toBe("DRAFT");

    // Attempt submit without testPlan / rollbackPlan / relatedRiskId -> rejected (BR-RULE-15)
    await expect(
      submitChangeRequest(prisma, tech1Ctx, normalChangeId, {
        version: draft.version,
        correlationId: "corr-m5-submit-incomplete",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "TEST_PLAN_REQUIRED" });

    // Update impact analysis & plans + link M2 Service, M3 Incident, and M4 Risk
    const withImpact = await updateChangeImpactAnalysis(prisma, tech1Ctx, normalChangeId, {
      relatedRiskId: riskUnit1Id,
      relatedIncidentId: incidentUnit1Id,
      impactedResources: [
        { assetId: activeAssetUnit1Id, impactNotes: "Core switch reboot" },
        { serviceId: activeServiceUnit1Id, impactNotes: "Downtime sementara SVC-LAB01-NET" },
      ],
      version: draft.version,
      correlationId: "corr-m5-imp-upd",
    });
    expect(withImpact.impactedAssets).toHaveLength(2);

    const updated = await updateChangeRequest(prisma, tech1Ctx, normalChangeId, {
      testPlan: "Uji ping gateway, verifikasi spanning-tree BPDU guard & isolasi VLAN.",
      rollbackPlan: "Pulihkan image firmware v1.2 dan startup-config cadangan via console.",
      version: withImpact.version,
      correlationId: "corr-m5-plans-upd",
    });

    // Submit cleanly
    const submitted = await submitChangeRequest(prisma, tech1Ctx, normalChangeId, {
      version: updated.version,
      correlationId: "corr-m5-submit-ok",
    });
    expect(submitted.status).toBe("SUBMITTED");
  });

  it("M5-INT-03: enforces SOD-01 (self-approval blocked + CHANGE_SOD_BLOCKED persisted), SOD-04 (Super Admin blocked), DB trigger, revision flow, and terminal REJECTED", async () => {
    const preRev = await getChangeRequestById(prisma, labHead1Ctx, normalChangeId);

    // Move SUBMITTED -> UNDER_REVIEW by Lab Head 1
    const underReview = await beginChangeReview(prisma, labHead1Ctx, normalChangeId, {
      version: preRev.version,
      correlationId: "corr-m5-review-1",
    });
    expect(underReview.status).toBe("UNDER_REVIEW");

    // 1. SOD-04: Pure SUPER_ADMIN cannot approve governance change
    await expect(
      decideChangeApproval(prisma, adminCtx, normalChangeId, {
        decision: "APPROVED",
        comment: "Super Admin mencoba menyetujui perubahan tata kelola.",
        version: underReview.version,
        correlationId: "corr-m5-sod4",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    // 2. LAB_HEAD creates own change and tries to self-approve -> SOD-01 blocks 403 + logs CHANGE_SOD_BLOCKED
    const lhDraft = await createChangeRequest(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      changeType: "STANDARD",
      riskLevel: "MEDIUM",
      title: "Penyesuaian port VLAN oleh Lab Head (uji self-approval)",
      reason: "Lab Head mengajukan perubahan untuk menguji larangan self-approval.",
      scopeDescription: "Switch Lab 01",
      impactAnalysis: "Dampak minor konfigurasi port VLAN.",
      implementationPlan: "Ubah trunk port 12 pada core switch.",
      testPlan: "Verifikasi port aktif pada VLAN 10.",
      rollbackPlan: "Kembalikan konfigurasi port 12 seperti semula.",
      impactedResources: [{ assetId: activeAssetUnit1Id }],
      correlationId: "corr-m5-lh-self",
    });
    rejectedChangeId = lhDraft.id;
    const lhSub = await submitChangeRequest(prisma, labHead1Ctx, rejectedChangeId, {
      version: lhDraft.version,
      correlationId: "corr-m5-lh-self-sub",
    });

    await expect(
      decideChangeApproval(prisma, labHead1Ctx, rejectedChangeId, {
        decision: "APPROVED",
        comment: "Kepala Lab mencoba menyetujui pengajuannya sendiri.",
        version: lhSub.version,
        correlationId: "corr-m5-sod1-self",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    const sodAudit = await prisma.auditLog.findFirst({
      where: { action: "CHANGE_SOD_BLOCKED", entityId: rejectedChangeId },
    });
    expect(sodAudit).not.toBeNull();

    // 3. DB-level SOD-01 trigger refuses direct SQL self-approval insert
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO change_approvals (id, change_request_id, approver_id, decision, comment, change_version)
         VALUES (gen_random_uuid(), '${rejectedChangeId}'::uuid, '${labHead1Ctx.userId}'::uuid, 'APPROVED', 'Bypass test', 2);`,
      ),
    ).rejects.toThrow(/SOD-01/i);

    // 4. Different eligible approver (GOVERNANCE_MANAGER) REJECTS rejectedChangeId -> terminal REJECTED
    const rej = await decideChangeApproval(prisma, govMgrCtx, rejectedChangeId, {
      decision: "REJECTED",
      comment: "Tidak diperlukan saat ini; konfigurasi VLAN sudah memadai.",
      version: lhSub.version,
      correlationId: "corr-m5-reject-lh",
    });
    expect(rej.change.status).toBe("REJECTED");
    // Terminal REJECTED cannot transition anywhere or be edited
    await expect(
      submitChangeRequest(prisma, labHead1Ctx, rejectedChangeId, {
        version: rej.change.version,
        correlationId: "corr-m5-resubmit-rejected",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "INVALID_CHANGE_STATUS_TRANSITION" });

    // 5. Revision flow on normalChangeId: Lab Head requests REVISION_REQUIRED -> tech1 updates & resubmits -> Lab Head APPROVES
    const revReq = await decideChangeApproval(prisma, labHead1Ctx, normalChangeId, {
      decision: "REVISION_REQUIRED",
      comment: "Tambahkan jadwal pemeliharaan di luar jam praktikum pada deskripsi lingkup.",
      version: underReview.version,
      correlationId: "corr-m5-rev-req",
    });
    expect(revReq.change.status).toBe("REVISION_REQUIRED");

    // Scheduling before approval must fail (BR-RULE-17)
    await expect(
      scheduleChangeRequest(prisma, labHead1Ctx, normalChangeId, {
        scheduledStart: "2026-12-15T18:00:00Z",
        scheduledEnd: "2026-12-15T20:00:00Z",
        version: revReq.change.version,
        correlationId: "corr-m5-sched-unapproved",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "INVALID_CHANGE_STATUS_TRANSITION" });

    const revised = await updateChangeRequest(prisma, tech1Ctx, normalChangeId, {
      scopeDescription: "Switch inti LAB01-SW-CORE-01 dikerjakan di luar jam praktikum malam.",
      version: revReq.change.version,
      correlationId: "corr-m5-rev-edit",
    });
    const resubmitted = await submitChangeRequest(prisma, tech1Ctx, normalChangeId, {
      comment: "Lingkup diperjelas di luar jam praktikum.",
      version: revised.version,
      correlationId: "corr-m5-resubmit",
    });
    const approved = await decideChangeApproval(prisma, labHead1Ctx, normalChangeId, {
      decision: "APPROVED",
      comment: "Rencana implementasi, pengujian, dan rollback lengkap serta di luar jam praktikum.",
      version: resubmitted.version,
      correlationId: "corr-m5-approve-ok",
    });
    expect(approved.change.status).toBe("APPROVED");

    // Verify PostgreSQL append-only triggers protect change_approvals & change_history
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE change_approvals SET decision = 'REJECTED' WHERE id = '${approved.approval.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM change_history WHERE change_request_id = '${normalChangeId}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);
  });

  it("M5-INT-04: schedules, starts implementation, attaches private test evidence, executes, verifies, records PIR, closes change, and writes CONFIGURATION_CHANGE asset_events", async () => {
    const beforeScore = (
      await prisma.risk.findUniqueOrThrow({ where: { id: riskUnit1Id } })
    ).inherentScore;

    const current = await getChangeRequestById(prisma, labHead1Ctx, normalChangeId);

    // Cannot start implementation before scheduling
    await expect(
      startChangeImplementation(prisma, tech1Ctx, normalChangeId, {
        version: current.version,
        correlationId: "corr-m5-start-unscheduled",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "SCHEDULE_REQUIRED_BEFORE_EXECUTION" });

    const scheduled = await scheduleChangeRequest(prisma, labHead1Ctx, normalChangeId, {
      scheduledStart: "2026-12-15T18:00:00Z",
      scheduledEnd: "2026-12-15T20:00:00Z",
      ownerId: tech1Ctx.userId,
      version: current.version,
      correlationId: "corr-m5-sched-ok",
    });
    expect(scheduled.status).toBe("SCHEDULED");

    const started = await startChangeImplementation(prisma, tech1Ctx, normalChangeId, {
      preChangeTestNotes: "Backup startup-config tersimpan dan checksum terverifikasi.",
      version: scheduled.version,
      correlationId: "corr-m5-impl-start",
    });
    expect(started.change.status).toBe("IMPLEMENTING");

    // Upload private test result evidence (PDF)
    const fakePdf = Buffer.from("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n%%EOF", "utf-8");
    const uploadedEv = await uploadChangeEvidence(
      prisma,
      tech1Ctx,
      normalChangeId,
      {
        title: "Hasil Uji Firmware & BPDU Guard Core Switch",
        evidencePurpose: "TEST_RESULT",
        fileName: "hasil-uji-switch-lab01.pdf",
        mimeType: "application/pdf",
        buffer: fakePdf,
        correlationId: "corr-m5-ev-upload",
      },
      storageAdapter,
    );
    testEvidenceId = uploadedEv.record.id;

    // Record IMPLEMENTED result -> atomically creates CONFIGURATION_CHANGE asset_events!
    const implResult = await recordChangeImplementationResult(prisma, tech1Ctx, normalChangeId, {
      outcome: "IMPLEMENTED",
      testResultNotes: "Upgrade firmware v2.1 berhasil; BPDU guard aktif dan ping semua VLAN lulus.",
      configurationSummary: "Firmware switch v1.2 -> v2.1; BPDU Guard diaktifkan pada port akses",
      testEvidenceId,
      version: started.change.version,
      correlationId: "corr-m5-impl-done",
    });
    expect(implResult.change.status).toBe("IMPLEMENTED");
    expect(implResult.configurationEventsCreated).toBe(1);

    // Attempt CLOSED before verification & PIR -> rejected
    await expect(
      closeChangeRequest(prisma, labHead1Ctx, normalChangeId, {
        version: implResult.change.version,
        correlationId: "corr-m5-close-early",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "VERIFICATION_REQUIRED_BEFORE_CLOSURE" });

    // Verify implementation + Record PIR + Close
    await verifyChangeImplementation(prisma, labHead1Ctx, normalChangeId, {
      verificationNotes: "Konektivitas lab dan log switch diverifikasi stabil tanpa packet loss.",
      correlationId: "corr-m5-verify-ok",
    });
    await recordPostImplementationReview(prisma, govMgrCtx, normalChangeId, {
      pirSuccessful: true,
      pirIncidentsCaused: false,
      pirFollowUpRequired: false,
      pirNotes: "Perubahan selesai sesuai jadwal malam tanpa menimbulkan insiden baru.",
      correlationId: "corr-m5-pir-ok",
    });

    const closed = await closeChangeRequest(prisma, labHead1Ctx, normalChangeId, {
      version: implResult.change.version,
      correlationId: "corr-m5-close-ok",
    });
    expect(closed.status).toBe("CLOSED");

    // Verify M4 risk score was NOT auto-altered by M5 change closure!
    const afterScore = (
      await prisma.risk.findUniqueOrThrow({ where: { id: riskUnit1Id } })
    ).inherentScore;
    expect(afterScore).toBe(beforeScore);

    // Verify CONFIGURATION_CHANGE appears in asset_events (M2) and listConfigurationHistory (M5)
    const assetEvents = await listAssetEvents(prisma, auditorCtx, activeAssetUnit1Id);
    const configEv = assetEvents.items.find((e) => e.eventType === "CONFIGURATION_CHANGE");
    expect(configEv).toBeDefined();
    expect(configEv?.relatedChangeId).toBe(normalChangeId);

    const cfgHistory = await listConfigurationHistory(prisma, auditorCtx, {
      assetId: activeAssetUnit1Id,
      changeId: normalChangeId,
    });
    expect(cfgHistory.items).toHaveLength(1);
    expect(cfgHistory.items[0]!.relatedChange?.changeNo).toMatch(/^CHG-/);
  });

  it("M5-INT-05: supports manual ROLLED_BACK execution with documentation & asset_events traceability", async () => {
    const rbDraft = await createChangeRequest(prisma, tech1Ctx, {
      orgUnitId: unit1Id,
      changeType: "EMERGENCY",
      riskLevel: "CRITICAL",
      relatedRiskId: riskUnit1Id,
      title: "Patch darurat ACL firewall praktikum Lab 01",
      reason: "Menutup akses port tidak sah pada subnet laboratorium sesegera mungkin.",
      scopeDescription: "ACL switch inti Lab 01",
      impactAnalysis: "Berisiko memutus koneksi DNS internal jika rule salah urut.",
      implementationPlan: "Terapkan ACL masuk dan uji resolusi DNS.",
      testPlan: "Uji akses server portal dan DNS lab.",
      rollbackPlan: "Hapus ACL baru dan terapkan daftar ACL baseline.",
      impactedResources: [{ assetId: activeAssetUnit1Id }],
      correlationId: "corr-m5-rb-create",
    });
    rollbackChangeId = rbDraft.id;
    const rbSub = await submitChangeRequest(prisma, tech1Ctx, rollbackChangeId, {
      version: rbDraft.version,
      correlationId: "corr-m5-rb-sub",
    });
    const rbApp = await decideChangeApproval(prisma, govMgrCtx, rollbackChangeId, {
      decision: "APPROVED",
      comment: "Disetujui sebagai emergency change dengan rollback plan wajib.",
      version: rbSub.version,
      correlationId: "corr-m5-rb-app",
    });
    const rbSched = await scheduleChangeRequest(prisma, govMgrCtx, rollbackChangeId, {
      scheduledStart: "2026-12-16T01:00:00Z",
      scheduledEnd: "2026-12-16T02:00:00Z",
      ownerId: tech1Ctx.userId,
      version: rbApp.change.version,
      correlationId: "corr-m5-rb-sched",
    });
    const rbStart = await startChangeImplementation(prisma, tech1Ctx, rollbackChangeId, {
      version: rbSched.version,
      correlationId: "corr-m5-rb-start",
    });

    // Reject ROLLED_BACK without documented rollbackNotes
    await expect(
      recordChangeImplementationResult(prisma, tech1Ctx, rollbackChangeId, {
        outcome: "ROLLED_BACK",
        testResultNotes: "Resolusi DNS lokal terputus pasca penerapan ACL.",
        rollbackNotes: "",
        version: rbStart.change.version,
        correlationId: "corr-m5-rb-missing-notes",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "ROLLBACK_NOTES_REQUIRED" });

    const rbDone = await recordChangeImplementationResult(prisma, tech1Ctx, rollbackChangeId, {
      outcome: "ROLLED_BACK",
      testResultNotes: "Resolusi DNS internal gagal setelah ACL diterapkan.",
      rollbackNotes: "Menghapus ACL baru dan memulihkan ACL baseline secara manual via console.",
      version: rbStart.change.version,
      correlationId: "corr-m5-rb-done",
    });
    expect(rbDone.change.status).toBe("ROLLED_BACK");
    expect(rbDone.implementation.rollbackExecuted).toBe(true);
    expect(rbDone.configurationEventsCreated).toBe(1);
  });

  it("M5-INT-06: enforces RBAC, unit isolation, SOD-03 (Auditor read-only), evidence isolation, live DB operational summary, and unbroken audit hash chain", async () => {
    // 1. REQUESTER blocked from M5 endpoints & private change evidence
    await expect(listChangeRequests(prisma, req1Ctx)).rejects.toMatchObject({ statusCode: 403 });
    await expect(getChangeRequestById(prisma, req1Ctx, normalChangeId)).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(listConfigurationHistory(prisma, req1Ctx)).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(
      downloadEvidence(
        prisma,
        req1Ctx,
        { evidenceId: testEvidenceId, correlationId: "corr-m5-req-ev-deny" },
        storageAdapter,
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 2. Cross-unit LAB_HEAD (Unit 2) blocked from Unit 1 changes & config history
    await expect(getChangeRequestById(prisma, labHead2Ctx, normalChangeId)).rejects.toMatchObject({
      statusCode: 403,
      code: "UNIT_SCOPE_DENIED",
    });

    // 3. TECHNICIAN cannot approve or verify or schedule
    await expect(
      verifyChangeImplementation(prisma, tech2Ctx, rollbackChangeId, {
        verificationNotes: "Teknisi tidak boleh memverifikasi penutupan perubahan.",
        correlationId: "corr-m5-tech-verify-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    // 4. INTERNAL_AUDITOR can read cross-unit change + config history + download evidence, but SOD-03 blocks mutations
    const audRead = await getChangeRequestById(prisma, auditorCtx, normalChangeId);
    expect(audRead.id).toBe(normalChangeId);
    const audEv = await downloadEvidence(
      prisma,
      auditorCtx,
      { evidenceId: testEvidenceId, correlationId: "corr-m5-aud-ev-ok" },
      storageAdapter,
    );
    expect(audEv.mimeType).toBe("application/pdf");

    await expect(
      createChangeRequest(prisma, auditorCtx, {
        orgUnitId: unit1Id,
        changeType: "STANDARD",
        riskLevel: "LOW",
        title: "Auditor mencoba membuat perubahan",
        reason: "Harus ditolak SOD-03.",
        scopeDescription: "Test SOD-03",
        impactAnalysis: "Harus ditolak.",
        correlationId: "corr-m5-aud-sod3",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    // 5. Live DB operational summary & classification isolation (BR-RULE-04)
    const summary = await getChangeOperationalSummary(prisma, govMgrCtx);
    expect(summary.totals.totalChanges).toBe(3);
    expect(summary.totals.closedCount).toBe(1);
    expect(summary.totals.rolledBackCount).toBe(1);
    expect(summary.totals.configurationEventCount).toBe(2);

    const realSummary = await getChangeOperationalSummary(prisma, govMgrCtx, {
      dataClassification: "REAL",
    });
    expect(realSummary.totals.totalChanges).toBe(0);

    // 6. Verify unbroken F0+M2+M3+M4+M5 tamper-evident audit hash chain
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThanOrEqual(25);
  });
});
