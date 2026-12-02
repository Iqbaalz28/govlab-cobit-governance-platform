export const SLA_STATUS_LABELS: Readonly<Record<string, string>> = {
  NOT_STARTED: "Belum dimulai",
  ON_TRACK: "Sesuai target",
  AT_RISK: "Mendekati tenggat",
  BREACHED: "Melanggar SLA",
  PAUSED: "Dijeda (PENDING)",
  COMPLETED: "Tercapai",
  NOT_APPLICABLE: "Tidak berlaku",
};

export const SLA_STATUS_TONES: Readonly<Record<string, string>> = {
  NOT_STARTED: "bg-[var(--bg-raised)] text-[var(--text-muted)]",
  ON_TRACK: "bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]",
  AT_RISK: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  BREACHED: "bg-[var(--sem-negative-bg)] text-[var(--sem-negative)]",
  PAUSED: "bg-[var(--bg-raised)] text-[var(--text-secondary)]",
  COMPLETED: "bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]",
  NOT_APPLICABLE: "bg-[var(--bg-raised)] text-[var(--text-muted)]",
};

export const KPI_ACHIEVEMENT_LABELS: Readonly<Record<string, string>> = {
  MET: "Target tercapai",
  BELOW_TARGET: "Di bawah target",
  AT_WARNING: "Peringatan",
  CRITICAL: "Kritis",
  NO_TARGET: "Tanpa target organisasi",
  NOT_CALCULABLE: "N/A — Data belum cukup",
};

export const KPI_ACHIEVEMENT_TONES: Readonly<Record<string, string>> = {
  MET: "bg-[var(--sem-positive-bg)] text-[var(--sem-positive)]",
  BELOW_TARGET: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  AT_WARNING: "bg-[var(--sem-warning-bg)] text-[var(--sem-warning)]",
  CRITICAL: "bg-[var(--sem-negative-bg)] text-[var(--sem-negative)]",
  NO_TARGET: "bg-[var(--bg-raised)] text-[var(--text-secondary)]",
  NOT_CALCULABLE: "bg-[var(--bg-raised)] text-[var(--text-muted)]",
};

export const DATA_QUALITY_LABELS: Readonly<Record<string, string>> = {
  VALID: "Valid",
  INSUFFICIENT_DATA: "N/A — Data belum cukup",
  SIMULATED: "Simulasi (SYNTHETIC_DEMO)",
};

export const KPI_FORMULA_OPTIONS = [
  { key: "INCIDENT_SLA_COMPLIANCE_RATE", label: "Tingkat Kepatuhan SLA Insiden (%)", category: "SLA_COMPLIANCE", method: "RATIO_PCT", unit: "%", direction: "HIGHER_IS_BETTER" },
  { key: "INCIDENT_SLA_BREACH_RATE", label: "Tingkat Pelanggaran SLA Insiden (%)", category: "SLA_COMPLIANCE", method: "RATIO_PCT", unit: "%", direction: "LOWER_IS_BETTER" },
  { key: "INCIDENT_FIRST_RESPONSE_TIME_AVG", label: "Rata-rata Waktu Respons Pertama (menit)", category: "RESPONSE_TIME", method: "AVERAGE", unit: "menit", direction: "LOWER_IS_BETTER" },
  { key: "INCIDENT_RESOLUTION_TIME_AVG", label: "Rata-rata Waktu Resolusi Insiden (menit)", category: "RESOLUTION_TIME", method: "AVERAGE", unit: "menit", direction: "LOWER_IS_BETTER" },
  { key: "INCIDENT_RESOLUTION_TIME_MEDIAN", label: "Median Waktu Resolusi Insiden (menit)", category: "RESOLUTION_TIME", method: "MEDIAN", unit: "menit", direction: "LOWER_IS_BETTER" },
  { key: "INCIDENT_VOLUME", label: "Volume Insiden (tiket)", category: "VOLUME_BACKLOG", method: "COUNT", unit: "tiket", direction: "LOWER_IS_BETTER" },
  { key: "OPEN_INCIDENT_BACKLOG", label: "Backlog Insiden Terbuka (tiket)", category: "VOLUME_BACKLOG", method: "COUNT", unit: "tiket", direction: "LOWER_IS_BETTER" },
  { key: "OVERDUE_INCIDENT_COUNT", label: "Jumlah Insiden Lewat Tenggat (tiket)", category: "VOLUME_BACKLOG", method: "COUNT", unit: "tiket", direction: "LOWER_IS_BETTER" },
  { key: "INCIDENT_REOPEN_RATE", label: "Tingkat Pembukaan Kembali Insiden (%)", category: "RELIABILITY", method: "RATIO_PCT", unit: "%", direction: "LOWER_IS_BETTER" },
  { key: "SERVICE_REQUEST_FULFILLMENT_TIME_AVG", label: "Rata-rata Waktu Pemenuhan Permintaan Layanan (menit)", category: "SERVICE_FULFILLMENT", method: "AVERAGE", unit: "menit", direction: "LOWER_IS_BETTER" },
  { key: "SERVICE_REQUEST_SLA_COMPLIANCE_RATE", label: "Tingkat Kepatuhan SLA Permintaan Layanan (%)", category: "SERVICE_FULFILLMENT", method: "RATIO_PCT", unit: "%", direction: "HIGHER_IS_BETTER" },
] as const;

export function formatMetricOrNa(value: number | null | undefined, unit = ""): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return "N/A — Data belum cukup";
  }
  return unit ? `${value} ${unit}` : String(value);
}
