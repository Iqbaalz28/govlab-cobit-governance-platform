"use client";

import { useEffect, useState } from "react";
import { AppShell } from "@/components/layouts/AppShell";

interface RoleItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly description: string | null;
  readonly activeAssignments: number;
  readonly permissions: ReadonlyArray<{
    readonly code: string;
    readonly module: string;
    readonly action: string;
  }>;
}

const SOD_SUMMARY = [
  { id: "SOD-01", text: "Pengaju perubahan tidak boleh menjadi approver atas perubahannya sendiri." },
  { id: "SOD-02", text: "Pemilik tindakan korektif/temuan tidak boleh memverifikasi penyelesaiannya sendiri." },
  { id: "SOD-03", text: "Internal Auditor bersifat read-only pada data operasional dan tidak dapat mengubah bukti." },
  { id: "SOD-04", text: "Super Admin teknis tidak otomatis memiliki kewenangan persetujuan tata kelola/audit." },
  { id: "SOD-05", text: "Konflik statis: Internal Auditor tidak boleh merangkap peran operasional pada unit yang sama." },
  { id: "SOD-06", text: "Penutupan tiket mewajibkan ringkasan penyelesaian minimal 10 karakter." },
] as const;

function RolesContent() {
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/v1/roles", { credentials: "same-origin" })
      .then(async (res) => {
        const json = (await res.json()) as {
          data?: { roles: RoleItem[] };
          error?: { message?: string };
        };
        if (!res.ok) {
          setError(json.error?.message ?? "Gagal memuat peran.");
          return;
        }
        setRoles(json.data?.roles ?? []);
      })
      .catch(() => setError("Gagal menghubungi server."))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-8">
      {error ? (
        <div role="alert" className="rounded-[8px] border border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--sem-negative)]">
          {error}
        </div>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] px-5 py-4">
          <h2 className="text-[15px] font-medium">Enam peran kanonik dan pemetaan izin</h2>
        </div>
        <div className="divide-y divide-[var(--border-hairline)]">
          {loading ? (
            <p className="px-5 py-6 text-[13px] text-[var(--text-muted)]">Memuat matriks peran</p>
          ) : (
            roles.map((role) => (
              <div key={role.id} className="space-y-3 px-5 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <span className="text-[14px] font-medium">{role.name}</span>{" "}
                    <code className="font-mono text-[12px] text-[var(--text-muted)]">
                      {role.code}
                    </code>
                  </div>
                  <span className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                    {role.activeAssignments} penugasan aktif · {role.permissions.length} izin
                  </span>
                </div>
                {role.description ? (
                  <p className="text-[13px] text-[var(--text-secondary)]">
                    {role.description}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-1.5">
                  {role.permissions.map((p) => (
                    <code
                      key={p.code}
                      className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 font-mono text-[12px] text-[var(--text-secondary)]"
                    >
                      {p.code}
                    </code>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="border-b border-[var(--border-hairline)] px-5 py-4">
          <h2 className="text-[15px] font-medium">Kebijakan Segregation of Duties (SOD-01 s.d. SOD-06)</h2>
        </div>
        <ul className="divide-y divide-[var(--border-hairline)]">
          {SOD_SUMMARY.map((rule) => (
            <li key={rule.id} className="flex items-start gap-3 px-5 py-3 text-[13px]">
              <code className="shrink-0 font-mono text-[12px] text-[var(--accent-primary)]">
                {rule.id}
              </code>
              <span className="text-[var(--text-secondary)]">{rule.text}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function RolesPage() {
  return (
    <AppShell
      title="Peran dan izin"
      description="Enam peran kanonik GOVLAB dengan izin granular server-side dan aturan pemisahan tugas (SoD)."
      requiredPermission="f0.roles.read"
    >
      {() => <RolesContent />}
    </AppShell>
  );
}
