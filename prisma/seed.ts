/**
 * GOVLAB — Deterministic Idempotent F0 Seed (Sprint 1)
 *
 * Rules (intruksi4.md Part 6.5 & Part 12):
 * - Idempotent and version-controlled.
 * - Seeds ONLY: 6 canonical roles, approved permissions, role-permission mappings,
 *   global audit chain head, base development org/unit, and publicly verified ISACA
 *   framework version metadata (COBIT 7 vs COBIT 2019 Historical Comparator).
 * - NO hardcoded admin user or default password (use prisma/bootstrap-admin.ts).
 * - NO fabricated business records and NO unverified COBIT 7 objectives/activities.
 */

import { PrismaClient } from "@prisma/client";
import {
  CANONICAL_ROLES,
  PERMISSION_CATALOG,
  ROLE_PERMISSION_MATRIX,
} from "../src/server/domain/rbac/catalog";

export async function runF0Seed(prisma: PrismaClient): Promise<void> {
  // 1. Seed Audit Chain Head
  await prisma.auditChainHead.upsert({
    where: { chainKey: "global" },
    update: {},
    create: { chainKey: "global", lastSequence: BigInt(0), lastHash: null },
  });

  // 2. Seed 6 Canonical Roles
  const roleIdByCode = new Map<string, string>();
  for (const roleDef of CANONICAL_ROLES) {
    const role = await prisma.role.upsert({
      where: { code: roleDef.code },
      update: { name: roleDef.name, description: roleDef.description },
      create: {
        code: roleDef.code,
        name: roleDef.name,
        description: roleDef.description,
      },
    });
    roleIdByCode.set(role.code, role.id);
  }

  // 3. Seed Granular Permissions
  const permIdByCode = new Map<string, string>();
  for (const permDef of PERMISSION_CATALOG) {
    const perm = await prisma.permission.upsert({
      where: { code: permDef.code },
      update: {
        module: permDef.module,
        resource: permDef.resource,
        action: permDef.action,
        description: permDef.description,
      },
      create: {
        code: permDef.code,
        module: permDef.module,
        resource: permDef.resource,
        action: permDef.action,
        description: permDef.description,
      },
    });
    permIdByCode.set(perm.code, perm.id);
  }

  // 4. Seed Role-Permission Relationships (deterministic sync per canonical role)
  for (const [roleCode, permCodes] of Object.entries(ROLE_PERMISSION_MATRIX)) {
    const roleId = roleIdByCode.get(roleCode);
    if (!roleId) continue;
    const desiredPermIds: string[] = [];
    for (const permCode of permCodes) {
      const permissionId = permIdByCode.get(permCode);
      if (!permissionId) continue;
      desiredPermIds.push(permissionId);
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId, permissionId } },
        update: {},
        create: { roleId, permissionId },
      });
    }
    await prisma.rolePermission.deleteMany({
      where: {
        roleId,
        permissionId: { notIn: desiredPermIds },
      },
    });
  }

  // 5. Seed Base Development Organization & Default Computer Lab Unit (SYNTHETIC_DEMO)
  const org = await prisma.organization.upsert({
    where: { code: "GOVLAB-LAB-PT" },
    update: {},
    create: {
      code: "GOVLAB-LAB-PT",
      name: "Laboratorium Komputer Perguruan Tinggi (Baseline F0)",
      description:
        "Entitas organisasi baseline untuk konteks tata kelola layanan TI laboratorium komputer.",
      timezone: "Asia/Jakarta",
      caseStudyMode: "SYNTHETIC_DEMO",
    },
  });

  await prisma.organizationalUnit.upsert({
    where: { organizationId_code: { organizationId: org.id, code: "LAB-KOMP-01" } },
    update: {},
    create: {
      organizationId: org.id,
      code: "LAB-KOMP-01",
      name: "Laboratorium Komputer 01",
      location: "Gedung Fakultas",
      status: "ACTIVE",
    },
  });

  // 6. Seed Publicly Verified ISACA Framework Version Metadata ONLY (DEC-008 Compliant)
  // NOTE: Zero unverified COBIT 7 objectives or activities are seeded here.
  const cobit7 = await prisma.frameworkVersion.upsert({
    where: { name_versionLabel: { name: "COBIT", versionLabel: "COBIT 7" } },
    update: {},
    create: {
      name: "COBIT",
      versionLabel: "COBIT 7",
      publisher: "ISACA",
      releaseDate: new Date("2026-11-19"),
      officialUrl: "https://www.isaca.org/en/resources/cobit",
      isPrimary: true,
      isHistoricalComparator: false,
    },
  });

  await prisma.frameworkVersion.upsert({
    where: {
      name_versionLabel: {
        name: "COBIT",
        versionLabel: "COBIT 2019 (Historical Comparator)",
      },
    },
    update: {},
    create: {
      name: "COBIT",
      versionLabel: "COBIT 2019 (Historical Comparator)",
      publisher: "ISACA",
      releaseDate: new Date("2018-11-01"),
      officialUrl: "https://www.isaca.org/resources/cobit",
      isPrimary: false,
      isHistoricalComparator: true,
    },
  });

  // Publicly verified ISACA COBIT 7 Launch Announcement reference (NOT individual unverified objectives)
  await prisma.frameworkReference.upsert({
    where: {
      frameworkVersionId_referenceCode: {
        frameworkVersionId: cobit7.id,
        referenceCode: "ISACA-COBIT7-LAUNCH-2026",
      },
    },
    update: {},
    create: {
      frameworkVersionId: cobit7.id,
      referenceCode: "ISACA-COBIT7-LAUNCH-2026",
      title: "ISACA COBIT 7 Official Launch Announcement (19 November 2026)",
      summaryOriginal:
        "Rilis resmi publik ISACA yang mengumumkan peluncuran COBIT 7 dengan 5 domain, 40 objectives, 3-step design workflow, 2 design factors baru, model asesmen 3-tier (Board-Level, High-Level, Detailed), serta skema Basic/Premium Digital Platform.",
      officialSourceUrl:
        "https://www.isaca.org/about-us/newsroom/press-releases/2026/isaca-launches-updated-cobit-7-with-enhanced-assessment-model-and-modern-digital-platform",
      pageOrSection: "Official ISACA Press Release (2026-11-19)",
      accessClassification: "PUBLIC",
      verificationStatus: "PARTIALLY_VERIFIED",
      sourceNotes:
        "Informasi publik terkonfirmasi; verifikasi detail 11 objectives dan sub-praktik tetap menunggu login manual ISACA COBIT 7 Basic Access (DEC-008).",
    },
  });

  // 7. Seed M2 Minimal Master Reference Metadata (Idempotent, Zero Fabricated Assets)
  const baselineCategories = [
    {
      code: "PC-DESK",
      name: "Komputer Desktop Lab",
      description: "Workstation praktikum dan komputer meja laboratorium",
    },
    {
      code: "SRV",
      name: "Server & Virtualisasi",
      description: "Server fisik, host virtualisasi, dan penyimpanan lab",
    },
    {
      code: "NET",
      name: "Perangkat Jaringan",
      description: "Switch, router, access point, dan firewall laboratorium",
    },
    {
      code: "LAB-EQ",
      name: "Perangkat Pendukung Lab",
      description: "Proyektor, UPS, printer, dan periferal operasional",
    },
  ] as const;

  for (const cat of baselineCategories) {
    await prisma.assetCategory.upsert({
      where: { organizationId_code: { organizationId: org.id, code: cat.code } },
      update: {},
      create: {
        organizationId: org.id,
        code: cat.code,
        name: cat.name,
        description: cat.description,
        isActive: true,
      },
    });
  }

  await prisma.serviceCalendar.upsert({
    where: {
      organizationId_name: {
        organizationId: org.id,
        name: "Kalender Operasional Lab Standar (WIB)",
      },
    },
    update: {},
    create: {
      organizationId: org.id,
      name: "Kalender Operasional Lab Standar (WIB)",
      timezone: "Asia/Jakarta",
      workingHoursJson: [
        { dayOfWeek: 1, startTime: "08:00", endTime: "17:00" },
        { dayOfWeek: 2, startTime: "08:00", endTime: "17:00" },
        { dayOfWeek: 3, startTime: "08:00", endTime: "17:00" },
        { dayOfWeek: 4, startTime: "08:00", endTime: "17:00" },
        { dayOfWeek: 5, startTime: "08:00", endTime: "17:00" },
      ],
      holidaysJson: [],
      exceptionsJson: [],
      isActive: true,
    },
  });

  // 8. Seed M4 Minimal Master Reference Metadata (Idempotent, Zero Fabricated Risks)
  // Documented baseline 5x5 matrix per design/02_FINAL_SRS.md BR-RULE-13
  const baselineRiskCategories = [
    {
      code: "OPS",
      name: "Risiko Operasional Laboratorium",
      description: "Gangguan proses praktikum, prosedur operasional, dan kesiapan layanan harian lab.",
    },
    {
      code: "SEC",
      name: "Risiko Keamanan Informasi & Akses",
      description: "Kontrol akses, kerahasiaan akun, konfigurasi keamanan, dan integritas data.",
    },
    {
      code: "INF",
      name: "Risiko Infrastruktur & Perangkat TI",
      description: "Kegagalan perangkat keras, server, jaringan, UPS, dan kapasitas penyimpanan.",
    },
    {
      code: "SRV",
      name: "Risiko Ketersediaan Layanan TI",
      description: "Risiko penurunan ketersediaan layanan katalog atau keterlambatan respons insiden.",
    },
    {
      code: "CMP",
      name: "Risiko Kepatuhan & Tata Kelola",
      description: "Ketidakpatuhan terhadap SOP, kebijakan internal, dokumentasi, atau jejak audit.",
    },
  ] as const;

  for (const rcat of baselineRiskCategories) {
    await prisma.riskCategory.upsert({
      where: { organizationId_code: { organizationId: org.id, code: rcat.code } },
      update: {},
      create: {
        organizationId: org.id,
        code: rcat.code,
        name: rcat.name,
        description: rcat.description,
        isActive: true,
      },
    });
  }

  await prisma.riskRatingMethod.upsert({
    where: {
      organizationId_name_version: {
        organizationId: org.id,
        name: "Matriks Risiko 5x5 Standar GOVLAB",
        version: "1.0",
      },
    },
    update: {},
    create: {
      organizationId: org.id,
      name: "Matriks Risiko 5x5 Standar GOVLAB",
      version: "1.0",
      description:
        "Metode penilaian risiko 5x5 terdokumentasi sesuai SRS BR-RULE-13 (skor = likelihood x impact; 1-4 LOW, 5-9 MEDIUM, 10-15 HIGH, 16-25 CRITICAL).",
      likelihoodScaleJson: [
        { score: 1, label: "Sangat Jarang", description: "Hampir tidak pernah terjadi dalam 1 tahun akademik" },
        { score: 2, label: "Jarang", description: "Kemungkinan kecil terjadi sekali per tahun" },
        { score: 3, label: "Mungkin", description: "Dapat terjadi beberapa kali per semester" },
        { score: 4, label: "Sering", description: "Terjadi secara berulang dalam siklus bulanan" },
        { score: 5, label: "Hampir Pasti", description: "Sangat mungkin terjadi dalam operasi rutin mingguan" },
      ],
      impactScaleJson: [
        { score: 1, label: "Sangat Rendah", description: "Dampak lokal minimal tanpa gangguan praktikum" },
        { score: 2, label: "Rendah", description: "Gangguan minor pada sebagian kecil perangkat/pengguna" },
        { score: 3, label: "Sedang", description: "Menghambat sebagian sesi layanan atau kelas praktikum" },
        { score: 4, label: "Tinggi", description: "Menghentikan layanan utama unit laboratorium atau berdampak keamanan signifikan" },
        { score: 5, label: "Sangat Tinggi", description: "Kegagalan kritis lintas layanan, kehilangan data penting, atau pelanggaran keamanan berat" },
      ],
      matrixFormula: {
        operation: "MULTIPLY",
        minLikelihood: 1,
        maxLikelihood: 5,
        minImpact: 1,
        maxImpact: 5,
        thresholds: [
          { level: "LOW", minScore: 1, maxScore: 4 },
          { level: "MEDIUM", minScore: 5, maxScore: 9 },
          { level: "HIGH", minScore: 10, maxScore: 15 },
          { level: "CRITICAL", minScore: 16, maxScore: 25 },
        ],
      },
      isActive: true,
    },
  });
}

if (import.meta.main) {
  const prisma = new PrismaClient();
  runF0Seed(prisma)
    .then(async () => {
      await prisma.$disconnect();
      process.stdout.write("GOVLAB F0 seed completed idempotently.\n");
    })
    .catch(async (err) => {
      await prisma.$disconnect();
      process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : "Unknown error"}\n`);
      process.exit(1);
    });
}
