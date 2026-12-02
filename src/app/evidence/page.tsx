"use client";

import type { FormEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import { Download, Upload } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface EvidenceItem {
  readonly id: string;
  readonly evidenceCode: string;
  readonly title: string;
  readonly sensitivityLevel: string;
  readonly uploader: { readonly fullName: string };
  readonly latestVersion: {
    readonly originalFileName: string;
    readonly mimeType: string;
    readonly sizeBytes: number;
    readonly sha256Checksum: string;
  } | null;
  readonly createdAt: string;
}

function EvidenceContent({ auth }: { readonly auth: AuthMeData }) {
  const canUpload =
    auth.permissions.includes("f0.evidence.create") &&
    !auth.roleCodes.includes("INTERNAL_AUDITOR");

  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [sensitivityLevel, setSensitivityLevel] = useState("RESTRICTED");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadEvidence = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/evidence?pageSize=50", {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: EvidenceItem[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat repositori bukti.");
        return;
      }
      setItems(json.data ?? []);
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEvidence();
  }, [loadEvidence]);

  async function handleUpload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) {
      setError("Pilih file bukti terlebih dahulu.");
      return;
    }
    setError(null);
    setFeedback(null);
    setUploading(true);

    try {
      const formData = new FormData();
      formData.append("title", title);
      formData.append("sensitivityLevel", sensitivityLevel);
      formData.append("file", file);

      const res = await fetch("/api/v1/evidence", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
      const json = (await res.json()) as {
        data?: { evidenceCode: string; sha256Checksum: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal mengunggah bukti.");
        return;
      }

      setTitle("");
      setFile(null);
      setFeedback(
        `Bukti ${json.data?.evidenceCode ?? ""} tersimpan di penyimpanan privat (SHA-256: ${json.data?.sha256Checksum?.slice(0, 16) ?? ""}).`,
      );
      await loadEvidence();
    } catch {
      setError("Gagal mengunggah file ke server.");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div role="alert" className="rounded-[8px] border border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--sem-negative)]">
          {error}
        </div>
      ) : null}
      {feedback ? (
        <div role="status" className="rounded-[8px] border border-[var(--sem-positive)]/30 bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--sem-positive)]">
          {feedback}
        </div>
      ) : null}

      {canUpload ? (
        <form
          onSubmit={handleUpload}
          className="grid gap-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 md:grid-cols-3"
        >
          <div className="space-y-1">
            <label htmlFor="ev-title" className="block text-[13px] text-[var(--text-secondary)]">
              Judul bukti
            </label>
            <input
              id="ev-title"
              required
              minLength={3}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Mis. Log inspeksi lab"
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="ev-sens" className="block text-[13px] text-[var(--text-secondary)]">
              Klasifikasi sensitivitas
            </label>
            <select
              id="ev-sens"
              value={sensitivityLevel}
              onChange={(e) => setSensitivityLevel(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
            >
              <option value="PUBLIC_INTERNAL">PUBLIC_INTERNAL</option>
              <option value="RESTRICTED">RESTRICTED</option>
              <option value="CONFIDENTIAL">CONFIDENTIAL</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="ev-file" className="block text-[13px] text-[var(--text-secondary)]">
              File (PDF, PNG, JPG, CSV, DOCX, XLSX · maks. 10 MB)
            </label>
            <input
              id="ev-file"
              type="file"
              required
              accept=".pdf,.png,.jpg,.jpeg,.csv,.docx,.xlsx"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-1 text-[13px]"
            />
          </div>
          <div className="md:col-span-3">
            <button
              type="submit"
              disabled={uploading}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-60"
            >
              <Upload aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
              <span>{uploading ? "Mengunggah" : "Unggah bukti privat"}</span>
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
              <th className="px-4 py-3 font-medium">Kode</th>
              <th className="px-4 py-3 font-medium">Judul & nama file</th>
              <th className="px-4 py-3 font-medium">Sensitivitas</th>
              <th className="px-4 py-3 font-medium">SHA-256</th>
              <th className="px-4 py-3 text-right font-medium">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-[var(--text-muted)]">
                  Memuat daftar bukti
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-[var(--text-muted)]">
                  Belum ada file bukti yang dapat diakses peran Anda.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="hover:bg-[var(--bg-raised)]/60">
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-muted)]">
                    {item.evidenceCode}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-[var(--text-primary)]">{item.title}</p>
                    <p className="font-mono text-[12px] text-[var(--text-secondary)]">
                      {item.latestVersion?.originalFileName ?? "-"}
                    </p>
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px]">
                    {item.sensitivityLevel}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-muted)]">
                    {item.latestVersion?.sha256Checksum.slice(0, 16) ?? "-"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <a
                      href={`/api/v1/evidence/${item.id}/download`}
                      className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      <Download aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
                      <span>Unduh</span>
                    </a>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function EvidencePage() {
  return (
    <AppShell
      title="Repositori bukti"
      description="Penyimpanan bukti privat di luar web root dengan verifikasi magic bytes, checksum SHA-256, otorisasi unduhan server-side, dan pencatatan access log."
      requiredPermission="f0.evidence.read"
    >
      {(auth) => <EvidenceContent auth={auth} />}
    </AppShell>
  );
}
