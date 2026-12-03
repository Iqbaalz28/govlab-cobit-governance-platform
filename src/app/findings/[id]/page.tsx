"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  CA_STATUS_LABELS,
  CA_STATUS_TONES,
  EVIDENCE_CLASS_LABELS,
  FINDING_CLASSIFICATION_LABELS,
  FINDING_STATUS_LABELS,
  FINDING_STATUS_TONES,
  SEVERITY_TONES,
  VERIFICATION_RESULT_LABELS,
} from "@/components/m9/m9-labels";

interface FindingDetail {
  readonly id: string;
  readonly findingCode: string;
  readonly title: string;
  readonly description: string;
  readonly criteriaReference: string;
  readonly classification: string;
  readonly severity: string;
  readonly rootCause: string;
  readonly impact: string;
  readonly recommendation: string;
  readonly status: string;
  readonly dueDate: string;
  readonly version: number;
  readonly reopenCount: number;
  readonly dataClassification: string;
  readonly auditSession: { readonly id: string; readonly sessionCode: string; readonly title: string };
  readonly assessment?: {
    readonly id: string;
    readonly assessmentCode: string;
    readonly reviewType: string;
    readonly isOfficialIsacaAssessment: boolean;
  } | null;
  readonly assessmentGap?: { readonly gapCode: string } | null;
  readonly owner?: { readonly id: string; readonly fullName: string; readonly email: string } | null;
  readonly evidenceLinks: ReadonlyArray<{
    readonly id: string;
    readonly sourceClass: string;
    readonly sourceModule: string;
    readonly sourceReferenceCode: string;
    readonly fileSha256Snapshot: string | null;
    readonly sourceSnapshotSignature: string | null;
    readonly externalUrlOrCitation: string | null;
  }>;
  readonly correctiveActions: ReadonlyArray<{
    readonly id: string;
    readonly actionCode: string;
    readonly actionDescription: string;
    readonly status: string;
    readonly progressPct: number;
    readonly dueDate: string;
    readonly owner: { readonly fullName: string };
    readonly verifications: ReadonlyArray<{
      readonly id: string;
      readonly verificationCode: string;
      readonly effectivenessResult: string;
      readonly verificationNotes: string;
      readonly verifiedAt: string;
      readonly verifier: { readonly fullName: string };
    }>;
  }>;
  readonly historyEntries: ReadonlyArray<{
    readonly id: string;
    readonly eventType: string;
    readonly fromStatus: string | null;
    readonly toStatus: string | null;
    readonly reason: string | null;
    readonly createdAt: string;
    readonly actor: { readonly fullName: string };
  }>;
}

interface UserOption {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly roles: ReadonlyArray<{ readonly roleCode: string }>;
}

function FindingDetailContent({ ctx }: { readonly ctx: AuthMeData }) {
  const params = useParams<{ id: string }>();
  const findingId = params.id;
  const [finding, setFinding] = useState<FindingDetail | null>(null);
  const [users, setUsers] = useState<ReadonlyArray<UserOption>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [assignOwnerId, setAssignOwnerId] = useState("");
  const [transitionReason, setTransitionReason] = useState("");
  const [caForm, setCaForm] = useState({
    actionDescription: "",
    rootCauseReference: "",
    actionPlan: "",
    ownerId: "",
    dueDate: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10),
  });

  const canUpdate = ctx.permissions.includes("m9.finding.update");
  const canAssign = ctx.permissions.includes("m9.finding.assign");
  const canClose = ctx.permissions.includes("m9.finding.close");
  const canManageCa = ctx.permissions.includes("m9.action.manage");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/findings/${findingId}`, { credentials: "same-origin" });
      const json = (await res.json()) as { data?: FindingDetail; error?: { message?: string } };
      if (!res.ok || !json.data) throw new Error(json.error?.message ?? "Gagal memuat detail temuan.");
      setFinding(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat temuan.");
    } finally {
      setLoading(false);
    }
  }, [findingId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!canAssign && !canManageCa) return;
    void fetch("/api/v1/users", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((json: { data?: ReadonlyArray<UserOption> }) => {
        const nonAuditors = (json.data ?? []).filter(
          (u) => !u.roles.some((r) => r.roleCode === "INTERNAL_AUDITOR"),
        );
        setUsers(nonAuditors);
      })
      .catch(() => undefined);
  }, [canAssign, canManageCa]);

  async function handlePublish() {
    if (!finding || !window.confirm("Terbitkan temuan DRAFT ke OPEN? Konten inti temuan akan dikunci.")) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/findings/${finding.id}/review`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "APPROVE_PUBLISH", version: finding.version }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal menerbitkan temuan.");
      setSuccess("Temuan berhasil diterbitkan ke status OPEN.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menerbitkan temuan.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAssign(e: React.FormEvent) {
    e.preventDefault();
    if (!finding || !assignOwnerId) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/findings/${finding.id}/assign`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ownerId: assignOwnerId, version: finding.version }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal menugaskan pemilik temuan.");
      setSuccess("Pemilik temuan berhasil ditetapkan.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menugaskan pemilik.");
    } finally {
      setBusy(false);
    }
  }

  async function handleProposeCa(e: React.FormEvent) {
    e.preventDefault();
    if (!finding) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/findings/${finding.id}/actions`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(caForm),
      });
      const json = (await res.json()) as { data?: { actionCode: string }; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal mengusulkan tindakan korektif.");
      setSuccess(`Tindakan korektif ${json.data?.actionCode ?? ""} berhasil diusulkan.`);
      setCaForm({ ...caForm, actionDescription: "", rootCauseReference: "", actionPlan: "" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengusulkan tindakan.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCloseOrReopen(action: "CLOSE" | "REOPEN") {
    if (!finding) return;
    if (!window.confirm(`Konfirmasi ${action === "CLOSE" ? "menutup" : "membuka kembali"} temuan ${finding.findingCode}?`)) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/findings/${finding.id}/transition`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, version: finding.version, reason: transitionReason }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Transisi temuan gagal.");
      setSuccess(`Temuan berhasil ${action === "CLOSE" ? "ditutup (CLOSED)" : "dibuka kembali (REOPENED)"}.`);
      setTransitionReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transisi gagal.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className="text-[13px] text-[var(--text-muted)]">Memuat detail temuan...</p>;
  if (!finding) return <div className="rounded-[12px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-4 text-[13px] text-[var(--sem-negative)]">{error ?? "Temuan tidak ditemukan."}</div>;

  return (
    <div className="space-y-5">
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[12px] text-[var(--text-muted)]">
              {finding.findingCode} • Sesi{" "}
              <Link href={`/audit-sessions/${finding.auditSession.id}`} className="text-[var(--accent-primary)] hover:underline">
                {finding.auditSession.sessionCode}
              </Link>{" "}
              • Tenggat {finding.dueDate.slice(0, 10)} • Reopen: {finding.reopenCount}x
            </p>
            <h2 className="mt-1 text-[18px] font-semibold">{finding.title}</h2>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
              {FINDING_CLASSIFICATION_LABELS[finding.classification] ?? finding.classification} • Pemilik: {finding.owner?.fullName ?? "Belum ditugaskan"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] ${SEVERITY_TONES[finding.severity] ?? ""}`}>{finding.severity}</span>
            <span className={`rounded-full px-3 py-1 text-[12px] font-medium ${FINDING_STATUS_TONES[finding.status] ?? ""}`}>
              {FINDING_STATUS_LABELS[finding.status] ?? finding.status}
            </span>
          </div>
        </div>

        {finding.assessment ? (
          <div className="mt-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-2.5 text-[12px] text-[var(--text-secondary)]">
            Sumber M7 (Read-Only): <span className="font-mono">{finding.assessment.assessmentCode}</span>
            {finding.assessmentGap ? ` • Gap ${finding.assessmentGap.gapCode}` : ""} •{" "}
            <span className="font-mono">{finding.assessment.reviewType}</span> (<span className="font-mono">is_official_isaca_assessment = false</span>)
          </div>
        ) : null}

        <div className="mt-4 grid gap-3 text-[13px] sm:grid-cols-2">
          <div><p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">Kriteria Acuan</p><p className="mt-0.5">{finding.criteriaReference}</p></div>
          <div><p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">Kondisi Aktual (Deskripsi)</p><p className="mt-0.5">{finding.description}</p></div>
          <div><p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">Akar Masalah (Root Cause)</p><p className="mt-0.5">{finding.rootCause}</p></div>
          <div><p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">Dampak</p><p className="mt-0.5">{finding.impact}</p></div>
          <div className="sm:col-span-2"><p className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">Rekomendasi Auditor</p><p className="mt-0.5">{finding.recommendation}</p></div>
        </div>
      </div>

      {error ? <div role="alert" className="rounded-[10px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-3 text-[13px] text-[var(--sem-negative)]">{error}</div> : null}
      {success ? <div role="status" className="rounded-[10px] border border-[var(--sem-positive)] bg-[var(--sem-positive-bg)] p-3 text-[13px] text-[var(--sem-positive)]">{success}</div> : null}

      <div className="flex flex-wrap gap-3">
        {canUpdate && finding.status === "DRAFT" ? (
          <button type="button" disabled={busy} onClick={() => void handlePublish()} className="rounded-[8px] bg-[var(--accent-primary)] px-4 py-2 text-[13px] font-medium text-white">
            Tinjau &amp; Terbitkan (DRAFT → OPEN)
          </button>
        ) : null}
      </div>

      {canAssign && finding.status !== "DRAFT" && finding.status !== "CLOSED" ? (
        <form onSubmit={handleAssign} className="flex flex-wrap items-end gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <label className="text-[12px] text-[var(--text-secondary)]">
            Tugaskan Pemilik Temuan (Non-Auditor)
            <select required value={assignOwnerId} onChange={(e) => setAssignOwnerId(e.target.value)} className="mt-1 block rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]">
              <option value="">Pilih pemilik unit…</option>
              {users.map((u) => <option key={u.id} value={u.id}>{u.fullName} ({u.email})</option>)}
            </select>
          </label>
          <button type="submit" disabled={busy} className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3.5 py-1.5 text-[13px] font-medium">
            Simpan Pemilik
          </button>
        </form>
      ) : null}

      {canClose && (finding.status === "PENDING_VERIFICATION" || finding.status === "OPEN" || finding.status === "CLOSED") ? (
        <div className="space-y-2 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <h3 className="text-[14px] font-semibold">Penutupan Eksplisit / Pembukaan Kembali Temuan (DEC-M9-05)</h3>
          <input
            placeholder="Catatan penutupan (>=10 char) atau alasan buka kembali (>=15 char)"
            value={transitionReason}
            onChange={(e) => setTransitionReason(e.target.value)}
            className="w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]"
          />
          <div className="flex gap-2">
            {finding.status !== "CLOSED" ? (
              <button type="button" disabled={busy} onClick={() => void handleCloseOrReopen("CLOSE")} className="rounded-[8px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white">
                Tutup Temuan (CLOSED)
              </button>
            ) : (
              <button type="button" disabled={busy} onClick={() => void handleCloseOrReopen("REOPEN")} className="rounded-[8px] border border-[var(--sem-negative)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--sem-negative)]">
                Buka Kembali Temuan (REOPENED)
              </button>
            )}
          </div>
        </div>
      ) : null}

      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-[14px] font-semibold">Tindakan Korektif ({finding.correctiveActions.length})</h3>
          <Link href="/corrective-actions" className="text-[12px] text-[var(--accent-primary)] hover:underline">Buka Papan Tindakan Korektif</Link>
        </div>
        {finding.correctiveActions.length === 0 ? (
          <p className="mt-2 text-[13px] text-[var(--text-muted)]">Belum ada rencana tindakan korektif untuk temuan ini.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-[13px]">
            {finding.correctiveActions.map((ca) => (
              <li key={ca.id} className="rounded-[8px] border border-[var(--border-hairline)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[12px] font-medium">{ca.actionCode} • {ca.owner.fullName} • Progres {ca.progressPct}%</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${CA_STATUS_TONES[ca.status] ?? ""}`}>
                    {CA_STATUS_LABELS[ca.status] ?? ca.status}
                  </span>
                </div>
                <p className="mt-1 text-[13px]">{ca.actionDescription}</p>
                {ca.verifications.length > 0 ? (
                  <div className="mt-2 border-t border-[var(--border-hairline)] pt-2 text-[12px] text-[var(--text-secondary)]">
                    Verifikasi terakhir: <strong>{VERIFICATION_RESULT_LABELS[ca.verifications[0]!.effectivenessResult] ?? ca.verifications[0]!.effectivenessResult}</strong> oleh {ca.verifications[0]!.verifier.fullName} — {ca.verifications[0]!.verificationNotes}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {canManageCa && ["ASSIGNED", "IN_PROGRESS", "REOPENED"].includes(finding.status) ? (
          <form onSubmit={handleProposeCa} className="mt-4 space-y-2 border-t border-[var(--border-hairline)] pt-4">
            <h4 className="text-[13px] font-semibold">Usulkan Tindakan Korektif Baru</h4>
            <div className="grid gap-2 sm:grid-cols-2">
              <select required value={caForm.ownerId} onChange={(e) => setCaForm({ ...caForm, ownerId: e.target.value })} className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]">
                <option value="">Pilih pelaksana (Non-Auditor)…</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.fullName}</option>)}
              </select>
              <input type="date" required value={caForm.dueDate} onChange={(e) => setCaForm({ ...caForm, dueDate: e.target.value })} className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
            </div>
            <input required minLength={10} placeholder="Deskripsi tindakan korektif" value={caForm.actionDescription} onChange={(e) => setCaForm({ ...caForm, actionDescription: e.target.value })} className="w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
            <input required minLength={5} placeholder="Keterkaitan terhadap akar masalah" value={caForm.rootCauseReference} onChange={(e) => setCaForm({ ...caForm, rootCauseReference: e.target.value })} className="w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
            <textarea required minLength={10} rows={2} placeholder="Rencana langkah implementasi" value={caForm.actionPlan} onChange={(e) => setCaForm({ ...caForm, actionPlan: e.target.value })} className="w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
            <button type="submit" disabled={busy} className="rounded-[8px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white">Usulkan Tindakan Korektif</button>
          </form>
        ) : null}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <h3 className="text-[14px] font-semibold">Bukti Tertaut ({finding.evidenceLinks.length})</h3>
          {finding.evidenceLinks.length === 0 ? (
            <p className="mt-2 text-[12px] text-[var(--text-muted)]">Belum ada bukti tertaut pada temuan ini.</p>
          ) : (
            <ul className="mt-2 space-y-2 text-[12px]">
              {finding.evidenceLinks.map((ev) => (
                <li key={ev.id} className="rounded-[8px] border border-[var(--border-hairline)] p-2">
                  <span className="font-mono font-medium">{ev.sourceReferenceCode}</span> — {EVIDENCE_CLASS_LABELS[ev.sourceClass] ?? ev.sourceClass}
                  {ev.fileSha256Snapshot ? <p className="font-mono text-[11px] text-[var(--text-muted)]">SHA-256: {ev.fileSha256Snapshot.slice(0, 16)}…</p> : null}
                  {!ev.fileSha256Snapshot && ev.sourceSnapshotSignature ? <p className="font-mono text-[11px] text-[var(--text-muted)]">Snapshot ref: {ev.sourceSnapshotSignature}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <h3 className="text-[14px] font-semibold">Riwayat Temuan (Append-Only)</h3>
          <ul className="mt-2 divide-y divide-[var(--border-hairline)] text-[12px]">
            {finding.historyEntries.map((h) => (
              <li key={h.id} className="py-2">
                <span className="font-mono font-medium">{h.eventType}</span> ({h.fromStatus ?? "—"} → {h.toStatus ?? "—"}) • {h.actor.fullName}
                {h.reason ? <p className="text-[var(--text-secondary)]">{h.reason}</p> : null}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

export default function FindingDetailPage() {
  return (
    <AppShell
      title="Detail Temuan Audit (M9)"
      description="Kriteria, kondisi, akar masalah, bukti 5-kelas, tindakan korektif, dan riwayat audit temuan."
      requiredPermission="m9.findings.read"
    >
      {(ctx) => <FindingDetailContent ctx={ctx} />}
    </AppShell>
  );
}
