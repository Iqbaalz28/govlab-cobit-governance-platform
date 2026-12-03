import { PrismaClient } from "@prisma/client";
import { runF0Seed } from "./seed";
import { bootstrapInitialAdmin } from "./bootstrap-admin";
import { loginWithEmailPassword } from "../src/server/application/identity/auth-service";
import { validateSessionToken } from "../src/server/application/identity/session-service";
import { createUserAccount } from "../src/server/application/identity/user-service";
import { createService, createSlaDefinition, transitionServiceStatus } from "../src/server/application/m2/service-catalog-service";
import { createTicket } from "../src/server/application/m3/ticket-service";
import { createOrganizationalGoal } from "../src/server/application/m7/framework-criteria-service";
import { createAuditSession, transitionAuditSession } from "../src/server/application/m9/audit-session-service";
import { createAuditFinding, reviewAuditFinding } from "../src/server/application/m9/audit-finding-service";

/**
 * Explicit Opt-In SYNTHETIC_DEMO Seeder (Sprint 10 — FR-036 / DEM-01..DEM-07).
 * NEVER invoked by default `db:seed`; requires explicit invocation so `govlab_dev`
 * stays free of simulated records unless intentionally enabled for demonstration.
 */
export async function runSyntheticDemoSeed(prisma: PrismaClient) {
  await runF0Seed(prisma);

  const org = await prisma.organization.findFirstOrThrow({
    where: { code: "GOVLAB-LAB-PT" },
  });
  await prisma.organization.update({
    where: { id: org.id },
    data: { caseStudyMode: "SYNTHETIC_DEMO" },
  });

  const unit1 = await prisma.organizationalUnit.findFirstOrThrow({
    where: { organizationId: org.id, code: "LAB-KOMP-01" },
  });
  const fw = await prisma.frameworkVersion.findFirstOrThrow({
    where: { isPrimary: true },
  });

  const existingAdmin = await prisma.user.findUnique({
    where: { email: "admin.demo@govlab.local" },
  });
  if (!existingAdmin) {
    await bootstrapInitialAdmin(prisma, {
      email: "admin.demo@govlab.local",
      fullName: "Demo Super Admin",
      password: "GovLab#DemoAdmin2026",
    });
  }

  const loginAs = async (email: string, password: string) => {
    const res = await loginWithEmailPassword(prisma, {
      email,
      password,
      ipAddress: "127.0.0.1",
      userAgent: "seed-demo",
      correlationId: `demo-login-${email}`,
    });
    const ctx = await validateSessionToken(prisma, res.rawToken);
    if (!ctx) throw new Error(`Demo session failed for ${email}`);
    return ctx;
  };

  const adminCtx = await loginAs("admin.demo@govlab.local", "GovLab#DemoAdmin2026");

  const ensureDemoUser = async (
    email: string,
    fullName: string,
    role: "GOVERNANCE_MANAGER" | "LAB_HEAD" | "TECHNICIAN" | "REQUESTER" | "INTERNAL_AUDITOR",
  ) => {
    const exists = await prisma.user.findUnique({ where: { email } });
    if (!exists) {
      await createUserAccount(prisma, adminCtx, {
        email,
        fullName,
        password: "GovLab#DemoUser2026",
        defaultUnitId: unit1.id,
        initialRoleCode: role,
        dataClassification: "SYNTHETIC_DEMO",
        correlationId: `demo-user-${email}`,
      });
    }
    return loginAs(email, "GovLab#DemoUser2026");
  };

  const govMgrCtx = await ensureDemoUser("govmgr.demo@govlab.local", "Demo Governance Manager", "GOVERNANCE_MANAGER");
  const labHeadCtx = await ensureDemoUser("labhead.demo@govlab.local", "Demo Kepala Lab 01", "LAB_HEAD");
  await ensureDemoUser("tech.demo@govlab.local", "Demo Teknisi Lab 01", "TECHNICIAN");
  const reqCtx = await ensureDemoUser("req.demo@govlab.local", "Demo Pemohon Layanan", "REQUESTER");
  const audCtx = await ensureDemoUser("auditor.demo@govlab.local", "Demo Internal Auditor", "INTERNAL_AUDITOR");

  // Organizational Goal (M1 / FR-004)
  const existingGoal = await prisma.organizationalGoal.findFirst({
    where: { organizationId: org.id, dataClassification: "SYNTHETIC_DEMO" },
  });
  if (!existingGoal) {
    await createOrganizationalGoal(
      prisma,
      govMgrCtx,
      {
        orgUnitId: unit1.id,
        title: "Menjamin keandalan layanan dan kepatuhan tata kelola laboratorium (SYNTHETIC_DEMO)",
        description: "Tujuan strategis simulasi untuk demonstrasi keterlacakan COBIT 7.",
        priority: "HIGH",
      },
      "demo-goal-1",
    );
  }

  // Active Service + SLA + Incident (M2/M3)
  let svc = await prisma.service.findFirst({
    where: { organizationId: org.id, code: "SVC-DEMO-01" },
  });
  if (!svc) {
    const cal = await prisma.serviceCalendar.findFirstOrThrow();
    const createdSvc = await createService(prisma, labHeadCtx, {
      orgUnitId: unit1.id,
      code: "SVC-DEMO-01",
      name: "Layanan Praktikum Jaringan (Demo)",
      category: "Jaringan",
      description: "Layanan simulasi demonstrasi DSRM GOVLAB.",
      ownerId: labHeadCtx.userId,
      defaultCalendarId: cal.id,
      correlationId: "demo-svc",
    });
    await createSlaDefinition(prisma, labHeadCtx, {
      serviceId: createdSvc.id,
      calendarId: cal.id,
      slaCode: "SLA-DEMO-HIGH",
      name: "SLA Demo High",
      priority: "HIGH",
      responseTargetMinutes: 30,
      resolutionTargetMinutes: 240,
      correlationId: "demo-sla",
    });
    await transitionServiceStatus(prisma, labHeadCtx, {
      serviceId: createdSvc.id,
      toStatus: "ACTIVE",
      version: createdSvc.version,
      correlationId: "demo-svc-act",
    });
    svc = await prisma.service.findUniqueOrThrow({ where: { id: createdSvc.id } });
  }

  const existingInc = await prisma.incident.findFirst({
    where: { organizationId: org.id, dataClassification: "SYNTHETIC_DEMO" },
  });
  if (!existingInc) {
    await createTicket(prisma, reqCtx, "INCIDENT", {
      serviceId: svc.id,
      title: "[DEMO] Gangguan koneksi switch laboratorium",
      description: "Insiden simulasi SYNTHETIC_DEMO untuk skenario DEM-01.",
      category: "NETWORK",
      impact: "HIGH",
      urgency: "MEDIUM",
      dataClassification: "SYNTHETIC_DEMO",
      correlationId: "demo-inc-1",
    });
  }

  // Audit Session + Open Finding (M9)
  const existingSess = await prisma.auditSession.findFirst({
    where: { organizationId: org.id, dataClassification: "SYNTHETIC_DEMO" },
  });
  if (!existingSess) {
    const s = await createAuditSession(
      prisma,
      audCtx,
      {
        orgUnitId: unit1.id,
        frameworkVersionId: fw.id,
        title: "[DEMO] Audit Internal Kepatuhan Lab 01",
        description: "Sesi audit simulasi SYNTHETIC_DEMO untuk demonstrasi DEM-06.",
        scopeNotes: "Kontrol layanan dan operasional Lab 01",
        objective: "Memverifikasi kesiapan kontrol dan tindak lanjut CAPA",
        criteriaNotes: "COBIT 2019 MEA03 & SOP Lab 01",
        methodology: "Inspeksi bukti dan wawancara",
        plannedStartDate: "2026-12-01",
        plannedEndDate: "2026-12-20",
        dataClassification: "SYNTHETIC_DEMO",
      },
      "demo-sess",
    );
    await transitionAuditSession(prisma, audCtx, s.id, { targetStatus: "PLANNED", version: 1 }, "demo-s-plan");
    await transitionAuditSession(prisma, audCtx, s.id, { targetStatus: "IN_PROGRESS", version: 2 }, "demo-s-ip");
    const f = await createAuditFinding(
      prisma,
      audCtx,
      {
        auditSessionId: s.id,
        title: "[DEMO] Dokumentasi uji pemulihan berkala belum lengkap",
        description: "Temuan simulasi SYNTHETIC_DEMO untuk demonstrasi siklus CAPA.",
        criteriaReference: "SOP Backup Lab 01",
        classification: "NON_CONFORMITY",
        severity: "HIGH",
        rootCause: "Jadwal uji pemulihan bulanan belum ditetapkan",
        impact: "Risiko pemulihan layanan tertunda",
        recommendation: "Susun SOP dan unggah bukti uji pemulihan berkala",
        dueDate: "2026-12-28",
      },
      "demo-f-create",
    );
    await reviewAuditFinding(
      prisma,
      audCtx,
      f.id,
      { decision: "APPROVE_PUBLISH", version: 1 },
      "demo-f-pub",
    );
  }

  return { organizationId: org.id, unit1Id: unit1.id, classification: "SYNTHETIC_DEMO" as const };
}

if (import.meta.main) {
  if (process.env.ALLOW_DEMO_SEED !== "true") {
    console.error("Refusing to seed SYNTHETIC_DEMO without ALLOW_DEMO_SEED=true.");
    process.exit(1);
  }
  const prisma = new PrismaClient();
  runSyntheticDemoSeed(prisma)
    .then(() => {
      process.stdout.write("GOVLAB SYNTHETIC_DEMO seed completed cleanly.\n");
    })
    .finally(() => prisma.$disconnect());
}
