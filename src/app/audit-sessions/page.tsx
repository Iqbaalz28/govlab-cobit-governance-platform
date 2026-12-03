"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  AUDIT_SESSION_STATUS_LABELS,
  AUDIT_SESSION_STATUS_TONES,
  AUDIT_TYPE_LABELS,
} from "@/components/m9/m9-labels";

interface AuditSessionRow {
  readonly id: string;
  readonly sessionCode: string;
  readonly title: string;
  readonly auditType: string;
  readonly status: string;
  readonly plannedStartDate: string;
  readonly plannedEndDate: string;
  readonly dataClassification: string;
  readonly orgUnit: { readonly id: string; readonly code: string; readonly name: string };
  readonly leadAuditor: { readonly fullName: string };
  readonly relatedAssessment?: {
    readonly assessmentCode: string;
    readonly reviewType: string;
    readonly isOfficialIsacaAssessment: boolean;
  } | null;
  readonly _count: { readonly findings: number; readonly auditors: number };
}

interface FrameworkVersionOption {
  readonly id: string;
  readonly name: string;
  readonly versionLabel: string;
}

interface AssessmentOption {
  readonly id: string;
  readonly assessmentCode: string;
  readonly title: string;
  readonly orgUnitId: string;
}

function AuditSessionsContent({ ctx }: { readonly ctx: AuthMeData }) {
  const [sessions, setSessions] = useState<ReadonlyArray<AuditSessionRow>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(false);

  const [fwVersions, setFwVersions] = useState<ReadonlyArray<FrameworkVersionOption>>([]);
  const [assessments, setAssessments] = useState<ReadonlyArray<AssessmentOption>>([]);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    orgUnitId: ctx.defaultUnitId ?? "",
    frameworkVersionId: "",
    relatedAssessmentId: "",
    title: "",
    description: "",
    auditType: "INTERNAL_COMPLIANCE_REVIEW",
    scopeNotes: "",
    objective: "",
    criteriaNotes: "",
    methodology: "",
    plannedStartDate: new Date().toISOString().slice(0, 10),
    plannedEndDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
  });

  const canManage = ctx.permissions.includes("m9.audit_sessions.manage");

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      if (search.trim()) qs.set("search", search.trim());
      const res = await fetch(`/api/v1/audit-sessions?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: ReadonlyArray<AuditSessionRow>;
        error?: { message?: string };
      };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal memuat sesi audit.");
      setSessions(json.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat sesi audit.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (!canManage) return;
    void Promise.all([
      fetch("/api/v1/frameworks/versions", { credentials: "same-origin" }).then((r) => r.json()),
      fetch("/api/v1/assessments", { credentials: "same-origin" }).then((r) => r.json()).catch(() => ({ data: [] })),
    ]).then(([fwRes, asmRes]) => {
      const fws = (fwRes as { data?: ReadonlyArray<FrameworkVersionOption> }).data ?? [];
      setFwVersions(fws);
      if (fws[0] && !form.frameworkVersionId) {
        setForm((prev) => ({ ...prev, frameworkVersionId: fws[0]!.id }));
      }
      setAssessments((asmRes as { data?: ReadonlyArray<AssessmentOption> }).data ?? []);
    });
  }, [canManage, form.frameworkVersionId]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/v1/audit-sessions", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...form,
          relatedAssessmentId: form.relatedAssessmentId || null,
        }),
      });
      const json = (await res.json()) as { data?: { sessionCode: string }; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal membuat sesi audit.");
      setSuccess(`Sesi audit ${json.data?.sessionCode ?? ""} berhasil dibuat dalam status DRAFT.`);
      setShowCreate(false);
      await loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat sesi audit.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Filter status sesi audit"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-2.5 py-1.5 text-[13px]"
          >
            <option value="">Semua status</option>
            {Object.entries(AUDIT_SESSION_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <input
            type="search"
            placeholder="Cari kode atau judul sesi..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]"
          />
        </div>
        {canManage ? (
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="rounded-[8px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[13px] font-medium text-white"
          >
            {showCreate ? "Tutup form" : "Buat sesi audit"}
          </button>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="rounded-[10px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-3 text-[13px] text-[var(--sem-negative)]">
          {error}
        </div>
      ) : null}
      {success ? (
        <div role="status" className="rounded-[10px] border border-[var(--sem-positive)] bg-[var(--sem-positive-bg)] p-3 text-[13px] text-[var(--sem-positive)]">
          {success}
        </div>
      ) : null}

      {showCreate && canManage ? (
        <form onSubmit={handleCreate} className="space-y-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-[15px] font-semibold">Buat Sesi Audit Internal (DRAFT)</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Judul Sesi Audit *
              <input required minLength={5} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Jenis Audit *
              <select value={form.auditType} onChange={(e) => setForm({ ...form, auditType: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]">
                {Object.entries(AUDIT_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Versi Framework Acuan *
              <select required value={form.frameworkVersionId} onChange={(e) => setForm({ ...form, frameworkVersionId: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]">
                {fwVersions.map((fw) => (
                  <option key={fw.id} value={fw.id}>{fw.name} — {fw.versionLabel}</option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Rujukan Asesmen M7 (Opsional — Read-Only)
              <select value={form.relatedAssessmentId} onChange={(e) => setForm({ ...form, relatedAssessmentId: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]">
                <option value="">Tanpa rujukan asesmen M7</option>
                {assessments.map((a) => (
                  <option key={a.id} value={a.id}>{a.assessmentCode} — {a.title}</option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Tanggal Mulai Rencana *
              <input type="date" required value={form.plannedStartDate} onChange={(e) => setForm({ ...form, plannedStartDate: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Tanggal Selesai Rencana *
              <input type="date" required value={form.plannedEndDate} onChange={(e) => setForm({ ...form, plannedEndDate: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
          </div>
          <label className="block text-[12px] text-[var(--text-secondary)]">
            Deskripsi Audit *
            <textarea required minLength={10} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Ruang Lingkup (Scope) *
              <textarea required minLength={10} rows={2} value={form.scopeNotes} onChange={(e) => setForm({ ...form, scopeNotes: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Tujuan Audit (Objective) *
              <textarea required minLength={10} rows={2} value={form.objective} onChange={(e) => setForm({ ...form, objective: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Kriteria Audit *
              <textarea required minLength={5} rows={2} value={form.criteriaNotes} onChange={(e) => setForm({ ...form, criteriaNotes: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Metodologi Audit *
              <textarea required minLength={5} rows={2} value={form.methodology} onChange={(e) => setForm({ ...form, methodology: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px] text-[var(--text-primary)]" />
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="rounded-[8px] border border-[var(--border-default)] px-3 py-1.5 text-[13px]">Batal</button>
            <button type="submit" disabled={submitting} className="rounded-[8px] bg-[var(--accent-primary)] px-4 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              {submitting ? "Menyimpan..." : "Simpan sesi DRAFT"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        {loading ? (
          <div className="p-6 text-[13px] text-[var(--text-muted)]">Memuat daftar sesi audit...</div>
        ) : sessions.length === 0 ? (
          <div className="p-6 text-[13px] text-[var(--text-muted)]">Belum ada sesi audit tercatat pada cakupan ini.</div>
        ) : (
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] text-[var(--text-secondary)]">
              <tr>
                <th className="px-4 py-2.5">Kode</th>
                <th className="px-4 py-2.5">Judul &amp; Unit</th>
                <th className="px-4 py-2.5">Lead Auditor</th>
                <th className="px-4 py-2.5">Periode Rencana</th>
                <th className="px-4 py-2.5">Temuan</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {sessions.map((s) => (
                <tr key={s.id} className="hover:bg-[var(--bg-raised)]/40">
                  <td className="px-4 py-2.5 font-mono text-[12px]">{s.sessionCode}</td>
                  <td className="px-4 py-2.5">
                    <p className="font-medium text-[var(--text-primary)]">{s.title}</p>
                    <p className="text-[12px] text-[var(--text-muted)]">
                      {s.orgUnit.name} • {AUDIT_TYPE_LABELS[s.auditType] ?? s.auditType}
                      {s.relatedAssessment ? ` • M7 ${s.relatedAssessment.assessmentCode} (Non-ISACA Review)` : ""}
                    </p>
                  </td>
                  <td className="px-4 py-2.5 text-[12px]">{s.leadAuditor.fullName}</td>
                  <td className="px-4 py-2.5 font-mono text-[12px]">
                    {s.plannedStartDate.slice(0, 10)} s.d. {s.plannedEndDate.slice(0, 10)}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[12px]">{s._count.findings}</td>
                  <td className="px-4 py-2.5">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-medium ${AUDIT_SESSION_STATUS_TONES[s.status] ?? ""}`}>
                      {AUDIT_SESSION_STATUS_LABELS[s.status] ?? s.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <Link href={`/audit-sessions/${s.id}`} className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline">
                      Detail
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

export default function AuditSessionsPage() {
  return (
    <AppShell
      title="Sesi Audit Internal (M9)"
      description="Perencanaan, penugasan tim auditor independen, dan pemantauan siklus hidup sesi audit laboratorium."
      requiredPermission="m9.audit_sessions.read"
    >
      {(ctx) => <AuditSessionsContent ctx={ctx} />}
    </AppShell>
  );
}
