export const DOC_TYPE_LABELS: Record<string, string> = {
  POLICY: "Kebijakan",
  SOP: "SOP",
  GUIDELINE: "Panduan",
  WORK_INSTRUCTION: "Instruksi kerja",
  MANUAL: "Manual",
  SUPPORTING: "Dokumen pendukung",
};

export const SENSITIVITY_LABELS: Record<string, string> = {
  PUBLIC_INTERNAL: "Publik internal",
  RESTRICTED: "Terbatas",
  CONFIDENTIAL: "Rahasia",
};

export const VERSION_STATUS_LABELS: Record<string, string> = {
  DRAFT: "Draf",
  IN_REVIEW: "Dalam tinjauan",
  REVISION_REQUIRED: "Perlu revisi",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak",
  PUBLISHED: "Dipublikasikan",
  SUPERSEDED: "Digantikan",
  RETIRED: "Diarsipkan",
};

export const MONITOR_BADGE_LABELS: Record<string, string> = {
  ACTIVE_PUBLISHED: "Berlaku aktif",
  NOT_YET_EFFECTIVE: "Belum berlaku",
  REVIEW_DUE: "Perlu ditinjau ulang",
  EXPIRED: "Kedaluwarsa",
  SUPERSEDED: "Digantikan versi baru",
  RETIRED: "Diarsipkan",
  UNPUBLISHED: "Belum dipublikasikan",
};

export function versionStatusPillClass(status: string): string {
  switch (status) {
    case "PUBLISHED":
    case "ACTIVE_PUBLISHED":
    case "APPROVED":
      return "border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 text-[var(--sem-success)]";
    case "IN_REVIEW":
    case "REVISION_REQUIRED":
    case "REVIEW_DUE":
    case "NOT_YET_EFFECTIVE":
      return "border-[var(--sem-warning)]/40 bg-[var(--sem-warning)]/10 text-[var(--sem-warning)]";
    case "REJECTED":
    case "EXPIRED":
      return "border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 text-[var(--sem-danger)]";
    default:
      return "border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)]";
  }
}

export function formatIsoShort(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toISOString().slice(0, 10);
}
