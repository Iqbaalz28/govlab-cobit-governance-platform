"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { FilePlus2, Search } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  formatIsoShort,
  MONITOR_BADGE_LABELS,
  versionStatusPillClass,
} from "@/components/m6/m6-labels";

interface PolicyItem {
  id: string;
  policyCode: string;
  title: string;
  category: string;
  description: string | null;
  status: string;
  version: number;
  orgUnit: { id: string; code: string; name: string };
  owner: { id: string; fullName: string; email: string };
  documentCount: number;
  currentPublishedVersion: {
    id: string;
    versionNumber: string;
    status: string;
    monitorBadge: string;
    effectiveAt: string | null;
    reviewDueAt: string | null;
    expiresAt: string | null;
    publishedAt: string | null;
    document: {
      id: string;
      docCode: string;
      title: string;
      sensitivityLevel: string;
    };
  } | null;
  updatedAt: string;
}

interface MonitorSummary {
  draftCount: number;
  pendingReviewCount: number;
  revisionRequiredCount: number;
  pendingPublicationCount: number;
  publishedActiveCount: number;
  reviewDueCount: number;
  expiredCount: number;
  notYetEffectiveCount: number;
}

interface OrgUnitRef {
  id: string;
  code: string;
  name: string;
}

function PoliciesWorkspace({ auth }: { auth: AuthMeData }) {
  const canCreate = auth.permissions.includes("m6.policy.create");
  const isPrivileged = auth.roleCodes.some((r) =>
    ["GOVERNANCE_MANAGER", "LAB_HEAD", "INTERNAL_AUDITOR", "SUPER_ADMIN"].includes(r),
  );

  const [items, setItems] = useState<PolicyItem[]>([]);
  const [monitor, setMonitor] = useState<MonitorSummary | null>(null);
  const [units, setUnits] = useState<OrgUnitRef[]>([]);

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [onlyPublished, setOnlyPublished] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [orgUnitId, setOrgUnitId] = useState(auth.defaultUnitId ?? "");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Keamanan Laboratorium");
  const [description, setDescription] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (categoryFilter.trim()) qs.set("category", categoryFilter.trim());
      if (statusFilter) qs.set("status", statusFilter);
      if (onlyPublished) qs.set("onlyPublished", "true");

      const [polRes, monRes] = await Promise.all([
        fetch(`/api/v1/policies?${qs.toString()}`, { credentials: "same-origin" }),
        fetch("/api/v1/documents/monitor", { credentials: "same-origin" }),
      ]);

      const polJson = await polRes.json();
      if (!polRes.ok) {
        throw new Error(polJson?.detail ?? "Gagal memuat daftar kebijakan.");
      }
      setItems(polJson.data ?? []);

      if (monRes.ok) {
        const monJson = await monRes.json();
        setMonitor(monJson.data ?? null);
      }

      if (canCreate) {
        const unitRes = await fetch("/api/v1/org-units", {
          credentials: "same-origin",
        });
        if (unitRes.ok) {
          const unitJson = await unitRes.json();
          const unitList: OrgUnitRef[] = unitJson.data ?? [];
          setUnits(unitList);
          if (!orgUnitId && unitList[0]) {
            setOrgUnitId(unitList[0].id);
          }
        }
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Terjadi kesalahan memuat data.",
      );
    } finally {
      setLoading(false);
    }
  }, [search, categoryFilter, statusFilter, onlyPublished, canCreate, orgUnitId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreatePolicy(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/policies", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgUnitId: orgUnitId || undefined,
          title,
          category,
          description: description.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal mendaftarkan kebijakan.");
      }
      setMessage(`Kebijakan ${json.data.policyCode} berhasil didaftarkan.`);
      setTitle("");
      setDescription("");
      setShowCreateForm(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat kebijakan.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {monitor ? (
        <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">
              Versi berlaku aktif
            </p>
            <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[var(--text-primary)]">
              {monitor.publishedActiveCount}
            </p>
          </div>
          {isPrivileged ? (
            <>
              <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <p className="text-[12px] text-[var(--text-muted)]">
                  Menunggu tinjauan / persetujuan
                </p>
                <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[var(--text-primary)]">
                  {monitor.pendingReviewCount}
                </p>
              </div>
              <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <p className="text-[12px] text-[var(--text-muted)]">
                  Perlu ditinjau ulang
                </p>
                <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[var(--sem-warning)]">
                  {monitor.reviewDueCount}
                </p>
              </div>
              <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                <p className="text-[12px] text-[var(--text-muted)]">
                  Kedaluwarsa
                </p>
                <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums text-[var(--sem-danger)]">
                  {monitor.expiredCount}
                </p>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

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
                placeholder="Cari kode POL atau judul..."
                className="h-9 w-64 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] pr-3 pl-9 text-[13px] text-[var(--text-primary)]"
              />
            </div>

            <input
              type="text"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              placeholder="Filter kategori"
              className="h-9 w-44 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px] text-[var(--text-primary)]"
            />

            {isPrivileged ? (
              <>
                <select
                  aria-label="Filter status kebijakan"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px] text-[var(--text-primary)]"
                >
                  <option value="">Semua status</option>
                  <option value="ACTIVE">Aktif</option>
                  <option value="RETIRED">Diarsipkan</option>
                </select>
                <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={onlyPublished}
                    onChange={(e) => setOnlyPublished(e.target.checked)}
                  />
                  Hanya versi terbit
                </label>
              </>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/documents"
              className="inline-flex h-9 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-deep)]"
            >
              Repositori dokumen
            </Link>
            {canCreate ? (
              <button
                type="button"
                onClick={() => setShowCreateForm((v) => !v)}
                className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--accent-primary)] px-3.5 text-[13px] font-medium text-white hover:opacity-90"
              >
                <FilePlus2 aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
                <span>Registrasikan kebijakan</span>
              </button>
            ) : null}
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-4 rounded-[8px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-4 py-3 text-[13px] text-[var(--sem-danger)]"
          >
            {error}
          </div>
        ) : null}

        {message ? (
          <div className="mt-4 rounded-[8px] border border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 px-4 py-3 text-[13px] text-[var(--sem-success)]">
            {message}
          </div>
        ) : null}

        {showCreateForm && canCreate ? (
          <form
            onSubmit={handleCreatePolicy}
            className="mt-5 grid gap-4 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4 md:grid-cols-2"
          >
            <div>
              <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                Unit organisasi
              </label>
              <select
                value={orgUnitId}
                onChange={(e) => setOrgUnitId(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} — {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                Kategori kebijakan
              </label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                required
                minLength={2}
                maxLength={60}
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                Judul kebijakan
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                minLength={3}
                maxLength={200}
                placeholder="Contoh: Kebijakan Akses Ruang Server Laboratorium"
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                Deskripsi ringkas
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[13px]"
              />
            </div>
            <div className="flex items-center gap-2 md:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white disabled:opacity-60"
              >
                {submitting ? "Menyimpan..." : "Simpan kebijakan"}
              </button>
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px] text-[var(--text-secondary)]"
              >
                Batal
              </button>
            </div>
          </form>
        ) : null}

        <div className="mt-5 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                <th className="px-3.5 py-3 font-medium">Kode</th>
                <th className="px-3.5 py-3 font-medium">Judul kebijakan</th>
                <th className="px-3.5 py-3 font-medium">Kategori</th>
                <th className="px-3.5 py-3 font-medium">Pemilik</th>
                <th className="px-3.5 py-3 font-medium">Versi terbit aktif</th>
                <th className="px-3.5 py-3 font-medium">Dokumen</th>
                <th className="px-3.5 py-3 font-medium">Diperbarui</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-3.5 py-8 text-center text-[var(--text-muted)]"
                  >
                    Memuat daftar kebijakan...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-3.5 py-8 text-center text-[var(--text-muted)]"
                  >
                    Belum ada kebijakan yang tersedia untuk kriteria dan peran Anda.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-[var(--border-hairline)] hover:bg-[var(--bg-raised)]/40"
                  >
                    <td className="px-3.5 py-3.5 font-mono text-[12px] text-[var(--text-primary)]">
                      <Link
                        href={`/policies/${row.id}`}
                        className="text-[var(--accent-primary)] hover:underline"
                      >
                        {row.policyCode}
                      </Link>
                    </td>
                    <td className="px-3.5 py-3.5">
                      <Link
                        href={`/policies/${row.id}`}
                        className="font-medium text-[var(--text-primary)] hover:underline"
                      >
                        {row.title}
                      </Link>
                      <p className="text-[12px] text-[var(--text-muted)]">
                        {row.orgUnit.code}
                      </p>
                    </td>
                    <td className="px-3.5 py-3.5 text-[var(--text-secondary)]">
                      {row.category}
                    </td>
                    <td className="px-3.5 py-3.5 text-[var(--text-secondary)]">
                      {row.owner.fullName}
                    </td>
                    <td className="px-3.5 py-3.5">
                      {row.currentPublishedVersion ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[12px]">
                            v{row.currentPublishedVersion.versionNumber}
                          </span>
                          <span
                            className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${versionStatusPillClass(
                              row.currentPublishedVersion.monitorBadge,
                            )}`}
                          >
                            {MONITOR_BADGE_LABELS[
                              row.currentPublishedVersion.monitorBadge
                            ] ?? row.currentPublishedVersion.monitorBadge}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[12px] text-[var(--text-muted)]">
                          Belum ada versi terbit
                        </span>
                      )}
                    </td>
                    <td className="px-3.5 py-3.5 font-mono tabular-nums text-[var(--text-secondary)]">
                      {row.documentCount}
                    </td>
                    <td className="px-3.5 py-3.5 font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                      {formatIsoShort(row.updatedAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function PoliciesPage() {
  return (
    <AppShell
      title="Kebijakan dan SOP"
      description="Pustaka kebijakan resmi, prosedur operasi standar, serta pengawasan siklus hidup versi dokumen tata kelola TI."
      requiredPermission="m6.policy.read"
    >
      {(auth) => <PoliciesWorkspace auth={auth} />}
    </AppShell>
  );
}
