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
import { createUserAccount } from "@/server/application/identity/user-service";
import { createFrameworkReference } from "@/server/application/framework/framework-service";
import {
  createService,
  createServiceCalendar,
  createSlaDefinition,
  transitionServiceStatus,
} from "@/server/application/m2/service-catalog-service";
import {
  assignTicket,
  createTicket,
  transitionTicketStatus,
} from "@/server/application/m3/ticket-service";
import {
  createAssessmentCriterion,
  createGovernanceMapping,
  createOrganizationalGoal,
} from "@/server/application/m7/framework-criteria-service";
import {
  attachAssessmentEvidence,
  createAssessment,
  getAssessmentDetail,
  verifyAssessmentEvidence,
} from "@/server/application/m7/assessment-service";
import {
  calculateKpi,
  computeServiceMetric,
  createKpi,
  createSlaCalendarOverride,
  exportPerformanceReport,
  getPerformanceOverview,
  getSlaMonitoringList,
  linkKpiToGovernanceMapping,
  listKpiCalculations,
  listKpis,
  listServiceMetrics,
  listSlaCalendarOverrides,
  listUserNotifications,
  markNotificationRead,
  updateKpi,
} from "@/server/application/m8/performance-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run M8 PostgreSQL integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

let unit1Id = "";
let unit2Id = "";
let cobit7VersionId = "";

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
    userAgent: "vitest-m8-integration",
    correlationId: "m8-login",
  });
  const ctx = await validateSessionToken(prisma, login.rawToken);
  if (!ctx) throw new Error(`Failed to validate session for ${email}`);
  return ctx;
}

beforeAll(async () => {
  loginFailureRateLimiter.clearAll();
  evidenceUploadRateLimiter.clearAll();
  await resetTestDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Sprint 8 M8 Performance & SLA Monitoring — Real PostgreSQL Integration & Security Suite", () => {
  let service1Id = "";
  let sla1Id = "";
  let altCalendarId = "";
  let incResolvedId = "";
  let incBreachedId = "";
  let srqResolvedId = "";

  let metric1Id = "";
  let kpiSlaId = "";
  let kpiCalc1Id = "";
  let kpiRealCalcId = "";
  let kpiMedianId = "";
  let kpiReopenId = "";
  let mappingId = "";
  let frameworkRefId = "";

  it("M8-INT-01: verifies F0-M8 seed (104 permissions, 0 fake KPIs/metrics) and prepares multi-unit services, SLAs, incidents & service requests", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    expect(await prisma.role.count()).toBe(6);
    expect(await prisma.permission.count()).toBe(104);
    expect(await prisma.performanceIndicator.count()).toBe(0);
    expect(await prisma.serviceMetric.count()).toBe(0);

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

    const c7 = await prisma.frameworkVersion.findFirstOrThrow({
      where: { isPrimary: true },
    });
    cobit7VersionId = c7.id;

    await bootstrapInitialAdmin(prisma, {
      email: "admin.m8@govlab.local",
      fullName: "Super Admin M8",
      password: "GovLab#M8Admin2026",
    });
    adminCtx = await loginAs("admin.m8@govlab.local", "GovLab#M8Admin2026");

    const actors = [
      { email: "govmgr.m8@govlab.local", name: "Gov Manager M8", role: "GOVERNANCE_MANAGER", unit: unit1Id },
      { email: "labhead1.m8@govlab.local", name: "Lab Head 01 M8", role: "LAB_HEAD", unit: unit1Id },
      { email: "labhead2.m8@govlab.local", name: "Lab Head 02 M8", role: "LAB_HEAD", unit: unit2Id },
      { email: "tech1.m8@govlab.local", name: "Teknisi 01 M8", role: "TECHNICIAN", unit: unit1Id },
      { email: "req1.m8@govlab.local", name: "Requester 01 M8", role: "REQUESTER", unit: unit1Id },
      { email: "auditor.m8@govlab.local", name: "Auditor M8", role: "INTERNAL_AUDITOR", unit: unit1Id },
    ] as const;

    for (const a of actors) {
      await createUserAccount(prisma, adminCtx, {
        fullName: a.name,
        email: a.email,
        password: "GovLab#M8UserPass2026",
        defaultUnitId: a.unit,
        initialRoleCode: a.role,
        correlationId: `m8-seed-${a.email}`,
      });
    }

    govMgrCtx = await loginAs("govmgr.m8@govlab.local", "GovLab#M8UserPass2026");
    labHead1Ctx = await loginAs("labhead1.m8@govlab.local", "GovLab#M8UserPass2026");
    labHead2Ctx = await loginAs("labhead2.m8@govlab.local", "GovLab#M8UserPass2026");
    tech1Ctx = await loginAs("tech1.m8@govlab.local", "GovLab#M8UserPass2026");
    req1Ctx = await loginAs("req1.m8@govlab.local", "GovLab#M8UserPass2026");
    auditorCtx = await loginAs("auditor.m8@govlab.local", "GovLab#M8UserPass2026");

    const cal = await prisma.serviceCalendar.findFirstOrThrow();
    const altCal = await createServiceCalendar(prisma, labHead1Ctx, {
      name: "Kalender Ujian Akhir Semester",
      timezone: "Asia/Jakarta",
      workingHours: [
        { dayOfWeek: 1, startTime: "07:00", endTime: "19:00" },
        { dayOfWeek: 2, startTime: "07:00", endTime: "19:00" },
        { dayOfWeek: 3, startTime: "07:00", endTime: "19:00" },
        { dayOfWeek: 4, startTime: "07:00", endTime: "19:00" },
        { dayOfWeek: 5, startTime: "07:00", endTime: "19:00" },
      ],
      holidays: [],
      exceptions: [],
      correlationId: "m8-alt-cal",
    });
    altCalendarId = altCal.id;

    const svc = await createService(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      code: "SVC-M8-001",
      name: "Layanan Jaringan Lab 01",
      category: "Jaringan",
      description: "Layanan jaringan praktikum lab 01 untuk uji M8.",
      ownerId: labHead1Ctx.userId,
      defaultCalendarId: cal.id,
      correlationId: "m8-svc-1",
    });
    service1Id = svc.id;

    const slaHigh = await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: svc.id,
      calendarId: cal.id,
      slaCode: "SLA-M8-HIGH",
      name: "SLA High Jaringan Lab 01",
      description: "Target respons 30 menit dan resolusi 240 menit dengan ambang AT_RISK 80%.",
      priority: "HIGH",
      responseTargetMinutes: 30,
      resolutionTargetMinutes: 240,
      atRiskThresholdPct: 80,
      correlationId: "m8-sla-1",
    });
    sla1Id = slaHigh.id;

    await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: svc.id,
      calendarId: cal.id,
      slaCode: "SLA-M8-MED",
      name: "SLA Medium Jaringan Lab 01",
      priority: "MEDIUM",
      responseTargetMinutes: 60,
      resolutionTargetMinutes: 480,
      correlationId: "m8-sla-2",
    });

    await transitionServiceStatus(prisma, labHead1Ctx, {
      serviceId: svc.id,
      toStatus: "ACTIVE",
      version: svc.version,
      correlationId: "m8-svc-act",
    });

    // Ticket 1: Incident resolved cleanly within SLA after PENDING pause/resume
    const inc1 = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: svc.id,
      title: "Switch lab 01 melambat",
      description: "Koneksi praktikum melambat selama beberapa menit.",
      category: "NETWORK",
      impact: "HIGH",
      urgency: "MEDIUM",
      correlationId: "m8-inc-1",
    });
    incResolvedId = inc1.id;
    await assignTicket(prisma, labHead1Ctx, "INCIDENT", {
      ticketId: inc1.id,
      assignedToId: tech1Ctx.userId,
      version: inc1.version,
      correlationId: "m8-inc-1-asg",
    });
    const inc1Assigned = await prisma.incident.findUniqueOrThrow({ where: { id: inc1.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "INCIDENT", {
      ticketId: inc1.id,
      toStatus: "IN_PROGRESS",
      version: inc1Assigned.version,
      correlationId: "m8-inc-1-ip",
    });
    const inc1Ip = await prisma.incident.findUniqueOrThrow({ where: { id: inc1.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "INCIDENT", {
      ticketId: inc1.id,
      toStatus: "PENDING",
      reason: "Menunggu konfirmasi konfigurasi dari dosen praktikum.",
      version: inc1Ip.version,
      correlationId: "m8-inc-1-pend",
    });
    const inc1Pend = await prisma.incident.findUniqueOrThrow({ where: { id: inc1.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "INCIDENT", {
      ticketId: inc1.id,
      toStatus: "IN_PROGRESS",
      reason: "Konfirmasi diterima, melanjutkan penanganan.",
      version: inc1Pend.version,
      correlationId: "m8-inc-1-res",
    });
    const inc1Resumed = await prisma.incident.findUniqueOrThrow({ where: { id: inc1.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "INCIDENT", {
      ticketId: inc1.id,
      toStatus: "RESOLVED",
      resolutionCategory: "CONFIG_FIX",
      resolutionSummary: "Konfigurasi port switch diperbarui dan koneksi stabil kembali.",
      version: inc1Resumed.version,
      correlationId: "m8-inc-1-done",
    });

    // Ticket 2: Incident reopened & breached (simulate past slaResolutionDue deterministically)
    const inc2 = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: svc.id,
      title: "Access point ruang lab 01 mati total",
      description: "Seluruh perangkat praktikum tidak mendapat sinyal WiFi.",
      category: "NETWORK",
      impact: "HIGH",
      urgency: "MEDIUM",
      correlationId: "m8-inc-2",
    });
    incBreachedId = inc2.id;
    await assignTicket(prisma, labHead1Ctx, "INCIDENT", {
      ticketId: inc2.id,
      assignedToId: tech1Ctx.userId,
      version: inc2.version,
      correlationId: "m8-inc-2-asg",
    });
    const inc2A = await prisma.incident.findUniqueOrThrow({ where: { id: inc2.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "INCIDENT", {
      ticketId: inc2.id,
      toStatus: "IN_PROGRESS",
      version: inc2A.version,
      correlationId: "m8-inc-2-ip",
    });
    const inc2Ip = await prisma.incident.findUniqueOrThrow({ where: { id: inc2.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "INCIDENT", {
      ticketId: inc2.id,
      toStatus: "RESOLVED",
      resolutionCategory: "HARDWARE_RESET",
      resolutionSummary: "Access point di-restart sementara dan diuji kembali.",
      version: inc2Ip.version,
      correlationId: "m8-inc-2-r1",
    });
    const inc2R1 = await prisma.incident.findUniqueOrThrow({ where: { id: inc2.id } });
    await transitionTicketStatus(prisma, req1Ctx, "INCIDENT", {
      ticketId: inc2.id,
      toStatus: "REOPENED",
      reason: "Masalah terulang kembali setelah 10 menit.",
      version: inc2R1.version,
      correlationId: "m8-inc-2-reopen",
    });

    // Ticket 3: Service Request resolved cleanly (distinct from Incident population!)
    const srq = await createTicket(prisma, req1Ctx, "SERVICE_REQUEST", {
      serviceId: svc.id,
      title: "Permintaan akun VLAN praktikum kelas B",
      description: "Mohon siapkan akses VLAN untuk praktikum jaringan komputer.",
      category: "ACCESS",
      impact: "MEDIUM",
      urgency: "MEDIUM",
      correlationId: "m8-srq-1",
    });
    srqResolvedId = srq.id;
    await assignTicket(prisma, labHead1Ctx, "SERVICE_REQUEST", {
      ticketId: srq.id,
      assignedToId: tech1Ctx.userId,
      version: srq.version,
      correlationId: "m8-srq-1-asg",
    });
    const srqA = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: srq.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "SERVICE_REQUEST", {
      ticketId: srq.id,
      toStatus: "IN_PROGRESS",
      version: srqA.version,
      correlationId: "m8-srq-1-ip",
    });
    const srqIp = await prisma.serviceRequest.findUniqueOrThrow({ where: { id: srq.id } });
    await transitionTicketStatus(prisma, tech1Ctx, "SERVICE_REQUEST", {
      ticketId: srq.id,
      toStatus: "RESOLVED",
      resolutionCategory: "FULFILLED",
      resolutionSummary: "Akun VLAN praktikum kelas B telah dibuat dan diverifikasi aktif.",
      version: srqIp.version,
      correlationId: "m8-srq-1-done",
    });
  });

  it("M8-INT-02: manages SLA calendar overrides (sla_calendars) and evaluates deterministic SLA monitoring with breach & reopen detection", async () => {
    const ov = await createSlaCalendarOverride(
      prisma,
      labHead1Ctx,
      {
        slaDefinitionId: sla1Id,
        serviceCalendarId: altCalendarId,
        effectiveFrom: "2026-12-20",
        effectiveUntil: "2026-12-31",
        reason: "Jadwal operasional diperpanjang selama masa UAS praktikum.",
      },
      "m8-ov-1",
    );
    expect(ov.slaDefinition.slaCode).toBe("SLA-M8-HIGH");

    // Duplicate effectiveFrom rejected (409)
    await expect(
      createSlaCalendarOverride(
        prisma,
        labHead1Ctx,
        {
          slaDefinitionId: sla1Id,
          serviceCalendarId: altCalendarId,
          effectiveFrom: "2026-12-20",
          reason: "Duplikat override pada tanggal yang sama.",
        },
        "m8-ov-dup",
      ),
    ).rejects.toThrow(/sudah terdaftar/);

    const listOv = await listSlaCalendarOverrides(prisma, auditorCtx);
    expect(listOv).toHaveLength(1);

    // Evaluate SLA deterministically at a future referenceTimestamp (+7 days) so reopened open inc2 is BREACHED!
    const futureRef = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    const mon = await getSlaMonitoringList(prisma, labHead1Ctx, {
      referenceTimestamp: futureRef,
      dataClassification: "SYNTHETIC_DEMO",
    });
    expect(mon.totalCount).toBe(3);

    const rowInc1 = mon.items.find((i) => i.ticketId === incResolvedId);
    const rowInc2 = mon.items.find((i) => i.ticketId === incBreachedId);
    const rowSrq = mon.items.find((i) => i.ticketId === srqResolvedId);

    expect(rowInc1?.slaStatus).toBe("COMPLETED");
    expect(rowInc1?.pauseIntervalCount).toBe(1);
    expect(rowInc2?.slaStatus).toBe("BREACHED");
    expect(rowInc2?.reopenCount).toBe(1);
    expect(rowSrq?.slaStatus).toBe("COMPLETED");
    expect(rowSrq?.ticketKind).toBe("SERVICE_REQUEST");
  });

  it("M8-INT-03: computes append-only ServiceMetric snapshots, tracks recalculation lineage, enforces DB trigger, and emits deduped breach notification", async () => {
    const start = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const end = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const m1 = await computeServiceMetric(
      prisma,
      govMgrCtx,
      {
        serviceId: service1Id,
        periodStart: start,
        periodEnd: end,
        referenceTimestamp: end,
        dataClassification: "SYNTHETIC_DEMO",
      },
      "m8-met-1",
    );
    metric1Id = m1.id;
    expect(m1.metricCode).toMatch(/^MET-\d{4}-0001$/);
    expect(m1.totalIncidents).toBe(2);
    expect(m1.totalRequests).toBe(1);
    expect(m1.incidentSlaBreached).toBe(1);
    expect(Number(m1.incidentSlaCompliancePct)).toBe(50);
    expect(Number(m1.requestSlaCompliancePct)).toBe(100);
    expect(m1.reopenCount).toBe(1);

    // Recalculation creates NEW snapshot linked via supersedesMetricId (does NOT overwrite m1!)
    const m2 = await computeServiceMetric(
      prisma,
      govMgrCtx,
      {
        serviceId: service1Id,
        periodStart: start,
        periodEnd: end,
        referenceTimestamp: end,
        dataClassification: "SYNTHETIC_DEMO",
        supersedesMetricId: m1.id,
      },
      "m8-met-2",
    );
    expect(m2.supersedesMetricId).toBe(m1.id);

    const metrics = await listServiceMetrics(prisma, labHead1Ctx, {
      dataClassification: "SYNTHETIC_DEMO",
    });
    expect(metrics).toHaveLength(2);

    // Append-only trigger blocks UPDATE/DELETE on service_metrics!
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM service_metrics WHERE id = '${m1.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);

    // Breach notification emitted once (duplicate suppressed across m1 & m2!)
    const labHeadNotifs = await listUserNotifications(prisma, labHead1Ctx);
    const breachNotifs = labHeadNotifs.filter((n) => n.type === "SLA_BREACH_DETECTED");
    expect(breachNotifs).toHaveLength(1);
  });

  it("M8-INT-04: enforces BR-RULE-22, BR-RULE-23 (NULL + INSUFFICIENT_DATA), reproducible KPI calculation history, and append-only trigger", async () => {
    // BR-RULE-22: Reject activating KPI without targetValue!
    await expect(
      createKpi(
        prisma,
        govMgrCtx,
        {
          orgUnitId: unit1Id,
          kpiCode: "KPI-BAD-22",
          name: "KPI Tidak Lengkap (BR-RULE-22)",
          description: "Harus ditolak karena diaktifkan tanpa target organisasi.",
          category: "SLA_COMPLIANCE",
          formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
          periodType: "MONTHLY",
          targetValue: null,
          ownerId: labHead1Ctx.userId,
          isActive: true,
        },
        "m8-kpi-bad22",
      ),
    ).rejects.toThrow(/BR-RULE-22/);

    // Create valid active KPI (target 90%, warning 75%, critical 60%)
    const kpiSla = await createKpi(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        kpiCode: "KPI-SLA-INC",
        name: "Tingkat Kepatuhan SLA Insiden Lab 01",
        description: "Persentase insiden Lab 01 yang diselesaikan sesuai tenggat SLA.",
        category: "SLA_COMPLIANCE",
        formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
        periodType: "MONTHLY",
        targetValue: 90,
        warningThreshold: 75,
        criticalThreshold: 60,
        ownerId: labHead1Ctx.userId,
        isActive: true,
      },
      "m8-kpi-sla",
    );
    kpiSlaId = kpiSla.id;

    // Create draft KPI without target, then activate via updateKpi
    const kpiMed = await createKpi(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        kpiCode: "KPI-MED-RES",
        name: "Median Waktu Resolusi Insiden Lab 01",
        description: "Median durasi bisnis penyelesaian insiden Lab 01.",
        category: "RESOLUTION_TIME",
        formulaKey: "INCIDENT_RESOLUTION_TIME_MEDIAN",
        periodType: "MONTHLY",
        targetValue: null,
        ownerId: labHead1Ctx.userId,
        isActive: false,
      },
      "m8-kpi-med",
    );
    kpiMedianId = kpiMed.id;

    const kpiReopen = await createKpi(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        kpiCode: "KPI-REOPEN",
        name: "Tingkat Pembukaan Kembali Insiden Lab 01",
        description: "Persentase insiden yang dibuka kembali setelah diselesaikan.",
        category: "RELIABILITY",
        formulaKey: "INCIDENT_REOPEN_RATE",
        periodType: "MONTHLY",
        targetValue: 10,
        ownerId: labHead1Ctx.userId,
        isActive: true,
      },
      "m8-kpi-reopen",
    );
    kpiReopenId = kpiReopen.id;

    // BR-RULE-23: Calculate KPI on REAL classification where 0 tickets exist => NULL & INSUFFICIENT_DATA!
    const start = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const end = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();

    const emptyCalc = await calculateKpi(
      prisma,
      govMgrCtx,
      {
        kpiId: kpiSlaId,
        periodStart: start,
        periodEnd: end,
        referenceTimestamp: end,
        dataClassification: "REAL",
      },
      "m8-calc-empty",
    );
    expect(emptyCalc.computedValue).toBeNull();
    expect(emptyCalc.dataQualityStatus).toBe("INSUFFICIENT_DATA");
    expect(emptyCalc.calculationStatus).toBe("NOT_CALCULABLE");
    expect(emptyCalc.achievementStatus).toBe("NOT_CALCULABLE");
    kpiRealCalcId = emptyCalc.id;

    // Calculate on SYNTHETIC_DEMO: 1 met / 2 eligible = 50% (<= critical 60% -> CRITICAL!)
    const calc1 = await calculateKpi(
      prisma,
      govMgrCtx,
      {
        kpiId: kpiSlaId,
        periodStart: start,
        periodEnd: end,
        referenceTimestamp: end,
        dataClassification: "SYNTHETIC_DEMO",
      },
      "m8-calc-1",
    );
    kpiCalc1Id = calc1.id;
    expect(Number(calc1.computedValue)).toBe(50);
    expect(calc1.dataQualityStatus).toBe("SIMULATED");
    expect(calc1.achievementStatus).toBe("CRITICAL");

    // Recalculate with identical inputs => identical computedValue & inputSignature + lineage!
    const calc2 = await calculateKpi(
      prisma,
      govMgrCtx,
      {
        kpiId: kpiSlaId,
        periodStart: start,
        periodEnd: end,
        referenceTimestamp: end,
        dataClassification: "SYNTHETIC_DEMO",
        supersedesCalculationId: calc1.id,
      },
      "m8-calc-2",
    );
    expect(Number(calc2.computedValue)).toBe(Number(calc1.computedValue));
    expect((calc2.metadataJson as { inputSignature?: string }).inputSignature).toBe(
      (calc1.metadataJson as { inputSignature?: string }).inputSignature,
    );
    expect(calc2.supersedesCalculationId).toBe(calc1.id);

    // Draft KPI calculation without target => NO_TARGET
    const medCalc = await calculateKpi(
      prisma,
      govMgrCtx,
      {
        kpiId: kpiMedianId,
        periodStart: start,
        periodEnd: end,
        referenceTimestamp: end,
        dataClassification: "SYNTHETIC_DEMO",
      },
      "m8-calc-med",
    );
    expect(medCalc.achievementStatus).toBe("NO_TARGET");

    // Activate draft KPI after supplying targetValue
    const activated = await updateKpi(
      prisma,
      govMgrCtx,
      kpiMedianId,
      { targetValue: 180, isActive: true },
      "m8-kpi-med-act",
    );
    expect(activated.isActive).toBe(true);

    // Reopen rate calculation (1 reopened / 2 ever resolved = 50%)
    const reopenCalc = await calculateKpi(
      prisma,
      govMgrCtx,
      {
        kpiId: kpiReopenId,
        periodStart: start,
        periodEnd: end,
        referenceTimestamp: end,
        dataClassification: "SYNTHETIC_DEMO",
      },
      "m8-calc-reopen",
    );
    expect(Number(reopenCalc.computedValue)).toBe(50);

    // PostgreSQL append-only trigger protects kpi_calculations!
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE kpi_calculations SET computed_value = 99 WHERE id = '${calc1.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only|prevent_append_only_mutation/i);

    const history = await listKpiCalculations(prisma, auditorCtx, kpiSlaId);
    expect(history).toHaveLength(3);
  });

  it("M8-INT-04B: verifies AUD-S8-03 point-in-time OPEN_INCIDENT_BACKLOG & OVERDUE_INCIDENT_COUNT across pre-period and in-period tickets", async () => {
    const nowMs = Date.now();
    const prePeriodDate = new Date(nowMs - 20 * 24 * 60 * 60 * 1000);
    const periodStart = new Date(nowMs - 5 * 24 * 60 * 60 * 1000);
    const periodEnd = new Date(nowMs + 7 * 24 * 60 * 60 * 1000);

    // 1. Pre-period ticket still open & overdue (MUST be counted in backlog & overdue!)
    const preOpen = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: service1Id,
      title: "Insiden lama sebelum periode masih terbuka",
      description: "Dibuka 20 hari sebelum periode dan belum selesai.",
      category: "NETWORK",
      impact: "HIGH",
      urgency: "MEDIUM",
      correlationId: "m8-bkl-pre-open",
    });
    await prisma.incident.update({
      where: { id: preOpen.id },
      data: {
        openedAt: prePeriodDate,
        slaResponseDue: new Date(prePeriodDate.getTime() + 30 * 60_000),
        slaResolutionDue: new Date(prePeriodDate.getTime() + 240 * 60_000),
      },
    });

    // 2. Pre-period ticket already RESOLVED before referenceTimestamp (MUST NOT be counted!)
    const preResolved = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: service1Id,
      title: "Insiden lama sebelum periode sudah selesai",
      description: "Dibuka 20 hari lalu dan sudah selesai 18 hari lalu.",
      category: "NETWORK",
      impact: "MEDIUM",
      urgency: "MEDIUM",
      correlationId: "m8-bkl-pre-res",
    });
    await prisma.incident.update({
      where: { id: preResolved.id },
      data: {
        openedAt: prePeriodDate,
        status: "RESOLVED",
        resolvedAt: new Date(prePeriodDate.getTime() + 2 * 24 * 60 * 60 * 1000),
        resolutionCategory: "CONFIG_FIX",
        resolutionSummary: "Diselesaikan sebelum periode berjalan.",
      },
    });

    // 3. REAL-classified open ticket (MUST NOT leak into SYNTHETIC_DEMO backlog!)
    const realOpen = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: service1Id,
      title: "Insiden klasifikasi REAL terpisah",
      description: "Tidak boleh tercampur dengan kalkulasi SYNTHETIC_DEMO.",
      category: "NETWORK",
      impact: "HIGH",
      urgency: "MEDIUM",
      correlationId: "m8-bkl-real",
    });
    await prisma.incident.update({
      where: { id: realOpen.id },
      data: { dataClassification: "REAL" },
    });

    const kpiBacklog = await createKpi(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        kpiCode: "KPI-BACKLOG-01",
        name: "Backlog Insiden Terbuka Lab 01",
        description: "Jumlah seluruh insiden terbuka pada titik referensi termasuk carry-over pra-periode.",
        category: "VOLUME_BACKLOG",
        formulaKey: "OPEN_INCIDENT_BACKLOG",
        periodType: "MONTHLY",
        targetValue: 5,
        ownerId: labHead1Ctx.userId,
        isActive: true,
      },
      "m8-kpi-bkl",
    );

    const kpiOverdue = await createKpi(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        kpiCode: "KPI-OVERDUE-01",
        name: "Jumlah Insiden Lewat Tenggat Lab 01",
        description: "Jumlah insiden terbuka non-PAUSED melewati tenggat pada titik referensi.",
        category: "VOLUME_BACKLOG",
        formulaKey: "OVERDUE_INCIDENT_COUNT",
        periodType: "MONTHLY",
        targetValue: 0,
        ownerId: labHead1Ctx.userId,
        isActive: true,
      },
      "m8-kpi-ovd",
    );

    const bklCalc = await calculateKpi(
      prisma,
      govMgrCtx,
      {
        kpiId: kpiBacklog.id,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        referenceTimestamp: periodEnd.toISOString(),
        dataClassification: "SYNTHETIC_DEMO",
      },
      "m8-calc-bkl",
    );
    // Open SYNTHETIC_DEMO incidents as of periodEnd: incBreachedId (in-period REOPENED) + preOpen (pre-period NEW) = 2!
    // preResolved (RESOLVED), incResolvedId (RESOLVED), and realOpen (REAL) are excluded!
    expect(Number(bklCalc.computedValue)).toBe(2);
    expect((bklCalc.metadataJson as { periodScopeMode?: string }).periodScopeMode).toBe(
      "POINT_IN_TIME_UP_TO_REFERENCE",
    );

    const ovdCalc = await calculateKpi(
      prisma,
      govMgrCtx,
      {
        kpiId: kpiOverdue.id,
        periodStart: periodStart.toISOString(),
        periodEnd: periodEnd.toISOString(),
        referenceTimestamp: periodEnd.toISOString(),
        dataClassification: "SYNTHETIC_DEMO",
      },
      "m8-calc-ovd",
    );
    expect(Number(ovdCalc.computedValue)).toBe(2); // Both incBreachedId & preOpen are past due at +7d!
  });

  it("M8-INT-05: integrates M8 with M7 via M:N governance_mapping_kpis and M7 control evidence attachment (without fake SHA-256)", async () => {
    const ref = await createFrameworkReference(prisma, govMgrCtx, {
      frameworkVersionId: cobit7VersionId,
      referenceCode: "COBIT7-M8-REF-01",
      title: "Referensi Publik Pemantauan Performa COBIT 7",
      summaryOriginal: "Ringkasan publik peran pemantauan performa layanan TI.",
      officialSourceUrl: "https://www.isaca.org/resources/cobit",
      verificationStatus: "PARTIALLY_VERIFIED",
      correlationId: "m8-m7-ref",
    });
    frameworkRefId = ref.id;
    const goal = await createOrganizationalGoal(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Menjaga kepatuhan SLA layanan laboratorium komputer",
        priority: "HIGH",
      },
      "m8-m7-goal",
    );
    const mapping = await createGovernanceMapping(
      prisma,
      govMgrCtx,
      {
        orgGoalId: goal.id,
        frameworkReferenceId: ref.id,
        moduleCode: "M8",
        requirementCodes: "FR-029,FR-030",
        controlMechanism: "Pemantauan SLA & kalkulasi KPI periodik",
        mappingStatus: "PROPOSED_MAPPING",
      },
      "m8-m7-map",
    );
    mappingId = mapping.id;

    // Link 2 KPIs to 1 GovernanceMapping (verifying true M:N!)
    const link1 = await linkKpiToGovernanceMapping(
      prisma,
      govMgrCtx,
      kpiSlaId,
      { governanceMappingId: mappingId, notes: "KPI utama kepatuhan SLA" },
      "m8-link-1",
    );
    const link2 = await linkKpiToGovernanceMapping(
      prisma,
      govMgrCtx,
      kpiReopenId,
      { governanceMappingId: mappingId, notes: "KPI kualitas penyelesaian" },
      "m8-link-2",
    );
    expect(link1.governanceMapping.traceCode).toBe(link2.governanceMapping.traceCode);

    // Attach M8 kpi_calculation & service_metric as M7 assessment evidence!
    const crit = await createAssessmentCriterion(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        title: "Kriteria Lokal Pemantauan Performa & SLA",
        description: "Memastikan layanan dievaluasi secara periodik menggunakan metrik dan KPI M8.",
        sourceType: "LOCAL_CONTROL_CRITERIA",
        frameworkVersionId: cobit7VersionId,
        verificationStatus: "PROPOSED_MAPPING",
      },
      "m8-m7-crit",
    );
    const asm = await createAssessment(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        frameworkVersionId: cobit7VersionId,
        title: "Asesmen Kesiapan Bukti Pemantauan Performa Lab 01",
        purpose: "Memverifikasi integrasi bukti M8 ke M7 tanpa klaim SHA-256 file palsu.",
        scopeDescription: "Lab 01 M8 evidence scope",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        assessorId: labHead1Ctx.userId,
        criterionIds: [crit.id],
      },
      "m8-m7-asm",
    );
    const detail = await getAssessmentDetail(prisma, labHead1Ctx, asm.id);
    const reviewId = detail.controlReviews[0]!.id;

    const evKpi = await attachAssessmentEvidence(
      prisma,
      labHead1Ctx,
      asm.id,
      reviewId,
      {
        sourceModule: "M8",
        sourceEntityType: "kpi_calculation",
        sourceEntityId: kpiCalc1Id,
        relationNotes: "Snapshot kalkulasi KPI SLA Lab 01",
      },
      "m8-m7-ev-kpi",
    );
    // CRITICAL: Record-based M8 evidence MUST NOT claim file SHA-256 and MUST start PENDING!
    expect(evKpi.evidenceRecordId).toBeNull();
    expect(evKpi.checksumSnapshot).toBeNull();
    expect(evKpi.relevanceStatus).toBe("PENDING");

    const evMet = await attachAssessmentEvidence(
      prisma,
      labHead1Ctx,
      asm.id,
      reviewId,
      {
        sourceModule: "M8",
        sourceEntityType: "service_metric",
        sourceEntityId: metric1Id,
      },
      "m8-m7-ev-met",
    );
    expect(evMet.evidenceRecordId).toBeNull();
    expect(evMet.checksumSnapshot).toBeNull();

    // Independent M7 reviewer evaluates relevance explicitly
    const verified = await verifyAssessmentEvidence(
      prisma,
      govMgrCtx,
      asm.id,
      evKpi.id,
      {
        relevanceStatus: "VERIFIED_RELEVANT",
        verificationNotes: "Snapshot kalkulasi KPI M8 relevan mendukung kriteria pemantauan performa.",
      },
      "m8-m7-ev-ver",
    );
    expect(verified.relevanceStatus).toBe("VERIFIED_RELEVANT");

    // AUD-S8-06: Enforce dataClassification match between M8 snapshot and M7 assessment!
    const realAsm = await createAssessment(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1Id,
        frameworkVersionId: cobit7VersionId,
        title: "Asesmen REAL Lab 01 (Uji Isolasi Klasifikasi M8)",
        purpose: "Memastikan bukti SYNTHETIC_DEMO M8 ditolak pada asesmen REAL.",
        scopeDescription: "Lab 01 REAL scope",
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        assessorId: labHead1Ctx.userId,
        criterionIds: [crit.id],
        dataClassification: "REAL",
      },
      "m8-m7-real-asm",
    );
    const realDetail = await getAssessmentDetail(prisma, labHead1Ctx, realAsm.id);
    const realReviewId = realDetail.controlReviews[0]!.id;

    // Attaching SYNTHETIC_DEMO kpi_calculation & service_metric to REAL assessment MUST fail (422)!
    await expect(
      attachAssessmentEvidence(
        prisma,
        labHead1Ctx,
        realAsm.id,
        realReviewId,
        {
          sourceModule: "M8",
          sourceEntityType: "kpi_calculation",
          sourceEntityId: kpiCalc1Id,
        },
        "m8-m7-mismatch-kpi",
      ),
    ).rejects.toThrow(/Klasifikasi data/i);

    await expect(
      attachAssessmentEvidence(
        prisma,
        labHead1Ctx,
        realAsm.id,
        realReviewId,
        {
          sourceModule: "M8",
          sourceEntityType: "service_metric",
          sourceEntityId: metric1Id,
        },
        "m8-m7-mismatch-met",
      ),
    ).rejects.toThrow(/Klasifikasi data/i);

    // Matching REAL kpi_calculation attaches cleanly without fake SHA-256 and starts PENDING
    const matchedRealEv = await attachAssessmentEvidence(
      prisma,
      labHead1Ctx,
      realAsm.id,
      realReviewId,
      {
        sourceModule: "M8",
        sourceEntityType: "kpi_calculation",
        sourceEntityId: kpiRealCalcId,
      },
      "m8-m7-match-real",
    );
    expect(matchedRealEv.evidenceRecordId).toBeNull();
    expect(matchedRealEv.checksumSnapshot).toBeNull();
    expect(matchedRealEv.relevanceStatus).toBe("PENDING");

    // Unauthorized actor (REQUESTER) denied attaching M8 evidence
    await expect(
      attachAssessmentEvidence(
        prisma,
        req1Ctx,
        realAsm.id,
        realReviewId,
        {
          sourceModule: "M8",
          sourceEntityType: "kpi_calculation",
          sourceEntityId: kpiRealCalcId,
        },
        "m8-m7-req-deny",
      ),
    ).rejects.toThrow();
  });

  it("M8-INT-06: enforces RBAC, unit isolation, SOD-03, SOD-04, classification isolation, CSV export safety, notification ownership, and unbroken audit chain", async () => {
    // REQUESTER denied all M8 analytics
    await expect(listKpis(prisma, req1Ctx)).rejects.toThrow();
    await expect(getPerformanceOverview(prisma, req1Ctx)).rejects.toThrow();

    // TECHNICIAN can read own unit KPIs, denied mutating KPI
    const techKpis = await listKpis(prisma, tech1Ctx);
    expect(techKpis.length).toBeGreaterThanOrEqual(3);
    await expect(
      createKpi(
        prisma,
        tech1Ctx,
        {
          orgUnitId: unit1Id,
          kpiCode: "KPI-TECH-DENY",
          name: "Teknisi tidak boleh buat KPI",
          description: "Harus ditolak RBAC.",
          category: "VOLUME_BACKLOG",
          formulaKey: "INCIDENT_VOLUME",
          periodType: "MONTHLY",
          ownerId: tech1Ctx.userId,
        },
        "m8-tech-deny",
      ),
    ).rejects.toThrow();

    // Cross-unit isolation: Lab Head Unit 2 cannot access Unit 1 KPI calculations or overview
    await expect(listKpiCalculations(prisma, labHead2Ctx, kpiSlaId)).rejects.toThrow();
    await expect(
      getPerformanceOverview(prisma, labHead2Ctx, { orgUnitId: unit1Id }),
    ).rejects.toThrow();

    // SOD-03: INTERNAL_AUDITOR read-only (blocked from calculating KPI, allowed CSV export!)
    await expect(
      calculateKpi(
        prisma,
        auditorCtx,
        {
          kpiId: kpiSlaId,
          periodStart: new Date(Date.now() - 86400000).toISOString(),
          periodEnd: new Date().toISOString(),
        },
        "m8-aud-deny",
      ),
    ).rejects.toThrow(/SOD-03/);

    // SOD-04: SUPER_ADMIN blocked from mutating/calculating governance KPIs (not a universal bypass!)
    await expect(
      calculateKpi(
        prisma,
        adminCtx,
        {
          kpiId: kpiSlaId,
          periodStart: new Date(Date.now() - 86400000).toISOString(),
          periodEnd: new Date().toISOString(),
        },
        "m8-admin-deny",
      ),
    ).rejects.toThrow(/SOD-04/);

    // Strict classification isolation on live overview: REAL has 1 open incident (from M8-INT-04B), SYNTHETIC_DEMO has all synthetic tickets!
    const realOv = await getPerformanceOverview(prisma, auditorCtx, {
      dataClassification: "REAL",
    });
    expect(realOv.currentPeriod.summary.totalIncidents).toBe(1);
    expect(realOv.currentPeriod.summary.incidentSlaCompliancePct).toBeNull();

    const demoOv = await getPerformanceOverview(prisma, auditorCtx, {
      dataClassification: "SYNTHETIC_DEMO",
    });
    expect(demoOv.currentPeriod.summary.totalIncidents).toBeGreaterThanOrEqual(2);
    expect(demoOv.currentPeriod.summary.totalRequests).toBe(1);

    // AUD-S8-05: updateKpi re-validates ownerId & frameworkReferenceId + RBAC, and GET endpoints reject invalid dates with 422!
    const validUpdate = await updateKpi(
      prisma,
      govMgrCtx,
      kpiSlaId,
      { ownerId: govMgrCtx.userId, frameworkReferenceId: frameworkRefId },
      "m8-upd-valid-refs",
    );
    expect(validUpdate.owner.id).toBe(govMgrCtx.userId);

    await expect(
      updateKpi(
        prisma,
        govMgrCtx,
        kpiSlaId,
        { ownerId: "00000000-0000-4000-8000-000000000099" },
        "m8-upd-bad-owner",
      ),
    ).rejects.toThrow(/Pemilik KPI tidak ditemukan/);

    await expect(
      updateKpi(
        prisma,
        govMgrCtx,
        kpiSlaId,
        { frameworkReferenceId: "00000000-0000-4000-8000-000000000099" },
        "m8-upd-bad-ref",
      ),
    ).rejects.toThrow(/Referensi framework tidak ditemukan/);

    await expect(
      updateKpi(
        prisma,
        tech1Ctx,
        kpiSlaId,
        { ownerId: tech1Ctx.userId },
        "m8-upd-unauth",
      ),
    ).rejects.toThrow();

    await expect(
      getSlaMonitoringList(prisma, auditorCtx, { referenceTimestamp: "not-a-date" }),
    ).rejects.toThrow(/ISO 8601/);

    await expect(
      getPerformanceOverview(prisma, auditorCtx, { periodStart: "2026-02-31" }),
    ).rejects.toThrow(/kalender/i);

    await expect(
      exportPerformanceReport(prisma, auditorCtx, { periodStart: "" }, "m8-exp-bad-date"),
    ).rejects.toThrow(/ISO 8601/);

    // Authorized CSV Export by Auditor includes UTC audit header & data
    const csvExport = await exportPerformanceReport(
      prisma,
      auditorCtx,
      { format: "csv", dataClassification: "SYNTHETIC_DEMO" },
      "m8-exp-csv",
    );
    expect(csvExport.format).toBe("csv");
    if (csvExport.format === "csv") {
      expect(csvExport.csv).toContain("# Exported At (UTC)");
      expect(csvExport.csv).toContain("KPI-SLA-INC");
    }

    // Notification owner isolation: tech1 cannot mark labHead1's notification as read!
    const lhNotifs = await listUserNotifications(prisma, labHead1Ctx, { unreadOnly: true });
    expect(lhNotifs.length).toBeGreaterThanOrEqual(2); // SLA breach + KPI below target!
    await expect(
      markNotificationRead(prisma, tech1Ctx, lhNotifs[0]!.id),
    ).rejects.toThrow();
    const marked = await markNotificationRead(prisma, labHead1Ctx, lhNotifs[0]!.id);
    expect(marked.readAt).not.toBeNull();

    // Unbroken F0-M8 global cryptographic audit hash chain!
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThan(35);
  });
});
