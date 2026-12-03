"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/layouts/AppShell";

interface DashboardSummary {
  readonly organization: {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly timezone: string;
    readonly caseStudyMode: string;
  };
  readonly scope: {
    readonly roleCodes: ReadonlyArray<string>;
    readonly requesterOnly: boolean;
    readonly orgUnitId: string | null;
    readonly dateFrom: string | null;
    readonly dateTo: string | null;
    readonly dataClassification: string;
    readonly containsSimulatedData: boolean;
  };
  readonly frameworkDisclaimer: string;
  readonly serviceDesk: {
    readonly totalIncidents: number;
    readonly openIncidents: number;
    readonly overdueIncidents: number;
    readonly resolvedIncidents: number;
    readonly slaCompliancePct: number | null;
    readonly slaDataQualityStatus: "SUFFICIENT" | "INSUFFICIENT_DATA";
    readonly totalRequests: number;
    readonly openRequests: number;
    readonly activeServices: number;
    readonly unreadNotifications: number;
    readonly incidentTrend: ReadonlyArray<{
      readonly bucket: string;
      readonly openedCount: number;
      readonly resolvedCount: number;
    }>;
  };
  readonly assets: { readonly total: number; readonly active: number; readonly inRepair: number } | null;
  readonly risks: {
    readonly total: number;
    readonly highOrCritical: number;
    readonly governanceGapCount: number;
    readonly topGapRisks: ReadonlyArray<{
      readonly id: string;
      readonly riskCode: string;
      readonly title: string;
      readonly inherentLevel: string;
      readonly inherentScore: number;
      readonly orgUnit: { readonly code: string; readonly name: string };
    }>;
  } | null;
  readonly changes: {
    readonly total: number;
    readonly pendingApproval: number;
    readonly implementedOrClosed: number;
  } | null;
  readonly policies: {
    readonly totalPolicies: number | null;
    readonly publishedDocuments: number;
  } | null;
  readonly assessments: {
    readonly total: number;
    readonly finalized: number;
    readonly openGaps: number;
    readonly reviewType: string;
    readonly isOfficialIsacaAssessment: boolean;
  } | null;
  readonly kpis: {
    readonly activeKpis: number;
    readonly calculationSnapshots: number;
  } | null;
  readonly audit: {
    readonly activeSessions: number;
    readonly openFindings: number;
    readonly overdueFindings: number;
    readonly pendingVerificationActions: number;
    readonly overdueActions: number;
    readonly topOverdueFindings: ReadonlyArray<{
      readonly id: string;
      readonly findingCode: string;
      readonly title: string;
      readonly severity: string;
      readonly status: string;
      readonly dueDate: string;
      readonly orgUnit: { readonly code: string; readonly name: string };
    }>;
  } | null;
}

interface OrgUnitOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

export default function ExecutiveDashboardPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [units, setUnits] = useState<ReadonlyArray<OrgUnitOption>>([]);
  const [orgUnitId, setOrgUnitId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dataClassification, setDataClassification] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (orgUnitId) qs.set("orgUnitId", orgUnitId);
      if (dateFrom) qs.set("dateFrom", dateFrom);
      if (dateTo) qs.set("dateTo", dateTo);
      if (dataClassification) qs.set("dataClassification", dataClassification);

      const [sumRes, unitRes] = await Promise.all([
        fetch(`/api/v1/dashboard/summary${qs.toString() ? `?${qs.toString()}` : ""}`, {
          credentials: "same-origin",
        }),
        fetch("/api/v1/org-units", { credentials: "same-origin" }),
      ]);

      const sumJson = (await sumRes.json()) as {
        data?: DashboardSummary;
        error?: { message?: string };
      };
      if (!sumRes.ok || !sumJson.data) {
        throw new Error(sumJson.error?.message ?? "Gagal memuat ringkasan tata kelola.");
      }
      setSummary(sumJson.data);

      if (unitRes.ok) {
        const uJson = (await unitRes.json()) as { data?: ReadonlyArray<OrgUnitOption> };
        setUnits(uJson.data ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan saat memuat dashboard.");
    } finally {
      setLoading(false);
    }
  }, [orgUnitId, dateFrom, dateTo, dataClassification]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <AppShell
      title="Ringkasan tata kelola"
      description="Agregasi live lintas modul F0 dan M1–M9 sesuai peran, unit, periode, dan klasifikasi data"
    >
      {(auth) => {
        const maxTrend = Math.max(
          1,
          ...(summary?.serviceDesk.incidentTrend.map((b) =>
            Math.max(b.openedCount, b.resolvedCount),
          ) ?? [1]),
        );

        return (
          <div className="space-y-6">
            {/* Filter Bar */}
            <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Unit laboratorium
                  </label>
                  <select
                    value={orgUnitId}
                    onChange={(e) => setOrgUnitId(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[13px]"
                  >
                    <option value="">Seluruh unit sesuai akses</option>
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.code} — {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Tanggal mulai
                  </label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[13px] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Tanggal akhir
                  </label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[13px] font-mono"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                    Klasifikasi data
                  </label>
                  <select
                    value={dataClassification}
                    onChange={(e) => setDataClassification(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 text-[13px]"
                  >
                    <option value="">Default organisasi</option>
                    <option value="SYNTHETIC_DEMO">SYNTHETIC_DEMO</option>
                    <option value="REAL">REAL</option>
                    <option value="TEST">TEST</option>
                  </select>
                </div>
                <div className="flex items-end gap-2">
                  <button
                    type="button"
                    onClick={() => void loadData()}
                    className="h-9 flex-1 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-white hover:opacity-90"
                  >
                    Terapkan filter
                  </button>
                  {auth.permissions.includes("m8.reports.export") ? (
                    <Link
                      href="/reports"
                      className="flex h-9 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-page)]"
                    >
                      Ekspor
                    </Link>
                  ) : null}
                </div>
              </div>
            </section>

            {error ? (
              <div className="rounded-[12px] border border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] p-4 text-[13px] text-[var(--sem-negative)]">
                {error}
              </div>
            ) : null}

            {loading || !summary ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
                {[1, 2, 3, 4].map((i) => (
                  <div
                    key={i}
                    className="h-24 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
                  />
                ))}
              </div>
            ) : (
              <>
                {/* 4 Top Stat Cards (unslop: numbers only, tabular-nums, no decorative sparklines) */}
                <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                    <p className="text-[13px] text-[var(--text-secondary)]">Insiden terbuka</p>
                    <p className="mt-2 font-mono text-[30px] font-medium leading-none tabular-nums">
                      {summary.serviceDesk.openIncidents}
                    </p>
                    <p className="mt-2 font-mono text-[12px] text-[var(--text-muted)] tabular-nums">
                      {summary.serviceDesk.overdueIncidents} melewati tenggat SLA
                    </p>
                  </div>

                  <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                    <p className="text-[13px] text-[var(--text-secondary)]">Kepatuhan SLA insiden</p>
                    <p className="mt-2 font-mono text-[30px] font-medium leading-none tabular-nums">
                      {summary.serviceDesk.slaCompliancePct !== null
                        ? `${summary.serviceDesk.slaCompliancePct}%`
                        : "N/A"}
                    </p>
                    <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                      {summary.serviceDesk.slaDataQualityStatus === "SUFFICIENT"
                        ? `${summary.serviceDesk.resolvedIncidents} insiden terselesaikan`
                        : "Data belum cukup"}
                    </p>
                  </div>

                  <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      {summary.risks ? "Celah tata kelola risiko" : "Permintaan layanan aktif"}
                    </p>
                    <p className="mt-2 font-mono text-[30px] font-medium leading-none tabular-nums">
                      {summary.risks
                        ? summary.risks.governanceGapCount
                        : summary.serviceDesk.openRequests}
                    </p>
                    <p className="mt-2 font-mono text-[12px] text-[var(--text-muted)] tabular-nums">
                      {summary.risks
                        ? `${summary.risks.highOrCritical} risiko tinggi/kritis`
                        : `${summary.serviceDesk.totalRequests} total permintaan`}
                    </p>
                  </div>

                  <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                    <p className="text-[13px] text-[var(--text-secondary)]">
                      {summary.audit ? "Temuan audit terbuka" : "Layanan aktif katalog"}
                    </p>
                    <p className="mt-2 font-mono text-[30px] font-medium leading-none tabular-nums">
                      {summary.audit
                        ? summary.audit.openFindings
                        : summary.serviceDesk.activeServices}
                    </p>
                    <p className="mt-2 font-mono text-[12px] text-[var(--text-muted)] tabular-nums">
                      {summary.audit
                        ? `${summary.audit.pendingVerificationActions} CAPA menunggu verifikasi`
                        : `${summary.policies?.publishedDocuments ?? 0} dokumen SOP terpublikasi`}
                    </p>
                  </div>
                </section>

                {/* Primary Chart (2/3) + Narrow Governance Gaps & Overdue List (1/3) */}
                <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 lg:col-span-2">
                    <div className="mb-4 flex items-center justify-between">
                      <div>
                        <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                          Tren pembukaan dan penyelesaian insiden per bulan
                        </h2>
                        <p className="text-[12px] text-[var(--text-muted)]">
                          Sumber langsung tabel insiden ({summary.scope.dataClassification})
                        </p>
                      </div>
                      <div className="flex items-center gap-4 text-[12px] text-[var(--text-secondary)]">
                        <span className="flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--accent-primary)]" />
                          Dibuka
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span className="h-2.5 w-2.5 rounded-[2px] bg-[var(--text-muted)]/40" />
                          Diselesaikan
                        </span>
                      </div>
                    </div>

                    {summary.serviceDesk.incidentTrend.length === 0 ? (
                      <div className="flex h-[240px] items-center justify-center rounded-[8px] border border-dashed border-[var(--border-hairline)] text-[13px] text-[var(--text-muted)]">
                        Belum ada data insiden pada klasifikasi dan periode terpilih
                      </div>
                    ) : (
                      <div className="h-[240px] w-full pt-4">
                        <div className="flex h-[196px] items-end gap-4 border-b border-[var(--border-hairline)] px-2 pb-2">
                          {summary.serviceDesk.incidentTrend.map((point) => {
                            const openedPct = Math.max(
                              4,
                              Math.round((point.openedCount / maxTrend) * 100),
                            );
                            const resolvedPct = Math.max(
                              4,
                              Math.round((point.resolvedCount / maxTrend) * 100),
                            );
                            return (
                              <div
                                key={point.bucket}
                                className="flex flex-1 flex-col items-center gap-2"
                              >
                                <div className="flex h-[160px] w-full items-end justify-center gap-1.5">
                                  <div
                                    title={`Dibuka: ${point.openedCount}`}
                                    style={{ height: `${openedPct}%` }}
                                    className="w-6 rounded-t-[4px] bg-[var(--accent-primary)]"
                                  />
                                  <div
                                    title={`Diselesaikan: ${point.resolvedCount}`}
                                    style={{ height: `${resolvedPct}%` }}
                                    className="w-6 rounded-t-[4px] bg-[var(--text-muted)]/35"
                                  />
                                </div>
                                <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                                  {point.bucket}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Actionable Risk Gaps & Overdue Findings List */}
                  <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                    <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
                      Prioritas tindak lanjut
                    </h2>
                    <p className="mb-3 text-[12px] text-[var(--text-muted)]">
                      Celah risiko aktif dan temuan audit lewat tenggat
                    </p>

                    {!summary.risks && !summary.audit ? (
                      <p className="text-[13px] text-[var(--text-muted)]">
                        Ringkasan lintas unit terbatas sesuai peran akun Anda.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {summary.risks?.topGapRisks.map((risk) => (
                          <Link
                            key={risk.id}
                            href={`/risks/${risk.id}`}
                            className="block rounded-[8px] border border-[var(--border-hairline)] p-3 hover:bg-[var(--bg-raised)]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[12px] text-[var(--sem-negative)]">
                                {risk.riskCode}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                                Skor {risk.inherentScore}
                              </span>
                            </div>
                            <p className="mt-1 truncate text-[13px] text-[var(--text-primary)]">
                              {risk.title}
                            </p>
                          </Link>
                        ))}

                        {summary.audit?.topOverdueFindings.map((f) => (
                          <Link
                            key={f.id}
                            href={`/findings/${f.id}`}
                            className="block rounded-[8px] border border-[var(--border-hairline)] p-3 hover:bg-[var(--bg-raised)]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[12px] text-[var(--sem-warning)]">
                                {f.findingCode}
                              </span>
                              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                                {f.dueDate.slice(0, 10)}
                              </span>
                            </div>
                            <p className="mt-1 truncate text-[13px] text-[var(--text-primary)]">
                              {f.title}
                            </p>
                          </Link>
                        ))}

                        {(summary.risks?.topGapRisks.length ?? 0) === 0 &&
                        (summary.audit?.topOverdueFindings.length ?? 0) === 0 ? (
                          <p className="text-[13px] text-[var(--text-muted)]">
                            Tidak ada celah risiko atau temuan lewat tenggat pada cakupan ini.
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                </section>

                {/* Cross-Module Coverage Grid */}
                <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {summary.assets ? (
                    <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                      <p className="text-[12px] text-[var(--text-muted)]">M2 Aset &amp; layanan</p>
                      <p className="mt-1 font-mono text-[14px] tabular-nums">
                        {summary.assets.active}/{summary.assets.total} aset aktif • {summary.assets.inRepair} dalam perbaikan
                      </p>
                    </div>
                  ) : null}
                  {summary.changes ? (
                    <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                      <p className="text-[12px] text-[var(--text-muted)]">M5 Perubahan TI</p>
                      <p className="mt-1 font-mono text-[14px] tabular-nums">
                        {summary.changes.pendingApproval} menunggu persetujuan • {summary.changes.implementedOrClosed} selesai
                      </p>
                    </div>
                  ) : null}
                  {summary.assessments ? (
                    <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                      <p className="text-[12px] text-[var(--text-muted)]">M7 Evaluasi kontrol</p>
                      <p className="mt-1 font-mono text-[14px] tabular-nums">
                        {summary.assessments.finalized}/{summary.assessments.total} final • {summary.assessments.openGaps} celah terbuka
                      </p>
                    </div>
                  ) : null}
                </section>

                <footer className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-[12px] text-[var(--text-muted)]">
                  {summary.frameworkDisclaimer}
                </footer>
              </>
            )}
          </div>
        );
      }}
    </AppShell>
  );
}
