"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell } from "@/components/layouts/AppShell";

interface ConfigEventItem {
  id: string;
  eventType: string;
  notes: string;
  eventAt: string;
  asset: {
    id: string;
    assetTag: string;
    name: string;
    orgUnit: { code: string; name: string };
  };
  actor: { fullName: string };
  relatedChange: {
    id: string;
    changeNo: string;
    title: string;
    changeType: string;
    riskLevel: string;
    status: string;
  } | null;
}

function ConfigurationHistoryWorkspace() {
  const [items, setItems] = useState<ConfigEventItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/configuration-history", {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: ConfigEventItem[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat riwayat konfigurasi.");
      } else {
        setItems(json.data ?? []);
      }
    } catch {
      setError("Gagal terhubung ke server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--text-secondary)]">
        Riwayat konfigurasi ringan berbasis perubahan terkendali (<span className="font-mono">asset_events</span> bertipe <span className="font-mono">CONFIGURATION_CHANGE</span>, append-only) yang terhubung ke Change Request M5 — bukan CMDB penuh atau discovery otomatis.
      </div>

      {error ? (
        <p className="rounded-[8px] border border-[var(--sem-danger)]/30 bg-[var(--sem-danger)]/10 px-4 py-2 text-[13px] text-[var(--sem-danger)]">
          {error}
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3 font-medium">Waktu</th>
              <th className="px-4 py-3 font-medium">Aset &amp; Unit</th>
              <th className="px-4 py-3 font-medium">Change Request Terkait</th>
              <th className="px-4 py-3 font-medium">Catatan Konfigurasi</th>
              <th className="px-4 py-3 font-medium">Pelaksana</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                  Memuat riwayat konfigurasi aset...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                  Belum ada catatan CONFIGURATION_CHANGE.
                </td>
              </tr>
            ) : (
              items.map((ev) => (
                <tr key={ev.id}>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-muted)]">
                    {new Date(ev.eventAt).toLocaleString("id-ID")}
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      href={`/assets/${ev.asset.id}`}
                      className="font-mono text-[12px] text-[var(--accent-primary)] hover:underline"
                    >
                      {ev.asset.assetTag}
                    </Link>
                    <p className="text-[12px] text-[var(--text-secondary)]">
                      {ev.asset.name} · {ev.asset.orgUnit.code}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    {ev.relatedChange ? (
                      <>
                        <Link
                          href={`/changes/${ev.relatedChange.id}`}
                          className="font-mono text-[12px] text-[var(--accent-primary)] hover:underline"
                        >
                          {ev.relatedChange.changeNo}
                        </Link>
                        <p className="text-[12px] text-[var(--text-muted)]">
                          {ev.relatedChange.changeType} · {ev.relatedChange.status}
                        </p>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-4 py-3 text-[12px] text-[var(--text-primary)]">{ev.notes}</td>
                  <td className="px-4 py-3 text-[12px] text-[var(--text-secondary)]">{ev.actor.fullName}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function ConfigurationHistoryPage() {
  return (
    <AppShell
      title="Riwayat Konfigurasi Aset (M5)"
      description="Jejak perubahan konfigurasi append-only pada aset laboratorium yang tertaut ke permintaan perubahan M5."
      requiredPermission="m5.configuration.read"
    >
      {() => <ConfigurationHistoryWorkspace />}
    </AppShell>
  );
}
