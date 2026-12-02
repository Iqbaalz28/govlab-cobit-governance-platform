"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface AssetDetail {
  readonly id: string;
  readonly assetTag: string;
  readonly serialNo: string | null;
  readonly name: string;
  readonly manufacturer: string | null;
  readonly model: string | null;
  readonly locationDetail: string | null;
  readonly condition: string;
  readonly notes: string | null;
  readonly status: "DRAFT" | "ACTIVE" | "IN_REPAIR" | "RETIRED";
  readonly version: number;
  readonly dataClassification: string;
  readonly category: { readonly id: string; readonly code: string; readonly name: string };
  readonly orgUnit: { readonly id: string; readonly code: string; readonly name: string };
  readonly owner: { readonly id: string; readonly fullName: string; readonly email: string };
  readonly events: ReadonlyArray<{
    readonly id: string;
    readonly eventType: string;
    readonly oldStatus: string | null;
    readonly newStatus: string | null;
    readonly notes: string;
    readonly eventAt: string;
    readonly actor: { readonly fullName: string };
  }>;
  readonly maintenanceRecords: ReadonlyArray<{
    readonly id: string;
    readonly maintenanceType: string;
    readonly status: string;
    readonly summary: string;
    readonly resultStatus: string;
    readonly createdAt: string;
    readonly technician: { readonly fullName: string };
  }>;
}

const NEXT_TRANSITIONS: Record<AssetDetail["status"], ReadonlyArray<AssetDetail["status"]>> = {
  DRAFT: ["ACTIVE", "RETIRED"],
  ACTIVE: ["IN_REPAIR", "RETIRED"],
  IN_REPAIR: ["ACTIVE", "RETIRED"],
  RETIRED: [],
};

function AssetDetailContent({
  auth,
  assetId,
}: {
  readonly auth: AuthMeData;
  readonly assetId: string;
}) {
  const canUpdate = auth.permissions.includes("m2.assets.update");
  const canManage = auth.permissions.includes("m2.assets.manage");

  const [asset, setAsset] = useState<AssetDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Edit form
  const [editName, setEditName] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editCondition, setEditCondition] = useState("GOOD");
  const [editNotes, setEditNotes] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Lifecycle transition
  const [targetStatus, setTargetStatus] = useState<AssetDetail["status"] | "">("");
  const [transitionReason, setTransitionReason] = useState("");
  const [confirmRetire, setConfirmRetire] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/assets/${assetId}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: AssetDetail;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        setError(json.error?.message ?? "Gagal memuat detail aset.");
        return;
      }
      setAsset(json.data);
      setEditName(json.data.name);
      setEditLocation(json.data.locationDetail ?? "");
      setEditCondition(json.data.condition);
      setEditNotes(json.data.notes ?? "");
      const options = NEXT_TRANSITIONS[json.data.status].filter(
        (st) => st !== "RETIRED" || canManage,
      );
      setTargetStatus(options[0] ?? "");
    } catch {
      setError("Tidak dapat terhubung ke server.");
    } finally {
      setLoading(false);
    }
  }, [assetId, canManage]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!asset) return;
    setSavingEdit(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/assets/${asset.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName,
          locationDetail: editLocation.trim() || null,
          condition: editCondition,
          notes: editNotes.trim() || null,
          version: asset.version,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memperbarui data aset.");
        return;
      }
      setSuccess("Informasi aset berhasil diperbarui.");
      await loadDetail();
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleTransition(e: React.FormEvent) {
    e.preventDefault();
    if (!asset || !targetStatus) return;
    if (targetStatus === "RETIRED" && !confirmRetire) {
      setError("Centang konfirmasi penghentian aset sebelum mengubah ke RETIRED.");
      return;
    }
    setSavingStatus(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch(`/api/v1/assets/${asset.id}/status`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toStatus: targetStatus,
          reason: transitionReason,
          version: asset.version,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal mengubah status siklus hidup aset.");
        return;
      }
      setSuccess(`Status aset berhasil diubah menjadi ${targetStatus}.`);
      setTransitionReason("");
      setConfirmRetire(false);
      await loadDetail();
    } finally {
      setSavingStatus(false);
    }
  }

  if (loading) {
    return <p className="text-[13px] text-[var(--text-muted)]">Memuat detail aset...</p>;
  }

  if (!asset) {
    return (
      <div className="space-y-3">
        <p className="text-[13px] text-[var(--sem-negative)]">
          {error ?? "Aset tidak ditemukan."}
        </p>
        <Link href="/assets" className="text-[13px] text-[var(--accent-primary)] hover:underline">
          Kembali ke daftar aset
        </Link>
      </div>
    );
  }

  const allowedNext = NEXT_TRANSITIONS[asset.status].filter(
    (st) => st !== "RETIRED" || canManage,
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href="/assets"
          className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
          <span>Kembali ke daftar aset</span>
        </Link>
        <span className="font-mono text-[12px] text-[var(--text-muted)] tabular-nums">
          Versi {asset.version} · {asset.dataClassification}
        </span>
      </div>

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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 lg:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[12px] text-[var(--text-muted)]">{asset.assetTag}</p>
              <h2 className="mt-1 text-[20px] font-medium text-[var(--text-primary)]">
                {asset.name}
              </h2>
            </div>
            <span className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1 font-mono text-[12px] font-medium text-[var(--text-primary)]">
              {asset.status}
            </span>
          </div>

          <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-[var(--border-hairline)] pt-5 text-[13px]">
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Kategori</dt>
              <dd className="mt-1 text-[var(--text-primary)]">{asset.category.name}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Unit laboratorium</dt>
              <dd className="mt-1 text-[var(--text-primary)]">
                {asset.orgUnit.code} — {asset.orgUnit.name}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Nomor seri</dt>
              <dd className="mt-1 font-mono text-[var(--text-primary)]">{asset.serialNo ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Kondisi fisik</dt>
              <dd className="mt-1 font-mono text-[var(--text-primary)]">{asset.condition}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Penanggung jawab</dt>
              <dd className="mt-1 text-[var(--text-primary)]">{asset.owner.fullName}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Lokasi detail</dt>
              <dd className="mt-1 text-[var(--text-primary)]">{asset.locationDetail ?? "—"}</dd>
            </div>
          </dl>

          {canUpdate && asset.status !== "RETIRED" ? (
            <form
              onSubmit={handleSaveEdit}
              className="mt-6 space-y-4 border-t border-[var(--border-hairline)] pt-5"
            >
              <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
                Perbarui informasi aset
              </h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Nama</label>
                  <input
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Lokasi</label>
                  <input
                    value={editLocation}
                    onChange={(e) => setEditLocation(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Kondisi</label>
                  <select
                    value={editCondition}
                    onChange={(e) => setEditCondition(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                  >
                    <option value="GOOD">GOOD</option>
                    <option value="FAIR">FAIR</option>
                    <option value="DEGRADED">DEGRADED</option>
                    <option value="FAULTY">FAULTY</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Catatan</label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
                >
                  {savingEdit ? "Menyimpan..." : "Simpan pembaruan"}
                </button>
              </div>
            </form>
          ) : null}
        </section>

        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
            Transisi siklus hidup
          </h3>
          <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
            Perubahan status divalidasi oleh mesin status server dan dicatat ke histori aset serta audit trail.
          </p>

          {allowedNext.length === 0 ? (
            <p className="mt-4 text-[13px] text-[var(--text-muted)]">
              {asset.status === "RETIRED"
                ? "Aset telah berstatus RETIRED (terminal) dan bersifat read-only."
                : "Peran Anda tidak memiliki izin mengubah status aset ini."}
            </p>
          ) : canUpdate ? (
            <form onSubmit={handleTransition} className="mt-4 space-y-4">
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                  Status tujuan
                </label>
                <select
                  value={targetStatus}
                  onChange={(e) => {
                    setTargetStatus(e.target.value as AssetDetail["status"]);
                    setConfirmRetire(false);
                  }}
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                >
                  {allowedNext.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
                  Alasan transisi (min. 5 karakter)
                </label>
                <textarea
                  required
                  rows={3}
                  value={transitionReason}
                  onChange={(e) => setTransitionReason(e.target.value)}
                  placeholder="Jelaskan alasan operasional perubahan status"
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
                />
              </div>
              {targetStatus === "RETIRED" ? (
                <label className="flex items-start gap-2 text-[12px] text-[var(--sem-negative)]">
                  <input
                    type="checkbox"
                    checked={confirmRetire}
                    onChange={(e) => setConfirmRetire(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Saya memahami status RETIRED bersifat permanen (terminal) dan tidak dapat dibatalkan.
                  </span>
                </label>
              ) : null}
              <button
                type="submit"
                disabled={savingStatus}
                className="h-9 w-full rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
              >
                {savingStatus ? "Memproses..." : "Terapkan status"}
              </button>
            </form>
          ) : (
            <p className="mt-4 text-[13px] text-[var(--text-muted)]">
              Mode baca saja untuk peran Anda.
            </p>
          )}
        </section>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
            Riwayat domain aset (asset_events)
          </h3>
          {asset.events.length === 0 ? (
            <p className="mt-3 text-[13px] text-[var(--text-muted)]">Belum ada catatan peristiwa.</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {asset.events.map((ev) => (
                <li
                  key={ev.id}
                  className="border-b border-[var(--border-hairline)] pb-3 last:border-b-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[12px] font-medium text-[var(--text-primary)]">
                      {ev.eventType}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {new Date(ev.eventAt).toLocaleString("id-ID")}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{ev.notes}</p>
                  <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                    Aktor: {ev.actor.fullName}
                    {ev.oldStatus || ev.newStatus
                      ? ` · ${ev.oldStatus ?? "—"} -> ${ev.newStatus ?? "—"}`
                      : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="flex items-center justify-between">
            <h3 className="text-[14px] font-medium text-[var(--text-primary)]">
              Riwayat pemeliharaan aset
            </h3>
            <Link
              href="/maintenance"
              className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
            >
              Kelola pemeliharaan
            </Link>
          </div>
          {asset.maintenanceRecords.length === 0 ? (
            <p className="mt-3 text-[13px] text-[var(--text-muted)]">
              Belum ada aktivitas pemeliharaan tercatat untuk aset ini.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {asset.maintenanceRecords.map((m) => (
                <li
                  key={m.id}
                  className="border-b border-[var(--border-hairline)] pb-3 last:border-b-0"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[12px] font-medium text-[var(--text-primary)]">
                      {m.maintenanceType} · {m.status}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {new Date(m.createdAt).toLocaleDateString("id-ID")}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{m.summary}</p>
                  <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                    Teknisi: {m.technician.fullName} · Hasil: {m.resultStatus}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

export default function AssetDetailPage() {
  const params = useParams<{ id: string }>();
  const assetId = params?.id ?? "";
  return (
    <AppShell
      title="Detail aset laboratorium"
      description="Informasi menyeluruh, pengelolaan siklus hidup, dan jejak domain operasional aset TI."
      requiredPermission="m2.assets.read"
    >
      {(auth) => <AssetDetailContent auth={auth} assetId={assetId} />}
    </AppShell>
  );
}
