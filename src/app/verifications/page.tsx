"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import { VERIFICATION_RESULT_LABELS } from "@/components/m9/m9-labels";

interface QueueItem {
  readonly id: string;
  readonly actionCode: string;
  readonly actionDescription: string;
  readonly completionNotes: string | null;
  readonly version: number;
  readonly owner: { readonly id: string; readonly fullName: string };
  readonly submittedBy?: { readonly id: string; readonly fullName: string } | null;
  readonly finding: {
    readonly id: string;
    readonly findingCode: string;
    readonly title: string;
    readonly ownerId: string | null;
  };
  readonly completionEvidence?: {
    readonly id: string;
    readonly evidenceCode: string;
    readonly title: string;
    readonly versions: ReadonlyArray<{ readonly sha256Checksum: string; readonly originalFileName: string }>;
  } | null;
}

function VerificationsContent({ ctx }: { readonly ctx: AuthMeData }) {
  const [queue, setQueue] = useState<ReadonlyArray<QueueItem>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [selected, setSelected] = useState<QueueItem | null>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    verificationMethod: "DOCUMENT_INSPECTION",
    verificationCriteria: "",
    effectivenessResult: "EFFECTIVE",
    verificationNotes: "",
    rejectionReason: "",
    followUpRecommendation: "",
    closeFindingIfAllEffective: false,
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/corrective-actions?status=SUBMITTED_FOR_VERIFICATION", {
        credentials: "same-origin",
      });
      const json = (await res.json()) as { data?: ReadonlyArray<QueueItem>; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal memuat antrean verifikasi.");
      setQueue(json.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat antrean.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    if (
      !window.confirm(
        `Simpan verifikasi permanen (append-only) untuk ${selected.actionCode} dengan hasil ${form.effectivenessResult}? Catatan verifikasi tidak dapat diubah atau dihapus.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/corrective-actions/${selected.id}/verify`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          version: selected.version,
          verificationMethod: form.verificationMethod,
          verificationCriteria: form.verificationCriteria,
          effectivenessResult: form.effectivenessResult,
          verificationNotes: form.verificationNotes,
          rejectionReason: form.rejectionReason || null,
          followUpRecommendation: form.followUpRecommendation || null,
          closeFindingIfAllEffective:
            form.effectivenessResult === "EFFECTIVE" ? form.closeFindingIfAllEffective : false,
        }),
      });
      const json = (await res.json()) as {
        data?: { verification?: { verificationCode: string }; findingStatus?: string };
        error?: { message?: string };
      };
      if (!res.ok) throw new Error(json.error?.message ?? "Verifikasi gagal.");
      setSuccess(
        `Verifikasi ${json.data?.verification?.verificationCode ?? ""} tersimpan permanen. Status temuan: ${json.data?.findingStatus ?? "—"}.`,
      );
      setSelected(null);
      setForm({
        verificationMethod: "DOCUMENT_INSPECTION",
        verificationCriteria: "",
        effectivenessResult: "EFFECTIVE",
        verificationNotes: "",
        rejectionReason: "",
        followUpRecommendation: "",
        closeFindingIfAllEffective: false,
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verifikasi ditolak.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 text-[13px] text-[var(--text-secondary)]">
        Antrean verifikasi eksklusif <strong>Internal Auditor Independen</strong>. Setiap keputusan verifikasi disimpan permanen (<em>append-only</em>) dan dilindungi penegakan 4 lapis Segregation of Duties (SOD-02 &amp; SOD-04). Penutupan temuan bersifat <strong>opt-in eksplisit</strong> (DEC-M9-05).
      </div>

      {error ? <div role="alert" className="rounded-[10px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] p-3 text-[13px] text-[var(--sem-negative)]">{error}</div> : null}
      {success ? <div role="status" className="rounded-[10px] border border-[var(--sem-positive)] bg-[var(--sem-positive-bg)] p-3 text-[13px] text-[var(--sem-positive)]">{success}</div> : null}

      {selected ? (
        <form onSubmit={handleVerify} className="space-y-3 rounded-[12px] border border-[var(--accent-primary)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-[15px] font-semibold">
            Form Verifikasi Independen: {selected.actionCode} ({selected.finding.findingCode})
          </h2>
          <p className="text-[12px] text-[var(--text-secondary)]">
            Catatan pelaksana ({selected.owner.fullName}): {selected.completionNotes ?? "—"}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Metode Verifikasi *
              <select value={form.verificationMethod} onChange={(e) => setForm({ ...form, verificationMethod: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]">
                <option value="DOCUMENT_INSPECTION">Inspeksi Dokumen &amp; Bukti</option>
                <option value="SYSTEM_RETEST">Pengujian Ulang Sistem</option>
                <option value="LOG_VERIFICATION">Verifikasi Log &amp; Audit Trail</option>
                <option value="INTERVIEW_AND_OBSERVATION">Wawancara &amp; Observasi Lapangan</option>
              </select>
            </label>
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Hasil Efektivitas *
              <select value={form.effectivenessResult} onChange={(e) => setForm({ ...form, effectivenessResult: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]">
                {Object.entries(VERIFICATION_RESULT_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-[12px] text-[var(--text-secondary)]">
            Kriteria Verifikasi yang Diperiksa (min. 10 karakter) *
            <input required minLength={10} value={form.verificationCriteria} onChange={(e) => setForm({ ...form, verificationCriteria: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
          </label>
          <label className="block text-[12px] text-[var(--text-secondary)]">
            Analisis &amp; Catatan Verifikasi (min. 15 karakter) *
            <textarea required minLength={15} rows={3} value={form.verificationNotes} onChange={(e) => setForm({ ...form, verificationNotes: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
          </label>

          {form.effectivenessResult === "INEFFECTIVE" ? (
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Alasan Penolakan (wajib untuk INEFFECTIVE, min. 10 karakter) *
              <textarea required minLength={10} rows={2} value={form.rejectionReason} onChange={(e) => setForm({ ...form, rejectionReason: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
            </label>
          ) : null}

          {form.effectivenessResult !== "EFFECTIVE" ? (
            <label className="block text-[12px] text-[var(--text-secondary)]">
              Rekomendasi Tindak Lanjut (wajib untuk PARTIALLY_EFFECTIVE / INEFFECTIVE, min. 10 karakter) *
              <textarea required minLength={10} rows={2} value={form.followUpRecommendation} onChange={(e) => setForm({ ...form, followUpRecommendation: e.target.value })} className="mt-1 w-full rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-page)] px-3 py-1.5 text-[13px]" />
            </label>
          ) : (
            <label className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={form.closeFindingIfAllEffective}
                onChange={(e) => setForm({ ...form, closeFindingIfAllEffective: e.target.checked })}
              />
              Opt-in eksplisit (DEC-M9-05): Tutup temuan {selected.finding.findingCode} ke CLOSED secara atomik apabila seluruh tindakan korektif aktif telah efektif.
            </label>
          )}

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSelected(null)} className="rounded-[8px] border border-[var(--border-default)] px-3 py-1.5 text-[13px]">Batal</button>
            <button type="submit" disabled={busy} className="rounded-[8px] bg-[var(--accent-primary)] px-4 py-1.5 text-[13px] font-medium text-white disabled:opacity-50">
              {busy ? "Menyimpan verifikasi..." : "Simpan Verifikasi Permanen"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="space-y-3">
        {loading ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">Memuat antrean verifikasi...</div>
        ) : queue.length === 0 ? (
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">Tidak ada tindakan korektif yang menunggu verifikasi saat ini.</div>
        ) : (
          queue.map((item) => {
            const hasSelfConflict =
              item.owner.id === ctx.userId ||
              item.submittedBy?.id === ctx.userId ||
              item.finding.ownerId === ctx.userId;
            return (
              <div key={item.id} className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-[12px] text-[var(--text-muted)]">
                      {item.actionCode} • Temuan{" "}
                      <Link href={`/findings/${item.finding.id}`} className="text-[var(--accent-primary)] hover:underline">
                        {item.finding.findingCode}
                      </Link>
                    </p>
                    <p className="mt-1 text-[14px] font-medium">{item.actionDescription}</p>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      Pelaksana: {item.owner.fullName}
                      {item.completionEvidence ? (
                        <>
                          {" "}• Bukti Privat:{" "}
                          <a href={`/api/v1/evidence/${item.completionEvidence.id}/download`} className="font-mono text-[var(--accent-primary)] hover:underline">
                            {item.completionEvidence.evidenceCode}
                          </a>
                          {item.completionEvidence.versions[0] ? (
                            <span className="ml-1 font-mono text-[11px] text-[var(--text-muted)]">
                              (SHA-256: {item.completionEvidence.versions[0].sha256Checksum.slice(0, 12)}…)
                            </span>
                          ) : null}
                        </>
                      ) : null}
                    </p>
                  </div>
                  {hasSelfConflict ? (
                    <span className="rounded-full bg-[var(--sem-negative-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--sem-negative)]">
                      Diblokir SoD (Konflik Kepemilikan)
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setSelected(item)}
                      className="rounded-[8px] bg-[var(--accent-primary)] px-3.5 py-1.5 text-[12px] font-medium text-white"
                    >
                      Verifikasi Independen
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export default function VerificationsPage() {
  return (
    <AppShell
      title="Antrean Verifikasi Independen (M9)"
      description="Penilaian efektivitas tindakan korektif secara independen oleh Internal Auditor dengan penegakan SOD-02 dan pencatatan append-only."
      requiredPermission="m9.action.verify"
    >
      {(ctx) => <VerificationsContent ctx={ctx} />}
    </AppShell>
  );
}
