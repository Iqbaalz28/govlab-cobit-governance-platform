"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/layouts/AppShell";

interface PreviewResponse {
  readonly filename: string;
  readonly rowCount: number;
  readonly metadata: {
    readonly reportTitle: string;
    readonly moduleScope: string;
    readonly generatedAtUtc: string;
    readonly generatedByEmail: string;
    readonly organizationName: string;
    readonly orgUnitFilter: string;
    readonly periodFilter: string;
    readonly dataClassification: string;
    readonly containsSimulatedData: boolean;
    readonly frameworkNote: string;
  };
}

interface OrgUnitOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export default function ScopedReportsPage() {
  const [moduleScope, setModuleScope] = useState<"executive_summary" | "performance" | "audit_findings">(
    "executive_summary",
  );
  const [orgUnitId, setOrgUnitId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dataClassification, setDataClassification] = useState("SYNTHETIC_DEMO");
  const [units, setUnits] = useState<ReadonlyArray<OrgUnitOption>>([]);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/v1/org-units", { credentials: "same-origin" });
      if (res.ok) {
        const json = (await res.json()) as { data?: ReadonlyArray<OrgUnitOption> };
        setUnits(json.data ?? []);
      }
    })();
  }, []);

  const buildQueryString = useCallback(
    (format: "csv" | "json") => {
      const qs = new URLSearchParams();
      qs.set("module", moduleScope);
      qs.set("format", format);
      if (orgUnitId) qs.set("orgUnitId", orgUnitId);
      if (dateFrom) qs.set(moduleScope === "performance" ? "periodStart" : "dateFrom", dateFrom);
      if (dateTo) qs.set(moduleScope === "performance" ? "periodEnd" : "dateTo", dateTo);
      if (dataClassification) qs.set("dataClassification", dataClassification);
      return qs.toString();
    },
    [moduleScope, orgUnitId, dateFrom, dateTo, dataClassification],
  );

  async function handlePreviewMetadata() {
    setLoading(true);
    setError(null);
    setPreview(null);
    try {
      const res = await fetch(`/api/v1/reports/export?${buildQueryString("json")}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: PreviewResponse;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error?.message ?? "Gagal memuat pratinjau metadata laporan.");
      }
      setPreview(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan saat membuat pratinjau.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <AppShell
      title="Pusat laporan terotorisasi"
      description="Ekspor CSV lintas modul dengan header metadata audit, stempel UTC, klasifikasi data, dan batasan scope peran"
      requiredPermission="m8.reports.export"
    >
      {(auth) => {
        const canExportAudit = auth.permissions.includes("m9.findings.read");
        const downloadUrl = `/api/v1/reports/export?${buildQueryString("csv")}`;

        return (
          <div className="space-y-6">
            <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
              <h2 className="mb-4 text-[15px] font-medium">Konfigurasi laporan</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Cakupan modul laporan
                  </label>
                  <select
                    value={moduleScope}
                    onChange={(e) =>
                      setModuleScope(
                        e.target.value as "executive_summary" | "performance" | "audit_findings",
                      )
                    }
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                  >
                    <option value="executive_summary">Ringkasan eksekutif tata kelola (M1–M9)</option>
                    <option value="performance">Performa layanan dan SLA (M8)</option>
                    {canExportAudit ? (
                      <option value="audit_findings">Temuan audit dan CAPA (M9)</option>
                    ) : null}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Unit laboratorium
                  </label>
                  <select
                    value={orgUnitId}
                    onChange={(e) => setOrgUnitId(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                  >
                    <option value="">Seluruh unit sesuai izin</option>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.code} — {u.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Klasifikasi data
                  </label>
                  <select
                    value={dataClassification}
                    onChange={(e) => setDataClassification(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                  >
                    <option value="SYNTHETIC_DEMO">SYNTHETIC_DEMO</option>
                    <option value="REAL">REAL</option>
                    <option value="TEST">TEST</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Tanggal mulai (opsional)
                  </label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Tanggal akhir (opsional)
                  </label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                  />
                </div>

                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePreviewMetadata()}
                    disabled={loading}
                    className="h-9 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-page)]"
                  >
                    {loading ? "Memuat..." : "Pratinjau metadata"}
                  </button>
                  <a
                    href={downloadUrl}
                    className="flex h-9 flex-1 items-center justify-center rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-white hover:opacity-90"
                  >
                    Unduh CSV
                  </a>
                </div>
              </div>
            </section>

            {error ? (
              <div className="rounded-[12px] border border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] p-4 text-[13px] text-[var(--sem-negative)]">
                {error}
              </div>
            ) : null}

            {preview && preview.metadata ? (
              <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                <h3 className="mb-3 text-[14px] font-medium">Pratinjau header metadata ekspor</h3>
                <dl className="grid grid-cols-1 gap-2 text-[13px] md:grid-cols-2">
                  <div>
                    <dt className="text-[12px] text-[var(--text-muted)]">Nama berkas</dt>
                    <dd className="font-mono text-[12px]">{preview.filename}</dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-[var(--text-muted)]">Jumlah baris data</dt>
                    <dd className="font-mono text-[12px] tabular-nums">{preview.rowCount}</dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-[var(--text-muted)]">Waktu generasi (UTC)</dt>
                    <dd className="font-mono text-[12px]">{preview.metadata.generatedAtUtc}</dd>
                  </div>
                  <div>
                    <dt className="text-[12px] text-[var(--text-muted)]">Klasifikasi data</dt>
                    <dd className="font-mono text-[12px]">{preview.metadata.dataClassification}</dd>
                  </div>
                  <div className="md:col-span-2">
                    <dt className="text-[12px] text-[var(--text-muted)]">Penafian framework</dt>
                    <dd className="text-[12px] text-[var(--text-secondary)]">
                      {preview.metadata.frameworkNote}
                    </dd>
                  </div>
                </dl>
              </section>
            ) : null}
          </div>
        );
      }}
    </AppShell>
  );
}
