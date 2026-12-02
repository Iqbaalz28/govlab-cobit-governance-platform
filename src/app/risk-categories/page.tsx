"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface RiskCategoryRow {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
  version: number;
  _count: { risks: number };
}

function RiskCategoriesWorkspace({ auth }: { auth: AuthMeData }) {
  const canManage = auth.permissions.includes("m4.risk_categories.manage");
  const [items, setItems] = useState<RiskCategoryRow[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/risk-categories?includeInactive=true", {
      credentials: "same-origin",
    });
    if (res.ok) {
      const j = (await res.json()) as { data?: RiskCategoryRow[] };
      setItems(j.data ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/v1/risk-categories", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, name, description: description || null }),
    });
    const j = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(j.error?.message ?? "Gagal menambahkan kategori risiko.");
      return;
    }
    setMessage("Kategori risiko berhasil ditambahkan.");
    setCode("");
    setName("");
    setDescription("");
    await load();
  }

  async function toggleActive(item: RiskCategoryRow) {
    setError(null);
    const res = await fetch(`/api/v1/risk-categories/${item.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !item.isActive, version: item.version }),
    });
    if (!res.ok) {
      const j = (await res.json()) as { error?: { message?: string } };
      setError(j.error?.message ?? "Gagal mengubah status kategori.");
      return;
    }
    await load();
  }

  return (
    <div className="space-y-6">
      {error ? (
        <p className="rounded-[8px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-4 py-2 text-[13px] text-[var(--sem-danger)]">
          {error}
        </p>
      ) : null}
      {message ? (
        <p className="rounded-[8px] border border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 px-4 py-2 text-[13px] text-[var(--sem-success)]">
          {message}
        </p>
      ) : null}

      {canManage ? (
        <form
          onSubmit={handleCreate}
          className="grid grid-cols-1 gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 md:grid-cols-4"
        >
          <input
            required
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="Kode (mis. PRV)"
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
          />
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nama kategori risiko"
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
          />
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Deskripsi singkat (opsional)"
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
          />
          <button
            type="submit"
            className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
          >
            Tambah kategori
          </button>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3 font-medium">Kode</th>
              <th className="px-4 py-3 font-medium">Nama &amp; Deskripsi</th>
              <th className="px-4 py-3 font-medium">Jumlah Risiko</th>
              <th className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {items.map((item) => (
              <tr key={item.id}>
                <td className="px-4 py-3 font-mono text-[12px]">{item.code}</td>
                <td className="px-4 py-3">
                  <p className="font-medium">{item.name}</p>
                  {item.description ? (
                    <p className="text-[12px] text-[var(--text-muted)]">{item.description}</p>
                  ) : null}
                </td>
                <td className="px-4 py-3 font-mono">{item._count.risks}</td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[12px]">
                      {item.isActive ? "ACTIVE" : "INACTIVE"}
                    </span>
                    {canManage ? (
                      <button
                        type="button"
                        onClick={() => void toggleActive(item)}
                        className="text-[12px] text-[var(--accent-primary)] hover:underline"
                      >
                        {item.isActive ? "Nonaktifkan" : "Aktifkan"}
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function RiskCategoriesPage() {
  return (
    <AppShell
      title="Kategori Risiko TI"
      description="Taksonomi kategori risiko untuk pengelompokan register risiko laboratorium."
      requiredPermission="m4.risk_categories.read"
    >
      {(auth) => <RiskCategoriesWorkspace auth={auth} />}
    </AppShell>
  );
}
