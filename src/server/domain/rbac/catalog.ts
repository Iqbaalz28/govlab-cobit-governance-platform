/**
 * Canonical RBAC Catalog — GOVLAB (design/05_RBAC_AND_SOD_DESIGN.md)
 *
 * Exactly 6 canonical roles. Assessor (assessment.execute) and Dispatcher (ticket.assign)
 * are modeled as granular permission capabilities, NOT extra canonical roles.
 */

export const CANONICAL_ROLE_CODES = [
  "SUPER_ADMIN",
  "GOVERNANCE_MANAGER",
  "LAB_HEAD",
  "TECHNICIAN",
  "REQUESTER",
  "INTERNAL_AUDITOR",
] as const;

export type CanonicalRoleCode = (typeof CANONICAL_ROLE_CODES)[number];

export interface RoleDefinition {
  readonly code: CanonicalRoleCode;
  readonly name: string;
  readonly description: string;
}

export const CANONICAL_ROLES: ReadonlyArray<RoleDefinition> = [
  {
    code: "SUPER_ADMIN",
    name: "Super Admin",
    description:
      "Administrator teknis sistem untuk akun, peran, dan konfigurasi organisasi (tanpa kewenangan persetujuan tata kelola/audit).",
  },
  {
    code: "GOVERNANCE_MANAGER",
    name: "IT Governance Manager",
    description:
      "Pengelola kebijakan, Framework Reference Registry, register risiko, KPI, dan evaluasi mandiri internal.",
  },
  {
    code: "LAB_HEAD",
    name: "IT Manager / Lab Head",
    description:
      "Pengelola operasional unit laboratorium: katalog layanan, aset, triage/penugasan tiket, dan persetujuan perubahan.",
  },
  {
    code: "TECHNICIAN",
    name: "IT Support / Technician",
    description:
      "Pelaksana penanganan tiket, pemeliharaan aset, pengajuan & implementasi perubahan, serta pengunggahan bukti kerja.",
  },
  {
    code: "REQUESTER",
    name: "User / Requester",
    description:
      "Pengguna layanan laboratorium (mahasiswa/dosen) untuk pelaporan insiden/permintaan dan pemantauan tiket sendiri.",
  },
  {
    code: "INTERNAL_AUDITOR",
    name: "Internal Auditor",
    description:
      "Peninjau independen bersifat read-only pada data operasional; mencatat temuan audit dan memverifikasi tindakan korektif.",
  },
];

export type StandardAction =
  | "create"
  | "read"
  | "update"
  | "delete"
  | "approve"
  | "assign"
  | "verify"
  | "export"
  | "manage";

export interface PermissionDefinition {
  readonly code: string;
  readonly module: string;
  readonly resource: string;
  readonly action: StandardAction;
  readonly description: string;
}

export const PERMISSION_CATALOG: ReadonlyArray<PermissionDefinition> = [
  // F0 — Identity & Organization
  { code: "f0.users.read", module: "F0", resource: "users", action: "read", description: "Membaca daftar dan profil pengguna sesuai scope" },
  { code: "f0.users.create", module: "F0", resource: "users", action: "create", description: "Membuat akun pengguna baru" },
  { code: "f0.users.update", module: "F0", resource: "users", action: "update", description: "Memperbarui profil dan status aktif/nonaktif akun" },
  { code: "f0.users.manage", module: "F0", resource: "users", action: "manage", description: "Administrasi penuh akun pengguna" },
  { code: "f0.roles.read", module: "F0", resource: "roles", action: "read", description: "Membaca peran kanonik dan daftar permission" },
  { code: "f0.roles.assign", module: "F0", resource: "roles", action: "assign", description: "Menetapkan dan mencabut peran pengguna pada unit" },
  { code: "f0.roles.manage", module: "F0", resource: "roles", action: "manage", description: "Mengelola pemetaan peran dan permission" },
  { code: "f0.org.read", module: "F0", resource: "org", action: "read", description: "Membaca profil organisasi dan unit laboratorium" },
  { code: "f0.org.manage", module: "F0", resource: "org", action: "manage", description: "Mengelola profil organisasi, unit, dan mode klasifikasi data" },

  // F0 — Audit Trail
  { code: "f0.audit_logs.read", module: "F0", resource: "audit_logs", action: "read", description: "Membaca riwayat audit trail sesuai scope" },
  { code: "f0.audit_logs.verify", module: "F0", resource: "audit_logs", action: "verify", description: "Menjalankan verifikasi integritas rantai hash audit log" },
  { code: "f0.audit_logs.export", module: "F0", resource: "audit_logs", action: "export", description: "Mengekspor jejak audit sesuai kewenangan" },

  // F0 — Private Evidence Storage
  { code: "f0.evidence.create", module: "F0", resource: "evidence", action: "create", description: "Mengunggah file bukti ke penyimpanan privat" },
  { code: "f0.evidence.read", module: "F0", resource: "evidence", action: "read", description: "Membaca metadata dan mengunduh bukti terotorisasi" },
  { code: "f0.evidence.update", module: "F0", resource: "evidence", action: "update", description: "Mengunggah versi baru atau memperbarui metadata bukti" },
  { code: "f0.evidence.delete", module: "F0", resource: "evidence", action: "delete", description: "Mengarsipkan bukti sesuai kebijakan retensi" },
  { code: "f0.evidence.verify", module: "F0", resource: "evidence", action: "verify", description: "Memverifikasi checksum SHA-256 dan keutuhan bukti" },

  // F0 — Framework Reference Registry
  { code: "f0.framework.read", module: "F0", resource: "framework", action: "read", description: "Membaca versi framework dan referensi COBIT" },
  { code: "f0.framework.create", module: "F0", resource: "framework", action: "create", description: "Mendaftarkan versi dan referensi framework baru" },
  { code: "f0.framework.update", module: "F0", resource: "framework", action: "update", description: "Memperbarui metadata dan status verifikasi referensi framework" },
  { code: "f0.framework.verify", module: "F0", resource: "framework", action: "verify", description: "Meninjau dan memverifikasi provenance sumber resmi referensi framework" },
  { code: "f0.framework.manage", module: "F0", resource: "framework", action: "manage", description: "Mengelola penuh Framework Reference Registry" },

  // M2 — IT Asset & Service Management (Sprint 2 — design/05_RBAC_AND_SOD_DESIGN.md)
  { code: "m2.categories.read", module: "M2", resource: "categories", action: "read", description: "Membaca daftar kategori aset TI" },
  { code: "m2.categories.manage", module: "M2", resource: "categories", action: "manage", description: "Membuat, memperbarui, dan menonaktifkan kategori aset TI" },
  { code: "m2.assets.read", module: "M2", resource: "assets", action: "read", description: "Membaca register aset dan riwayat asset_events sesuai scope" },
  { code: "m2.assets.create", module: "M2", resource: "assets", action: "create", description: "Mendaftarkan aset TI baru pada unit yang diotorisasi" },
  { code: "m2.assets.update", module: "M2", resource: "assets", action: "update", description: "Memperbarui informasi aset dan transisi operasional ACTIVE/IN_REPAIR" },
  { code: "m2.assets.manage", module: "M2", resource: "assets", action: "manage", description: "Mengelola penuh siklus hidup aset termasuk penghentian (RETIRED)" },
  { code: "m2.maintenance.read", module: "M2", resource: "maintenance", action: "read", description: "Membaca daftar dan riwayat pemeliharaan aset" },
  { code: "m2.maintenance.create", module: "M2", resource: "maintenance", action: "create", description: "Membuat dan menjadwalkan catatan pemeliharaan aset" },
  { code: "m2.maintenance.assign", module: "M2", resource: "maintenance", action: "assign", description: "Menugaskan teknisi pemeliharaan aset pada unit" },
  { code: "m2.maintenance.update", module: "M2", resource: "maintenance", action: "update", description: "Memperbarui status dan menyelesaikan aktivitas pemeliharaan aset" },
  { code: "m2.services.read", module: "M2", resource: "services", action: "read", description: "Membaca katalog layanan TI sesuai hak akses peran" },
  { code: "m2.services.create", module: "M2", resource: "services", action: "create", description: "Menambahkan entri katalog layanan TI baru" },
  { code: "m2.services.update", module: "M2", resource: "services", action: "update", description: "Memperbarui informasi katalog layanan TI" },
  { code: "m2.services.manage", module: "M2", resource: "services", action: "manage", description: "Mengaktifkan, menonaktifkan, atau menghentikan layanan TI" },
  { code: "m2.calendars.read", module: "M2", resource: "calendars", action: "read", description: "Membaca kalender operasional layanan dan daftar hari libur" },
  { code: "m2.calendars.manage", module: "M2", resource: "calendars", action: "manage", description: "Membuat dan memperbarui kalender operasional layanan" },
  { code: "m2.sla_definitions.read", module: "M2", resource: "sla_definitions", action: "read", description: "Membaca definisi target SLA per layanan dan prioritas" },
  { code: "m2.sla_definitions.manage", module: "M2", resource: "sla_definitions", action: "manage", description: "Mengelola definisi target SLA dan hubungannya dengan layanan/kalender" },

  // M3 — Incident & Service Request Management (Sprint 3 — design/05_RBAC_AND_SOD_DESIGN.md)
  { code: "m3.ticket.read", module: "M3", resource: "ticket", action: "read", description: "Membaca insiden dan permintaan layanan sesuai scope peran/unit/kepemilikan" },
  { code: "m3.ticket.create", module: "M3", resource: "ticket", action: "create", description: "Melaporkan insiden dan mengajukan permintaan layanan baru" },
  { code: "m3.ticket.update", module: "M3", resource: "ticket", action: "update", description: "Memperbarui informasi tiket, prioritas, dan progres penanganan" },
  { code: "m3.ticket.assign", module: "M3", resource: "ticket", action: "assign", description: "Kapabilitas Dispatcher: triage dan penugasan tiket ke teknisi" },
  { code: "m3.ticket.resolve", module: "M3", resource: "ticket", action: "update", description: "Menyelesaikan insiden atau memenuhi permintaan layanan dengan ringkasan solusi" },
  { code: "m3.ticket.verify", module: "M3", resource: "ticket", action: "verify", description: "Memverifikasi penyelesaian (CLOSED) atau membuka kembali (REOPENED) tiket" },
  { code: "m3.ticket.comment", module: "M3", resource: "ticket", action: "create", description: "Menambahkan komentar komunikasi dan worklog pada tiket" },
  { code: "m3.ticket.internal_note", module: "M3", resource: "ticket", action: "read", description: "Membaca dan mencatat catatan teknis internal (tersembunyi dari Requester)" },

  // M4 — IT Risk Management (Sprint 4 — design/05_RBAC_AND_SOD_DESIGN.md)
  { code: "m4.risk_categories.read", module: "M4", resource: "risk_categories", action: "read", description: "Membaca daftar kategori risiko TI" },
  { code: "m4.risk_categories.manage", module: "M4", resource: "risk_categories", action: "manage", description: "Membuat, memperbarui, dan menonaktifkan kategori risiko TI" },
  { code: "m4.rating_methods.read", module: "M4", resource: "rating_methods", action: "read", description: "Membaca metode penilaian risiko terdokumentasi dan matriks ambang batas" },
  { code: "m4.rating_methods.manage", module: "M4", resource: "rating_methods", action: "manage", description: "Membuat versi metode penilaian risiko baru dan mengelola status aktif" },
  { code: "m4.risks.read", module: "M4", resource: "risks", action: "read", description: "Membaca register risiko, riwayat asesmen, dan ringkasan operasional sesuai scope" },
  { code: "m4.risks.create", module: "M4", resource: "risks", action: "create", description: "Mendaftarkan risiko TI baru dan mengaitkannya ke aset, layanan, atau insiden" },
  { code: "m4.risks.update", module: "M4", resource: "risks", action: "update", description: "Memperbarui informasi risiko dan transisi status operasional risiko" },
  { code: "m4.risks.assign", module: "M4", resource: "risks", action: "assign", description: "Menetapkan atau memindahkan pemilik risiko (risk_owners)" },
  { code: "m4.risks.accept", module: "M4", resource: "risks", action: "approve", description: "Menyetujui penerimaan (ACCEPTED) atau penutupan (CLOSED) risiko tata kelola (tunduk pada SOD-04)" },
  { code: "m4.assessments.create", module: "M4", resource: "assessments", action: "create", description: "Mencatat penilaian inherent dan residual risk berbasis metode aktif" },
  { code: "m4.treatments.read", module: "M4", resource: "treatments", action: "read", description: "Membaca rencana dan progres penanganan risiko (risk_treatments)" },
  { code: "m4.treatments.manage", module: "M4", resource: "treatments", action: "manage", description: "Membuat, menugaskan, menunda, atau menyetujui rencana penanganan risiko" },
  { code: "m4.treatments.update", module: "M4", resource: "treatments", action: "update", description: "Memperbarui progres pelaksanaan treatment dan menautkan bukti privat" },

  // M5 — Change & Configuration Management (Sprint 5 — design/05_RBAC_AND_SOD_DESIGN.md)
  { code: "m5.change.read", module: "M5", resource: "change", action: "read", description: "Membaca daftar, detail, analisis dampak, dan histori persetujuan perubahan" },
  { code: "m5.change.create", module: "M5", resource: "change", action: "create", description: "Membuat draft permintaan perubahan dan menentukan aset/layanan terdampak" },
  { code: "m5.change.update", module: "M5", resource: "change", action: "update", description: "Memperbarui draft atau revisi permintaan perubahan sebelum disetujui" },
  { code: "m5.change.submit", module: "M5", resource: "change", action: "update", description: "Mengajukan permintaan perubahan untuk ditinjau dan disetujui" },
  { code: "m5.change.approve", module: "M5", resource: "change", action: "approve", description: "Menyetujui, menolak, atau meminta revisi permintaan perubahan (tunduk pada SOD-01 dan SOD-04)" },
  { code: "m5.change.schedule", module: "M5", resource: "change", action: "assign", description: "Menetapkan jendela waktu pelaksanaan perubahan yang telah disetujui" },
  { code: "m5.change.implement", module: "M5", resource: "change", action: "update", description: "Melaksanakan implementasi perubahan, mencatat hasil uji, dan melaporkan rollback" },
  { code: "m5.change.verify", module: "M5", resource: "change", action: "verify", description: "Memverifikasi hasil implementasi, mencatat Post-Implementation Review, dan menutup perubahan" },
  { code: "m5.configuration.read", module: "M5", resource: "configuration", action: "read", description: "Membaca histori konfigurasi ringan aset (CONFIGURATION_CHANGE) terkait perubahan" },

  // M6 — Policy & Documentation Management (Sprint 6 — design/05_RBAC_AND_SOD_DESIGN.md)
  { code: "m6.policy.read", module: "M6", resource: "policy", action: "read", description: "Membaca daftar kebijakan/SOP sesuai status publikasi dan klasifikasi akses" },
  { code: "m6.policy.create", module: "M6", resource: "policy", action: "create", description: "Mendaftarkan induk kebijakan TI baru" },
  { code: "m6.policy.update", module: "M6", resource: "policy", action: "update", description: "Memperbarui metadata kebijakan TI" },
  { code: "m6.policy.approve", module: "M6", resource: "policy", action: "approve", description: "Menyetujui atau menolak pengesahan versi kebijakan/SOP (tunduk pada SOD-04)" },
  { code: "m6.documents.read", module: "M6", resource: "documents", action: "read", description: "Membaca repositori dan mengunduh versi dokumen sesuai peran dan status publikasi" },
  { code: "m6.documents.create", module: "M6", resource: "documents", action: "create", description: "Mendaftarkan entitas dokumen kebijakan/SOP/panduan baru" },
  { code: "m6.documents.update", module: "M6", resource: "documents", action: "update", description: "Memperbarui metadata dokumen, mengunggah versi baru, dan mengajukan review" },
  { code: "m6.documents.review", module: "M6", resource: "documents", action: "verify", description: "Meninjau isi dokumen, memberi komentar review, dan meminta revisi" },
  { code: "m6.documents.publish", module: "M6", resource: "documents", action: "manage", description: "Mempublikasikan versi dokumen yang disetujui (otomatis menandai versi lama SUPERSEDED)" },
  { code: "m6.documents.archive", module: "M6", resource: "documents", action: "delete", description: "Mengarsipkan atau menonaktifkan (RETIRED) kebijakan/dokumen lama" },

  // Foundational capability permissions reserved for Sprint 7-9 modules (design/05_RBAC_AND_SOD_DESIGN.md)
  { code: "m7.assessment.execute", module: "M7", resource: "assessment", action: "create", description: "Kapabilitas Assessor: melaksanakan evaluasi kontrol terstruktur" },
  { code: "m9.finding.create", module: "M9", resource: "finding", action: "create", description: "Mencatat temuan audit internal" },
  { code: "m9.action.verify", module: "M9", resource: "action", action: "verify", description: "Memverifikasi penutupan tindakan korektif (tunduk pada SOD-02)" },
];

export const ROLE_PERMISSION_MATRIX: Readonly<
  Record<CanonicalRoleCode, ReadonlyArray<string>>
> = {
  SUPER_ADMIN: [
    "f0.users.read",
    "f0.users.create",
    "f0.users.update",
    "f0.users.manage",
    "f0.roles.read",
    "f0.roles.assign",
    "f0.roles.manage",
    "f0.org.read",
    "f0.org.manage",
    "f0.audit_logs.read",
    "f0.audit_logs.verify",
    "f0.evidence.read",
    "f0.framework.read",
    "f0.framework.manage",
    "m2.categories.read",
    "m2.categories.manage",
    "m2.assets.read",
    "m2.assets.create",
    "m2.assets.update",
    "m2.assets.manage",
    "m2.maintenance.read",
    "m2.services.read",
    "m2.services.create",
    "m2.services.update",
    "m2.services.manage",
    "m2.calendars.read",
    "m2.calendars.manage",
    "m2.sla_definitions.read",
    "m2.sla_definitions.manage",
    "m3.ticket.read",
    "m3.ticket.internal_note",
    "m4.risk_categories.read",
    "m4.rating_methods.read",
    "m4.risks.read",
    "m4.treatments.read",
    "m5.change.read",
    "m5.configuration.read",
    "m6.policy.read",
    "m6.documents.read",
    "m6.documents.archive",
    // Intentionally NO m4.risks.accept, m5.change.approve, m6.policy.approve, m6.documents.publish, m9.action.verify (SOD-04)
  ],
  GOVERNANCE_MANAGER: [
    "f0.users.read",
    "f0.roles.read",
    "f0.org.read",
    "f0.audit_logs.read",
    "f0.evidence.create",
    "f0.evidence.read",
    "f0.evidence.update",
    "f0.framework.read",
    "f0.framework.create",
    "f0.framework.update",
    "f0.framework.manage",
    "m2.categories.read",
    "m2.assets.read",
    "m2.maintenance.read",
    "m2.services.read",
    "m2.services.update",
    "m2.services.manage",
    "m2.calendars.read",
    "m2.calendars.manage",
    "m2.sla_definitions.read",
    "m2.sla_definitions.manage",
    "m3.ticket.read",
    "m3.ticket.internal_note",
    "m4.risk_categories.read",
    "m4.risk_categories.manage",
    "m4.rating_methods.read",
    "m4.rating_methods.manage",
    "m4.risks.read",
    "m4.risks.create",
    "m4.risks.update",
    "m4.risks.assign",
    "m4.risks.accept",
    "m4.assessments.create",
    "m4.treatments.read",
    "m4.treatments.manage",
    "m4.treatments.update",
    "m5.change.read",
    "m5.change.create",
    "m5.change.update",
    "m5.change.submit",
    "m5.change.approve",
    "m5.change.schedule",
    "m5.change.verify",
    "m5.configuration.read",
    "m6.policy.read",
    "m6.policy.create",
    "m6.policy.update",
    "m6.policy.approve",
    "m6.documents.read",
    "m6.documents.create",
    "m6.documents.update",
    "m6.documents.review",
    "m6.documents.publish",
    "m6.documents.archive",
    "m7.assessment.execute",
  ],
  LAB_HEAD: [
    "f0.users.read",
    "f0.roles.read",
    "f0.org.read",
    "f0.audit_logs.read",
    "f0.evidence.create",
    "f0.evidence.read",
    "f0.framework.read",
    "m2.categories.read",
    "m2.categories.manage",
    "m2.assets.read",
    "m2.assets.create",
    "m2.assets.update",
    "m2.assets.manage",
    "m2.maintenance.read",
    "m2.maintenance.create",
    "m2.maintenance.assign",
    "m2.maintenance.update",
    "m2.services.read",
    "m2.services.create",
    "m2.services.update",
    "m2.services.manage",
    "m2.calendars.read",
    "m2.calendars.manage",
    "m2.sla_definitions.read",
    "m2.sla_definitions.manage",
    "m3.ticket.read",
    "m3.ticket.create",
    "m3.ticket.update",
    "m3.ticket.assign",
    "m3.ticket.resolve",
    "m3.ticket.verify",
    "m3.ticket.comment",
    "m3.ticket.internal_note",
    "m4.risk_categories.read",
    "m4.rating_methods.read",
    "m4.risks.read",
    "m4.risks.create",
    "m4.risks.update",
    "m4.risks.assign",
    "m4.risks.accept",
    "m4.assessments.create",
    "m4.treatments.read",
    "m4.treatments.manage",
    "m4.treatments.update",
    "m5.change.read",
    "m5.change.create",
    "m5.change.update",
    "m5.change.submit",
    "m5.change.approve",
    "m5.change.schedule",
    "m5.change.implement",
    "m5.change.verify",
    "m5.configuration.read",
    "m6.policy.read",
    "m6.policy.create",
    "m6.policy.update",
    "m6.policy.approve",
    "m6.documents.read",
    "m6.documents.create",
    "m6.documents.update",
    "m6.documents.review",
    "m6.documents.publish",
    "m6.documents.archive",
  ],
  TECHNICIAN: [
    "f0.org.read",
    "f0.audit_logs.read",
    "f0.evidence.create",
    "f0.evidence.read",
    "f0.framework.read",
    "m2.categories.read",
    "m2.assets.read",
    "m2.assets.update",
    "m2.maintenance.read",
    "m2.maintenance.create",
    "m2.maintenance.update",
    "m2.services.read",
    "m2.calendars.read",
    "m2.sla_definitions.read",
    "m3.ticket.read",
    "m3.ticket.update",
    "m3.ticket.resolve",
    "m3.ticket.comment",
    "m3.ticket.internal_note",
    "m4.risk_categories.read",
    "m4.rating_methods.read",
    "m4.risks.read",
    "m4.treatments.read",
    "m4.treatments.update",
    "m5.change.read",
    "m5.change.create",
    "m5.change.update",
    "m5.change.submit",
    "m5.change.implement",
    "m5.configuration.read",
    "m6.policy.read",
    "m6.documents.read",
  ],
  REQUESTER: [
    "f0.org.read",
    "f0.evidence.create",
    "f0.evidence.read",
    "m2.assets.read",
    "m2.services.read",
    "m3.ticket.read",
    "m3.ticket.create",
    "m3.ticket.update",
    "m3.ticket.verify",
    "m3.ticket.comment",
    "m6.policy.read",
    "m6.documents.read",
  ],
  INTERNAL_AUDITOR: [
    "f0.users.read",
    "f0.roles.read",
    "f0.org.read",
    "f0.audit_logs.read",
    "f0.audit_logs.verify",
    "f0.audit_logs.export",
    "f0.evidence.read",
    "f0.evidence.verify",
    // Intentionally NO f0.evidence.create/update/delete or M2/M3/M4/M5/M6 mutations (SOD-03)
    "f0.framework.read",
    "f0.framework.verify",
    "m2.categories.read",
    "m2.assets.read",
    "m2.maintenance.read",
    "m2.services.read",
    "m2.calendars.read",
    "m2.sla_definitions.read",
    "m3.ticket.read",
    "m3.ticket.internal_note",
    "m4.risk_categories.read",
    "m4.rating_methods.read",
    "m4.risks.read",
    "m4.treatments.read",
    "m5.change.read",
    "m5.configuration.read",
    "m6.policy.read",
    "m6.documents.read",
    "m7.assessment.execute",
    "m9.finding.create",
    "m9.action.verify",
  ],
};

export const CROSS_UNIT_ROLES: ReadonlySet<CanonicalRoleCode> = new Set([
  "SUPER_ADMIN",
  "GOVERNANCE_MANAGER",
  "INTERNAL_AUDITOR",
]);
