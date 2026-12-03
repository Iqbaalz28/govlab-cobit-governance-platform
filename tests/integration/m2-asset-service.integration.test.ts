import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loginFailureRateLimiter } from "@/server/domain/security/rate-limiter";
import { verifyPersistedAuditChain } from "@/server/infrastructure/audit/audit-service";
import { loginWithEmailPassword } from "@/server/application/identity/auth-service";
import {
  validateSessionToken,
  type AuthenticatedContext,
} from "@/server/application/identity/session-service";
import { createUserAccount } from "@/server/application/identity/user-service";
import {
  createAsset,
  createAssetCategory,
  getAssetDetail,
  listAssetEvents,
  listAssets,
  transitionAssetStatus,
  updateAsset,
  updateAssetCategory,
} from "@/server/application/m2/asset-service";
import {
  assignMaintenanceTechnician,
  createMaintenanceRecord,
  getMaintenanceDetail,
  updateMaintenanceStatus,
} from "@/server/application/m2/maintenance-service";
import {
  createService,
  createServiceCalendar,
  createSlaDefinition,
  getServiceDetail,
  listServices,
  transitionServiceStatus,
  updateServiceCalendar,
  updateSlaDefinition,
} from "@/server/application/m2/service-catalog-service";
import { runF0Seed } from "../../prisma/seed";
import { bootstrapInitialAdmin } from "../../prisma/bootstrap-admin";

const TEST_DB_URL = process.env.DATABASE_URL ?? "";
if (!TEST_DB_URL.includes("_test")) {
  throw new Error(
    `Refusing to run M2 PostgreSQL integration tests against non-test DB: "${TEST_DB_URL}".`,
  );
}

const prisma = new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
});

let unit1Id = "";
let unit2Id = "";
let defaultCalendarId = "";
let adminCtx: AuthenticatedContext;
let labHead1Ctx: AuthenticatedContext;
let labHead2Ctx: AuthenticatedContext;
let tech1Ctx: AuthenticatedContext;
let tech2Ctx: AuthenticatedContext;
let requester1Ctx: AuthenticatedContext;
let auditorCtx: AuthenticatedContext;

async function resetTestDb(): Promise<void> {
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

async function loginAs(email: string, password: string, ip: string): Promise<AuthenticatedContext> {
  const res = await loginWithEmailPassword(prisma, {
    email,
    password,
    ipAddress: ip,
    correlationId: `corr-login-${email}`,
  });
  const ctx = await validateSessionToken(prisma, res.rawToken);
  if (!ctx) throw new Error(`Failed to validate session for ${email}`);
  return ctx;
}

beforeAll(async () => {
  loginFailureRateLimiter.clearAll();
  await resetTestDb();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Sprint 2 M2 IT Asset & Service Management — Real PostgreSQL Integration & Security Suite", () => {
  it("M2-INT-01: runs idempotent F0+M2 seed twice and sets up multi-unit RBAC actors cleanly", async () => {
    await runF0Seed(prisma);
    await runF0Seed(prisma);

    const [permCount, catCount, calCount, assetCount] = await Promise.all([
      prisma.permission.count(),
      prisma.assetCategory.count(),
      prisma.serviceCalendar.count(),
      prisma.asset.count(),
    ]);
    expect(permCount).toBe(115);
    expect(catCount).toBe(4);
    expect(calCount).toBe(1);
    expect(assetCount).toBe(0);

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
        name: "Laboratorium Jaringan 02",
        location: "Gedung B",
      },
    });
    unit1Id = unit1.id;
    unit2Id = unit2.id;

    const cal = await prisma.serviceCalendar.findFirstOrThrow({
      where: { organizationId: org.id },
    });
    defaultCalendarId = cal.id;

    await bootstrapInitialAdmin(prisma, {
      email: "admin@govlab.test",
      fullName: "Super Admin M2",
      password: "GovLab#M2Admin2026",
    });
    adminCtx = await loginAs("admin@govlab.test", "GovLab#M2Admin2026", "127.0.1.1");

    // Provision actors across Unit 1, Unit 2, and cross-unit Internal Auditor
    await createUserAccount(prisma, adminCtx, {
      fullName: "Kepala Lab 01",
      email: "labhead1@govlab.test",
      password: "GovLab#M2Head12026",
      defaultUnitId: unit1Id,
      initialRoleCode: "LAB_HEAD",
      correlationId: "corr-u-lh1",
    });
    await createUserAccount(prisma, adminCtx, {
      fullName: "Kepala Lab 02",
      email: "labhead2@govlab.test",
      password: "GovLab#M2Head22026",
      defaultUnitId: unit2Id,
      initialRoleCode: "LAB_HEAD",
      correlationId: "corr-u-lh2",
    });
    await createUserAccount(prisma, adminCtx, {
      fullName: "Teknisi Lab 01 A",
      email: "tech1@govlab.test",
      password: "GovLab#M2Tech12026",
      defaultUnitId: unit1Id,
      initialRoleCode: "TECHNICIAN",
      correlationId: "corr-u-t1",
    });
    await createUserAccount(prisma, adminCtx, {
      fullName: "Teknisi Lab 01 B",
      email: "tech2@govlab.test",
      password: "GovLab#M2Tech22026",
      defaultUnitId: unit1Id,
      initialRoleCode: "TECHNICIAN",
      correlationId: "corr-u-t2",
    });
    await createUserAccount(prisma, adminCtx, {
      fullName: "Mahasiswa Lab 01",
      email: "req1@govlab.test",
      password: "GovLab#M2Req12026",
      defaultUnitId: unit1Id,
      initialRoleCode: "REQUESTER",
      correlationId: "corr-u-r1",
    });
    await createUserAccount(prisma, adminCtx, {
      fullName: "Auditor Internal",
      email: "auditor@govlab.test",
      password: "GovLab#M2Audit2026",
      defaultUnitId: unit1Id,
      initialRoleCode: "INTERNAL_AUDITOR",
      correlationId: "corr-u-aud",
    });

    labHead1Ctx = await loginAs("labhead1@govlab.test", "GovLab#M2Head12026", "127.0.1.2");
    labHead2Ctx = await loginAs("labhead2@govlab.test", "GovLab#M2Head22026", "127.0.1.3");
    tech1Ctx = await loginAs("tech1@govlab.test", "GovLab#M2Tech12026", "127.0.1.4");
    tech2Ctx = await loginAs("tech2@govlab.test", "GovLab#M2Tech22026", "127.0.1.5");
    requester1Ctx = await loginAs("req1@govlab.test", "GovLab#M2Req12026", "127.0.1.6");
    auditorCtx = await loginAs("auditor@govlab.test", "GovLab#M2Audit2026", "127.0.1.7");
  });

  it("M2-INT-02: manages asset categories, blocks duplicates, and rejects asset registration with inactive category", async () => {
    const cat = await createAssetCategory(prisma, labHead1Ctx, {
      code: "IOT-KIT",
      name: "Perangkat IoT Praktikum",
      description: "Mikrokontroler dan sensor lab",
      correlationId: "corr-cat-create",
    });
    expect(cat.code).toBe("IOT-KIT");

    // Duplicate category code rejected (409)
    await expect(
      createAssetCategory(prisma, labHead1Ctx, {
        code: "iot-kit",
        name: "Duplikat",
        correlationId: "corr-cat-dup",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "CATEGORY_CODE_EXISTS" });

    // Deactivate category -> cannot create asset using inactive category (422)
    const deactivated = await updateAssetCategory(prisma, labHead1Ctx, {
      categoryId: cat.id,
      isActive: false,
      expectedVersion: cat.version,
      correlationId: "corr-cat-deact",
    });
    expect(deactivated.isActive).toBe(false);

    await expect(
      createAsset(prisma, labHead1Ctx, {
        orgUnitId: unit1Id,
        categoryId: cat.id,
        assetTag: "LAB01-IOT-001",
        name: "Kit Sensor 01",
        ownerId: labHead1Ctx.userId,
        correlationId: "corr-asset-inact-cat",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "INACTIVE_ASSET_CATEGORY" });
  });

  let primaryAssetId = "";

  it("M2-INT-03: creates asset with atomic asset_events + audit_logs, blocks duplicate tag/serial, enforces optimistic locking and append-only asset_events", async () => {
    const pcCat = await prisma.assetCategory.findFirstOrThrow({
      where: { code: "PC-DESK" },
    });

    const asset = await createAsset(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      categoryId: pcCat.id,
      assetTag: "LAB01-PC-001",
      serialNo: "SN-DELL-2026-001",
      name: "Workstation Praktikum 01",
      manufacturer: "Dell",
      model: "OptiPlex 7010",
      locationDetail: "Meja A1",
      ownerId: labHead1Ctx.userId,
      initialStatus: "DRAFT",
      correlationId: "corr-asset-create-1",
    });
    primaryAssetId = asset.id;
    expect(asset.status).toBe("DRAFT");
    expect(asset.version).toBe(1);

    // Duplicate asset_tag rejected (409)
    await expect(
      createAsset(prisma, labHead1Ctx, {
        orgUnitId: unit1Id,
        categoryId: pcCat.id,
        assetTag: "lab01-pc-001",
        name: "Duplikat Tag",
        ownerId: labHead1Ctx.userId,
        correlationId: "corr-asset-dup-tag",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "DUPLICATE_ASSET_TAG" });

    // Duplicate serial_no rejected (409)
    await expect(
      createAsset(prisma, labHead1Ctx, {
        orgUnitId: unit1Id,
        categoryId: pcCat.id,
        assetTag: "LAB01-PC-002",
        serialNo: "SN-DELL-2026-001",
        name: "Duplikat Serial",
        ownerId: labHead1Ctx.userId,
        correlationId: "corr-asset-dup-serial",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "DUPLICATE_SERIAL_NO" });

    // Optimistic concurrency: update succeeds (version 1 -> 2), stale version 1 fails (409)
    const updated = await updateAsset(prisma, labHead1Ctx, {
      assetId: primaryAssetId,
      locationDetail: "Meja B3",
      version: 1,
      correlationId: "corr-asset-upd-1",
    });
    expect(updated.version).toBe(2);

    await expect(
      updateAsset(prisma, labHead1Ctx, {
        assetId: primaryAssetId,
        locationDetail: "Meja Stale",
        version: 1,
        correlationId: "corr-asset-stale",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "VERSION_CONFLICT" });

    // Append-only trigger on asset_events blocks UPDATE and DELETE
    const events = await listAssetEvents(prisma, labHead1Ctx, primaryAssetId);
    expect(events.items.length).toBe(2); // ASSET_REGISTERED + ASSET_LOCATION_CHANGED
    const firstEventId = events.items[0]!.id;

    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE asset_events SET notes = 'FORGED' WHERE id = '${firstEventId}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM asset_events WHERE id = '${firstEventId}'::uuid;`,
      ),
    ).rejects.toThrow(/append-only/i);
  });

  it("M2-INT-04: enforces asset lifecycle transitions, RBAC for RETIRED, and cross-unit IDOR + auditor read-only isolation", async () => {
    // Transition DRAFT -> ACTIVE
    const activeAsset = await transitionAssetStatus(prisma, labHead1Ctx, {
      assetId: primaryAssetId,
      toStatus: "ACTIVE",
      reason: "Aset selesai diuji dan siap dipakai praktikum.",
      version: 2,
      correlationId: "corr-asset-activate",
    });
    expect(activeAsset.status).toBe("ACTIVE");
    expect(activeAsset.version).toBe(3);

    // Technician CANNOT retire asset (lacks m2.assets.manage) -> 403
    await expect(
      transitionAssetStatus(prisma, tech1Ctx, {
        assetId: primaryAssetId,
        toStatus: "RETIRED",
        reason: "Mencoba menghentikan aset tanpa izin manage.",
        version: 3,
        correlationId: "corr-tech-retire-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    // Cross-unit IDOR: LAB_HEAD of Unit 2 CANNOT read or update Unit 1 asset -> 403 UNIT_SCOPE_DENIED
    await expect(
      getAssetDetail(prisma, labHead2Ctx, primaryAssetId),
    ).rejects.toMatchObject({ statusCode: 403, code: "UNIT_SCOPE_DENIED" });

    await expect(
      updateAsset(prisma, labHead2Ctx, {
        assetId: primaryAssetId,
        locationDetail: "Cross Unit Hijack",
        version: 3,
        correlationId: "corr-idor-update",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "UNIT_SCOPE_DENIED" });

    // Unit 2 listAssets sees 0 Unit 1 assets
    const unit2List = await listAssets(prisma, labHead2Ctx);
    expect(unit2List.items).toHaveLength(0);

    // INTERNAL_AUDITOR can read cross-unit asset detail, but CANNOT mutate (SOD-03)
    const auditorView = await getAssetDetail(prisma, auditorCtx, primaryAssetId);
    expect(auditorView.assetTag).toBe("LAB01-PC-001");

    await expect(
      updateAsset(prisma, auditorCtx, {
        assetId: primaryAssetId,
        notes: "Auditor mutating operational asset",
        version: 3,
        correlationId: "corr-aud-mutate-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });
  });

  it("M2-INT-05: enforces maintenance scheduling, assignment RBAC, status workflow, and atomic asset status sync", async () => {
    // LAB_HEAD schedules preventive maintenance assigned to tech1
    const maint = await createMaintenanceRecord(prisma, labHead1Ctx, {
      assetId: primaryAssetId,
      technicianId: tech1Ctx.userId,
      maintenanceType: "PREVENTIVE",
      summary: "Pembersihan kipas pendingin dan pemeriksaan SSD",
      correlationId: "corr-maint-create",
    });
    expect(maint.status).toBe("SCHEDULED");

    // Cross-unit LAB_HEAD 2 cannot view Unit 1 maintenance -> 403
    await expect(
      getMaintenanceDetail(prisma, labHead2Ctx, maint.id),
    ).rejects.toMatchObject({ statusCode: 403, code: "UNIT_SCOPE_DENIED" });

    // Unassigned tech2 cannot start tech1's maintenance -> 403
    await expect(
      updateMaintenanceStatus(prisma, tech2Ctx, {
        maintenanceId: maint.id,
        toStatus: "IN_PROGRESS",
        version: maint.version,
        correlationId: "corr-maint-wrong-tech",
      }),
    ).rejects.toMatchObject({
      statusCode: 403,
      code: "MAINTENANCE_NOT_ASSIGNED_TO_ACTOR",
    });

    // Reassign to tech2 by LAB_HEAD 1 (has m2.maintenance.assign)
    const reassigned = await assignMaintenanceTechnician(prisma, labHead1Ctx, {
      maintenanceId: maint.id,
      technicianId: tech2Ctx.userId,
      version: maint.version,
      correlationId: "corr-maint-assign",
    });
    expect(reassigned.technicianId).toBe(tech2Ctx.userId);

    // tech2 starts maintenance -> asset automatically transitions ACTIVE -> IN_REPAIR
    const inProg = await updateMaintenanceStatus(prisma, tech2Ctx, {
      maintenanceId: maint.id,
      toStatus: "IN_PROGRESS",
      version: reassigned.version,
      correlationId: "corr-maint-start",
    });
    expect(inProg.status).toBe("IN_PROGRESS");

    const assetDuringRepair = await getAssetDetail(prisma, labHead1Ctx, primaryAssetId);
    expect(assetDuringRepair.status).toBe("IN_REPAIR");

    // Completing without resultNotes blocked (422)
    await expect(
      updateMaintenanceStatus(prisma, tech2Ctx, {
        maintenanceId: maint.id,
        toStatus: "COMPLETED",
        resultNotes: "ok",
        version: inProg.version,
        correlationId: "corr-maint-short-notes",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "RESULT_NOTES_REQUIRED" });

    // Complete with valid resultNotes -> asset restored IN_REPAIR -> ACTIVE + asset_event logged
    const completed = await updateMaintenanceStatus(prisma, tech2Ctx, {
      maintenanceId: maint.id,
      toStatus: "COMPLETED",
      resultNotes: "Kipas dibersihkan, pasta termal diganti, suhu normal 42C.",
      assetConditionAfter: "GOOD",
      restoreAssetToActive: true,
      version: inProg.version,
      correlationId: "corr-maint-complete",
    });
    expect(completed.status).toBe("COMPLETED");

    const assetAfterRepair = await getAssetDetail(prisma, labHead1Ctx, primaryAssetId);
    expect(assetAfterRepair.status).toBe("ACTIVE");
    expect(
      assetAfterRepair.events.some((e) => e.eventType === "MAINTENANCE_COMPLETED"),
    ).toBe(true);

    // Retire asset -> subsequent maintenance creation blocked (422 ASSET_RETIRED_READONLY)
    const retired = await transitionAssetStatus(prisma, labHead1Ctx, {
      assetId: primaryAssetId,
      toStatus: "RETIRED",
      reason: "Akhir masa pakai perangkat keras lab 2026.",
      version: assetAfterRepair.version,
      correlationId: "corr-asset-retire",
    });
    expect(retired.status).toBe("RETIRED");

    await expect(
      createMaintenanceRecord(prisma, labHead1Ctx, {
        assetId: primaryAssetId,
        maintenanceType: "INSPECTION",
        summary: "Mencoba perawatan pada aset pensiun",
        correlationId: "corr-maint-retired-asset",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "ASSET_RETIRED_READONLY" });
  });

  it("M2-INT-06: enforces service calendars, BR-RULE-08 service activation SLA gate, SLA definitions, and requester visibility", async () => {
    // Invalid timezone rejected (422)
    await expect(
      createServiceCalendar(prisma, labHead1Ctx, {
        name: "Kalender Invalid",
        timezone: "Invalid/Zone",
        workingHours: [{ dayOfWeek: 1, startTime: "08:00", endTime: "17:00" }],
        correlationId: "corr-cal-bad-tz",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "INVALID_TIMEZONE" });

    // Create valid custom calendar & update with holidays
    const customCal = await createServiceCalendar(prisma, labHead1Ctx, {
      name: "Kalender Lab Shift Praktikum",
      timezone: "Asia/Jakarta",
      workingHours: [
        { dayOfWeek: 1, startTime: "07:30", endTime: "18:00" },
        { dayOfWeek: 2, startTime: "07:30", endTime: "18:00" },
      ],
      holidays: [{ date: "2026-08-17", name: "Hari Kemerdekaan RI" }],
      correlationId: "corr-cal-create",
    });
    const updatedCal = await updateServiceCalendar(prisma, labHead1Ctx, {
      calendarId: customCal.id,
      exceptions: [
        {
          date: "2026-12-24",
          closed: false,
          startTime: "08:00",
          endTime: "12:00",
          reason: "Layanan terbatas akhir semester",
        },
      ],
      version: customCal.version,
      correlationId: "corr-cal-update",
    });
    expect(updatedCal.version).toBe(2);

    // Create service (starts as DRAFT)
    const service = await createService(prisma, labHead1Ctx, {
      orgUnitId: unit1Id,
      code: "SVC-LAB-NET",
      name: "Dukungan Jaringan Laboratorium",
      category: "Infrastruktur",
      description: "Layanan konektivitas LAN dan VLAN praktikum lab komputer.",
      ownerId: labHead1Ctx.userId,
      defaultCalendarId: customCal.id,
      availabilityTarget: "Senin-Selasa 07:30-18:00 WIB",
      correlationId: "corr-svc-create",
    });
    expect(service.status).toBe("DRAFT");

    // Requester CANNOT see DRAFT service in list or detail
    const reqListDraft = await listServices(prisma, requester1Ctx);
    expect(reqListDraft.items).toHaveLength(0);
    await expect(
      getServiceDetail(prisma, requester1Ctx, service.id),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });

    // BR-RULE-08: Activating service WITHOUT an active SLA definition MUST FAIL (422 SERVICE_NOT_READY)
    await expect(
      transitionServiceStatus(prisma, labHead1Ctx, {
        serviceId: service.id,
        toStatus: "ACTIVE",
        version: service.version,
        correlationId: "corr-svc-activate-no-sla",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "SERVICE_NOT_READY" });

    // Invalid SLA (resolution < response) rejected (422)
    await expect(
      createSlaDefinition(prisma, labHead1Ctx, {
        serviceId: service.id,
        calendarId: defaultCalendarId,
        slaCode: "SLA-NET-BAD",
        name: "SLA Tidak Valid",
        priority: "HIGH",
        responseTargetMinutes: 120,
        resolutionTargetMinutes: 60,
        correlationId: "corr-sla-bad",
      }),
    ).rejects.toMatchObject({ statusCode: 422, code: "INVALID_SLA_TARGET" });

    // Create valid SLA definition
    const sla = await createSlaDefinition(prisma, labHead1Ctx, {
      serviceId: service.id,
      calendarId: customCal.id,
      slaCode: "SLA-NET-HIGH",
      name: "Target Dukungan Jaringan Prioritas Tinggi",
      priority: "HIGH",
      responseTargetMinutes: 30,
      resolutionTargetMinutes: 240,
      correlationId: "corr-sla-create",
    });
    expect(sla.slaCode).toBe("SLA-NET-HIGH");

    // Now activating service succeeds!
    const activeService = await transitionServiceStatus(prisma, labHead1Ctx, {
      serviceId: service.id,
      toStatus: "ACTIVE",
      version: service.version,
      correlationId: "corr-svc-activate-ok",
    });
    expect(activeService.status).toBe("ACTIVE");

    // Deactivating the LAST active SLA on an ACTIVE service is blocked (422)
    await expect(
      updateSlaDefinition(prisma, labHead1Ctx, {
        slaId: sla.id,
        isActive: false,
        version: sla.version,
        correlationId: "corr-sla-deact-last",
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "LAST_ACTIVE_SLA_ON_ACTIVE_SERVICE",
    });

    // Requester NOW sees ACTIVE service (without internal admin owner field)
    const reqListActive = await listServices(prisma, requester1Ctx);
    expect(reqListActive.items).toHaveLength(1);
    expect(
      (reqListActive.items[0] as unknown as Record<string, unknown>).ownerId,
    ).toBeUndefined();

    // Auditor can read service detail, cannot activate/deactivate (SOD-03)
    const audSvc = await getServiceDetail(prisma, auditorCtx, service.id);
    expect(audSvc.code).toBe("SVC-LAB-NET");
    await expect(
      transitionServiceStatus(prisma, auditorCtx, {
        serviceId: service.id,
        toStatus: "INACTIVE",
        version: activeService.version,
        correlationId: "corr-aud-svc-deny",
      }),
    ).rejects.toMatchObject({ statusCode: 403, code: "SOD_VIOLATION" });
  });

  it("M2-INT-07: preserves unbroken F0 tamper-evident audit hash chain across all F0 + M2 operations", async () => {
    const chain = await verifyPersistedAuditChain(prisma);
    expect(chain.valid).toBe(true);
    expect(chain.checkedCount).toBeGreaterThanOrEqual(25);
  });
});
