"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface MaintenanceItem {
  readonly id: string;
  readonly maintenanceType: "PREVENTIVE" | "CORRECTIVE" | "INSPECTION";
  readonly status: "SCHEDULED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  readonly scheduledFor: string | null;
  readonly performedAt: string | null;
  readonly completedAt: string | null;
  readonly summary: string;
  readonly resultNotes: string | null;
  readonly resultStatus: string;
  readonly version: number;
  readonly asset: { readonly id: string; readonly assetTag: string; readonly name: string; readonly status: string };
  readonly technician: { readonly id: string; readonly fullName: string };
}

interface AssetOption {
  readonly id: string;
  readonly assetTag: string;
  readonly name: string;
  readonly status: string;
}

function MaintenanceContent({ auth }: { readonly auth: AuthMeData }) {
  const canCreate = auth.permissions.includes("m2.maintenance.create");
  const canUpdate = auth.permissions.includes("m2.maintenance.update");

  const [records, setRecords] = useState<MaintenanceItem[]>([]);
  const [assets, setAssets] = useState<AssetOption[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Schedule form
  const [assetId, setAssetId] = useState("");
  const [maintenanceType, setMaintenanceType] = useState<
    "PREVENTIVE" | "CORRECTIVE" | "INSPECTION"
  >("PREVENTIVE");
  const [summary, setSummary] = useState("");
  const [startImmediately, setStartImmediately] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Completion panel state
  const [completingItem, setCompletingItem] = useState<MaintenanceItem | null>(
    null,
  );
  const [resultNotes, setResultNotes] = useState("");
  const [restoreActive, setRestoreActive] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        pageSize: "30",
        ...(statusFilter ? { status: statusFilter } : {}),
      });
      const res = await fetch(`/api/v1/maintenance?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: MaintenanceItem[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat catatan pemeliharaan.");
        return;
      }
      setRecords(json.data ?? []);
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    fetch("/api/v1/assets?pageSize=100", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((json: { data?: AssetOption[] }) => {
        const usable = (json.data ?? []).filter((a) => a.status !== "RETIRED");
        setAssets(usable);
        if (usable[0] && !assetId) setAssetId(usable[0].id);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSchedule(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/v1/maintenance", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assetId,
          maintenanceType,
          summary,
          startImmediately,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal menjadwalkan pemeliharaan.");
        return;
      }
      setSuccess("Catatan pemeliharaan aset berhasil disimpan.");
      setSummary("");
      setStartImmediately(false);
      await loadData();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickStatus(
    item: MaintenanceItem,
    toStatus: "IN_PROGRESS" | "CANCELLED",
  ) {
    setError(null);
    setSuccess(null);
    const res = await fetch(`/api/v1/maintenance/${item.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toStatus, version: item.version }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal memperbarui status pemeliharaan.");
      return;
    }
    setSuccess(`Status pemeliharaan berubah menjadi ${toStatus}.`);
    await loadData();
  }

  async function handleCompleteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!completingItem) return;
    setError(null);
    setSuccess(null);
    const res = await fetch(`/api/v1/maintenance/${completingItem.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        toStatus: "COMPLETED",
        resultNotes,
        resultStatus: "SUCCESS",
        restoreAssetToActive: restoreActive,
        version: completingItem.version,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menyelesaikan pemeliharaan.");
      return;
    }
    setSuccess("Pemeliharaan selesai dan histori aset telah diperbarui.");
    setCompletingItem(null);
    setResultNotes("");
    await loadData();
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

      {canCreate ? (
        <form
          onSubmit={handleSchedule}
          className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
        >
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Jadwalkan atau catat pemeliharaan aset
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Aset target</label>
              <select
                required
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              >
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetTag} — {a.name} ({a.status})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Jenis pemeliharaan</label>
              <select
                value={maintenanceType}
                onChange={(e) =>
                  setMaintenanceType(
                    e.target.value as "PREVENTIVE" | "CORRECTIVE" | "INSPECTION",
                  )
                }
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              >
                <option value="PREVENTIVE">Preventive</option>
                <option value="CORRECTIVE">Corrective</option>
                <option value="INSPECTION">Inspection</option>
              </select>
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={startImmediately}
                  onChange={(e) => setStartImmediately(e.target.checked)}
                />
                <span>Mulai sekarang (ubah aset ke IN_REPAIR)</span>
              </label>
            </div>
          </div>

          <div className="mt-4">
            <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
              Deskripsi pemeliharaan
            </label>
            <textarea
              required
              rows={2}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Contoh: Pembersihan debu cooling fan dan pembaruan BIOS workstation lab"
              className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
            />
          </div>

          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={submitting || assets.length === 0}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
            >
              {submitting ? "Menyimpan..." : "Simpan jadwal pemeliharaan"}
            </button>
          </div>
        </form>
      ) : null}

      {completingItem ? (
        <form
          onSubmit={handleCompleteSubmit}
          className="rounded-[12px] border border-[var(--accent-primary)]/40 bg-[var(--bg-surface)] p-6"
        >
          <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
            Selesaikan pemeliharaan — {completingItem.asset.assetTag}
          </h3>
          <div className="mt-3">
            <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
              Catatan hasil pemeliharaan (min. 5 karakter)
            </label>
            <textarea
              required
              rows={3}
              value={resultNotes}
              onChange={(e) => setResultNotes(e.target.value)}
              placeholder="Catat hasil pemeriksaan, penggantian komponen, dan status fungsi"
              className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
            />
          </div>
          <label className="mt-3 flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={restoreActive}
              onChange={(e) => setRestoreActive(e.target.checked)}
            />
            <span>Kembalikan status aset dari IN_REPAIR ke ACTIVE setelah selesai</span>
          </label>
          <div className="mt-4 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setCompletingItem(null)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-4 text-[13px]"
            >
              Batal
            </button>
            <button
              type="submit"
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
            >
              Konfirmasi selesai
            </button>
          </div>
        </form>
      ) : null}

      <div className="flex items-center justify-between">
        <select
          aria-label="Filter status pemeliharaan"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
        >
          <option value="">Semua status pemeliharaan</option>
          <option value="SCHEDULED">Scheduled</option>
          <option value="IN_PROGRESS">In progress</option>
          <option value="COMPLETED">Completed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
              <th className="px-4 py-3">Aset</th>
              <th className="px-4 py-3">Jenis</th>
              <th className="px-4 py-3">Ringkasan</th>
              <th className="px-4 py-3">Teknisi</th>
              <th className="px-4 py-3">Status</th>
              {canUpdate ? <th className="px-4 py-3 text-right">Aksi</th> : null}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Memuat daftar pemeliharaan...
                </td>
              </tr>
            ) : records.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Belum ada catatan pemeliharaan pada cakupan unit Anda.
                </td>
              </tr>
            ) : (
              records.map((item) => (
                <tr key={item.id} className="border-b border-[var(--border-hairline)] last:border-b-0">
                  <td className="px-4 py-3">
                    <Link
                      href={`/assets/${item.asset.id}`}
                      className="font-mono text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      {item.asset.assetTag}
                    </Link>
                    <div className="text-[12px] text-[var(--text-muted)]">{item.asset.name}</div>
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px]">{item.maintenanceType}</td>
                  <td className="px-4 py-3">
                    <div>{item.summary}</div>
                    {item.resultNotes ? (
                      <div className="mt-1 text-[12px] text-[var(--text-muted)]">
                        Hasil: {item.resultNotes}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">
                    {item.technician.fullName}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px]">{item.status}</td>
                  {canUpdate ? (
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-3">
                        {item.status === "SCHEDULED" ? (
                          <button
                            type="button"
                            onClick={() => handleQuickStatus(item, "IN_PROGRESS")}
                            className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                          >
                            Mulai
                          </button>
                        ) : null}
                        {item.status === "IN_PROGRESS" ? (
                          <button
                            type="button"
                            onClick={() => {
                              setCompletingItem(item);
                              setResultNotes("");
                            }}
                            className="text-[12px] font-medium text-[var(--sem-positive)] hover:underline"
                          >
                            Selesaikan
                          </button>
                        ) : null}
                        {item.status === "SCHEDULED" || item.status === "IN_PROGRESS" ? (
                          <button
                            type="button"
                            onClick={() => handleQuickStatus(item, "CANCELLED")}
                            className="text-[12px] text-[var(--text-muted)] hover:text-[var(--sem-negative)]"
                          >
                            Batalkan
                          </button>
                        ) : null}
                      </div>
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

export default function MaintenancePage() {
  return (
    <AppShell
      title="Pemeliharaan aset"
      description="Penjadwalan, pelaksanaan, dan penutupan pemeliharaan preventif/korektif aset laboratorium yang tersinkronisasi dengan histori aset."
      requiredPermission="m2.maintenance.read"
    >
      {(auth) => <MaintenanceContent auth={auth} />}
    </AppShell>
  );
}
