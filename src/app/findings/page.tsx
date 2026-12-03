"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  FINDING_CLASSIFICATION_LABELS,
  FINDING_STATUS_LABELS,
  FINDING_STATUS_TONES,
  SEVERITY_TONES,
} from "@/components/m9/m9-labels";

interface FindingRow {
  readonly id: string;
  readonly findingCode: string;
  readonly title: string;
  readonly classification: string;
  readonly severity: string;
  readonly status: string;
  readonly dueDate: string;
  readonly auditSession: { readonly id: string; readonly sessionCode: string };
  readonly owner?: { readonly fullName: string } | null;
  readonly _count: { readonly correctiveActions: number; readonly evidenceLinks: number };
}

interface SessionOption {
  readonly id: string;
  readonly sessionCode: string;
  readonly title: string;
  readonly status: string;
}

function FindingsContent({ ctx }: { readonly ctx: AuthMeData }) {
  const [findings, setFindings] = useState<ReadonlyArray<FindingRow>>([]);
  const [sessions, setSessions] = useState<ReadonlyArray<SessionOption>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    auditSessionId: "",
    title: "",
    description: "",
    criteriaReference: "",
    classification: "NON_CONFORMITY",
    severity: "HIGH",
    rootCause: "",
    impact: "",
    recommendation: "",
    dueDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
  });

  const canCreate = ctx.permissions.includes("m9.finding.create");

  const loadFindings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      if (severityFilter) qs.set("severity", severityFilter);
      if (overdueOnly) qs.set("overdueOnly", "true");
      const res = await fetch(`/api/v1/findings?${qs.toString()}`, { credentials: "same-origin" });
      const json = (await res.json()) as { data?: ReadonlyArray<FindingRow>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal memuat register temuan.");
      setFindings(json.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat temuan.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, severityFilter, overdueOnly]);

  useEffect(() => {
    void loadFindings();
  }, [loadFindings]);

  useEffect(() => {
    if (!canCreate) return;
    void fetch("/api/v1/audit-sessions", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((json: { data?: ReadonlyArray<SessionOption> }) => {
        const eligible = (json.data ?? []).filter((s) =>
          ["IN_PROGRESS", "REVIEW", "REOPENED"].includes(s.status),
        );
        setSessions(eligible);
        if (eligible[0] && !form.auditSessionId) {
          setForm((prev) => ({ ...prev, auditSessionId: eligible[0]!.id }));
        }
      });
  }, [canCreate, form.auditSessionId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/v1/findings", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });
      const json = (await res.json()) as { data?: { findingCode: string }; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal mencatat temuan.");
      setSuccess(`Temuan ${json.data?.findingCode ?? ""} berhasil dicatat sebagai DRAFT.`);
      setShowCreate(false);
      await loadFindings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mencatat temuan.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Filter status temuan" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-2.5 py-1.5 text-[13px]">
            <option value="">Semua status</option>
            {Object.entries(FINDING_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <select aria-label="Filter severity temuan" value={severityFilter} onChange={(e) => setSeverityFilter(e.target.value)} className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-2.5 py-1.5 text-[13px]">
            <option value="">Semua keparahan</option>
            <option value="CRITICAL">CRITICAL</option>
            <option value="HIGH">HIGH</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="LOW">LOW</option>
          </select>
          <label className="flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
            <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
            Hanya lewat tenggat
          </label>
        </div>
        {canCreate ? (
          <button type="button" onClick={() => setShowCreate((v) => !v)} className="rounded-[8px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[13px] font-medium text-white">
            {showCreate ? "Tutup form" : "Catat temuan audit"}
          </button>
        ) : null}
      </div>

      {error ? <div role="alert" className="rounded-[10px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-3 text-[13px] text-[var(--sem-negative)]">{error}</div> : null}
      {success ? <div role="status" className="rounded-[10px] border border-[var(--sem-positive)] bg-[var(--sem-positive-bg)] p-3 text-[13px] text-[var(--sem-positive)]">{success}</div> : null}

      {showCreate && canCreate ? (
        <form onSubmit={handleCreate} className="space-y-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-[15px] font-semibold">Catat Temuan Audit Baru (DRAFT)</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Sesi Audit Aktif *
              <select required value={form.auditSessionId} onChange={(e) => setForm({ ...form, auditSessionId: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]">
                <option value="">Pilih sesi berjalan…</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>{s.sessionCode} — {s.title}</option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Tenggat Resolusi *
              <input type="date" required value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Klasifikasi *
              <select value={form.classification} onChange={(e) => setForm({ ...form, classification: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]">
                {Object.entries(FINDING_CLASSIFICATION_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Tingkat Keparahan *
              <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]">
                <option value="CRITICAL">CRITICAL</option>
                <option value="HIGH">HIGH</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="LOW">LOW</option>
              </select>
            </label>
          </div>
          <label className="block text-[12px] text-[var(--text-secondary)]">
            Judul Temuan *
            <input required minLength={5} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Kondisi / Deskripsi Aktual *
              <textarea required minLength={10} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Kriteria Acuan *
              <textarea required minLength={5} rows={2} value={form.criteriaReference} onChange={(e) => setForm({ ...form, criteriaReference: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Akar Masalah (Root Cause) *
              <textarea required minLength={10} rows={2} value={form.rootCause} onChange={(e) => setForm({ ...form, rootCause: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Dampak *
              <textarea required minLength={10} rows={2} value={form.impact} onChange={(e) => setForm({ ...form, impact: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
          </div>
          <label className="block text-[12px] text-[var(--text-secondary)]">
            Rekomendasi Auditor *
            <textarea required minLength={10} rows={2} value={form.recommendation} onChange={(e) => setForm({ ...form, recommendation: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="rounded-[8px] border border-[var(--border-default)] px-3 py-1.5 text-[13px]">Batal</button>
            <button type="submit" disabled={submitting} className="rounded-[8px] bg-[var(--accent-primary)] px-4 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              {submitting ? "Menyimpan..." : "Simpan temuan"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        {loading ? (
          <div className="p-6 text-[13px] text-[var(--text-muted)]">Memuat register temuan...</div>
        ) : findings.length === 0 ? (
          <div className="p-6 text-[13px] text-[var(--text-muted)]">Belum ada temuan audit pada filter ini.</div>
        ) : (
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-2.5">Kode</th>
                <th className="px-4 py-2.5">Judul &amp; Klasifikasi</th>
                <th className="px-4 py-2.5">Keparahan</th>
                <th className="px-4 py-2.5">Pemilik</th>
                <th className="px-4 py-2.5">Tenggat</th>
                <th className="px-4 py-2.5">Aksi CA</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {findings.map((f) => (
                <tr key={f.id}>
                  <td className="px-4 py-2.5 font-mono text-[12px]">{f.findingCode}</td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{f.title}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {f.auditSession.sessionCode} • {FINDING_CLASSIFICATION_LABELS[f.classification] ?? f.classification}
                    </p>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${SEVERITY_TONES[f.severity] ?? ""}`}>{f.severity}</span>
                  </td>
                  <td className="px-4 py-2.5 text-[12px]">{f.owner?.fullName ?? "Belum ditugaskan"}</td>
                  <td className="px-4 py-2.5 font-mono text-[12px]">{f.dueDate.slice(0, 10)}</td>
                  <td className="px-4 py-2.5 font-mono text-[12px]">{f._count.correctiveActions}</td>
                  <td className="px-4 py-2.5">
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${FINDING_STATUS_TONES[f.status] ?? ""}`}>
                      {FINDING_STATUS_LABELS[f.status] ?? f.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <Link href={`/findings/${f.id}`} className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline">
                      Buka
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export default function FindingsPage() {
  return (
    <AppShell
      title="Register Temuan Audit (M9)"
      description="Pencatatan, pemantauan tenggat, dan penelusuran tindak lanjut temuan audit internal."
      requiredPermission="m9.findings.read"
    >
      {(ctx) => <FindingsContent ctx={ctx} />}
    </AppShell>
  );
}
