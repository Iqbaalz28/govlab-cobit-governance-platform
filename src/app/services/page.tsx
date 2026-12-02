"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface ServiceItem {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly description: string;
  readonly availabilityTarget: string | null;
  readonly status: "DRAFT" | "ACTIVE" | "INACTIVE" | "RETIRED";
  readonly version?: number;
  readonly orgUnit: { readonly id: string; readonly code: string; readonly name: string };
  readonly owner?: { readonly id: string; readonly fullName: string };
  readonly defaultCalendar: { readonly name: string; readonly timezone: string };
  readonly slaDefinitions: ReadonlyArray<{
    readonly id: string;
    readonly slaCode: string;
    readonly priority: string;
    readonly responseTargetMinutes: number;
    readonly resolutionTargetMinutes: number;
  }>;
}

interface CalendarOption {
  readonly id: string;
  readonly name: string;
  readonly timezone: string;
}

interface UnitOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

function ServicesContent({ auth }: { readonly auth: AuthMeData }) {
  const canCreate = auth.permissions.includes("m2.services.create");
  const canManage = auth.permissions.includes("m2.services.manage");

  const [services, setServices] = useState<ServiceItem[]>([]);
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("Layanan Praktikum");
  const [description, setDescription] = useState("");
  const [orgUnitId, setOrgUnitId] = useState(auth.defaultUnitId ?? "");
  const [defaultCalendarId, setDefaultCalendarId] = useState("");
  const [availabilityTarget, setAvailabilityTarget] = useState("Senin–Jumat 08:00–17:00 WIB");
  const [submitting, setSubmitting] = useState(false);

  const loadServices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        pageSize: "50",
        ...(search.trim() ? { search: search.trim() } : {}),
      });
      const res = await fetch(`/api/v1/services?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: ServiceItem[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat katalog layanan.");
        return;
      }
      setServices(json.data ?? []);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  useEffect(() => {
    if (!canCreate) return;
    Promise.all([
      fetch("/api/v1/service-calendars", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/org-units", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
    ])
      .then(([calJson, unitJson]) => {
        const cals = (calJson as { data?: CalendarOption[] }).data ?? [];
        const unitList = (unitJson as { data?: UnitOption[] }).data ?? [];
        setCalendars(cals);
        setUnits(unitList);
        if (cals[0] && !defaultCalendarId) setDefaultCalendarId(cals[0].id);
        if (unitList[0] && !orgUnitId) setOrgUnitId(unitList[0].id);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canCreate]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/v1/services", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgUnitId,
          code,
          name,
          category,
          description,
          ownerId: auth.userId,
          defaultCalendarId,
          availabilityTarget: availabilityTarget.trim() || null,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal membuat layanan.");
        return;
      }
      setSuccess(
        `Layanan ${code.toUpperCase()} dibuat dengan status DRAFT. Tambahkan minimal 1 definisi SLA sebelum aktivasi.`,
      );
      setCode("");
      setName("");
      setDescription("");
      await loadServices();
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTransition(
    service: ServiceItem,
    toStatus: "ACTIVE" | "INACTIVE" | "RETIRED",
  ) {
    setError(null);
    setSuccess(null);
    const res = await fetch(`/api/v1/services/${service.id}/status`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toStatus, version: service.version ?? 1 }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal mengubah status layanan.");
      return;
    }
    setSuccess(`Status layanan ${service.code} diubah menjadi ${toStatus}.`);
    await loadServices();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari kode atau nama layanan"
          className="h-9 w-[280px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
        />
        {auth.permissions.includes("m2.calendars.read") ? (
          <Link
            href="/service-calendars"
            className="inline-flex h-9 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-raised)]"
          >
            Kelola kalender dan definisi SLA
          </Link>
        ) : null}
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

      {canCreate ? (
        <form
          onSubmit={handleCreate}
          className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
        >
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Tambah layanan katalog TI
          </h2>
          <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
            Layanan baru dimulai dalam status DRAFT. Aktivasi ke ACTIVE mensyaratkan minimal 1 definisi SLA aktif tertaut kalender operasional (BR-RULE-08).
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Kode layanan</label>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="SVC-LAB-NET"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Nama layanan</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Dukungan Jaringan Lab"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Kategori</label>
              <input
                required
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              />
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Unit</label>
              <select
                required
                value={orgUnitId}
                onChange={(e) => setOrgUnitId(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} — {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Kalender default</label>
              <select
                required
                value={defaultCalendarId}
                onChange={(e) => setDefaultCalendarId(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              >
                {calendars.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.timezone})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Target ketersediaan</label>
              <input
                value={availabilityTarget}
                onChange={(e) => setAvailabilityTarget(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              />
            </div>
          </div>
          <div className="mt-4">
            <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Deskripsi layanan</label>
            <textarea
              required
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Cakupan layanan, prasyarat akses, dan batas dukungan operasional"
              className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
            />
          </div>
          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={submitting || calendars.length === 0}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
            >
              {submitting ? "Menyimpan..." : "Buat layanan"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
              <th className="px-4 py-3">Kode</th>
              <th className="px-4 py-3">Nama dan kategori</th>
              <th className="px-4 py-3">Kalender</th>
              <th className="px-4 py-3">Definisi SLA aktif</th>
              <th className="px-4 py-3">Status</th>
              {canManage ? <th className="px-4 py-3 text-right">Aksi</th> : null}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Memuat katalog layanan...
                </td>
              </tr>
            ) : services.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Belum ada layanan terdaftar pada katalog ini.
                </td>
              </tr>
            ) : (
              services.map((svc) => (
                <tr key={svc.id} className="border-b border-[var(--border-hairline)] last:border-b-0">
                  <td className="px-4 py-3 font-mono text-[12px] font-medium">{svc.code}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{svc.name}</div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {svc.category} · {svc.orgUnit.code}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[12px] text-[var(--text-secondary)]">
                    {svc.defaultCalendar.name}
                    <div className="font-mono text-[11px] text-[var(--text-muted)]">
                      {svc.defaultCalendar.timezone}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {svc.slaDefinitions.length === 0 ? (
                      <span className="text-[12px] text-[var(--sem-warning)]">Belum ada SLA</span>
                    ) : (
                      <div className="space-y-1 font-mono text-[11px] tabular-nums">
                        {svc.slaDefinitions.map((sla) => (
                          <div key={sla.id}>
                            {sla.priority}: {sla.responseTargetMinutes}m / {sla.resolutionTargetMinutes}m
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px]">{svc.status}</td>
                  {canManage ? (
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-3">
                        {svc.status === "DRAFT" || svc.status === "INACTIVE" ? (
                          <button
                            type="button"
                            onClick={() => handleTransition(svc, "ACTIVE")}
                            className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                          >
                            Aktifkan
                          </button>
                        ) : null}
                        {svc.status === "ACTIVE" ? (
                          <button
                            type="button"
                            onClick={() => handleTransition(svc, "INACTIVE")}
                            className="text-[12px] text-[var(--text-secondary)] hover:underline"
                          >
                            Nonaktifkan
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

export default function ServicesPage() {
  return (
    <AppShell
      title="Katalog layanan TI"
      description="Definisi layanan operasional laboratorium, kepemilikan layanan, dan keterkaitan dengan kalender serta target SLA. Pengajuan tiket insiden/permintaan berada pada modul M3 (Sprint 3)."
      requiredPermission="m2.services.read"
    >
      {(auth) => <ServicesContent auth={auth} />}
    </AppShell>
  );
}
