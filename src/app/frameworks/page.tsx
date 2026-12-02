"use client";

import type { FormEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface FrameworkVersionRow {
  readonly id: string;
  readonly name: string;
  readonly versionLabel: string;
  readonly publisher: string;
  readonly officialUrl: string;
  readonly isPrimary: boolean;
  readonly isHistoricalComparator: boolean;
}

interface FrameworkReferenceRow {
  readonly id: string;
  readonly referenceCode: string;
  readonly title: string;
  readonly summaryOriginal: string;
  readonly officialSourceUrl: string;
  readonly pageOrSection: string | null;
  readonly accessClassification: string;
  readonly verificationStatus: string;
  readonly frameworkVersion: FrameworkVersionRow;
}

function FrameworksContent({ auth }: { readonly auth: AuthMeData }) {
  const canCreate = auth.permissions.includes("f0.framework.create");
  const [versions, setVersions] = useState<FrameworkVersionRow[]>([]);
  const [references, setReferences] = useState<FrameworkReferenceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [frameworkVersionId, setFrameworkVersionId] = useState("");
  const [referenceCode, setReferenceCode] = useState("");
  const [title, setTitle] = useState("");
  const [summaryOriginal, setSummaryOriginal] = useState("");
  const [officialSourceUrl, setOfficialSourceUrl] = useState(
    "https://www.isaca.org/en/resources/cobit",
  );
  const [pageOrSection, setPageOrSection] = useState("");
  const [verificationStatus, setVerificationStatus] = useState("UNVERIFIED");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [vRes, rRes] = await Promise.all([
        fetch("/api/v1/frameworks/versions", { credentials: "same-origin" }),
        fetch("/api/v1/frameworks/references?pageSize=50", {
          credentials: "same-origin",
        }),
      ]);
      const vJson = (await vRes.json()) as {
        data?: FrameworkVersionRow[];
        error?: { message?: string };
      };
      const rJson = (await rRes.json()) as {
        data?: FrameworkReferenceRow[];
        error?: { message?: string };
      };
      if (!vRes.ok || !rRes.ok) {
        setError(
          vJson.error?.message ??
            rJson.error?.message ??
            "Gagal memuat registry framework.",
        );
        return;
      }
      const loadedVersions = vJson.data ?? [];
      setVersions(loadedVersions);
      if (loadedVersions[0] && !frameworkVersionId) {
        setFrameworkVersionId(loadedVersions[0].id);
      }
      setReferences(rJson.data ?? []);
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setLoading(false);
    }
  }, [frameworkVersionId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateRef(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFeedback(null);

    const res = await fetch("/api/v1/frameworks/references", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        frameworkVersionId,
        referenceCode,
        title,
        summaryOriginal,
        officialSourceUrl,
        pageOrSection: pageOrSection.trim() || null,
        verificationStatus,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menyimpan referensi.");
      return;
    }

    setReferenceCode("");
    setTitle("");
    setSummaryOriginal("");
    setPageOrSection("");
    setShowForm(false);
    setFeedback("Referensi framework berhasil dicatat dengan status verifikasi eksplisit.");
    await loadData();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {versions.map((v) => (
            <span
              key={v.id}
              className="inline-flex items-center gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[13px]"
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  v.isPrimary
                    ? "bg-[var(--accent-primary)]"
                    : "bg-[var(--text-muted)]"
                }`}
              />
              <span className="font-medium">{v.versionLabel}</span>
              <span className="font-mono text-[12px] text-[var(--text-muted)]">
                {v.publisher}
              </span>
            </span>
          ))}
        </div>

        {canCreate ? (
          <button
            type="button"
            onClick={() => setShowForm((s) => !s)}
            className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
          >
            <Plus aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
            <span>Tambah referensi</span>
          </button>
        ) : null}
      </div>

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

      {showForm && canCreate ? (
        <form
          onSubmit={handleCreateRef}
          className="grid gap-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 md:grid-cols-2"
        >
          <div className="space-y-1">
            <label htmlFor="fw-ver" className="block text-[13px] text-[var(--text-secondary)]">
              Versi framework
            </label>
            <select
              id="fw-ver"
              value={frameworkVersionId}
              onChange={(e) => setFrameworkVersionId(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.versionLabel}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="fw-code" className="block text-[13px] text-[var(--text-secondary)]">
              Kode referensi
            </label>
            <input
              id="fw-code"
              required
              value={referenceCode}
              onChange={(e) => setReferenceCode(e.target.value)}
              placeholder="Mis. COBIT7-REF-001"
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="fw-title" className="block text-[13px] text-[var(--text-secondary)]">
              Judul referensi
            </label>
            <input
              id="fw-title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="fw-status" className="block text-[13px] text-[var(--text-secondary)]">
              Status verifikasi (DEC-008)
            </label>
            <select
              id="fw-status"
              value={verificationStatus}
              onChange={(e) => setVerificationStatus(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
            >
              <option value="UNVERIFIED">UNVERIFIED</option>
              <option value="PROPOSED_MAPPING">PROPOSED_MAPPING</option>
              <option value="PARTIALLY_VERIFIED">PARTIALLY_VERIFIED</option>
              <option value="VERIFIED">VERIFIED (wajib lokasi sumber)</option>
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="fw-url" className="block text-[13px] text-[var(--text-secondary)]">
              URL sumber resmi
            </label>
            <input
              id="fw-url"
              type="url"
              required
              value={officialSourceUrl}
              onChange={(e) => setOfficialSourceUrl(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="fw-sec" className="block text-[13px] text-[var(--text-secondary)]">
              Halaman / bagian sumber (wajib bila VERIFIED)
            </label>
            <input
              id="fw-sec"
              value={pageOrSection}
              onChange={(e) => setPageOrSection(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
            />
          </div>
          <div className="space-y-1 md:col-span-2">
            <label htmlFor="fw-sum" className="block text-[13px] text-[var(--text-secondary)]">
              Ringkasan orisinal (maks. 1.000 karakter — tanpa menyalin konten hak cipta)
            </label>
            <textarea
              id="fw-sum"
              required
              maxLength={1000}
              rows={3}
              value={summaryOriginal}
              onChange={(e) => setSummaryOriginal(e.target.value)}
              className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
            />
          </div>
          <div className="flex items-center gap-3 md:col-span-2">
            <button
              type="submit"
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
            >
              Simpan referensi
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px] text-[var(--text-secondary)]"
            >
              Batal
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
              <th className="px-4 py-3 font-medium">Versi</th>
              <th className="px-4 py-3 font-medium">Kode</th>
              <th className="px-4 py-3 font-medium">Judul dan sumber</th>
              <th className="px-4 py-3 font-medium">Akses</th>
              <th className="px-4 py-3 font-medium">Status verifikasi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-[var(--text-muted)]">
                  Memuat daftar referensi framework
                </td>
              </tr>
            ) : references.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-[var(--text-muted)]">
                  Belum ada referensi framework tercatat.
                </td>
              </tr>
            ) : (
              references.map((ref) => (
                <tr key={ref.id} className="align-top hover:bg-[var(--bg-raised)]/60">
                  <td className="px-4 py-3 font-mono text-[12px]">
                    {ref.frameworkVersion.versionLabel}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-muted)]">
                    {ref.referenceCode}
                  </td>
                  <td className="px-4 py-3 space-y-1">
                    <p className="font-medium text-[var(--text-primary)]">{ref.title}</p>
                    <p className="text-[12px] leading-5 text-[var(--text-secondary)]">
                      {ref.summaryOriginal}
                    </p>
                    <a
                      href={ref.officialSourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block font-mono text-[12px] text-[var(--accent-primary)] hover:underline"
                    >
                      {ref.officialSourceUrl}
                    </a>
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-secondary)]">
                    {ref.accessClassification}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 font-mono text-[12px]">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          ref.verificationStatus === "VERIFIED"
                            ? "bg-[var(--sem-positive)]"
                            : "bg-[var(--sem-warning)]"
                        }`}
                      />
                      {ref.verificationStatus}
                    </span>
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

export default function FrameworksPage() {
  return (
    <AppShell
      title="Referensi COBIT"
      description="Registry referensi framework berversi (COBIT 7 dipisahkan ketat dari pembanding historis COBIT 2019). Tidak ada objective yang dipromosikan menjadi VERIFIED tanpa bukti sumber resmi ISACA (DEC-008)."
      requiredPermission="f0.framework.read"
    >
      {(auth) => <FrameworksContent auth={auth} />}
    </AppShell>
  );
}
