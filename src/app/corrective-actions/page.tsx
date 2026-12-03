"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import { CA_STATUS_LABELS, CA_STATUS_TONES, VERIFICATION_RESULT_LABELS } from "@/components/m9/m9-labels";

interface ActionRow {
  readonly id: string;
  readonly actionCode: string;
  readonly orgUnitId: string;
  readonly actionDescription: string;
  readonly status: string;
  readonly progressPct: number;
  readonly dueDate: string;
  readonly version: number;
  readonly completionNotes: string | null;
  readonly completionEvidenceId: string | null;
  readonly owner: { readonly id: string; readonly fullName: string };
  readonly finding: { readonly id: string; readonly findingCode: string; readonly title: string };
  readonly completionEvidence?: { readonly id: string; readonly evidenceCode: string; readonly title: string } | null;
  readonly verifications: ReadonlyArray<{
    readonly id: string;
    readonly effectivenessResult: string;
    readonly verificationNotes: string;
    readonly followUpRecommendation: string | null;
    readonly rejectionReason: string | null;
  }>;
}

function CorrectiveActionsContent({ ctx }: { readonly ctx: AuthMeData }) {
  const [items, setItems] = useState<ReadonlyArray<ActionRow>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const [submitTarget, setSubmitTarget] = useState<ActionRow | null>(null);
  const [completionNotes, setCompletionNotes] = useState("");
  const [evidenceId, setEvidenceId] = useState("");
  const [uploadingFile, setUploadingFile] = useState(false);

  const canManage = ctx.permissions.includes("m9.action.manage");
  const canUpdate = ctx.permissions.includes("m9.action.update");
  const canUploadEvidence = ctx.permissions.includes("f0.evidence.create");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      const res = await fetch(`/api/v1/corrective-actions?${qs.toString()}`, { credentials: "same-origin" });
      const json = (await res.json()) as { data?: ReadonlyArray<ActionRow>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal memuat tindakan korektif.");
      setItems(json.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function runActionPatch(row: ActionRow, action: "APPROVE" | "START") {
    setBusyId(row.id);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/corrective-actions/${row.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ version: row.version, action }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal memperbarui status tindakan.");
      setSuccess(`Tindakan ${row.actionCode} berhasil diperbarui.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pembaruan gagal.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleUploadProofFile(file: File, target: ActionRow) {
    setUploadingFile(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.set("file", file);
      fd.set("title", `Bukti penyelesaian ${target.actionCode}`);
      fd.set("evidenceType", "CORRECTIVE_ACTION_PROOF");
      fd.set("entityType", "corrective_action");
      fd.set("entityId", target.id);
      fd.set("orgUnitId", target.orgUnitId);
      fd.set("sensitivityLevel", "RESTRICTED");
      const res = await fetch("/api/v1/evidence", {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      const json = (await res.json()) as {
        data?: { id?: string; evidenceCode?: string; record?: { id: string; evidenceCode: string } };
        error?: { message?: string };
      };
      const uploadedId = json.data?.id ?? json.data?.record?.id;
      const uploadedCode = json.data?.evidenceCode ?? json.data?.record?.evidenceCode ?? "EV";
      if (!res.ok || !uploadedId) {
        throw new Error(json.error?.message ?? "Gagal mengunggah file bukti ke F0.");
      }
      setEvidenceId(uploadedId);
      setSuccess(`Bukti privat ${uploadedCode} berhasil diunggah ke F0 Private Evidence Repository.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unggah bukti gagal.");
    } finally {
      setUploadingFile(false);
    }
  }

  async function handleSubmitVerification(e: React.FormEvent) {
    e.preventDefault();
    if (!submitTarget) return;
    if (!window.confirm(`Ajukan tindakan ${submitTarget.actionCode} untuk verifikasi independen Internal Auditor?`)) return;
    setBusyId(submitTarget.id);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/corrective-actions/${submitTarget.id}/submit`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: submitTarget.version,
          completionNotes,
          completionEvidenceId: evidenceId || submitTarget.completionEvidenceId || null,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Pengajuan verifikasi gagal.");
      setSuccess(`Tindakan ${submitTarget.actionCode} diajukan untuk verifikasi independen.`);
      setSubmitTarget(null);
      setCompletionNotes("");
      setEvidenceId("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pengajuan gagal.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <select aria-label="Filter status tindakan korektif" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]">
          <option value="">Semua status tindakan</option>
          {Object.entries(CA_STATUS_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v}</option>
          ))}
        </select>
        <p className="text-[12px] text-[var(--text-muted)]">
          Pelaksana mengunggah bukti penyelesaian via Repositori Bukti F0; verifikasi penutupan hanya dilakukan oleh Internal Auditor independen (SOD-02).
        </p>
      </div>

      {error ? <div role="alert" className="rounded-[10px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-3 text-[13px] text-[var(--sem-negative)]">{error}</div> : null}
      {success ? <div role="status" className="rounded-[10px] border border-[var(--sem-positive)] bg-[var(--sem-positive-bg)] p-3 text-[13px] text-[var(--sem-positive)]">{success}</div> : null}

      {submitTarget ? (
        <form onSubmit={handleSubmitVerification} className="space-y-3 rounded-[12px] border border-[var(--accent-primary)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-[15px] font-semibold">Ajukan Verifikasi: {submitTarget.actionCode}</h2>
          <p className="text-[12px] text-[var(--text-secondary)]">
            BR-RULE-25 mewajibkan catatan penyelesaian minimal 15 karakter dan minimal 1 bukti penyelesaian privat yang sah.
          </p>
          {canUploadEvidence ? (
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Unggah File Bukti Privat Baru (PDF/PNG/JPG/CSV/Office, maks. 10 MB)
              <input
                type="file"
                disabled={uploadingFile}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadProofFile(file, submitTarget);
                }}
                className="mt-1 block text-[12px]"
              />
            </label>
          ) : null}
          <label className="block text-[12px] text-[var(--text-secondary)]">
            ID Bukti Penyelesaian (terisi otomatis setelah unggah atau tempel UUID Evidence F0)
            <input value={evidenceId} onChange={(e) => setEvidenceId(e.target.value)} placeholder="UUID evidence_records" className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 font-mono text-[12px]" />
          </label>
          <label className="block text-[12px] text-[var(--text-secondary)]">
            Catatan Penyelesaian Pelaksanaan (min. 15 karakter) *
            <textarea required minLength={15} rows={3} value={completionNotes} onChange={(e) => setCompletionNotes(e.target.value)} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSubmitTarget(null)} className="rounded-[8px] border border-[var(--border-default)] px-3 py-1.5 text-[13px]">Batal</button>
            <button type="submit" disabled={busyId === submitTarget.id || uploadingFile} className="rounded-[8px] bg-[var(--accent-primary)] px-4 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              Ajukan Verifikasi Independen
            </button>
          </div>
        </form>
      ) : null}

      <div className="space-y-3">
        {loading ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">Memuat daftar tindakan korektif...</div>
        ) : items.length === 0 ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">Belum ada tindakan korektif pada cakupan Anda.</div>
        ) : (
          items.map((ca) => {
            const isOwnOrManager = canManage || ca.owner.id === ctx.userId;
            return (
              <div key={ca.id} className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-[12px] text-[var(--text-muted)]">
                      {ca.actionCode} • Temuan{" "}
                      <Link href={`/findings/${ca.finding.id}`} className="text-[var(--accent-primary)] hover:underline">
                        {ca.finding.findingCode}
                      </Link>{" "}
                      • Target {ca.dueDate.slice(0, 10)}
                    </p>
                    <p className="mt-1 text-[14px] font-medium">{ca.actionDescription}</p>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      Pelaksana: {ca.owner.fullName} • Progres: {ca.progressPct}%
                      {ca.completionEvidence ? (
                        <>
                          {" "}• Bukti:{" "}
                          <a href={`/api/v1/evidence/${ca.completionEvidence.id}/download`} className="font-mono text-[var(--accent-primary)] hover:underline">
                            {ca.completionEvidence.evidenceCode}
                          </a>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${CA_STATUS_TONES[ca.status] ?? ""}`}>
                    {CA_STATUS_LABELS[ca.status] ?? ca.status}
                  </span>
                </div>

                {ca.verifications[0] ? (
                  <div className="mt-2 rounded-[8px] bg-[var(--bg-raised)] p-2.5 text-[12px] text-[var(--text-secondary)]">
                    Verifikasi terakhir: <strong>{VERIFICATION_RESULT_LABELS[ca.verifications[0].effectivenessResult] ?? ca.verifications[0].effectivenessResult}</strong> — {ca.verifications[0].verificationNotes}
                    {ca.verifications[0].followUpRecommendation ? (
                      <p className="mt-0.5">Tindak lanjut: {ca.verifications[0].followUpRecommendation}</p>
                    ) : null}
                  </div>
                ) : null}

                <div className="mt-3 flex flex-wrap gap-2">
                  {canManage && ca.status === "PROPOSED" ? (
                    <button type="button" disabled={busyId === ca.id} onClick={() => void runActionPatch(ca, "APPROVE")} className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 py-1 text-[12px] font-medium">
                      Setujui Rencana (APPROVED)
                    </button>
                  ) : null}
                  {canUpdate && isOwnOrManager && ["APPROVED", "REVISION_REQUIRED", "REOPENED"].includes(ca.status) ? (
                    <button type="button" disabled={busyId === ca.id} onClick={() => void runActionPatch(ca, "START")} className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 py-1 text-[12px] font-medium">
                      Mulai Pelaksanaan (IN_PROGRESS)
                    </button>
                  ) : null}
                  {canUpdate && isOwnOrManager && ca.status === "IN_PROGRESS" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSubmitTarget(ca);
                        setCompletionNotes(ca.completionNotes ?? "");
                        setEvidenceId(ca.completionEvidenceId ?? "");
                      }}
                      className="rounded-[8px] bg-[var(--accent-primary)] px-3 py-1 text-[12px] font-medium text-white"
                    >
                      Kirim Bukti &amp; Ajukan Verifikasi
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export default function CorrectiveActionsPage() {
  return (
    <AppShell
      title="Papan Tindakan Korektif (M9)"
      description="Pelaksanaan rencana perbaikan temuan audit, pengunggahan bukti privat F0, dan pengajuan verifikasi independen."
      requiredPermission="m9.actions.read"
    >
      {(ctx) => <CorrectiveActionsContent ctx={ctx} />}
    </AppShell>
  );
}
