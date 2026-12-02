"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface CategoryItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly description: string | null;
  readonly isActive: boolean;
  readonly version: number;
  readonly _count: { readonly assets: number };
}

function AssetCategoriesContent({ auth }: { readonly auth: AuthMeData }) {
  const canManage = auth.permissions.includes("m2.categories.manage");
  const [items, setItems] = useState<CategoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/asset-categories?includeInactive=true", {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: CategoryItem[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat kategori aset.");
        return;
      }
      setItems(json.data ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/v1/asset-categories", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, name, description: description.trim() || null }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal membuat kategori aset.");
        return;
      }
      setSuccess(`Kategori ${code.toUpperCase()} berhasil dibuat.`);
      setCode("");
      setName("");
      setDescription("");
      await loadCategories();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleActive(cat: CategoryItem) {
    setError(null);
    setSuccess(null);
    const res = await fetch(`/api/v1/asset-categories/${cat.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !cat.isActive, version: cat.version }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal mengubah status kategori.");
      return;
    }
    setSuccess(
      `Kategori ${cat.code} berhasil ${!cat.isActive ? "diaktifkan" : "dinonaktifkan"}.`,
    );
    await loadCategories();
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div role="alert" className="rounded-[8px] border border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--sem-negative)]">
          {error}
        </div>
      ) : null}
      {success ? (
        <div role="status" className="rounded-[8px] border border-[var(--sem-positive)]/30 bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--sem-positive)]">
          {success}
        </div>
      ) : null}

      {canManage ? (
        <form
          onSubmit={handleCreate}
          className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
        >
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Tambah kategori aset
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Kode kategori</label>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="LPT-LAB"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Nama kategori</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Laptop Praktikum"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Deskripsi</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Keterangan singkat kategori"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              />
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
            >
              {submitting ? "Menyimpan..." : "Simpan kategori"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
              <th className="px-4 py-3">Kode</th>
              <th className="px-4 py-3">Nama kategori</th>
              <th className="px-4 py-3">Deskripsi</th>
              <th className="px-4 py-3 text-right">Jumlah aset</th>
              <th className="px-4 py-3">Status</th>
              {canManage ? <th className="px-4 py-3 text-right">Aksi</th> : null}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Memuat kategori aset...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Belum ada kategori aset terdaftar.
                </td>
              </tr>
            ) : (
              items.map((cat) => (
                <tr key={cat.id} className="border-b border-[var(--border-hairline)] last:border-b-0">
                  <td className="px-4 py-3 font-mono text-[12px] font-medium">{cat.code}</td>
                  <td className="px-4 py-3 font-medium">{cat.name}</td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">{cat.description ?? "—"}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{cat._count.assets}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2 text-[12px]">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          cat.isActive ? "bg-[var(--sem-positive)]" : "bg-[var(--text-muted)]"
                        }`}
                      />
                      {cat.isActive ? "Aktif" : "Nonaktif"}
                    </span>
                  </td>
                  {canManage ? (
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(cat)}
                        className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                      >
                        {cat.isActive ? "Nonaktifkan" : "Aktifkan"}
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function AssetCategoriesPage() {
  return (
    <AppShell
      title="Kategori aset"
      description="Klasifikasi standar aset TI organisasi; kategori nonaktif tidak dapat digunakan pada registrasi aset baru."
      requiredPermission="m2.categories.read"
    >
      {(auth) => <AssetCategoriesContent auth={auth} />}
    </AppShell>
  );
}
