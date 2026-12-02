"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Archive, ArrowLeft, Download, Upload } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  DOC_TYPE_LABELS,
  formatIsoShort,
  MONITOR_BADGE_LABELS,
  SENSITIVITY_LABELS,
  VERSION_STATUS_LABELS,
  versionStatusPillClass,
} from "@/components/m6/m6-labels";

interface PolicyDetail {
  id: string;
  policyCode: string;
  title: string;
  category: string;
  description: string | null;
  status: string;
  version: number;
  orgUnit: { id: string; code: string; name: string };
  owner: { id: string; fullName: string; email: string };
  relatedRisk: { id: string; riskCode: string; title: string } | null;
  relatedChange: { id: string; changeNo: string; title: string } | null;
  documents: Array<{
    id: string;
    docCode: string;
    title: string;
    docType: string;
    description: string | null;
    sensitivityLevel: string;
    status: string;
    owner: { id: string; fullName: string };
    versions: Array<{
      id: string;
      versionNumber: string;
      status: string;
      monitorBadge: string;
      contentChecksumSnapshot: string;
      effectiveAt: string | null;
      reviewDueAt: string | null;
      expiresAt: string | null;
      file: {
        originalFileName: string;
        sizeBytes: number;
        sha256Checksum: string;
      } | null;
    }>;
  }>;
}

function PolicyDetailWorkspace({ auth }: { auth: AuthMeData }) {
  const params = useParams<{ id: string }>();
  const policyId = params.id;

  const canUpdate = auth.permissions.includes("m6.policy.update");
  const canCreateDoc = auth.permissions.includes("m6.documents.create");
  const canArchive =
    auth.permissions.includes("m6.documents.archive") &&
    !auth.roleCodes.includes("INTERNAL_AUDITOR");

  const [policy, setPolicy] = useState<PolicyDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [showEditForm, setShowEditForm] = useState(false);

  const [showUploadForm, setShowUploadForm] = useState(false);
  const [docTitle, setDocTitle] = useState("");
  const [docType, setDocType] = useState("SOP");
  const [sensitivityLevel, setSensitivityLevel] = useState("PUBLIC_INTERNAL");
  const [changeSummary, setChangeSummary] = useState("Rilis awal dokumen versi 1.0");
  const [file, setFile] = useState<File | null>(null);
  const [archiveReason, setArchiveReason] = useState("");
  const [showArchiveForm, setShowArchiveForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/policies/${policyId}`, {
        credentials: "same-origin",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal memuat detail kebijakan.");
      }
      setPolicy(json.data);
      setEditTitle(json.data.title);
      setEditCategory(json.data.category);
      setEditDescription(json.data.description ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  }, [policyId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function handleUpdateMetadata(e: React.FormEvent) {
    e.preventDefault();
    if (!policy) return;
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/policies/${policy.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: policy.version,
          title: editTitle,
          category: editCategory,
          description: editDescription.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal memperbarui metadata kebijakan.");
      }
      setMessage("Metadata kebijakan berhasil diperbarui.");
      setShowEditForm(false);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pembaruan gagal.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleUploadInitialDocument(e: React.FormEvent) {
    e.preventDefault();
    if (!policy || !file) return;
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const fd = new FormData();
      fd.set("title", docTitle);
      fd.set("docType", docType);
      fd.set("sensitivityLevel", sensitivityLevel);
      fd.set("versionNumber", "1.0");
      fd.set("changeSummary", changeSummary);
      fd.set("file", file);

      const res = await fetch(`/api/v1/policies/${policy.id}/documents`, {
        method: "POST",
        credentials: "same-origin",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal mengunggah dokumen awal.");
      }
      setMessage(
        `Dokumen ${json.data.document.docCode} (v1.0 DRAFT) berhasil dibuat.`,
      );
      setDocTitle("");
      setFile(null);
      setShowUploadForm(false);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unggah dokumen gagal.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleArchivePolicy(e: React.FormEvent) {
    e.preventDefault();
    if (!policy) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/policies/${policy.id}/archive`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: archiveReason }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal mengarsipkan kebijakan.");
      }
      setMessage("Kebijakan dan versi aktifnya telah diarsipkan (RETIRED).");
      setShowArchiveForm(false);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pengarsipan gagal.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">
        Memuat detail kebijakan...
      </div>
    );
  }

  if (!policy) {
    return (
      <div className="space-y-4">
        <Link
          href="/policies"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--accent-primary)] hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
          <span>Kembali ke daftar kebijakan</span>
        </Link>
        <div
          role="alert"
          className="rounded-[12px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 p-5 text-[13px] text-[var(--sem-danger)]"
        >
          {error ?? "Kebijakan tidak tersedia."}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/policies"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--accent-primary)] hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
          <span>Kembali ke daftar kebijakan</span>
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {canUpdate && policy.status === "ACTIVE" ? (
            <button
              type="button"
              onClick={() => setShowEditForm((v) => !v)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px] font-medium"
            >
              Ubah metadata
            </button>
          ) : null}
          {canCreateDoc && policy.status === "ACTIVE" ? (
            <button
              type="button"
              onClick={() => setShowUploadForm((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--accent-primary)] px-3.5 text-[13px] font-medium text-white"
            >
              <Upload aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
              <span>Tambah dokumen (v1.0)</span>
            </button>
          ) : null}
          {canArchive && policy.status === "ACTIVE" ? (
            <button
              type="button"
              onClick={() => setShowArchiveForm((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--sem-danger)]/40 px-3 text-[13px] text-[var(--sem-danger)]"
            >
              <Archive aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
              <span>Arsipkan kebijakan</span>
            </button>
          ) : null}
        </div>
      </div>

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
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[12px] text-[var(--text-muted)]">
              {policy.policyCode} · {policy.orgUnit.code}
            </p>
            <h2 className="mt-1 text-[18px] font-semibold text-[var(--text-primary)]">
              {policy.title}
            </h2>
            <p className="mt-2 max-w-3xl text-[13px] text-[var(--text-secondary)]">
              {policy.description ?? "Tidak ada deskripsi tambahan."}
            </p>
          </div>
          <span
            className={`inline-flex rounded-full border px-2.5 py-1 text-[12px] font-medium ${versionStatusPillClass(
              policy.status === "ACTIVE" ? "ACTIVE_PUBLISHED" : "RETIRED",
            )}`}
          >
            {policy.status === "ACTIVE" ? "Aktif" : "Diarsipkan (RETIRED)"}
          </span>
        </div>

        <dl className="mt-4 grid gap-4 border-t border-[var(--border-hairline)] pt-4 text-[13px] sm:grid-cols-3">
          <div>
            <dt className="text-[12px] text-[var(--text-muted)]">Kategori</dt>
            <dd className="mt-0.5 font-medium">{policy.category}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-[var(--text-muted)]">Pemilik</dt>
            <dd className="mt-0.5 font-medium">{policy.owner.fullName}</dd>
          </div>
          <div>
            <dt className="text-[12px] text-[var(--text-muted)]">Tautan tata kelola</dt>
            <dd className="mt-0.5 font-mono text-[12px] text-[var(--text-secondary)]">
              {policy.relatedRisk ? `Risiko ${policy.relatedRisk.riskCode}` : "—"}
              {policy.relatedChange ? ` · Perubahan ${policy.relatedChange.changeNo}` : ""}
            </dd>
          </div>
        </dl>

        {showEditForm ? (
          <form
            onSubmit={handleUpdateMetadata}
            className="mt-5 grid gap-4 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4 md:grid-cols-2"
          >
            <div>
              <label className="block text-[12px] font-medium">Judul</label>
              <input
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium">Kategori</label>
              <input
                type="text"
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium">Deskripsi</label>
              <textarea
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                rows={2}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[13px]"
              />
            </div>
            <div className="flex gap-2 md:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white"
              >
                Simpan perubahan
              </button>
              <button
                type="button"
                onClick={() => setShowEditForm(false)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
              >
                Batal
              </button>
            </div>
          </form>
        ) : null}

        {showUploadForm ? (
          <form
            onSubmit={handleUploadInitialDocument}
            className="mt-5 grid gap-4 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4 md:grid-cols-2"
          >
            <div>
              <label className="block text-[12px] font-medium">Judul dokumen</label>
              <input
                type="text"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                required
                minLength={3}
                placeholder="Contoh: SOP Backup Harian Basis Data Lab"
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12px] font-medium">Jenis dokumen</label>
                <select
                  value={docType}
                  onChange={(e) => setDocType(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
                >
                  {Object.entries(DOC_TYPE_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] font-medium">Sensitivitas</label>
                <select
                  value={sensitivityLevel}
                  onChange={(e) => setSensitivityLevel(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
                >
                  {Object.entries(SENSITIVITY_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[12px] font-medium">
                Ringkasan perubahan v1.0
              </label>
              <input
                type="text"
                value={changeSummary}
                onChange={(e) => setChangeSummary(e.target.value)}
                required
                minLength={5}
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium">Berkas dokumen</label>
              <input
                type="file"
                required
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="mt-1 block w-full text-[13px]"
              />
            </div>
            <div className="flex gap-2 md:col-span-2">
              <button
                type="submit"
                disabled={submitting || !file}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white disabled:opacity-60"
              >
                {submitting ? "Mengunggah..." : "Unggah dokumen v1.0"}
              </button>
              <button
                type="button"
                onClick={() => setShowUploadForm(false)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
              >
                Batal
              </button>
            </div>
          </form>
        ) : null}

        {showArchiveForm ? (
          <form
            onSubmit={handleArchivePolicy}
            className="mt-5 space-y-3 rounded-[10px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/5 p-4"
          >
            <label className="block text-[12px] font-medium text-[var(--sem-danger)]">
              Alasan pengarsipan kebijakan (minimal 5 karakter)
            </label>
            <input
              type="text"
              value={archiveReason}
              onChange={(e) => setArchiveReason(e.target.value)}
              required
              minLength={5}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={submitting}
                className="h-9 rounded-[8px] bg-[var(--sem-danger)] px-4 text-[13px] font-medium text-white"
              >
                Konfirmasi arsipkan (RETIRED)
              </button>
              <button
                type="button"
                onClick={() => setShowArchiveForm(false)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
              >
                Batal
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h3 className="text-[15px] font-semibold">Dokumen terkait kebijakan</h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                <th className="px-3.5 py-3 font-medium">Kode</th>
                <th className="px-3.5 py-3 font-medium">Judul dokumen</th>
                <th className="px-3.5 py-3 font-medium">Jenis</th>
                <th className="px-3.5 py-3 font-medium">Sensitivitas</th>
                <th className="px-3.5 py-3 font-medium">Versi terlihat</th>
                <th className="px-3.5 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {policy.documents.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-3.5 py-8 text-center text-[var(--text-muted)]"
                  >
                    Belum ada dokumen pada kebijakan ini.
                  </td>
                </tr>
              ) : (
                policy.documents.map((doc) => {
                  const activePub = doc.versions.find((v) => v.status === "PUBLISHED");
                  const headline = activePub ?? doc.versions[0];
                  return (
                    <tr
                      key={doc.id}
                      className="border-b border-[var(--border-hairline)] hover:bg-[var(--bg-raised)]/40"
                    >
                      <td className="px-3.5 py-3.5 font-mono text-[12px]">
                        <Link
                          href={`/documents/${doc.id}`}
                          className="text-[var(--accent-primary)] hover:underline"
                        >
                          {doc.docCode}
                        </Link>
                      </td>
                      <td className="px-3.5 py-3.5 font-medium">
                        <Link href={`/documents/${doc.id}`} className="hover:underline">
                          {doc.title}
                        </Link>
                      </td>
                      <td className="px-3.5 py-3.5">
                        {DOC_TYPE_LABELS[doc.docType] ?? doc.docType}
                      </td>
                      <td className="px-3.5 py-3.5">
                        {SENSITIVITY_LABELS[doc.sensitivityLevel] ?? doc.sensitivityLevel}
                      </td>
                      <td className="px-3.5 py-3.5">
                        {headline ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[12px]">
                              v{headline.versionNumber}
                            </span>
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${versionStatusPillClass(
                                headline.status,
                              )}`}
                            >
                              {VERSION_STATUS_LABELS[headline.status] ?? headline.status}
                            </span>
                            {headline.status === "PUBLISHED" ? (
                              <span
                                className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${versionStatusPillClass(
                                  headline.monitorBadge,
                                )}`}
                              >
                                {MONITOR_BADGE_LABELS[headline.monitorBadge]}
                              </span>
                            ) : null}
                            <span className="font-mono text-[11px] text-[var(--text-muted)]">
                              berlaku {formatIsoShort(headline.effectiveAt)}
                            </span>
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-3.5 py-3.5">
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/documents/${doc.id}`}
                            className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                          >
                            Kelola versi
                          </Link>
                          {headline ? (
                            <a
                              href={`/api/v1/document-versions/${headline.id}/download`}
                              className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] px-2 py-1 text-[12px] hover:bg-[var(--bg-raised)]"
                            >
                              <Download aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={1.5} />
                              <span>Unduh</span>
                            </a>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function PolicyDetailPage() {
  return (
    <AppShell
      title="Detail kebijakan"
      description="Informasi tata kelola kebijakan serta daftar dokumen SOP dan lampiran terkait."
      requiredPermission="m6.policy.read"
    >
      {(auth) => <PolicyDetailWorkspace auth={auth} />}
    </AppShell>
  );
}
