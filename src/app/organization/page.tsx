"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/layouts/AppShell";

interface OrgProfilePayload {
  readonly organization: {
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly description: string | null;
    readonly timezone: string;
    readonly caseStudyMode: "REAL" | "TEST" | "SYNTHETIC_DEMO";
  };
  readonly units: ReadonlyArray<{
    readonly id: string;
    readonly code: string;
    readonly name: string;
    readonly location: string | null;
    readonly status: string;
  }>;
  readonly goals: ReadonlyArray<{
    readonly id: string;
    readonly goalCode: string;
    readonly title: string;
    readonly description: string | null;
    readonly priority: string;
    readonly isActive: boolean;
    readonly orgUnit: { readonly id: string; readonly code: string; readonly name: string } | null;
    readonly _count: { readonly governanceMappings: number };
  }>;
}

export default function OrganizationPage() {
  const [data, setData] = useState<OrgProfilePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Profile form
  const [orgName, setOrgName] = useState("");
  const [orgDesc, setOrgDesc] = useState("");
  const [orgTz, setOrgTz] = useState("Asia/Jakarta");
  const [caseStudyMode, setCaseStudyMode] = useState<"REAL" | "TEST" | "SYNTHETIC_DEMO">("SYNTHETIC_DEMO");

  // New Unit form
  const [unitCode, setUnitCode] = useState("");
  const [unitName, setUnitName] = useState("");
  const [unitLocation, setUnitLocation] = useState("");

  // New Goal form
  const [goalTitle, setGoalTitle] = useState("");
  const [goalDesc, setGoalDesc] = useState("");
  const [goalPriority, setGoalPriority] = useState("HIGH");
  const [goalUnitId, setGoalUnitId] = useState("");

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/organization", { credentials: "same-origin" });
      const json = (await res.json()) as {
        data?: OrgProfilePayload;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error?.message ?? "Gagal memuat profil organisasi.");
      }
      setData(json.data);
      setOrgName(json.data.organization.name);
      setOrgDesc(json.data.organization.description ?? "");
      setOrgTz(json.data.organization.timezone);
      setCaseStudyMode(json.data.organization.caseStudyMode);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data organisasi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  async function handleSaveOrg(e: React.FormEvent) {
    e.preventDefault();
    if (
      data &&
      caseStudyMode !== data.organization.caseStudyMode &&
      !window.confirm(
        `Ubah mode klasifikasi data organisasi dari ${data.organization.caseStudyMode} menjadi ${caseStudyMode}? Perubahan akan dicatat di audit trail.`,
      )
    ) {
      return;
    }
    setError(null);
    setSuccess(null);
    const res = await fetch("/api/v1/organization", {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: orgName,
        description: orgDesc || null,
        timezone: orgTz,
        caseStudyMode,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menyimpan profil organisasi.");
      return;
    }
    setSuccess("Profil organisasi berhasil diperbarui.");
    await loadProfile();
  }

  async function handleCreateUnit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const res = await fetch("/api/v1/org-units", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code: unitCode.trim().toUpperCase(),
        name: unitName.trim(),
        location: unitLocation.trim() || null,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menambahkan unit organisasi.");
      return;
    }
    setUnitCode("");
    setUnitName("");
    setUnitLocation("");
    setSuccess("Unit laboratorium baru berhasil ditambahkan.");
    await loadProfile();
  }

  async function handleCreateGoal(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const res = await fetch("/api/v1/organizational-goals", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: goalTitle.trim(),
        description: goalDesc.trim() || undefined,
        priority: goalPriority,
        orgUnitId: goalUnitId || undefined,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal membuat tujuan organisasi.");
      return;
    }
    setGoalTitle("");
    setGoalDesc("");
    setSuccess("Tujuan organisasi baru berhasil ditambahkan.");
    await loadProfile();
  }

  return (
    <AppShell
      title="Profil organisasi dan tujuan"
      description="Pengelolaan identitas organisasi, mode klasifikasi data, unit laboratorium, dan tujuan strategis (OG)"
      requiredPermission="f0.org.read"
    >
      {(auth) => {
        const canManageOrg = auth.permissions.includes("f0.org.manage");
        const canManageGoals =
          auth.permissions.includes("m7.criteria.manage") &&
          (!auth.roleCodes.includes("SUPER_ADMIN") ||
            auth.roleCodes.includes("GOVERNANCE_MANAGER"));

        return (
          <div className="space-y-6">
            {error ? (
              <div className="rounded-[12px] border border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] p-4 text-[13px] text-[var(--sem-negative)]">
                {error}
              </div>
            ) : null}
            {success ? (
              <div className="rounded-[12px] border border-[var(--sem-positive)]/30 bg-[var(--bg-surface)] p-4 text-[13px] text-[var(--sem-positive)]">
                {success}
              </div>
            ) : null}

            {loading || !data ? (
              <div className="h-40 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5" />
            ) : (
              <>
                {/* Organization Profile */}
                <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                  <div className="mb-4 flex items-center justify-between">
                    <div>
                      <h2 className="text-[15px] font-medium">Identitas dan mode studi kasus</h2>
                      <p className="font-mono text-[12px] text-[var(--text-muted)]">
                        Kode: {data.organization.code}
                      </p>
                    </div>
                    <span className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1 font-mono text-[12px]">
                      {data.organization.caseStudyMode}
                    </span>
                  </div>

                  <form onSubmit={(e) => void handleSaveOrg(e)} className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                        Nama organisasi
                      </label>
                      <input
                        value={orgName}
                        onChange={(e) => setOrgName(e.target.value)}
                        disabled={!canManageOrg}
                        className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                        Zona waktu operasional
                      </label>
                      <input
                        value={orgTz}
                        onChange={(e) => setOrgTz(e.target.value)}
                        disabled={!canManageOrg}
                        className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px] disabled:opacity-60"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                        Deskripsi organisasi
                      </label>
                      <textarea
                        rows={2}
                        value={orgDesc}
                        onChange={(e) => setOrgDesc(e.target.value)}
                        disabled={!canManageOrg}
                        className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-2.5 text-[13px] disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                        Mode klasifikasi data (FR-036)
                      </label>
                      <select
                        value={caseStudyMode}
                        onChange={(e) =>
                          setCaseStudyMode(e.target.value as "REAL" | "TEST" | "SYNTHETIC_DEMO")
                        }
                        disabled={!canManageOrg}
                        className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] disabled:opacity-60"
                      >
                        <option value="SYNTHETIC_DEMO">SYNTHETIC_DEMO (Simulasi terisolasi)</option>
                        <option value="REAL">REAL (Operasional aktual)</option>
                        <option value="TEST">TEST (Pengujian otomatis)</option>
                      </select>
                    </div>
                    {canManageOrg ? (
                      <div className="flex items-end">
                        <button
                          type="submit"
                          className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white hover:opacity-90"
                        >
                          Simpan profil organisasi
                        </button>
                      </div>
                    ) : null}
                  </form>
                </section>

                {/* Organizational Units */}
                <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                  <h2 className="mb-3 text-[15px] font-medium">Unit laboratorium ({data.units.length})</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[13px]">
                      <thead>
                        <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                          <th className="py-2 pr-4 font-medium">Kode</th>
                          <th className="py-2 pr-4 font-medium">Nama unit</th>
                          <th className="py-2 pr-4 font-medium">Lokasi</th>
                          <th className="py-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.units.map((u) => (
                          <tr key={u.id} className="border-b border-[var(--border-hairline)] last:border-none">
                            <td className="py-2.5 pr-4 font-mono text-[12px]">{u.code}</td>
                            <td className="py-2.5 pr-4">{u.name}</td>
                            <td className="py-2.5 pr-4 text-[var(--text-secondary)]">{u.location ?? "—"}</td>
                            <td className="py-2.5 font-mono text-[12px]">{u.status}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {canManageOrg ? (
                    <form
                      onSubmit={(e) => void handleCreateUnit(e)}
                      className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-hairline)] pt-4 md:grid-cols-4"
                    >
                      <input
                        placeholder="Kode unit (mis. LAB-JARKOM)"
                        value={unitCode}
                        onChange={(e) => setUnitCode(e.target.value)}
                        required
                        className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                      />
                      <input
                        placeholder="Nama unit laboratorium"
                        value={unitName}
                        onChange={(e) => setUnitName(e.target.value)}
                        required
                        className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                      />
                      <input
                        placeholder="Lokasi gedung/ruang (opsional)"
                        value={unitLocation}
                        onChange={(e) => setUnitLocation(e.target.value)}
                        className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                      />
                      <button
                        type="submit"
                        className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-white hover:opacity-90"
                      >
                        Tambah unit
                      </button>
                    </form>
                  ) : null}
                </section>

                {/* Organizational Goals (OG) */}
                <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
                  <h2 className="mb-3 text-[15px] font-medium">
                    Tujuan organisasi (OG) dan tautan pemetaan COBIT ({data.goals.length})
                  </h2>
                  {data.goals.length === 0 ? (
                    <p className="text-[13px] text-[var(--text-muted)]">
                      Belum ada tujuan organisasi yang terdaftar. Tambahkan tujuan untuk menjangkarkan pemetaan tata kelola COBIT.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {data.goals.map((g) => (
                        <div
                          key={g.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-[var(--border-hairline)] p-3"
                        >
                          <div>
                            <p className="text-[13px] font-medium">
                              <span className="mr-2 font-mono text-[12px] text-[var(--accent-primary)]">
                                {g.goalCode}
                              </span>
                              {g.title}
                            </p>
                            <p className="text-[12px] text-[var(--text-secondary)]">
                              Prioritas: {g.priority} • Unit: {g.orgUnit?.code ?? "Organisasi"} •{" "}
                              <span className="font-mono">{g._count.governanceMappings}</span> pemetaan COBIT
                            </p>
                          </div>
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            {g.isActive ? "ACTIVE" : "INACTIVE"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {canManageGoals ? (
                    <form
                      onSubmit={(e) => void handleCreateGoal(e)}
                      className="mt-4 grid grid-cols-1 gap-3 border-t border-[var(--border-hairline)] pt-4 md:grid-cols-4"
                    >
                      <input
                        placeholder="Judul tujuan organisasi (OG)"
                        value={goalTitle}
                        onChange={(e) => setGoalTitle(e.target.value)}
                        required
                        className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] md:col-span-2"
                      />
                      <select
                        value={goalPriority}
                        onChange={(e) => setGoalPriority(e.target.value)}
                        className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                      >
                        <option value="CRITICAL">CRITICAL</option>
                        <option value="HIGH">HIGH</option>
                        <option value="MEDIUM">MEDIUM</option>
                        <option value="LOW">LOW</option>
                      </select>
                      <select
                        value={goalUnitId}
                        onChange={(e) => setGoalUnitId(e.target.value)}
                        className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                      >
                        <option value="">Lintas organisasi</option>
                        {data.units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.code}
                          </option>
                        ))}
                      </select>
                      <input
                        placeholder="Deskripsi singkat (opsional)"
                        value={goalDesc}
                        onChange={(e) => setGoalDesc(e.target.value)}
                        className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] md:col-span-3"
                      />
                      <button
                        type="submit"
                        className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-white hover:opacity-90"
                      >
                        Tambah tujuan
                      </button>
                    </form>
                  ) : null}
                </section>
              </>
            )}
          </div>
        );
      }}
    </AppShell>
  );
}
