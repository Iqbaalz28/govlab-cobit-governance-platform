"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  AUDIT_SESSION_STATUS_LABELS,
  AUDIT_SESSION_STATUS_TONES,
  AUDIT_TYPE_LABELS,
  EVIDENCE_CLASS_LABELS,
  FINDING_STATUS_LABELS,
  FINDING_STATUS_TONES,
} from "@/components/m9/m9-labels";

interface SessionDetail {
  readonly id: string;
  readonly sessionCode: string;
  readonly title: string;
  readonly description: string;
  readonly auditType: string;
  readonly scopeNotes: string;
  readonly objective: string;
  readonly criteriaNotes: string;
  readonly methodology: string;
  readonly status: string;
  readonly version: number;
  readonly dataClassification: string;
  readonly closureSummary: string | null;
  readonly plannedStartDate: string;
  readonly plannedEndDate: string;
  readonly orgUnit: { readonly code: string; readonly name: string };
  readonly frameworkVersion: { readonly name: string; readonly versionLabel: string };
  readonly leadAuditor: { readonly fullName: string; readonly email: string };
  readonly relatedAssessment?: {
    readonly id: string;
    readonly assessmentCode: string;
    readonly title: string;
    readonly reviewType: string;
    readonly isOfficialIsacaAssessment: boolean;
  } | null;
  readonly auditors: ReadonlyArray<{
    readonly id: string;
    readonly auditorId: string;
    readonly teamRole: string;
    readonly revokedAt: string | null;
    readonly revocationReason: string | null;
    readonly auditor: { readonly fullName: string; readonly email: string };
  }>;
  readonly findings: ReadonlyArray<{
    readonly id: string;
    readonly findingCode: string;
    readonly title: string;
    readonly severity: string;
    readonly status: string;
    readonly owner?: { readonly fullName: string } | null;
  }>;
  readonly evidenceLinks: ReadonlyArray<{
    readonly id: string;
    readonly sourceClass: string;
    readonly sourceModule: string;
    readonly sourceReferenceCode: string;
    readonly fileSha256Snapshot: string | null;
    readonly sourceSnapshotSignature: string | null;
    readonly externalUrlOrCitation: string | null;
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

function AuditSessionDetailContent({ ctx }: { readonly ctx: AuthMeData }) {
  const params = useParams<{ id: string }>();
  const sessionId = params.id;
  const [session, setSession] = useState<SessionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [reason, setReason] = useState("");
  const [closureSummary, setClosureSummary] = useState("");

  const canManage = ctx.permissions.includes("m9.audit_sessions.manage");
  const canCreateFinding = ctx.permissions.includes("m9.finding.create");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/audit-sessions/${sessionId}`, { credentials: "same-origin" });
      const json = (await res.json()) as { data?: SessionDetail; error?: { message?: string } };
      if (!res.ok || !json.data) throw new Error(json.error?.message ?? "Gagal memuat detail sesi audit.");
      setSession(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat sesi audit.");
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runTransition(targetStatus: string) {
    if (!session) return;
    if (
      ["COMPLETED", "CANCELLED", "REOPENED"].includes(targetStatus) &&
      !window.confirm(`Konfirmasi transisi sesi ${session.sessionCode} ke status ${targetStatus}?`)
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/audit-sessions/${session.id}/transition`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          targetStatus,
          version: session.version,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
          ...(closureSummary.trim() ? { closureSummary: closureSummary.trim() } : {}),
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Transisi status gagal.");
      setSuccess(`Status sesi berhasil diperbarui ke ${targetStatus}.`);
      setReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transisi gagal.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p className="text-[13px] text-[var(--text-muted)]">Memuat detail sesi audit...</p>;
  if (!session) {
    return (
      <div className="rounded-[12px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-4 text-[13px] text-[var(--sem-negative)]">
        {error ?? "Sesi audit tidak ditemukan."}
      </div>
    );
  }

  const nextTransitions: ReadonlyArray<string> =
    session.status === "DRAFT"
      ? ["PLANNED", "CANCELLED"]
      : session.status === "PLANNED"
        ? ["IN_PROGRESS", "CANCELLED"]
        : session.status === "IN_PROGRESS"
          ? ["ON_HOLD", "REVIEW"]
          : session.status === "ON_HOLD"
            ? ["IN_PROGRESS"]
            : session.status === "REVIEW"
              ? ["IN_PROGRESS", "COMPLETED"]
              : session.status === "COMPLETED"
                ? ["REOPENED"]
                : session.status === "REOPENED"
                  ? ["IN_PROGRESS"]
                  : [];

  return (
    <div className="space-y-5">
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[12px] text-[var(--text-muted)]">
              {session.sessionCode} • {session.orgUnit.name} • {session.dataClassification}
            </p>
            <h2 className="mt-1 text-[18px] font-semibold text-[var(--text-primary)]">{session.title}</h2>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              {AUDIT_TYPE_LABELS[session.auditType] ?? session.auditType} • Lead Auditor: {session.leadAuditor.fullName} • Framework: {session.frameworkVersion.name} ({session.frameworkVersion.versionLabel})
            </p>
          </div>
          <span className={`rounded-full px-3 py-1 text-[12px] font-medium ${AUDIT_SESSION_STATUS_TONES[session.status] ?? ""}`}>
            {AUDIT_SESSION_STATUS_LABELS[session.status] ?? session.status}
          </span>
        </div>

        {session.relatedAssessment ? (
          <div className="mt-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[12px] text-[var(--text-secondary)]">
            Rujukan Asesmen M7 (Read-Only):{" "}
            <Link href={`/assessments/${session.relatedAssessment.id}`} className="font-mono font-medium text-[var(--accent-primary)] hover:underline">
              {session.relatedAssessment.assessmentCode}
            </Link>{" "}
            — {session.relatedAssessment.title} •{" "}
            <span className="font-mono">{session.relatedAssessment.reviewType}</span>{" "}
            (<span className="font-mono">is_official_isaca_assessment = false</span>)
          </div>
        ) : null}

        <div className="mt-4 grid gap-3 text-[13px] sm:grid-cols-2">
          <div><p className="text-[11px] font-medium uppercase text-[var(--text-muted)]">Ruang Lingkup</p><p className="mt-0.5">{session.scopeNotes}</p></div>
          <div><p className="text-[11px] font-medium uppercase text-[var(--text-muted)]">Tujuan</p><p className="mt-0.5">{session.objective}</p></div>
          <div><p className="text-[11px] font-medium uppercase text-[var(--text-muted)]">Kriteria Audit</p><p className="mt-0.5">{session.criteriaNotes}</p></div>
          <div><p className="text-[11px] font-medium uppercase text-[var(--text-muted)]">Metodologi</p><p className="mt-0.5">{session.methodology}</p></div>
        </div>
      </div>

      {error ? <div role="alert" className="rounded-[10px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-3 text-[13px] text-[var(--sem-negative)]">{error}</div> : null}
      {success ? <div role="status" className="rounded-[10px] border border-[var(--sem-positive)] bg-[var(--sem-positive-bg)] p-3 text-[13px] text-[var(--sem-positive)]">{success}</div> : null}

      {canManage && nextTransitions.length > 0 ? (
        <div className="space-y-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <h3 className="text-[14px] font-semibold">Transisi Status Sesi Audit</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              placeholder="Alasan transisi (wajib untuk ON_HOLD / CANCELLED / REOPENED)"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]"
            />
            {nextTransitions.includes("COMPLETED") ? (
              <input
                placeholder="Ringkasan penutupan sesi (min. 20 karakter untuk COMPLETED)"
                value={closureSummary}
                onChange={(e) => setClosureSummary(e.target.value)}
                className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]"
              />
            ) : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {nextTransitions.map((target) => (
              <button
                key={target}
                type="button"
                disabled={busy}
                onClick={() => void runTransition(target)}
                className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 py-1.5 text-[12px] font-medium hover:border-[var(--accent-primary)] disabled:opacity-50"
              >
                Pindahkan ke {AUDIT_SESSION_STATUS_LABELS[target] ?? target}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-semibold">Temuan pada Sesi Ini ({session.findings.length})</h3>
            {canCreateFinding && ["IN_PROGRESS", "REVIEW", "REOPENED"].includes(session.status) ? (
              <Link href={`/findings?sessionId=${session.id}`} className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline">
                + Catat Temuan
              </Link>
            ) : null}
          </div>
          {session.findings.length === 0 ? (
            <p className="mt-3 text-[13px] text-[var(--text-muted)]">Belum ada temuan dicatat pada sesi ini.</p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--border-hairline)] text-[13px]">
              {session.findings.map((f) => (
                <li key={f.id} className="flex items-center justify-between py-2">
                  <div>
                    <Link href={`/findings/${f.id}`} className="font-mono text-[12px] font-medium text-[var(--accent-primary)] hover:underline">
                      {f.findingCode}
                    </Link>
                    <p className="text-[13px]">{f.title}</p>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[11px] ${FINDING_STATUS_TONES[f.status] ?? ""}`}>
                    {FINDING_STATUS_LABELS[f.status] ?? f.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <h3 className="text-[14px] font-semibold">Tim Auditor &amp; Bukti Sesi</h3>
          <ul className="mt-2 space-y-1.5 text-[13px]">
            {session.auditors.map((a) => (
              <li key={a.id} className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5">
                <span>
                  {a.auditor.fullName} <span className="font-mono text-[11px] text-[var(--text-muted)]">({a.teamRole})</span>
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {a.revokedAt ? `Dicabut (${a.revocationReason ?? ""})` : "Aktif"}
                </span>
              </li>
            ))}
          </ul>
          <h4 className="mt-4 text-[13px] font-semibold">Bukti Tertaut ({session.evidenceLinks.length})</h4>
          {session.evidenceLinks.length === 0 ? (
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">Belum ada bukti tertaut di tingkat sesi.</p>
          ) : (
            <ul className="mt-2 space-y-1.5 text-[12px]">
              {session.evidenceLinks.map((ev) => (
                <li key={ev.id} className="rounded-[8px] border border-[var(--border-hairline)] p-2">
                  <span className="font-mono font-medium">{ev.sourceReferenceCode}</span> —{" "}
                  {EVIDENCE_CLASS_LABELS[ev.sourceClass] ?? ev.sourceClass}
                  {ev.fileSha256Snapshot ? (
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">SHA-256: {ev.fileSha256Snapshot.slice(0, 16)}…</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <h3 className="text-[14px] font-semibold">Timeline Aktivitas Sesi (Append-Only)</h3>
        <ul className="mt-2 divide-y divide-[var(--border-hairline)] text-[12px]">
          {session.historyEntries.map((h) => (
            <li key={h.id} className="flex flex-wrap justify-between gap-2 py-2">
              <div>
                <span className="font-mono font-medium">{h.eventType}</span> ({h.fromStatus ?? "—"} → {h.toStatus ?? "—"}) • {h.actor.fullName}
                {h.reason ? <p className="text-[var(--text-secondary)]">Catatan: {h.reason}</p> : null}
              </div>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {new Date(h.createdAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function AuditSessionDetailPage() {
  return (
    <AppShell
      title="Detail Sesi Audit (M9)"
      description="Ruang lingkup, tim auditor independen, temuan audit, dan linimasa histori permanen."
      requiredPermission="m9.audit_sessions.read"
    >
      {(ctx) => <AuditSessionDetailContent ctx={ctx} />}
    </AppShell>
  );
}
