"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, RefreshCw } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  DATA_QUALITY_LABELS,
  formatMetricOrNa,
  KPI_ACHIEVEMENT_LABELS,
  KPI_ACHIEVEMENT_TONES,
} from "@/components/m8/m8-labels";

interface ServiceMetricSummary {
  readonly totalIncidents: number;
  readonly resolvedIncidents: number;
  readonly incidentSlaEligible: number;
  readonly incidentSlaMet: number;
  readonly incidentSlaBreached: number;
  readonly incidentSlaCompliancePct: number | null;
  readonly totalRequests: number;
  readonly resolvedRequests: number;
  readonly requestSlaEligible: number;
  readonly requestSlaMet: number;
  readonly requestSlaBreached: number;
  readonly requestSlaCompliancePct: number | null;
  readonly avgFirstResponseMinutes: number | null;
  readonly avgResolutionMinutes: number | null;
  readonly medianResolutionMinutes: number | null;
  readonly openIncidentBacklog: number;
  readonly overdueIncidentCount: number;
  readonly reopenCount: number;
  readonly reopenRatePct: number | null;
  readonly excludedRecordCount: number;
  readonly dataQualityStatus: string;
}

interface OverviewPayload {
  readonly generatedAt: string;
  readonly referenceTimestamp: string;
  readonly formulaVersion: string;
  readonly dataClassification: string;
  readonly currentPeriod: {
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly summary: ServiceMetricSummary;
  };
  readonly previousPeriod: {
    readonly periodStart: string;
    readonly periodEnd: string;
    readonly summary: ServiceMetricSummary;
  };
  readonly activeKpis: ReadonlyArray<{
    readonly id: string;
    readonly kpiCode: string;
    readonly name: string;
    readonly category: string;
    readonly unit: string;
    readonly version: number;
    readonly formulaVersion: string;
    readonly targetValue: number | null;
    readonly targetDirection: string;
    readonly orgUnit: { readonly code: string; readonly name: string };
    readonly latestCalculation: {
      readonly id: string;
      readonly calculationCode: string;
      readonly computedValue: number | null;
      readonly achievementStatus: string;
      readonly dataQualityStatus: string;
      readonly periodStart: string;
      readonly periodEnd: string;
      readonly computedAt: string;
    } | null;
  }>;
  readonly limitations: ReadonlyArray<string>;
}

interface ServiceItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

interface ServiceMetricRow {
  readonly id: string;
  readonly metricCode: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly totalIncidents: number;
  readonly incidentSlaCompliancePct: string | number | null;
  readonly avgResolutionMinutes: string | number | null;
  readonly dataQualityStatus: string;
  readonly computedAt: string;
  readonly service: { readonly code: string; readonly name: string };
}

function PerformanceContent({ auth }: { readonly auth: AuthMeData }) {
  const permSet = new Set(auth.permissions);
  const canCompute = permSet.has("m8.metrics.compute");
  const canExport = permSet.has("m8.reports.export");

  const [daysRange, setDaysRange] = useState(30);
  const [dataClass, setDataClass] = useState<"SYNTHETIC_DEMO" | "REAL" | "TEST">("SYNTHETIC_DEMO");
  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [metrics, setMetrics] = useState<ServiceMetricRow[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [selectedServiceId, setSelectedServiceId] = useState("");
  const [loading, setLoading] = useState(true);
  const [computing, setComputing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const now = new Date();
      const start = new Date(now.getTime() - daysRange * 24 * 60 * 60 * 1000);
      const qs = new URLSearchParams({
        periodStart: start.toISOString(),
        periodEnd: now.toISOString(),
        referenceTimestamp: now.toISOString(),
        dataClassification: dataClass,
      });

      const [ovRes, metRes, svcRes] = await Promise.all([
        fetch(`/api/v1/performance/overview?${qs.toString()}`, { credentials: "same-origin" }),
        fetch(`/api/v1/service-metrics?dataClassification=${dataClass}`, { credentials: "same-origin" }),
        fetch("/api/v1/services", { credentials: "same-origin" }),
      ]);

      const ovJson = (await ovRes.json()) as { data?: OverviewPayload; error?: { message?: string } };
      if (!ovRes.ok || !ovJson.data) {
        throw new Error(ovJson.error?.message ?? "Gagal memuat ringkasan performa.");
      }
      setOverview(ovJson.data);

      if (metRes.ok) {
        const metJson = (await metRes.json()) as { data?: ServiceMetricRow[] };
        setMetrics(metJson.data ?? []);
      }
      if (svcRes.ok) {
        const svcJson = (await svcRes.json()) as { data?: ServiceItem[] };
        const list = svcJson.data ?? [];
        setServices(list);
        if (list.length > 0 && !selectedServiceId) {
          setSelectedServiceId(list[0]!.id);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan memuat data.");
    } finally {
      setLoading(false);
    }
  }, [daysRange, dataClass, selectedServiceId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleComputeServiceMetric(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedServiceId) return;
    setComputing(true);
    setError(null);
    setNotice(null);
    try {
      const now = new Date();
      const start = new Date(now.getTime() - daysRange * 24 * 60 * 60 * 1000);
      const res = await fetch("/api/v1/service-metrics/compute", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceId: selectedServiceId,
          periodStart: start.toISOString(),
          periodEnd: now.toISOString(),
          referenceTimestamp: now.toISOString(),
          dataClassification: dataClass,
        }),
      });
      const json = (await res.json()) as { data?: { metricCode: string }; error?: { message?: string } };
      if (!res.ok) {
        throw new Error(json.error?.message ?? "Gagal menghitung snapshot metrik layanan.");
      }
      setNotice(`Snapshot metrik layanan ${json.data?.metricCode ?? ""} berhasil disimpan (append-only).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menjalankan kalkulasi.");
    } finally {
      setComputing(false);
    }
  }

  const cur = overview?.currentPeriod.summary;
  const prev = overview?.previousPeriod.summary;

  return (
    <div className="space-y-6">
      {/* Control Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-[13px] text-[var(--text-secondary)]">
            Rentang periode
            <select
              value={daysRange}
              onChange={(e) => setDaysRange(Number(e.target.value))}
              className="ml-2 h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px] text-[var(--text-primary)]"
            >
              <option value={7}>7 hari terakhir</option>
              <option value={30}>30 hari terakhir</option>
              <option value={90}>90 hari terakhir</option>
              <option value={365}>365 hari terakhir</option>
            </select>
          </label>
          <label className="text-[13px] text-[var(--text-secondary)]">
            Klasifikasi data
            <select
              value={dataClass}
              onChange={(e) => setDataClass(e.target.value as "SYNTHETIC_DEMO" | "REAL" | "TEST")}
              className="ml-2 h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px] text-[var(--text-primary)]"
            >
              <option value="SYNTHETIC_DEMO">SYNTHETIC_DEMO</option>
              <option value="REAL">REAL</option>
              <option value="TEST">TEST</option>
            </select>
          </label>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-page)]"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Muat ulang
          </button>
          {canExport ? (
            <a
              href={`/api/v1/reports/export?format=csv&dataClassification=${dataClass}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-[var(--accent-on-primary)] hover:bg-[var(--accent-primary-hover)]"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
              Ekspor CSV
            </a>
          ) : null}
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-[10px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] px-4 py-3 text-[13px] text-[var(--sem-negative)]">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="rounded-[10px] border border-[var(--sem-positive)] bg-[var(--sem-positive-bg)] px-4 py-3 text-[13px] text-[var(--sem-positive)]">
          {notice}
        </div>
      ) : null}

      {loading ? (
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">
          Menghitung ringkasan performa deterministik dari database...
        </div>
      ) : cur ? (
        <>
          {/* Summary KPI Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <p className="text-[12px] text-[var(--text-muted)]">Kepatuhan SLA Insiden</p>
              <p className="mt-1 font-mono text-[20px] font-medium text-[var(--text-primary)]">
                {formatMetricOrNa(cur.incidentSlaCompliancePct, "%")}
              </p>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                Memenuhi {cur.incidentSlaMet}/{cur.incidentSlaEligible} eligible • Periode lalu:{" "}
                {formatMetricOrNa(prev?.incidentSlaCompliancePct, "%")}
              </p>
            </div>

            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <p className="text-[12px] text-[var(--text-muted)]">Rata-rata Respons &amp; Resolusi</p>
              <p className="mt-1 font-mono text-[20px] font-medium text-[var(--text-primary)]">
                {formatMetricOrNa(cur.avgFirstResponseMinutes, "mnt")}
              </p>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                Resolusi rata-rata: {formatMetricOrNa(cur.avgResolutionMinutes, "mnt")} • Median:{" "}
                {formatMetricOrNa(cur.medianResolutionMinutes, "mnt")}
              </p>
            </div>

            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <p className="text-[12px] text-[var(--text-muted)]">Volume Insiden vs Permintaan</p>
              <p className="mt-1 font-mono text-[20px] font-medium text-[var(--text-primary)]">
                {cur.totalIncidents} INC / {cur.totalRequests} SRQ
              </p>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                Backlog terbuka: {cur.openIncidentBacklog} • Lewat tenggat: {cur.overdueIncidentCount}
              </p>
            </div>

            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <p className="text-[12px] text-[var(--text-muted)]">Pelanggaran SLA &amp; Reopen</p>
              <p className="mt-1 font-mono text-[20px] font-medium text-[var(--text-primary)]">
                {cur.incidentSlaBreached} breach
              </p>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                Reopen rate: {formatMetricOrNa(cur.reopenRatePct, "%")} • Kualitas:{" "}
                {DATA_QUALITY_LABELS[cur.dataQualityStatus] ?? cur.dataQualityStatus}
              </p>
            </div>
          </div>

          {/* Active KPI Achievement Grid */}
          <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                Pencapaian KPI Aktif ({overview.activeKpis.length})
              </h2>
              <Link href="/kpis" className="text-[13px] text-[var(--accent-primary)] hover:underline">
                Kelola katalog KPI &rarr;
              </Link>
            </div>
            {overview.activeKpis.length === 0 ? (
              <p className="mt-3 text-[13px] text-[var(--text-muted)]">
                Belum ada KPI aktif pada scope ini. Definisikan dan aktifkan KPI melalui menu Katalog &amp; histori KPI.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Kode KPI</th>
                      <th className="py-2 pr-4 font-medium">Nama Indikator</th>
                      <th className="py-2 pr-4 font-medium">Target Organisasi</th>
                      <th className="py-2 pr-4 font-medium">Hasil Terakhir</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {overview.activeKpis.map((k) => {
                      const calc = k.latestCalculation;
                      const ach = calc?.achievementStatus ?? "NOT_CALCULABLE";
                      return (
                        <tr key={k.id}>
                          <td className="py-2.5 pr-4 font-mono text-[12px]">{k.kpiCode} v{k.version}</td>
                          <td className="py-2.5 pr-4">
                            <div className="font-medium text-[var(--text-primary)]">{k.name}</div>
                            <div className="text-[12px] text-[var(--text-muted)]">{k.orgUnit.code} • {k.formulaVersion}</div>
                          </td>
                          <td className="py-2.5 pr-4 font-mono">
                            {k.targetValue !== null ? `${k.targetValue} ${k.unit}` : "Belum ditetapkan"}
                          </td>
                          <td className="py-2.5 pr-4 font-mono">
                            {calc ? formatMetricOrNa(calc.computedValue, k.unit) : "Belum dihitung"}
                          </td>
                          <td className="py-2.5">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ${KPI_ACHIEVEMENT_TONES[ach] ?? ""}`}>
                              {KPI_ACHIEVEMENT_LABELS[ach] ?? ach}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Compute Service Metric Snapshot & History */}
          <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                  Snapshot Metrik Layanan (Append-Only)
                </h2>
                <p className="text-[12px] text-[var(--text-muted)]">
                  Dapat ditautkan langsung sebagai sumber bukti M8 pada modul Asesmen Tata Kelola (M7).
                </p>
              </div>
              {canCompute && services.length > 0 ? (
                <form onSubmit={handleComputeServiceMetric} className="flex items-center gap-2">
                  <select
                    value={selectedServiceId}
                    onChange={(e) => setSelectedServiceId(e.target.value)}
                    className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
                  >
                    {services.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={computing}
                    className="h-8 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
                  >
                    {computing ? "Menghitung..." : "Simpan snapshot"}
                  </button>
                </form>
              ) : null}
            </div>

            {metrics.length === 0 ? (
              <p className="mt-3 text-[13px] text-[var(--text-muted)]">
                Belum ada snapshot metrik layanan pada klasifikasi {dataClass}.
              </p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                    <tr>
                      <th className="py-2 pr-4 font-medium">Kode Snapshot</th>
                      <th className="py-2 pr-4 font-medium">Layanan</th>
                      <th className="py-2 pr-4 font-medium">Insiden</th>
                      <th className="py-2 pr-4 font-medium">SLA Insiden</th>
                      <th className="py-2 pr-4 font-medium">Rata-rata Resolusi</th>
                      <th className="py-2 font-medium">Kualitas Data</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-hairline)]">
                    {metrics.map((m) => (
                      <tr key={m.id}>
                        <td className="py-2 pr-4 font-mono text-[12px]">{m.metricCode}</td>
                        <td className="py-2 pr-4">{m.service.code} — {m.service.name}</td>
                        <td className="py-2 pr-4 font-mono">{m.totalIncidents}</td>
                        <td className="py-2 pr-4 font-mono">
                          {formatMetricOrNa(m.incidentSlaCompliancePct !== null ? Number(m.incidentSlaCompliancePct) : null, "%")}
                        </td>
                        <td className="py-2 pr-4 font-mono">
                          {formatMetricOrNa(m.avgResolutionMinutes !== null ? Number(m.avgResolutionMinutes) : null, "mnt")}
                        </td>
                        <td className="py-2 text-[12px] text-[var(--text-secondary)]">
                          {DATA_QUALITY_LABELS[m.dataQualityStatus] ?? m.dataQualityStatus}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Governance & Limitations Footer */}
          <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4 text-[12px] text-[var(--text-secondary)]">
            <p className="font-medium text-[var(--text-primary)]">
              Metadata &amp; Batasan Pengukuran ({overview.formulaVersion})
            </p>
            <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
              Periode: {overview.currentPeriod.periodStart.slice(0, 10)} s.d. {overview.currentPeriod.periodEnd.slice(0, 10)} •
              Reference Timestamp: {overview.referenceTimestamp} • Klasifikasi: {overview.dataClassification}
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {overview.limitations.map((lim) => (
                <li key={lim}>{lim}</li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </div>
  );
}

export default function PerformancePage() {
  return (
    <AppShell
      title="Performa layanan & laporan (M8)"
      description="Ringkasan performa SLA, tren insiden dan permintaan layanan, pencapaian KPI aktif, snapshot metrik layanan, serta ekspor laporan terotorisasi."
      requiredPermission="m8.metrics.read"
    >
      {(auth) => <PerformanceContent auth={auth} />}
    </AppShell>
  );
}
