"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, Search } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  DOC_TYPE_LABELS,
  formatIsoShort,
  MONITOR_BADGE_LABELS,
  SENSITIVITY_LABELS,
  VERSION_STATUS_LABELS,
  versionStatusPillClass,
} from "@/components/m6/m6-labels";

interface DocumentSummary {
  id: string;
  docCode: string;
  title: string;
  docType: string;
  sensitivityLevel: string;
  status: string;
  orgUnit: { code: string; name: string };
  policy: { id: string; policyCode: string; title: string };
  versionCount: number;
  publishedVersion: {
    id: string;
    versionNumber: string;
    monitorBadge: string;
    reviewDueAt: string | null;
    expiresAt: string | null;
  } | null;
  latestVersion: {
    id: string;
    versionNumber: string;
    status: string;
    monitorBadge: string;
  } | null;
  updatedAt: string;
}

function DocumentsWorkspace({ auth }: { auth: AuthMeData }) {
  const isPrivileged = auth.roleCodes.some((r) =>
    ["GOVERNANCE_MANAGER", "LAB_HEAD", "INTERNAL_AUDITOR", "SUPER_ADMIN"].includes(r),
  );

  const [items, setItems] = useState<DocumentSummary[]>([]);
  const [search, setSearch] = useState("");
  const [docTypeFilter, setDocTypeFilter] = useState("");
  const [sensitivityFilter, setSensitivityFilter] = useState("");
  const [versionStatusFilter, setVersionStatusFilter] = useState("");
  const [reviewDueOnly, setReviewDueOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (docTypeFilter) qs.set("docType", docTypeFilter);
      if (sensitivityFilter) qs.set("sensitivityLevel", sensitivityFilter);
      if (versionStatusFilter) qs.set("versionStatus", versionStatusFilter);
      if (reviewDueOnly) qs.set("reviewDueOnly", "true");

      const res = await fetch(`/api/v1/documents?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal memuat repositori dokumen.");
      }
      setItems(json.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat dokumen.");
    } finally {
      setLoading(false);
    }
  }, [search, docTypeFilter, sensitivityFilter, versionStatusFilter, reviewDueOnly]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  return (
    <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--text-muted)]"
              strokeWidth={1.5}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode DOC, POL, atau judul..."
              className="h-9 w-64 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] pr-3 pl-9 text-[13px]"
            />
          </div>

          <select
            aria-label="Filter tipe dokumen"
            value={docTypeFilter}
            onChange={(e) => setDocTypeFilter(e.target.value)}
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
          >
            <option value="">Semua jenis</option>
            {Object.entries(DOC_TYPE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>

          {isPrivileged ? (
            <>
              <select
                aria-label="Filter sensitivitas"
                value={sensitivityFilter}
                onChange={(e) => setSensitivityFilter(e.target.value)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
              >
                <option value="">Semua sensitivitas</option>
                {Object.entries(SENSITIVITY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter status versi"
                value={versionStatusFilter}
                onChange={(e) => setVersionStatusFilter(e.target.value)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
              >
                <option value="">Semua status versi</option>
                {Object.entries(VERSION_STATUS_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>

              <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={reviewDueOnly}
                  onChange={(e) => setReviewDueOnly(e.target.checked)}
                />
                Jatuh tempo tinjauan / kedaluwarsa
              </label>
            </>
          ) : null}
        </div>

        <Link
          href="/policies"
          className="inline-flex h-9 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium"
        >
          Daftar kebijakan
        </Link>
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-[8px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-4 py-3 text-[13px] text-[var(--sem-danger)]"
        >
          {error}
        </div>
      ) : null}

      <div className="mt-5 overflow-x-auto">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
              <th className="px-3.5 py-3 font-medium">Kode dokumen</th>
              <th className="px-3.5 py-3 font-medium">Judul dokumen</th>
              <th className="px-3.5 py-3 font-medium">Kebijakan induk</th>
              <th className="px-3.5 py-3 font-medium">Jenis &amp; sensitivitas</th>
              <th className="px-3.5 py-3 font-medium">Versi terlihat</th>
              <th className="px-3.5 py-3 font-medium">Tinjauan / kedaluwarsa</th>
              <th className="px-3.5 py-3 font-medium">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-3.5 py-8 text-center text-[var(--text-muted)]"
                >
                  Memuat repositori dokumen...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-3.5 py-8 text-center text-[var(--text-muted)]"
                >
                  Tidak ada dokumen yang sesuai filter dan hak akses Anda.
                </td>
              </tr>
            ) : (
              items.map((doc) => {
                const targetVersion = doc.publishedVersion ?? doc.latestVersion;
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
                    <td className="px-3.5 py-3.5 font-mono text-[12px] text-[var(--text-secondary)]">
                      <Link
                        href={`/policies/${doc.policy.id}`}
                        className="hover:underline"
                      >
                        {doc.policy.policyCode}
                      </Link>
                    </td>
                    <td className="px-3.5 py-3.5 text-[12px]">
                      {DOC_TYPE_LABELS[doc.docType] ?? doc.docType} ·{" "}
                      {SENSITIVITY_LABELS[doc.sensitivityLevel] ??
                        doc.sensitivityLevel}
                    </td>
                    <td className="px-3.5 py-3.5">
                      {doc.latestVersion ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[12px]">
                            v{doc.latestVersion.versionNumber}
                          </span>
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${versionStatusPillClass(
                              doc.latestVersion.status,
                            )}`}
                          >
                            {VERSION_STATUS_LABELS[doc.latestVersion.status] ??
                              doc.latestVersion.status}
                          </span>
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3.5 py-3.5 font-mono text-[12px] text-[var(--text-secondary)]">
                      {doc.publishedVersion ? (
                        <div className="space-y-1">
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 font-sans text-[11px] font-medium ${versionStatusPillClass(
                              doc.publishedVersion.monitorBadge,
                            )}`}
                          >
                            {MONITOR_BADGE_LABELS[doc.publishedVersion.monitorBadge]}
                          </span>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Tinjau: {formatIsoShort(doc.publishedVersion.reviewDueAt)} ·
                            Kedaluwarsa: {formatIsoShort(doc.publishedVersion.expiresAt)}
                          </div>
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
                          Detail
                        </Link>
                        {targetVersion ? (
                          <a
                            href={`/api/v1/document-versions/${targetVersion.id}/download`}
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
  );
}

export default function DocumentsPage() {
  return (
    <AppShell
      title="Repositori dokumen"
      description="Pencarian terpusat dokumen kebijakan, SOP, panduan, kontrol versi, serta status tinjauan ulang dan masa berlaku."
      requiredPermission="m6.documents.read"
    >
      {(auth) => <DocumentsWorkspace auth={auth} />}
    </AppShell>
  );
}
