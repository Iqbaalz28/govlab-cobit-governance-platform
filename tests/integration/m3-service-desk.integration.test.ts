import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loginFailureRateLimiter, evidenceUploadRateLimiter } from "@/server/domain/security/rate-limiter";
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
import {
  addTicketComment,
  assignTicket,
  attachTicketEvidence,
  createTicket,
  getTicketDetail,
  listTickets,
  transitionTicketStatus,
  updateTicketFields,
} from "@/server/application/m3/ticket-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run M3 PostgreSQL integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

let tempStorageDir = "";
let storageAdapter: LocalPrivateStorageAdapter;
let unit1Id = "";
let unit2Id = "";
let activeServiceId = "";
let draftServiceId = "";
let activeAssetId = "";
let retiredAssetId = "";

let adminCtx: AuthenticatedContext;
let labHead1Ctx: AuthenticatedContext;
let labHead2Ctx: AuthenticatedContext;
let tech1Ctx: AuthenticatedContext;
let tech2Ctx: AuthenticatedContext;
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

async function loginAs(email: string, password: string, ip: string): Promise<AuthenticatedContext> {
  const res = await loginWithEmailPassword(prisma, {
    email,
    password,
    ipAddress: ip,
    correlationId: `corr-m3-login-${email}`,
  });
  const ctx = await validateSessionToken(prisma, res.rawToken);
  if (!ctx) throw new Error(`Session validation failed for ${email}`);
  return ctx;
}

beforeAll(async () => {
  loginFailureRateLimiter.clearAll();
  evidenceUploadRateLimiter.clearAll();
  tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), "govlab-m3-storage-"));
  storageAdapter = new LocalPrivateStorageAdapter(tempStorageDir);
  await resetTestDb();
});

afterAll(async () => {
  if (tempStorageDir) {
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  }
  await prisma.$disconnect();
});

describe("Sprint 3 M3 Incident & Service Request Management — Real PostgreSQL Integration & Security Suite", () => {
  it("M3-INT-01: sets up F0+M2+M3 seeded environment, active service with SLAs, assets, and multi-unit actors", async () => {
    await runF0Seed(prisma);
    expect(await prisma.permission.count()).toBe(104);

    const org = await prisma.organization.findFirstOrThrow({
      where: { code: "GOVLAB-LAB-PT" },
    });
    const unit1 = await prisma.organizationalUnit.findFirstOrThrow({
      where: { organizationId: org.id, code: "LAB-KOMP-01" },
    });
    const unit2 = await prisma.organizationalUnit.create({
      data: {
        organizationId: org.id,
        code: "LAB-KOMP-02",
        name: "Laboratorium Multimedia 02",
        location: "Gedung C",
      },
    });
    unit1Id = unit1.id;
    unit2Id = unit2.id;

    const cal = await prisma.serviceCalendar.findFirstOrThrow({
      where: { organizationId: org.id },
    });
    const cat = await prisma.assetCategory.findFirstOrThrow({
      where: { organizationId: org.id, code: "PC-DESK" },
    });

    await bootstrapInitialAdmin(prisma, {
      email: "admin@govlab.test",
      fullName: "Super Admin M3",
      password: "GovLab#M3Admin2026",
    });
    adminCtx = await loginAs("admin@govlab.test", "GovLab#M3Admin2026", "127.0.2.1");

    const usersToCreate = [
      { fullName: "Kepala Lab 01", email: "lh1@govlab.test", pwd: "GovLab#M3LH12026", unit: unit1Id, role: "LAB_HEAD" as const },
      { fullName: "Kepala Lab 02", email: "lh2@govlab.test", pwd: "GovLab#M3LH22026", unit: unit2Id, role: "LAB_HEAD" as const },
      { fullName: "Teknisi 01", email: "t1@govlab.test", pwd: "GovLab#M3Tech12026", unit: unit1Id, role: "TECHNICIAN" as const },
      { fullName: "Teknisi 02", email: "t2@govlab.test", pwd: "GovLab#M3Tech22026", unit: unit1Id, role: "TECHNICIAN" as const },
      { fullName: "Mahasiswa 01", email: "r1@govlab.test", pwd: "GovLab#M3Req12026", unit: unit1Id, role: "REQUESTER" as const },
      { fullName: "Mahasiswa 02", email: "r2@govlab.test", pwd: "GovLab#M3Req22026", unit: unit1Id, role: "REQUESTER" as const },
      { fullName: "Auditor Internal", email: "aud@govlab.test", pwd: "GovLab#M3Aud2026", unit: unit1Id, role: "INTERNAL_AUDITOR" as const },
    ];
    for (const u of usersToCreate) {
      await createUserAccount(prisma, adminCtx, {
        fullName: u.fullName,
        email: u.email,
        password: u.pwd,
        defaultUnitId: u.unit,
        initialRoleCode: u.role,
        correlationId: `corr-create-${u.email}`,
      });
    }

    labHead1Ctx = await loginAs("lh1@govlab.test", "GovLab#M3LH12026", "127.0.2.2");
    labHead2Ctx = await loginAs("lh2@govlab.test", "GovLab#M3LH22026", "127.0.2.3");
    tech1Ctx = await loginAs("t1@govlab.test", "GovLab#M3Tech12026", "127.0.2.4");
    tech2Ctx = await loginAs("t2@govlab.test", "GovLab#M3Tech22026", "127.0.2.5");
    req1Ctx = await loginAs("r1@govlab.test", "GovLab#M3Req12026", "127.0.2.6");
    req2Ctx = await loginAs("r2@govlab.test", "GovLab#M3Req22026", "127.0.2.7");
    auditorCtx = await loginAs("aud@govlab.test", "GovLab#M3Aud2026", "127.0.2.8");

    // Create active & retired assets in Unit 1
    const a1 = await createAsset(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      categoryId: cat.id,
      assetTag: "LAB01-WS-10",
      name: "Workstation 10",
      ownerId: labHead1Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "corr-m3-a1",
    });
    activeAssetId = a1.id;

    const a2 = await createAsset(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      categoryId: cat.id,
      assetTag: "LAB01-WS-OLD",
      name: "Workstation Pensiun",
      ownerId: labHead1Ctx.userId,
      initialStatus: "ACTIVE",
      correlationId: "corr-m3-a2",
    });
    await transitionAssetStatus(prisma, labHead1Ctx, {
      assetId: a2.id,
      toStatus: "RETIRED",
      reason: "Aset lama sudah tidak beroperasi.",
      version: a2.version,
      correlationId: "corr-m3-a2-retire",
    });
    retiredAssetId = a2.id;

    // Create DRAFT service and ACTIVE service with HIGH & MEDIUM SLAs
    const draftSvc = await createService(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      code: "SVC-DRAFT",
      name: "Layanan Belum Aktif",
      category: "Umum",
      description: "Layanan draft untuk pengujian penolakan tiket.",
      ownerId: labHead1Ctx.userId,
      defaultCalendarId: cal.id,
      correlationId: "corr-m3-svc-draft",
    });
    draftServiceId = draftSvc.id;

    const svc = await createService(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      code: "SVC-LAB-DESK",
      name: "Layanan Dukungan Lab Komputer",
      category: "Dukungan TI",
      description: "Dukungan perangkat keras, jaringan, dan software praktikum.",
      ownerId: labHead1Ctx.userId,
      defaultCalendarId: cal.id,
      correlationId: "corr-m3-svc-active",
    });
    await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: svc.id,
      calendarId: cal.id,
      slaCode: "SLA-DESK-HIGH",
      name: "SLA Prioritas Tinggi",
      priority: "HIGH",
      responseTargetMinutes: 30,
      resolutionTargetMinutes: 240,
      correlationId: "corr-m3-sla-high",
    });
    await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: svc.id,
      calendarId: cal.id,
      slaCode: "SLA-DESK-MED",
      name: "SLA Prioritas Sedang",
      priority: "MEDIUM",
      responseTargetMinutes: 60,
      resolutionTargetMinutes: 480,
      correlationId: "corr-m3-sla-med",
    });
    await transitionServiceStatus(prisma, labHead1Ctx, {
      serviceId: svc.id,
      toStatus: "ACTIVE",
      version: svc.version,
      correlationId: "corr-m3-svc-activate",
    });
    activeServiceId = svc.id;
  });

  let incidentId = "";
  let requestId = "";

  it("M3-INT-02: creates Incidents with BR-RULE-09 priority, SLA calendar deadlines, blocks DRAFT service/RETIRED asset, and enforces requester edit window", async () => {
    // Reject DRAFT service
    await expect(
      createTicket(prisma, req1Ctx, "INCIDENT", {
        serviceId: draftServiceId,
        title: "Coba lapor ke layanan draft",
        description: "Seharusnya ditolak karena layanan belum ACTIVE.",
        category: "Hardware",
        impact: "HIGH",
        urgency: "MEDIUM",
        correlationId: "corr-inc-draft-svc",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "SERVICE_NOT_ACTIVE" });

    // Reject RETIRED asset (BR-RULE-07)
    await expect(
      createTicket(prisma, req1Ctx, "INCIDENT", {
        serviceId: activeServiceId,
        assetId: retiredAssetId,
        title: "Coba kaitkan ke aset pensiun",
        description: "Aset RETIRED tidak boleh ditautkan ke insiden baru.",
        category: "Hardware",
        impact: "HIGH",
        urgency: "MEDIUM",
        correlationId: "corr-inc-retired-asset",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "ASSET_RETIRED_READONLY" });

    // Reject priority without configured SLA (LOW has no SLA on activeServiceId)
    await expect(
      createTicket(prisma, req1Ctx, "INCIDENT", {
        serviceId: activeServiceId,
        title: "Prioritas tanpa SLA",
        description: "LOW tidak memiliki definisi SLA pada layanan ini.",
        category: "Umum",
        impact: "LOW",
        urgency: "LOW",
        correlationId: "corr-inc-no-sla",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "SLA_NOT_CONFIGURED_FOR_PRIORITY",
    });

    // Valid Incident: HIGH x MEDIUM -> HIGH; links active asset & snapshots SLA (30m/240m)
    const inc = await createTicket(prisma, req1Ctx, "INCIDENT", {
      serviceId: activeServiceId,
      assetId: activeAssetId,
      title: "PC Lab 01 Workstation 10 gagal boot",
      description: "Layar menampilkan pesan error disk boot failure saat praktikum.",
      category: "Hardware",
      impact: "HIGH",
      urgency: "MEDIUM",
      correlationId: "corr-inc-create-1",
    });
    incidentId = inc.id;
    expect(inc.ticketNo).toMatch(/^INC-\d{4}-0001$/);
    expect(inc.priority).toBe("HIGH");
    expect(inc.slaResponseMinutesSnapshot).toBe(30);
    expect(inc.slaResolutionMinutesSnapshot).toBe(240);
    expect(inc.slaResolutionDue.getTime()).toBeGreaterThan(inc.slaResponseDue.getTime());

    // Requester CAN update title while status === NEW, but CANNOT change impact/urgency
    const editedByReq = await updateTicketFields(prisma, req1Ctx, "INCIDENT", {
      ticketId: incidentId,
      title: "PC Lab 01 Workstation 10 gagal boot (NVMe tidak terbaca)",
      version: inc.version,
      correlationId: "corr-inc-req-edit",
    });
    expect(editedByReq.version).toBe(2);

    await expect(
      updateTicketFields(prisma, req1Ctx, "INCIDENT", {
        ticketId: incidentId,
        impact: "HIGH",
        urgency: "HIGH",
        version: editedByReq.version,
        correlationId: "corr-inc-req-prio-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "PRIORITY_CHANGE_FORBIDDEN" });

    // Triage ticket (NEW -> TRIAGED) by LAB_HEAD (Dispatcher)
    const triaged = await transitionTicketStatus(prisma, labHead1Ctx, "INCIDENT", {
      ticketId: incidentId,
      toStatus: "TRIAGED",
      reason: "Terverifikasi gangguan perangkat keras ruang lab 01.",
      version: editedByReq.version,
      correlationId: "corr-inc-triage",
    });
    expect(triaged.status).toBe("TRIAGED");

    // Requester can NO LONGER edit after leaving NEW (BR-RULE-12)
    await expect(
      updateTicketFields(prisma, req1Ctx, "INCIDENT", {
        ticketId: incidentId,
        title: "Edit terlambat",
        version: triaged.version,
        correlationId: "corr-inc-req-late-edit",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "REQUESTER_EDIT_WINDOW_CLOSED" });
  });

  it("M3-INT-03: creates distinct Service Request (SRQ) and verifies Dispatcher assignment, reassignment, and technician ownership", async () => {
    const srq = await createTicket(prisma, req1Ctx, "SERVICE_REQUEST", {
      serviceId: activeServiceId,
      title: "Permintaan instalasi PostgreSQL dan DBeaver di Lab 01",
      description: "Diperlukan untuk praktikum Basis Data minggu depan pada seluruh PC Lab 01.",
      category: "Instalasi Software",
      impact: "MEDIUM",
      urgency: "MEDIUM",
      correlationId: "corr-srq-create-1",
    });
    requestId = srq.id;
    expect(srq.ticketNo).toMatch(/^SRQ-\d{4}-0001$/);
    expect(srq.priority).toBe("MEDIUM");

    // Unauthorized role (REQUESTER / TECHNICIAN) CANNOT assign tickets -> 403
    await expect(
      assignTicket(prisma, req1Ctx, "SERVICE_REQUEST", {
        ticketId: requestId,
        assignedToId: tech1Ctx.userId,
        version: srq.version,
        correlationId: "corr-srq-assign-req-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    await expect(
      assignTicket(prisma, tech1Ctx, "SERVICE_REQUEST", {
        ticketId: requestId,
        assignedToId: tech1Ctx.userId,
        version: srq.version,
        correlationId: "corr-srq-assign-tech-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    // Ineligible assignee (REQUESTER user) blocked (422 INELIGIBLE_TECHNICIAN)
    await expect(
      assignTicket(prisma, labHead1Ctx, "SERVICE_REQUEST", {
        ticketId: requestId,
        assignedToId: req2Ctx.userId,
        version: srq.version,
        correlationId: "corr-srq-assign-ineligible",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "INELIGIBLE_TECHNICIAN" });

    // LAB_HEAD (Dispatcher) assigns tech1 -> status NEW -> ASSIGNED
    const assigned = await assignTicket(prisma, labHead1Ctx, "SERVICE_REQUEST", {
      ticketId: requestId,
      assignedToId: tech1Ctx.userId,
      notes: "Mohon siapkan image software sebelum Senin.",
      version: srq.version,
      correlationId: "corr-srq-assign-t1",
    });
    expect(assigned.status).toBe("ASSIGNED");
    expect(assigned.assignedToId).toBe(tech1Ctx.userId);

    // Unassigned tech2 CANNOT start tech1's ticket -> 403
    await expect(
      transitionTicketStatus(prisma, tech2Ctx, "SERVICE_REQUEST", {
        ticketId: requestId,
        toStatus: "IN_PROGRESS",
        version: assigned.version,
        correlationId: "corr-srq-wrong-tech",
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "TICKET_NOT_ASSIGNED_TO_ACTOR",
    });

    // Reassign to tech2 + stale version conflict check
    const reassigned = await assignTicket(prisma, labHead1Ctx, "SERVICE_REQUEST", {
      ticketId: requestId,
      assignedToId: tech2Ctx.userId,
      notes: "Dialihkan karena Teknisi 01 sedang dinas luar.",
      version: assigned.version,
      correlationId: "corr-srq-reassign-t2",
    });
    expect(reassigned.assignedToId).toBe(tech2Ctx.userId);

    await expect(
      transitionTicketStatus(prisma, tech2Ctx, "SERVICE_REQUEST", {
        ticketId: requestId,
        toStatus: "IN_PROGRESS",
        version: assigned.version, // stale!
        correlationId: "corr-srq-stale-ver",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "VERSION_CONFLICT" });
  });

  it("M3-INT-04: executes full 8-state lifecycle (PENDING pause/resume, SOD-06 resolution/closure, REOPENED) and verifies append-only SQL triggers", async () => {
    const detailBefore = await getTicketDetail(prisma, labHead1Ctx, "SERVICE_REQUEST", requestId);

    // ASSIGNED -> IN_PROGRESS (by assigned tech2)
    const inProg1 = await transitionTicketStatus(prisma, tech2Ctx, "SERVICE_REQUEST", {
      ticketId: requestId,
      toStatus: "IN_PROGRESS",
      version: detailBefore.version,
      correlationId: "corr-srq-inprog-1",
    });
    expect(inProg1.status).toBe("IN_PROGRESS");

    // IN_PROGRESS -> PENDING (SLA clock paused)
    const pending = await transitionTicketStatus(prisma, tech2Ctx, "SERVICE_REQUEST", {
      ticketId: requestId,
      toStatus: "PENDING",
      reason: "Menunggu daftar ekstensi VS Code dari dosen pengampu.",
      version: inProg1.version,
      correlationId: "corr-srq-pending",
    });
    expect(pending.status).toBe("PENDING");
    expect(pending.slaPausedAt).not.toBeNull();

    // PENDING -> IN_PROGRESS (SLA clock resumed)
    const inProg2 = await transitionTicketStatus(prisma, tech2Ctx, "SERVICE_REQUEST", {
      ticketId: requestId,
      toStatus: "IN_PROGRESS",
      reason: "Daftar ekstensi diterima, instalasi dilanjutkan.",
      version: pending.version,
      correlationId: "corr-srq-resume",
    });
    expect(inProg2.status).toBe("IN_PROGRESS");
    expect(inProg2.slaPausedAt).toBeNull();

    // SOD-06: Reject resolution summary < 10 chars (422)
    await expect(
      transitionTicketStatus(prisma, tech2Ctx, "SERVICE_REQUEST", {
        ticketId: requestId,
        toStatus: "RESOLVED",
        resolutionCategory: "Instalasi Software",
        resolutionSummary: "Selesai.", // 8 chars -> blocked!
        version: inProg2.version,
        correlationId: "corr-srq-sod06-fail",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "SOD_VIOLATION" });

    // Valid RESOLVED with >= 10 chars summary
    const resolved = await transitionTicketStatus(prisma, tech2Ctx, "SERVICE_REQUEST", {
      ticketId: requestId,
      toStatus: "RESOLVED",
      resolutionCategory: "Instalasi Software",
      resolutionSummary: "PostgreSQL 16 dan DBeaver berhasil terpasang dan diuji pada 30 PC Lab 01.",
      version: inProg2.version,
      correlationId: "corr-srq-resolve-ok",
    });
    expect(resolved.status).toBe("RESOLVED");
    expect(resolved.resolvedAt).not.toBeNull();

    // Requester 2 (NOT owner) CANNOT close Requester 1's ticket -> 403
    await expect(
      transitionTicketStatus(prisma, req2Ctx, "SERVICE_REQUEST", {
        ticketId: requestId,
        toStatus: "CLOSED",
        version: resolved.version,
        correlationId: "corr-srq-close-other-req",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    // Requester 1 (owner) verifies and closes -> CLOSED
    const closed = await transitionTicketStatus(prisma, req1Ctx, "SERVICE_REQUEST", {
      ticketId: requestId,
      toStatus: "CLOSED",
      version: resolved.version,
      correlationId: "corr-srq-close-ok",
    });
    expect(closed.status).toBe("CLOSED");
    expect(closed.closedAt).not.toBeNull();

    // Reopen without reason blocked (422); reopen with valid reason succeeds -> REOPENED
    await expect(
      transitionTicketStatus(prisma, req1Ctx, "SERVICE_REQUEST", {
        ticketId: requestId,
        toStatus: "REOPENED",
        reason: "no",
        version: closed.version,
        correlationId: "corr-srq-reopen-short",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "REOPEN_REASON_REQUIRED" });

    const reopened = await transitionTicketStatus(prisma, req1Ctx, "SERVICE_REQUEST", {
      ticketId: requestId,
      toStatus: "REOPENED",
      reason: "PC nomor 29 dan 30 belum terpasang driver JDBC PostgreSQL.",
      version: closed.version,
      correlationId: "corr-srq-reopen-ok",
    });
    expect(reopened.status).toBe("REOPENED");

    // Append-only triggers block UPDATE/DELETE on incident_status_history and incident_assignments
    const hist = await prisma.incidentStatusHistory.findFirstOrThrow({
      where: { serviceRequestId: requestId },
    });
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM incident_status_history WHERE id = '${hist.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);

    const asgn = await prisma.incidentAssignment.findFirstOrThrow({
      where: { serviceRequestId: requestId },
    });
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE incident_assignments SET notes = 'FORGED' WHERE id = '${asgn.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);
  });

  it("M3-INT-05: enforces IDOR protection, internal note separation, auditor read-only, and private evidence attachments", async () => {
    // Assign incident to tech1 first
    const incDetail = await getTicketDetail(prisma, labHead1Ctx, "INCIDENT", incidentId);
    await assignTicket(prisma, labHead1Ctx, "INCIDENT", {
      ticketId: incidentId,
      assignedToId: tech1Ctx.userId,
      version: incDetail.version,
      correlationId: "corr-inc-assign-t1",
    });

    // IDOR: Requester 2 CANNOT list or read Requester 1's incident
    const req2List = await listTickets(prisma, req2Ctx, "INCIDENT");
    expect(req2List.items).toHaveLength(0);
    await expect(
      getTicketDetail(prisma, req2Ctx, "INCIDENT", incidentId),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    // Cross-unit IDOR: LAB_HEAD of Unit 2 CANNOT read or assign Unit 1 incident
    await expect(
      getTicketDetail(prisma, labHead2Ctx, "INCIDENT", incidentId),
    ).rejects.toMatchObject({ statusCode: 403, code: "UNIT_SCOPE_DENIED" });

    // Auditor CAN read incident + internal notes, CANNOT mutate or comment (SOD-03)
    await expect(
      addTicketComment(prisma, auditorCtx, "INCIDENT", {
        ticketId: incidentId,
        body: "Auditor mencoba menulis komentar.",
        correlationId: "corr-aud-comment-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });

    // Technician posts internal worklog note + Requester 1 posts public comment
    const internalComment = await addTicketComment(prisma, tech1Ctx, "INCIDENT", {
      ticketId: incidentId,
      body: "INTERNAL ONLY: Kabel SATA kendor dan SMART menunjukkan bad sector awal.",
      isInternal: true,
      isWorklog: true,
      durationMinutes: 25,
      correlationId: "corr-inc-internal-note",
    });
    expect(internalComment.isInternal).toBe(true);

    // Requester 1 CANNOT post internal note -> 403
    await expect(
      addTicketComment(prisma, req1Ctx, "INCIDENT", {
        ticketId: incidentId,
        body: "Coba buat internal note",
        isInternal: true,
        correlationId: "corr-req-internal-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "INTERNAL_NOTE_FORBIDDEN" });

    await addTicketComment(prisma, req1Ctx, "INCIDENT", {
      ticketId: incidentId,
      body: "Terima kasih, saya sudah mencadangkan berkas praktikum.",
      correlationId: "corr-req-public-comment",
    });

    // Requester 1 detail view MUST NOT leak the internal note, while Auditor & Tech see both!
    const req1View = await getTicketDetail(prisma, req1Ctx, "INCIDENT", incidentId);
    expect(req1View.comments).toHaveLength(1);
    expect(req1View.comments[0]!.isInternal).toBe(false);

    const audView = await getTicketDetail(prisma, auditorCtx, "INCIDENT", incidentId);
    expect(audView.comments).toHaveLength(2);

    // Append-only trigger blocks DELETE on incident_comments
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM incident_comments WHERE id = '${internalComment.id}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);

    // Private evidence attachment via F0 StorageAdapter
    const pdfBuffer = Buffer.from("%PDF-1.7\nScreenshot Diagnostik NVMe Lab 01\n", "ascii");
    const attached = await attachTicketEvidence(
      prisma,
      tech1Ctx,
      "INCIDENT",
      {
        ticketId: incidentId,
        title: "Hasil Diagnostik NVMe Workstation 10",
        fileName: "diagnostik-nvme.pdf",
        mimeType: "application/pdf",
        buffer: pdfBuffer,
        ipAddress: "127.0.2.4",
        correlationId: "corr-inc-attach",
      },
      storageAdapter,
    );
    expect(attached.version.sha256Checksum).toMatch(/^[a-f0-9]{64}$/);

    // Requester 1 (ticket owner) CAN download ticket attachment with verified SHA-256
    const dlOwner = await downloadEvidence(
      prisma,
      req1Ctx,
      {
        evidenceId: attached.record.id,
        ipAddress: "127.0.2.6",
        correlationId: "corr-inc-dl-owner",
      },
      storageAdapter,
    );
    expect(dlOwner.buffer.equals(pdfBuffer)).toBe(true);

    // Requester 2 (other user) DENIED downloading Requester 1's ticket attachment -> 403
    await expect(
      downloadEvidence(
        prisma,
        req2Ctx,
        {
          evidenceId: attached.record.id,
          ipAddress: "127.0.2.7",
          correlationId: "corr-inc-dl-other-deny",
        },
        storageAdapter,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "EVIDENCE_ACCESS_DENIED" });
  });

  it("M3-INT-06: preserves unbroken tamper-evident F0 audit hash chain across all F0 + M2 + M3 operations", async () => {
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThanOrEqual(30);
  });
});
