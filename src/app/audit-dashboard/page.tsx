"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  FINDING_CLASSIFICATION_LABELS,
  FINDING_STATUS_LABELS,
} from "@/components/m9/m9-labels";

interface AuditOverviewResponse {
  readonly summary: {
    readonly totalSessions: number;
    readonly activeSessions: number;
    readonly totalFindings: number;
    readonly openFindings: number;
    readonly overdueFindings: number;
    readonly totalCorrectiveActions: number;
    readonly pendingVerificationActions: number;
    readonly overdueCorrectiveActions: number;
    readonly totalVerifications: number;
    readonly effectiveVerifications: number;
    readonly verificationEffectivenessPct: number | null;
  };
  readonly distributions: {
    readonly findingsBySeverity: Record<string, number>;
    readonly findingsByClassification: Record<string, number>;
    readonly findingsByStatus: Record<string, number>;
    readonly verificationsByResult: Record<string, number>;
  };
  readonly recentActivity: ReadonlyArray<{
    readonly id: string;
    readonly entityType: string;
    readonly eventType: string;
    readonly fromStatus: string | null;
    readonly toStatus: string | null;
    readonly reason: string | null;
    readonly createdAt: string;
    readonly actor: { readonly fullName: string };
    readonly auditSession?: { readonly id: string; readonly sessionCode: string } | null;
    readonly auditFinding?: { readonly id: string; readonly findingCode: string } | null;
    readonly correctiveAction?: { readonly id: string; readonly actionCode: string } | null;
  }>;
  readonly provenanceNote: {
    readonly m7ReviewType: string;
    readonly isOfficialIsacaAssessment: boolean;
  };
}

function AuditDashboardContent({ ctx }: { readonly ctx: AuthMeData }) {
  const [classification, setClassification] = useState<string>("");
  const [data, setData] = useState<AuditOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (classification) qs.set("dataClassification", classification);
      const res = await fetch(`/api/v1/audit-overview?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: AuditOverviewResponse;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error?.message ?? "Gagal memuat ringkasan audit.");
      }
      setData(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan memuat data.");
    } finally {
      setLoading(false);
    }
  }, [classification]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const canVerify = ctx.permissions.includes("m9.action.verify");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-[13px] text-[var(--text-secondary)]">
            Klasifikasi data:
            <select
              value={classification}
              onChange={(e) => setClassification(e.target.value)}
              className="ml-2 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-2.5 py-1.5 text-[13px] text-[var(--text-primary)]"
            >
              <option value="">Semua klasifikasi</option>
              <option value="REAL">REAL</option>
              <option value="SYNTHETIC_DEMO">SYNTHETIC_DEMO</option>
              <option value="TEST">TEST</option>
            </select>
          </label>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="rounded-[8px] border border-[var(--border-default)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-raised)]"
          >
            Muat ulang
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/audit-sessions" className="rounded-[8px] border border-[var(--border-default)] px-3 py-1.5 text-[13px] font-medium hover:bg-[var(--bg-raised)]">
            Sesi audit
          </Link>
          <Link href="/findings" className="rounded-[8px] border border-[var(--border-default)] px-3 py-1.5 text-[13px] font-medium hover:bg-[var(--bg-raised)]">
            Register temuan
          </Link>
          <Link href="/corrective-actions" className="rounded-[8px] border border-[var(--border-default)] px-3 py-1.5 text-[13px] font-medium hover:bg-[var(--bg-raised)]">
            Tindakan korektif
          </Link>
          {canVerify ? (
            <Link href="/verifications" className="rounded-[8px] bg-[var(--accent-primary)] px-3 py-1.5 text-[13px] font-medium text-white">
              Antrean verifikasi
            </Link>
          ) : null}
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-[12px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-4 text-[13px] text-[var(--sem-negative)]">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 animate-pulse rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]" />
          ))}
        </div>
      ) : data ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <p className="text-[12px] text-[var(--text-muted)]">Sesi Audit Aktif / Total</p>
              <p className="mt-1 font-mono text-[22px] font-semibold text-[var(--text-primary)]">
                {data.summary.activeSessions} / {data.summary.totalSessions}
              </p>
            </div>
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <p className="text-[12px] text-[var(--text-muted)]">Temuan Terbuka (Lewat Tenggat)</p>
              <p className="mt-1 font-mono text-[22px] font-semibold text-[var(--text-primary)]">
                {data.summary.openFindings}{" "}
                <span className="text-[13px] font-normal text-[var(--sem-negative)]">
                  ({data.summary.overdueFindings} overdue)
                </span>
              </p>
            </div>
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <p className="text-[12px] text-[var(--text-muted)]">Tindakan Menunggu Verifikasi</p>
              <p className="mt-1 font-mono text-[22px] font-semibold text-[var(--text-primary)]">
                {data.summary.pendingVerificationActions}{" "}
                <span className="text-[13px] font-normal text-[var(--text-muted)]">
                  / {data.summary.totalCorrectiveActions} total
                </span>
              </p>
            </div>
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <p className="text-[12px] text-[var(--text-muted)]">Rasio Verifikasi Efektif</p>
              <p className="mt-1 font-mono text-[18px] font-semibold text-[var(--text-primary)]">
                {data.summary.verificationEffectivenessPct === null
                  ? "N/A — Data belum cukup"
                  : `${data.summary.verificationEffectivenessPct}%`}
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                {data.summary.effectiveVerifications} efektif dari {data.summary.totalVerifications} verifikasi
              </p>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Distribusi Temuan per Klasifikasi</h2>
              {Object.keys(data.distributions.findingsByClassification).length === 0 ? (
                <p className="mt-3 text-[13px] text-[var(--text-muted)]">Belum ada temuan audit tercatat pada cakupan ini.</p>
              ) : (
                <ul className="mt-3 space-y-2 text-[13px]">
                  {Object.entries(data.distributions.findingsByClassification).map(([key, count]) => (
                    <li key={key} className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5">
                      <span>{FINDING_CLASSIFICATION_LABELS[key] ?? key}</span>
                      <span className="font-mono font-medium">{count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Distribusi Status Temuan</h2>
              {Object.keys(data.distributions.findingsByStatus).length === 0 ? (
                <p className="mt-3 text-[13px] text-[var(--text-muted)]">Belum ada data status temuan.</p>
              ) : (
                <ul className="mt-3 space-y-2 text-[13px]">
                  {Object.entries(data.distributions.findingsByStatus).map(([key, count]) => (
                    <li key={key} className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5">
                      <span>{FINDING_STATUS_LABELS[key] ?? key}</span>
                      <span className="font-mono font-medium">{count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
                Linimasa Aktivitas Audit &amp; Perbaikan Terbaru
              </h2>
              <Link href="/audit-logs" className="text-[12px] text-[var(--accent-primary)] hover:underline">
                Lihat Audit Trail Global F0
              </Link>
            </div>
            {data.recentActivity.length === 0 ? (
              <p className="mt-3 text-[13px] text-[var(--text-muted)]">Belum ada riwayat aktivitas audit pada cakupan ini.</p>
            ) : (
              <ul className="mt-3 divide-y divide-[var(--border-hairline)] text-[13px]">
                {data.recentActivity.map((ev) => (
                  <li key={ev.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5">
                    <div>
                      <span className="font-mono text-[12px] font-medium text-[var(--text-primary)]">
                        {ev.eventType}
                      </span>
                      {ev.fromStatus || ev.toStatus ? (
                        <span className="ml-2 text-[12px] text-[var(--text-secondary)]">
                          ({ev.fromStatus ?? "—"} → {ev.toStatus ?? "—"})
                        </span>
                      ) : null}
                      <p className="text-[12px] text-[var(--text-muted)]">
                        Aktor: {ev.actor.fullName}
                        {ev.auditSession ? ` • Sesi ${ev.auditSession.sessionCode}` : ""}
                        {ev.auditFinding ? ` • Temuan ${ev.auditFinding.findingCode}` : ""}
                        {ev.correctiveAction ? ` • Aksi ${ev.correctiveAction.actionCode}` : ""}
                      </p>
                      {ev.reason ? (
                        <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">Catatan: {ev.reason}</p>
                      ) : null}
                    </div>
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {new Date(ev.createdAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-[12px] text-[var(--text-muted)]">
            Catatan metodologi: Integrasi asesmen M7 berstatus{" "}
            <span className="font-mono">{data.provenanceNote.m7ReviewType}</span>{" "}
            (<span className="font-mono">is_official_isaca_assessment = false</span>) dan tidak mengklaim sertifikasi resmi ISACA.
          </p>
        </>
      ) : null}
    </div>
  );
}

export default function AuditDashboardPage() {
  return (
    <AppShell
      title="Dashboard Audit & Perbaikan (M9)"
      description="Ringkasan objektif sesi audit internal, register temuan, tindakan korektif, dan efektivitas verifikasi independen."
      requiredPermission="m9.audit_sessions.read"
    >
      {(ctx) => <AuditDashboardContent ctx={ctx} />}
    </AppShell>
  );
}
