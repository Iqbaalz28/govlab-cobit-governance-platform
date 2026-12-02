"use client";

import type { FormEvent } from "react";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface UserRow {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly roles: ReadonlyArray<{ readonly roleCode: string; readonly roleName: string }>;
  readonly createdAt: string;
}

const ROLE_OPTIONS = [
  { code: "SUPER_ADMIN", label: "Super Admin" },
  { code: "GOVERNANCE_MANAGER", label: "IT Governance Manager" },
  { code: "LAB_HEAD", label: "IT Manager / Lab Head" },
  { code: "TECHNICIAN", label: "IT Support / Technician" },
  { code: "REQUESTER", label: "User / Requester" },
  { code: "INTERNAL_AUDITOR", label: "Internal Auditor" },
] as const;

function UsersContent({ auth }: { readonly auth: AuthMeData }) {
  const canCreate = auth.permissions.includes("f0.users.create");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [initialRoleCode, setInitialRoleCode] = useState("REQUESTER");

  const loadUsers = useCallback(async (q: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ pageSize: "50" });
      if (q.trim()) params.set("search", q.trim());
      const res = await fetch(`/api/v1/users?${params.toString()}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: UserRow[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat daftar pengguna.");
        return;
      }
      setUsers(json.data ?? []);
    } catch {
      setError("Gagal terhubung ke server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers("");
  }, [loadUsers]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setFeedback(null);

    const res = await fetch("/api/v1/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ fullName, email, password, initialRoleCode }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal membuat pengguna.");
      return;
    }

    setFullName("");
    setEmail("");
    setPassword("");
    setShowForm(false);
    setFeedback("Akun pengguna baru berhasil dibuat dan dicatat pada audit log.");
    await loadUsers(search);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadUsers(search);
          }}
          className="flex items-center gap-2"
        >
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
              placeholder="Cari nama atau email"
              className="h-9 w-64 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-3 pl-9 text-[14px]"
            />
          </div>
          <button
            type="submit"
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium"
          >
            Cari
          </button>
        </form>

        {canCreate ? (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] transition-colors duration-150 hover:bg-[var(--accent-primary-hover)]"
          >
            <Plus aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
            <span>Tambah pengguna</span>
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
          onSubmit={handleCreate}
          className="grid gap-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 md:grid-cols-2"
        >
          <div className="space-y-1">
            <label htmlFor="u-name" className="block text-[13px] text-[var(--text-secondary)]">
              Nama lengkap
            </label>
            <input
              id="u-name"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="u-email" className="block text-[13px] text-[var(--text-secondary)]">
              Email institusi
            </label>
            <input
              id="u-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="u-pass" className="block text-[13px] text-[var(--text-secondary)]">
              Kata sandi awal (min. 12 karakter, huruf besar, kecil, angka)
            </label>
            <input
              id="u-pass"
              type="password"
              required
              minLength={12}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px]"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="u-role" className="block text-[13px] text-[var(--text-secondary)]">
              Peran awal
            </label>
            <select
              id="u-role"
              value={initialRoleCode}
              onChange={(e) => setInitialRoleCode(e.target.value)}
              className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px]"
            >
              {ROLE_OPTIONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-3 md:col-span-2">
            <button
              type="submit"
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
            >
              Simpan pengguna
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
        <table className="w-full border-collapse text-left text-[14px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
              <th className="px-4 py-3 font-medium">Nama</th>
              <th className="px-4 py-3 font-medium">Email</th>
              <th className="px-4 py-3 font-medium">Peran aktif</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 text-right font-medium">Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-[13px] text-[var(--text-muted)]">
                  Memuat daftar pengguna
                </td>
              </tr>
            ) : users.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-[13px] text-[var(--text-muted)]">
                  Belum ada pengguna yang cocok dengan filter.
                </td>
              </tr>
            ) : (
              users.map((u) => (
                <tr key={u.id} className="hover:bg-[var(--bg-raised)]/60">
                  <td className="px-4 py-3 font-medium text-[var(--text-primary)]">
                    {u.fullName}
                  </td>
                  <td className="px-4 py-3 font-mono text-[13px] text-[var(--text-secondary)]">
                    {u.email}
                  </td>
                  <td className="px-4 py-3 text-[13px] text-[var(--text-secondary)]">
                    {u.roles.map((r) => r.roleName).join(", ") || "Belum ditetapkan"}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2 font-mono text-[12px]">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          u.status === "ACTIVE"
                            ? "bg-[var(--sem-positive)]"
                            : "bg-[var(--text-muted)]"
                        }`}
                      />
                      {u.status === "ACTIVE" ? "Aktif" : "Nonaktif"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/users/${u.id}`}
                      className="text-[13px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Kelola
                    </Link>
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

export default function UsersPage() {
  return (
    <AppShell
      title="Manajemen pengguna"
      description="Kelola akun pengguna, status aktivasi, dan penugasan peran kanonik sesuai prinsip least privilege."
      requiredPermission="f0.users.read"
    >
      {(auth) => <UsersContent auth={auth} />}
    </AppShell>
  );
}
