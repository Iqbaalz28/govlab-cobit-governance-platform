"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  Send,
  Upload,
} from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  DOC_TYPE_LABELS,
  formatIsoShort,
  MONITOR_BADGE_LABELS,
  SENSITIVITY_LABELS,
  VERSION_STATUS_LABELS,
  versionStatusPillClass,
} from "@/components/m6/m6-labels";

interface DocumentVersionItem {
  id: string;
  versionNumber: string;
  status: string;
  monitorBadge: string;
  contentChecksumSnapshot: string;
  changeSummary: string;
  reviewNotes: string | null;
  effectiveAt: string | null;
  reviewDueAt: string | null;
  expiresAt: string | null;
  publishedAt: string | null;
  retiredAt: string | null;
  createdAt: string;
  createdBy: { id: string; fullName: string };
  reviewedBy: { id: string; fullName: string } | null;
  file: {
    originalFileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256Checksum: string;
  } | null;
  approvals: Array<{
    id: string;
    entryKind: string;
    decision: string;
    versionNumberSnapshot: string;
    contentChecksumSnapshot: string;
    comment: string;
    decidedAt: string;
    approver: { id: string; fullName: string };
  }>;
}

interface DocumentDetail {
  id: string;
  docCode: string;
  title: string;
  docType: string;
  description: string | null;
  sensitivityLevel: string;
  status: string;
  version: number;
  orgUnit: { id: string; code: string; name: string };
  owner: { id: string; fullName: string };
  policy: { id: string; policyCode: string; title: string; status: string };
  versions: DocumentVersionItem[];
}

function DocumentDetailWorkspace({ auth }: { auth: AuthMeData }) {
  const params = useParams<{ id: string }>();
  const documentId = params.id;

  const isAuditor = auth.roleCodes.includes("INTERNAL_AUDITOR");
  const isPureSuperAdmin =
    auth.roleCodes.includes("SUPER_ADMIN") &&
    !auth.roleCodes.includes("GOVERNANCE_MANAGER") &&
    !auth.roleCodes.includes("LAB_HEAD");

  const canUpdate = auth.permissions.includes("m6.documents.update") && !isAuditor;
  const canReview =
    auth.permissions.includes("m6.documents.review") && !isAuditor && !isPureSuperAdmin;
  const canApprove =
    auth.permissions.includes("m6.policy.approve") && !isAuditor && !isPureSuperAdmin;
  const canPublish =
    auth.permissions.includes("m6.documents.publish") && !isAuditor && !isPureSuperAdmin;
  const canArchive =
    auth.permissions.includes("m6.documents.archive") && !isAuditor;

  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showVersionUpload, setShowVersionUpload] = useState(false);
  const [newVersionNumber, setNewVersionNumber] = useState("1.1");
  const [newChangeSummary, setNewChangeSummary] = useState("");
  const [newFile, setNewFile] = useState<File | null>(null);
  const [effectiveAtInput, setEffectiveAtInput] = useState("");
  const [reviewDueAtInput, setReviewDueAtInput] = useState("");
  const [expiresAtInput, setExpiresAtInput] = useState("");

  const [activeAction, setActiveAction] = useState<{
    versionId: string;
    kind: "review" | "approve" | "archive";
  } | null>(null);
  const [actionComment, setActionComment] = useState("");
  const [reviewOutcome, setReviewOutcome] = useState<
    "REVIEW_PASSED" | "REVISION_REQUIRED"
  >("REVIEW_PASSED");
  const [approvalDecision, setApprovalDecision] = useState<"APPROVED" | "REJECTED">(
    "APPROVED",
  );

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/documents/${documentId}`, {
        credentials: "same-origin",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal memuat detail dokumen.");
      }
      setDoc(json.data);
      const latestVer = json.data?.versions?.[0]?.versionNumber as string | undefined;
      if (latestVer) {
        const parts = latestVer.split(".");
        if (parts.length === 2) {
          setNewVersionNumber(`${parts[0]}.${Number(parts[1]) + 1}`);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat dokumen.");
    } finally {
      setLoading(false);
    }
  }, [documentId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function handleUploadVersion(e: React.FormEvent) {
    e.preventDefault();
    if (!doc || !newFile) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const fd = new FormData();
      fd.set("versionNumber", newVersionNumber);
      fd.set("changeSummary", newChangeSummary);
      fd.set("file", newFile);
      if (effectiveAtInput) fd.set("effectiveAt", new Date(effectiveAtInput).toISOString());
      if (reviewDueAtInput) fd.set("reviewDueAt", new Date(reviewDueAtInput).toISOString());
      if (expiresAtInput) fd.set("expiresAt", new Date(expiresAtInput).toISOString());

      const res = await fetch(`/api/v1/documents/${doc.id}/versions`, {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal mengunggah versi baru.");
      }
      setMessage(`Versi ${json.data.version.versionNumber} (DRAFT) berhasil diunggah.`);
      setNewChangeSummary("");
      setNewFile(null);
      setShowVersionUpload(false);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengunggah versi.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitForReview(versionId: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/document-versions/${versionId}/submit`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "Diajukan untuk proses tinjauan M6" }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal mengajukan versi untuk review.");
      }
      setMessage("Versi dokumen berhasil diajukan ke status IN_REVIEW.");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pengajuan gagal.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishVersion(versionId: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/document-versions/${versionId}/publish`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal mempublikasikan versi.");
      }
      const superseded = json.data?.supersededVersions?.length ?? 0;
      setMessage(
        superseded > 0
          ? `Versi berhasil dipublikasikan dan ${superseded} versi sebelumnya ditandai SUPERSEDED.`
          : "Versi dokumen berhasil dipublikasikan.",
      );
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Publikasi gagal.");
    } finally {
      setBusy(false);
    }
  }

  async function handleModalSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!activeAction) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      let url = "";
      let payload: Record<string, unknown> = {};
      if (activeAction.kind === "review") {
        url = `/api/v1/document-versions/${activeAction.versionId}/review`;
        payload = { outcome: reviewOutcome, comment: actionComment };
      } else if (activeAction.kind === "approve") {
        url = `/api/v1/document-versions/${activeAction.versionId}/approve`;
        payload = { decision: approvalDecision, comment: actionComment };
      } else {
        url = `/api/v1/document-versions/${activeAction.versionId}/archive`;
        payload = { reason: actionComment };
      }

      const res = await fetch(url, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Operasi alur kerja gagal diproses.");
      }
      setMessage("Keputusan alur kerja berhasil dicatat ke log permanen.");
      setActiveAction(null);
      setActionComment("");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Aksi gagal.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">
        Memuat detail versi dokumen...
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="space-y-4">
        <Link
          href="/documents"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--accent-primary)] hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
          <span>Kembali ke repositori dokumen</span>
        </Link>
        <div
          role="alert"
          className="rounded-[12px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 p-5 text-[13px] text-[var(--sem-danger)]"
        >
          {error ?? "Dokumen tidak tersedia."}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <Link
            href="/documents"
            className="inline-flex items-center gap-1.5 text-[13px] text-[var(--accent-primary)] hover:underline"
          >
            <ArrowLeft aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
            <span>Repositori dokumen</span>
          </Link>
          <Link
            href={`/policies/${doc.policy.id}`}
            className="font-mono text-[12px] text-[var(--text-secondary)] hover:underline"
          >
            Induk: {doc.policy.policyCode}
          </Link>
        </div>

        {canUpdate && doc.status === "ACTIVE" && doc.policy.status === "ACTIVE" ? (
          <button
            type="button"
            onClick={() => setShowVersionUpload((v) => !v)}
            className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--accent-primary)] px-3.5 text-[13px] font-medium text-white"
          >
            <Upload aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
            <span>Unggah versi baru</span>
          </button>
        ) : null}
      </div>

      {isPureSuperAdmin ? (
        <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-4 py-3 text-[12px] text-[var(--text-secondary)]">
          Catatan SoD-04: Peran Super Admin teknis tidak berwenang menyetujui atau mempublikasikan versi kebijakan.
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="rounded-[8px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-4 py-3 text-[13px] text-[var(--sem-danger)]"
        >
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="rounded-[8px] border border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 px-4 py-3 text-[13px] text-[var(--sem-success)]">
          {message}
        </div>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <p className="font-mono text-[12px] text-[var(--text-muted)]">
          {doc.docCode} · {DOC_TYPE_LABELS[doc.docType] ?? doc.docType} ·{" "}
          {SENSITIVITY_LABELS[doc.sensitivityLevel] ?? doc.sensitivityLevel}
        </p>
        <h2 className="mt-1 text-[18px] font-semibold">{doc.title}</h2>
        <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
          {doc.description ?? "Tidak ada deskripsi tambahan."}
        </p>

        {showVersionUpload ? (
          <form
            onSubmit={handleUploadVersion}
            className="mt-5 grid gap-4 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4 md:grid-cols-2"
          >
            <div>
              <label className="block text-[12px] font-medium">
                Nomor versi baru (major.minor)
              </label>
              <input
                type="text"
                value={newVersionNumber}
                onChange={(e) => setNewVersionNumber(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium">Berkas versi baru</label>
              <input
                type="file"
                required
                onChange={(e) => setNewFile(e.target.files?.[0] ?? null)}
                className="mt-1 block w-full text-[13px]"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium">
                Ringkasan perubahan versi
              </label>
              <input
                type="text"
                value={newChangeSummary}
                onChange={(e) => setNewChangeSummary(e.target.value)}
                required
                minLength={5}
                placeholder="Jelaskan pembaruan dari versi sebelumnya..."
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div className="grid gap-3 md:col-span-2 md:grid-cols-3">
              <div>
                <label className="block text-[12px] text-[var(--text-muted)]">
                  Tanggal berlaku (opsional)
                </label>
                <input
                  type="date"
                  value={effectiveAtInput}
                  onChange={(e) => setEffectiveAtInput(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-muted)]">
                  Jatuh tempo tinjauan (opsional)
                </label>
                <input
                  type="date"
                  value={reviewDueAtInput}
                  onChange={(e) => setReviewDueAtInput(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-muted)]">
                  Kedaluwarsa (opsional)
                </label>
                <input
                  type="date"
                  value={expiresAtInput}
                  onChange={(e) => setExpiresAtInput(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
                />
              </div>
            </div>
            <div className="flex gap-2 md:col-span-2">
              <button
                type="submit"
                disabled={busy || !newFile}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white disabled:opacity-60"
              >
                {busy ? "Mengunggah..." : "Simpan sebagai draf baru"}
              </button>
              <button
                type="button"
                onClick={() => setShowVersionUpload(false)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
              >
                Batal
              </button>
            </div>
          </form>
        ) : null}
      </section>

      {activeAction ? (
        <form
          onSubmit={handleModalSubmit}
          className="space-y-3 rounded-[12px] border border-[var(--accent-primary)]/40 bg-[var(--bg-surface)] p-5"
        >
          <h3 className="text-[14px] font-semibold">
            {activeAction.kind === "review"
              ? "Catat hasil tinjauan dokumen"
              : activeAction.kind === "approve"
                ? "Keputusan persetujuan resmi kebijakan (m6.policy.approve)"
                : "Arsipkan versi dokumen (RETIRED)"}
          </h3>

          {activeAction.kind === "review" ? (
            <select
              value={reviewOutcome}
              onChange={(e) =>
                setReviewOutcome(
                  e.target.value as "REVIEW_PASSED" | "REVISION_REQUIRED",
                )
              }
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            >
              <option value="REVIEW_PASSED">Lolos tinjauan (siap disetujui)</option>
              <option value="REVISION_REQUIRED">Kembalikan untuk revisi</option>
            </select>
          ) : null}

          {activeAction.kind === "approve" ? (
            <select
              value={approvalDecision}
              onChange={(e) =>
                setApprovalDecision(e.target.value as "APPROVED" | "REJECTED")
              }
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            >
              <option value="APPROVED">Setujui versi kebijakan (APPROVED)</option>
              <option value="REJECTED">Tolak versi kebijakan (REJECTED)</option>
            </select>
          ) : null}

          <textarea
            value={actionComment}
            onChange={(e) => setActionComment(e.target.value)}
            required
            minLength={activeAction.kind === "approve" ? 10 : 5}
            placeholder={
              activeAction.kind === "approve"
                ? "Catatan keputusan resmi (minimal 10 karakter)..."
                : "Catatan tinjauan atau alasan pengarsipan..."
            }
            rows={3}
            className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3 text-[13px]"
          />

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white"
            >
              Simpan keputusan
            </button>
            <button
              type="button"
              onClick={() => setActiveAction(null)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
            >
              Batal
            </button>
          </div>
        </form>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h3 className="text-[15px] font-semibold">Riwayat versi dan siklus hidup</h3>
        <div className="mt-4 space-y-4">
          {doc.versions.map((ver) => (
            <article
              key={ver.id}
              className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[14px] font-semibold">
                      v{ver.versionNumber}
                    </span>
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${versionStatusPillClass(
                        ver.status,
                      )}`}
                    >
                      {VERSION_STATUS_LABELS[ver.status] ?? ver.status}
                    </span>
                    {ver.status === "PUBLISHED" ? (
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${versionStatusPillClass(
                          ver.monitorBadge,
                        )}`}
                      >
                        {MONITOR_BADGE_LABELS[ver.monitorBadge]}
                      </span>
                    ) : null}
                  </div>
                  <p className="mt-1.5 text-[13px] text-[var(--text-primary)]">
                    {ver.changeSummary}
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                    SHA-256: {ver.contentChecksumSnapshot.slice(0, 16)}… · Berkas:{" "}
                    {ver.file?.originalFileName ?? "—"} · Berlaku:{" "}
                    {formatIsoShort(ver.effectiveAt)} · Tinjau:{" "}
                    {formatIsoShort(ver.reviewDueAt)} · Kedaluwarsa:{" "}
                    {formatIsoShort(ver.expiresAt)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/v1/document-versions/${ver.id}/download`}
                    className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px]"
                  >
                    <Download aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Unduh</span>
                  </a>

                  {canUpdate &&
                  (ver.status === "DRAFT" || ver.status === "REVISION_REQUIRED") ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSubmitForReview(ver.id)}
                      className="inline-flex h-8 items-center gap-1 rounded-[6px] bg-[var(--accent-primary)] px-2.5 text-[12px] font-medium text-white"
                    >
                      <Send aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Ajukan tinjauan</span>
                    </button>
                  ) : null}

                  {canReview && ver.status === "IN_REVIEW" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setActionComment("");
                        setActiveAction({ versionId: ver.id, kind: "review" });
                      }}
                      className="h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px]"
                    >
                      Tinjau isi
                    </button>
                  ) : null}

                  {canApprove && ver.status === "IN_REVIEW" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setActionComment("");
                        setActiveAction({ versionId: ver.id, kind: "approve" });
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-[6px] bg-[var(--accent-primary)] px-2.5 text-[12px] font-medium text-white"
                    >
                      <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.5} />
                      <span>Setujui / tolak</span>
                    </button>
                  ) : null}

                  {canPublish && ver.status === "APPROVED" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handlePublishVersion(ver.id)}
                      className="h-8 rounded-[6px] bg-[var(--sem-success)] px-3 text-[12px] font-medium text-white"
                    >
                      Publikasikan
                    </button>
                  ) : null}

                  {canArchive &&
                  ver.status !== "RETIRED" &&
                  ver.status !== "REJECTED" ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setActionComment("");
                        setActiveAction({ versionId: ver.id, kind: "archive" });
                      }}
                      className="h-8 rounded-[6px] border border-[var(--sem-danger)]/40 px-2.5 text-[12px] text-[var(--sem-danger)]"
                    >
                      Arsipkan
                    </button>
                  ) : null}
                </div>
              </div>

              {ver.approvals.length > 0 ? (
                <div className="mt-3 border-t border-[var(--border-hairline)] pt-3">
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">
                    Jejak tinjauan dan persetujuan permanen
                  </p>
                  <ul className="mt-1.5 space-y-1.5 text-[12px]">
                    {ver.approvals.map((ap) => (
                      <li
                        key={ap.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-secondary)]"
                      >
                        <span>
                          <strong className="font-medium text-[var(--text-primary)]">
                            {ap.approver.fullName}
                          </strong>{" "}
                          [{ap.entryKind}: {ap.decision}] — {ap.comment}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">
                          {formatIsoShort(ap.decidedAt)} ·{" "}
                          {ap.contentChecksumSnapshot.slice(0, 10)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function DocumentDetailPage() {
  return (
    <AppShell
      title="Versi dan persetujuan dokumen"
      description="Manajemen versi bernomor, integritas SHA-256, alur tinjauan, persetujuan resmi, serta publikasi terkendali."
      requiredPermission="m6.documents.read"
    >
      {(auth) => <DocumentDetailWorkspace auth={auth} />}
    </AppShell>
  );
}
