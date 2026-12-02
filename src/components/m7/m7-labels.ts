export const ASSESSMENT_STATUS_LABELS: Record<string, string> = {
  PLANNED: "Direncanakan",
  IN_PROGRESS: "Sedang berjalan",
  SUBMITTED: "Diajukan tinjauan",
  REVIEWED: "Telah ditinjau",
  REVISION_REQUIRED: "Perlu revisi",
  FINALIZED: "Difinalisasi (terkunci)",
};

export const CRITERIA_SOURCE_LABELS: Record<string, string> = {
  OFFICIAL_FRAMEWORK_REFERENCE: "Referensi framework resmi",
  OFFICIAL_FRAMEWORK_PRACTICE: "Praktik framework resmi",
  LOCAL_CONTROL_CRITERIA: "Kriteria kontrol lokal",
  ORGANIZATION_DEFINED: "Kriteria definisi organisasi",
  SYNTHETIC_DEMO_CRITERIA: "Kriteria demonstrasi sintetik",
};

export const VERIFICATION_LABELS: Record<string, string> = {
  VERIFIED: "VERIFIED",
  PARTIALLY_VERIFIED: "PARTIALLY VERIFIED",
  PROPOSED_MAPPING: "PROPOSED MAPPING",
  UNVERIFIED: "UNVERIFIED",
  NOT_APPLICABLE: "NOT APPLICABLE",
};

export const READINESS_LABELS: Record<string, string> = {
  NOT_EVALUATED: "Belum dievaluasi",
  EVIDENCED: "Terdukung bukti",
  PARTIALLY_EVIDENCED: "Terdukung sebagian",
  NOT_EVIDENCED: "Belum terbukti",
  NOT_APPLICABLE: "Tidak berlaku",
};

export const SUFFICIENCY_LABELS: Record<string, string> = {
  PENDING: "Menunggu",
  SUFFICIENT: "Memadai",
  PARTIAL: "Parsial",
  INSUFFICIENT: "Tidak memadai",
};

export const RELEVANCE_LABELS: Record<string, string> = {
  PENDING: "Belum diverifikasi relevansi",
  VERIFIED_RELEVANT: "Terverifikasi & relevan",
  INTEGRITY_ONLY_NOT_RELEVANT: "Integritas sah, tidak relevan",
  REJECTED: "Ditolak",
};

export const GAP_CATEGORY_LABELS: Record<string, string> = {
  MISSING_EVIDENCE: "Bukti tidak tersedia",
  INSUFFICIENT_EVIDENCE: "Bukti belum memadai",
  CONTROL_NOT_DOCUMENTED: "Kontrol belum terdokumentasi",
  CONTROL_PARTIALLY_DOCUMENTED: "Kontrol terdokumentasi sebagian",
  PROCESS_NOT_EVIDENCED: "Proses operasional belum terbukti",
  APPROVAL_MISSING: "Persetujuan wajib belum ada",
  CRITERIA_MISALIGNMENT: "Proses belum selaras kriteria",
  INCOMPLETE_TRACEABILITY: "Keterlacakan belum lengkap",
};

export function m7BadgeClass(status: string): string {
  switch (status) {
    case "FINALIZED":
    case "REVIEWED":
    case "VERIFIED":
    case "EVIDENCED":
    case "SUFFICIENT":
    case "VERIFIED_RELEVANT":
      return "border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 text-[var(--sem-success)]";
    case "IN_PROGRESS":
    case "SUBMITTED":
    case "REVISION_REQUIRED":
    case "PARTIALLY_VERIFIED":
    case "PROPOSED_MAPPING":
    case "PARTIALLY_EVIDENCED":
    case "PARTIAL":
    case "INTEGRITY_ONLY_NOT_RELEVANT":
      return "border-[var(--sem-warning)]/40 bg-[var(--sem-warning)]/10 text-[var(--sem-warning)]";
    case "UNVERIFIED":
    case "NOT_EVIDENCED":
    case "INSUFFICIENT":
    case "REJECTED":
    case "OPEN":
      return "border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 text-[var(--sem-danger)]";
    default:
      return "border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)]";
  }
}

export function formatShortDate(raw: string | null | undefined): string {
  if (!raw) return "—";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toISOString().slice(0, 10);
}
