"use client";

import type { FormEvent } from "react";
import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface UserDetailData {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly status: "ACTIVE" | "INACTIVE";
  readonly version: number;
  readonly lastLoginAt: string | null;
  readonly createdAt: string;
  readonly roles: ReadonlyArray<{
    readonly assignmentId: string;
    readonly roleCode: string;
    readonly roleName: string;
    readonly unitId: string | null;
    readonly unitName: string | null;
    readonly assignedAt: string;
  }>;
}

const ROLE_CODES = [
  "SUPER_ADMIN",
  "GOVERNANCE_MANAGER",
  "LAB_HEAD",
  "TECHNICIAN",
  "REQUESTER",
  "INTERNAL_AUDITOR",
] as const;

function UserDetailContent({
  userId,
  auth,
}: {
  readonly userId: string;
  readonly auth: AuthMeData;
}) {
  const canUpdate = auth.permissions.includes("f0.users.update");
  const canAssign = auth.permissions.includes("f0.roles.assign");
  const [user, setUser] = useState<UserDetailData | null>(null);
  const [selectedRole, setSelectedRole] = useState<string>("TECHNICIAN");
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/users/${userId}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: UserDetailData;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        setError(json.error?.message ?? "Gagal memuat detail pengguna.");
        return;
      }
      setUser(json.data);
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function toggleStatus() {
    if (!user) return;
    setError(null);
    setFeedback(null);
    const nextStatus = user.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    const res = await fetch(`/api/v1/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ status: nextStatus, version: user.version }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal mengubah status pengguna.");
      return;
    }
    setFeedback(
      nextStatus === "INACTIVE"
        ? "Akun dinonaktifkan dan seluruh sesi aktif telah dicabut."
        : "Akun berhasil diaktifkan kembali.",
    );
    await loadDetail();
  }

  async function handleAssignRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    setError(null);
    setFeedback(null);

    const res = await fetch(`/api/v1/users/${user.id}/roles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ roleCode: selectedRole }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menetapkan peran.");
      return;
    }
    setFeedback(`Peran ${selectedRole} berhasil ditetapkan.`);
    await loadDetail();
  }

  async function handleRevokeRole(assignmentId: string) {
    if (!user) return;
    setError(null);
    setFeedback(null);

    const res = await fetch(`/api/v1/users/${user.id}/roles/${assignmentId}`, {
      method: "DELETE",
      credentials: "same-origin",
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal mencabut peran.");
      return;
    }
    setFeedback("Penugasan peran berhasil dicabut.");
    await loadDetail();
  }

  if (loading) {
    return <p className="text-[13px] text-[var(--text-muted)]">Memuat detail pengguna</p>;
  }
  if (!user) {
    return (
      <div className="space-y-3">
        <p className="text-[13px] text-[var(--sem-negative)]">
          {error ?? "Pengguna tidak ditemukan."}
        </p>
        <Link href="/users" className="text-[13px] text-[var(--accent-primary)]">
          Kembali ke daftar pengguna
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link href="/users" className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          Kembali ke daftar pengguna
        </Link>
        {canUpdate ? (
          <button
            type="button"
            onClick={toggleStatus}
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-[13px] font-medium"
          >
            {user.status === "ACTIVE" ? "Nonaktifkan akun" : "Aktifkan akun"}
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

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-[15px] font-medium">{user.fullName}</h2>
        <dl className="mt-4 grid gap-4 text-[13px] sm:grid-cols-3">
          <div>
            <dt className="text-[var(--text-muted)]">Email</dt>
            <dd className="mt-1 font-mono">{user.email}</dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Status</dt>
            <dd className="mt-1 font-mono">{user.status}</dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Versi record</dt>
            <dd className="mt-1 font-mono tabular-nums">v{user.version}</dd>
          </div>
        </dl>
      </section>

      <section className="space-y-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-[15px] font-medium">Penugasan peran dan validasi SoD (SOD-05)</h2>

        {canAssign ? (
          <form onSubmit={handleAssignRole} className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <label htmlFor="assign-role" className="block text-[12px] text-[var(--text-muted)]">
                Tambahkan peran kanonik
              </label>
              <select
                id="assign-role"
                value={selectedRole}
                onChange={(e) => setSelectedRole(e.target.value)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              >
                {ROLE_CODES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
            >
              Tetapkan peran
            </button>
          </form>
        ) : null}

        <ul className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
          {user.roles.length === 0 ? (
            <li className="py-4 text-[13px] text-[var(--text-muted)]">
              Belum ada peran aktif yang ditetapkan.
            </li>
          ) : (
            user.roles.map((r) => (
              <li key={r.assignmentId} className="flex items-center justify-between py-3">
                <div>
                  <p className="text-[14px] font-medium">{r.roleName}</p>
                  <p className="font-mono text-[12px] text-[var(--text-muted)]">
                    {r.roleCode} · {r.unitName ?? "Lintas unit"}
                  </p>
                </div>
                {canAssign ? (
                  <button
                    type="button"
                    onClick={() => void handleRevokeRole(r.assignmentId)}
                    className="h-8 rounded-[8px] border border-[var(--border-hairline)] px-3 text-[12px] text-[var(--sem-negative)]"
                  >
                    Cabut peran
                  </button>
                ) : null}
              </li>
            ))
          )}
        </ul>
      </section>
    </div>
  );
}

export default function UserDetailPage({
  params,
}: {
  readonly params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return (
    <AppShell
      title="Detail pengguna"
      description="Peninjauan akun, aktivasi/nonaktivasi beserta revokasi sesi, dan penugasan peran kanonik."
      requiredPermission="f0.users.read"
    >
      {(auth) => <UserDetailContent userId={id} auth={auth} />}
    </AppShell>
  );
}
