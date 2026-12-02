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

  // Foundational capability permissions reserved for Sprint 2-9 modules (design/05_RBAC_AND_SOD_DESIGN.md)
  { code: "m3.ticket.assign", module: "M3", resource: "ticket", action: "assign", description: "Kapabilitas Dispatcher: triage dan penugasan tiket ke teknisi" },
  { code: "m5.change.approve", module: "M5", resource: "change", action: "approve", description: "Menyetujui atau menolak permintaan perubahan (tunduk pada SOD-01)" },
  { code: "m6.policy.approve", module: "M6", resource: "policy", action: "approve", description: "Menyetujui publikasi kebijakan/SOP" },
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
    // Intentionally NO m5.change.approve, m6.policy.approve, m9.action.verify (SOD-04)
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
    "m5.change.approve",
    "m6.policy.approve",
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
    "m3.ticket.assign",
    "m5.change.approve",
    "m6.policy.approve",
  ],
  TECHNICIAN: [
    "f0.org.read",
    "f0.audit_logs.read",
    "f0.evidence.create",
    "f0.evidence.read",
    "f0.framework.read",
  ],
  REQUESTER: [
    "f0.org.read",
    "f0.evidence.create",
    "f0.evidence.read",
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
    // Intentionally NO f0.evidence.create/update/delete (SOD-03)
    "f0.framework.read",
    "f0.framework.verify",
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
