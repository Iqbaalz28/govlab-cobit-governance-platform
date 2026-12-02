"use client";

import { AppShell } from "@/components/layouts/AppShell";

export default function AccountPage() {
  return (
    <AppShell
      title="Akun dan sesi"
      description="Ringkasan identitas terautentikasi, peran aktif, serta daftar izin efektif yang diberlakukan oleh server."
    >
      {(auth) => (
        <div className="space-y-6">
          <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-[15px] font-medium">Identitas sesi aktif</h2>
            <dl className="mt-4 grid gap-4 text-[13px] sm:grid-cols-3">
              <div>
                <dt className="text-[var(--text-muted)]">Nama lengkap</dt>
                <dd className="mt-1 font-medium text-[var(--text-primary)]">
                  {auth.fullName}
                </dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Email</dt>
                <dd className="mt-1 font-mono">{auth.email}</dd>
              </div>
              <div>
                <dt className="text-[var(--text-muted)]">Peran aktif</dt>
                <dd className="mt-1 font-mono">
                  {auth.roleCodes.join(", ") || "Tanpa peran"}
                </dd>
              </div>
            </dl>
          </section>

          <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-[15px] font-medium">
              Izin efektif ({auth.permissions.length})
            </h2>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {auth.permissions.map((perm) => (
                <code
                  key={perm}
                  className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 font-mono text-[12px] text-[var(--text-secondary)]"
                >
                  {perm}
                </code>
              ))}
            </div>
          </section>
        </div>
      )}
    </AppShell>
  );
}
