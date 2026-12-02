"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface AssetItem {
  readonly id: string;
  readonly assetTag: string;
  readonly serialNo: string | null;
  readonly name: string;
  readonly model: string | null;
  readonly locationDetail: string | null;
  readonly condition: string;
  readonly status: "DRAFT" | "ACTIVE" | "IN_REPAIR" | "RETIRED";
  readonly version: number;
  readonly dataClassification: string;
  readonly category: { readonly id: string; readonly code: string; readonly name: string };
  readonly orgUnit: { readonly id: string; readonly code: string; readonly name: string };
  readonly owner: { readonly id: string; readonly fullName: string; readonly email: string };
}

interface CategoryOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

interface UnitOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

const STATUS_DOT: Record<AssetItem["status"], string> = {
  DRAFT: "bg-[var(--text-muted)]",
  ACTIVE: "bg-[var(--sem-positive)]",
  IN_REPAIR: "bg-[var(--sem-warning)]",
  RETIRED: "bg-[var(--sem-negative)]",
};

function AssetsContent({ auth }: { readonly auth: AuthMeData }) {
  const canCreate = auth.permissions.includes("m2.assets.create");

  const [assets, setAssets] = useState<AssetItem[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Filters & Pagination
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  // Registration Form State
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [assetTag, setAssetTag] = useState("");
  const [serialNo, setSerialNo] = useState("");
  const [name, setName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [orgUnitId, setOrgUnitId] = useState(auth.defaultUnitId ?? "");
  const [manufacturer, setManufacturer] = useState("");
  const [model, setModel] = useState("");
  const [locationDetail, setLocationDetail] = useState("");
  const [initialStatus, setInitialStatus] = useState<"ACTIVE" | "DRAFT">("ACTIVE");

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: "20",
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(categoryFilter ? { categoryId: categoryFilter } : {}),
      });
      const res = await fetch(`/api/v1/assets?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: AssetItem[];
        meta?: { pagination?: { total: number; totalPages: number } };
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat daftar aset.");
        return;
      }
      setAssets(json.data ?? []);
      setTotal(json.meta?.pagination?.total ?? 0);
      setTotalPages(json.meta?.pagination?.totalPages ?? 1);
    } catch {
      setError("Tidak dapat terhubung ke server.");
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, categoryFilter]);

  useEffect(() => {
    void loadAssets();
  }, [loadAssets]);

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/asset-categories", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/org-units", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
    ])
      .then(([catJson, unitJson]) => {
        const cats = (catJson as { data?: CategoryOption[] }).data ?? [];
        const unitList = (unitJson as { data?: UnitOption[] }).data ?? [];
        setCategories(cats);
        setUnits(unitList);
        if (cats[0] && !categoryId) setCategoryId(cats[0].id);
        if (unitList[0] && !orgUnitId) setOrgUnitId(unitList[0].id);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateAsset(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/v1/assets", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgUnitId,
          categoryId,
          assetTag,
          serialNo: serialNo.trim() || null,
          name,
          manufacturer: manufacturer.trim() || null,
          model: model.trim() || null,
          locationDetail: locationDetail.trim() || null,
          ownerId: auth.userId,
          initialStatus,
        }),
      });
      const json = (await res.json()) as {
        data?: AssetItem;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal mendaftarkan aset.");
        return;
      }
      setSuccess(`Aset ${json.data?.assetTag ?? assetTag} berhasil didaftarkan.`);
      setAssetTag("");
      setSerialNo("");
      setName("");
      setManufacturer("");
      setModel("");
      setLocationDetail("");
      setShowForm(false);
      await loadAssets();
    } catch {
      setError("Gagal mengirim permintaan pendaftaran aset.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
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
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Cari tag, serial, atau nama aset"
              className="h-9 w-[260px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-3 pl-9 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <select
            aria-label="Filter status aset"
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)]"
          >
            <option value="">Semua status</option>
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
            <option value="IN_REPAIR">In repair</option>
            <option value="RETIRED">Retired</option>
          </select>

          <select
            aria-label="Filter kategori aset"
            value={categoryFilter}
            onChange={(e) => {
              setPage(1);
              setCategoryFilter(e.target.value);
            }}
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)]"
          >
            <option value="">Semua kategori</option>
            {categories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.code} — {cat.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-[12px] text-[var(--text-muted)] tabular-nums">
            Total: {total} aset
          </span>
          {canCreate ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] transition-colors duration-150 hover:bg-[var(--accent-primary-hover)]"
            >
              <Plus aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
              <span>{showForm ? "Tutup formulir" : "Daftarkan aset"}</span>
            </button>
          ) : null}
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-[8px] border border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--sem-negative)]"
        >
          {error}
        </div>
      ) : null}

      {success ? (
        <div
          role="status"
          className="rounded-[8px] border border-[var(--sem-positive)]/30 bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--sem-positive)]"
        >
          {success}
        </div>
      ) : null}

      {showForm && canCreate ? (
        <form
          onSubmit={handleCreateAsset}
          className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
        >
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Registrasi aset TI baru
          </h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Kode aset harus unik dalam organisasi dan secara otomatis mencatat peristiwa pendaftaran pada histori aset.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Kode aset (asset tag)
              </label>
              <input
                required
                value={assetTag}
                onChange={(e) => setAssetTag(e.target.value)}
                placeholder="LAB01-PC-001"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px] text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Nama aset
              </label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Workstation Praktikum 01"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Nomor seri (opsional)
              </label>
              <input
                value={serialNo}
                onChange={(e) => setSerialNo(e.target.value)}
                placeholder="SN-2026-0001"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px] text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Unit laboratorium
              </label>
              <select
                required
                value={orgUnitId}
                onChange={(e) => setOrgUnitId(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)]"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} — {u.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Kategori aset
              </label>
              <select
                required
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)]"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Status awal
              </label>
              <select
                value={initialStatus}
                onChange={(e) =>
                  setInitialStatus(e.target.value as "ACTIVE" | "DRAFT")
                }
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)]"
              >
                <option value="ACTIVE">Active</option>
                <option value="DRAFT">Draft</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Pabrikan
              </label>
              <input
                value={manufacturer}
                onChange={(e) => setManufacturer(e.target.value)}
                placeholder="Dell / Lenovo / Cisco"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Model
              </label>
              <input
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="OptiPlex 7010"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">
                Lokasi fisik
              </label>
              <input
                value={locationDetail}
                onChange={(e) => setLocationDetail(e.target.value)}
                placeholder="Ruang Lab 01 — Rak B2"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="mt-5 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-4 text-[13px] text-[var(--text-primary)]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
            >
              {submitting ? "Menyimpan..." : "Simpan aset"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
              <th className="px-4 py-3">Kode aset</th>
              <th className="px-4 py-3">Nama dan model</th>
              <th className="px-4 py-3">Kategori</th>
              <th className="px-4 py-3">Unit</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Penanggung jawab</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Memuat daftar aset laboratorium...
                </td>
              </tr>
            ) : assets.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Belum ada aset terdaftar pada cakupan filter ini.
                </td>
              </tr>
            ) : (
              assets.map((item) => (
                <tr
                  key={item.id}
                  className="border-b border-[var(--border-hairline)] last:border-b-0 hover:bg-[var(--bg-raised)]"
                >
                  <td className="px-4 py-3 font-mono text-[12px] font-medium text-[var(--text-primary)]">
                    {item.assetTag}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[var(--text-primary)]">{item.name}</div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {item.model ?? "Tanpa model"} {item.locationDetail ? `· ${item.locationDetail}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">
                    {item.category.name}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-secondary)]">
                    {item.orgUnit.code}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2 text-[12px] font-medium text-[var(--text-primary)]">
                      <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[item.status]}`} />
                      {item.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">
                    {item.owner.fullName}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/assets/${item.id}`}
                      className="text-[13px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Lihat detail
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 ? (
        <div className="flex items-center justify-between text-[13px] text-[var(--text-secondary)]">
          <span className="font-mono text-[12px] tabular-nums">
            Halaman {page} dari {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 disabled:opacity-40"
            >
              Sebelumnya
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 disabled:opacity-40"
            >
              Berikutnya
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function AssetsPage() {
  return (
    <AppShell
      title="Aset laboratorium"
      description="Register inventaris aset TI, pengelolaan siklus hidup, dan keterlacakan unit operasional laboratorium komputer."
      requiredPermission="m2.assets.read"
    >
      {(auth) => <AssetsContent auth={auth} />}
    </AppShell>
  );
}
