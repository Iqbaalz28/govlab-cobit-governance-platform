export const AUDIT_SESSION_STATUS_LABELS: Readonly<Record<string, string>> = {
  DRAFT: "Draft",
  PLANNED: "Direncanakan",
  IN_PROGRESS: "Sedang Berjalan",
  ON_HOLD: "Ditangguhkan",
  REVIEW: "Tinjauan Akhir",
  COMPLETED: "Selesai",
  REOPENED: "Dibuka Kembali",
  CANCELLED: "Dibatalkan",
};

export const AUDIT_SESSION_STATUS_TONES: Readonly<Record<string, string>> = {
  DRAFT: "bg-[var(--bg-raised)] text-[var(--text-muted)]",
  PLANNED: "bg-[var(--bg-raised)] text-[var(--text-secondary)]",
  IN_PROGRESS: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  ON_HOLD: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  REVIEW: "bg-[var(--bg-raised)] text-[var(--text-primary)]",
  COMPLETED: "bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]",
  REOPENED: "bg-[var(--sem-negative-bg)] text-[var(--sem-negative)]",
  CANCELLED: "bg-[var(--bg-raised)] text-[var(--text-muted)]",
};

export const AUDIT_TYPE_LABELS: Readonly<Record<string, string>> = {
  INTERNAL_COMPLIANCE_REVIEW: "Tinjauan Kepatuhan Internal",
  OPERATIONAL_AUDIT: "Audit Operasional Layanan",
  FOLLOW_UP_AUDIT: "Audit Tindak Lanjut",
  THEMATIC_IT_AUDIT: "Audit Tematik TI",
};

export const FINDING_CLASSIFICATION_LABELS: Readonly<Record<string, string>> = {
  NON_CONFORMITY: "Ketidaksesuaian (Non-Conformity)",
  OBSERVATION: "Observasi",
  OPPORTUNITY_FOR_IMPROVEMENT: "Peluang Perbaikan (OFI)",
  POSITIVE_PRACTICE: "Praktik Baik",
};

export const FINDING_STATUS_LABELS: Readonly<Record<string, string>> = {
  DRAFT: "Draft",
  OPEN: "Terbuka",
  ASSIGNED: "Ditugaskan",
  IN_PROGRESS: "Dalam Perbaikan",
  PENDING_VERIFICATION: "Menunggu Verifikasi",
  CLOSED: "Ditutup Terverifikasi",
  REOPENED: "Dibuka Kembali",
};

export const FINDING_STATUS_TONES: Readonly<Record<string, string>> = {
  DRAFT: "bg-[var(--bg-raised)] text-[var(--text-muted)]",
  OPEN: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  ASSIGNED: "bg-[var(--bg-raised)] text-[var(--text-secondary)]",
  IN_PROGRESS: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  PENDING_VERIFICATION: "bg-[var(--bg-raised)] text-[var(--text-primary)]",
  CLOSED: "bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]",
  REOPENED: "bg-[var(--sem-negative-bg)] text-[var(--sem-negative)]",
};

export const CA_STATUS_LABELS: Readonly<Record<string, string>> = {
  PROPOSED: "Diusulkan",
  APPROVED: "Disetujui",
  IN_PROGRESS: "Sedang Dikerjakan",
  SUBMITTED_FOR_VERIFICATION: "Menunggu Verifikasi",
  VERIFIED_EFFECTIVE: "Terverifikasi Efektif",
  REVISION_REQUIRED: "Perlu Revisi",
  REOPENED: "Dibuka Kembali",
  CANCELLED: "Dibatalkan",
};

export const CA_STATUS_TONES: Readonly<Record<string, string>> = {
  PROPOSED: "bg-[var(--bg-raised)] text-[var(--text-muted)]",
  APPROVED: "bg-[var(--bg-raised)] text-[var(--text-secondary)]",
  IN_PROGRESS: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  SUBMITTED_FOR_VERIFICATION: "bg-[var(--bg-raised)] text-[var(--text-primary)]",
  VERIFIED_EFFECTIVE: "bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]",
  REVISION_REQUIRED: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  REOPENED: "bg-[var(--sem-negative-bg)] text-[var(--sem-negative)]",
  CANCELLED: "bg-[var(--bg-raised)] text-[var(--text-muted)]",
};

export const VERIFICATION_RESULT_LABELS: Readonly<Record<string, string>> = {
  EFFECTIVE: "Efektif",
  PARTIALLY_EFFECTIVE: "Efektif Sebagian",
  INEFFECTIVE: "Tidak Efektif",
};

export const EVIDENCE_CLASS_LABELS: Readonly<Record<string, string>> = {
  FILE_EVIDENCE: "Berkas Privat (SHA-256)",
  OPERATIONAL_RECORD: "Rekaman Operasional (M2–M6)",
  ASSESSMENT_EVIDENCE: "Asesmen Tata Kelola (M7)",
  KPI_METRIC_SNAPSHOT: "Snapshot Metrik/KPI (M8)",
  EXTERNAL_REFERENCE: "Rujukan Eksternal",
};

export const SEVERITY_TONES: Readonly<Record<string, string>> = {
  LOW: "bg-[var(--bg-raised)] text-[var(--text-secondary)]",
  MEDIUM: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  HIGH: "bg-[var(--sem-negative-bg)] text-[var(--sem-negative)]",
  CRITICAL: "bg-[var(--sem-negative-bg)] text-[var(--sem-negative)] font-semibold",
};
