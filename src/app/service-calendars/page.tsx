"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface CalendarItem {
  readonly id: string;
  readonly name: string;
  readonly timezone: string;
  readonly workingHoursJson: ReadonlyArray<{
    readonly dayOfWeek: number;
    readonly startTime: string;
    readonly endTime: string;
  }>;
  readonly holidaysJson: ReadonlyArray<{ readonly date: string; readonly name: string }>;
  readonly isActive: boolean;
  readonly version: number;
  readonly _count: { readonly services: number; readonly slaDefinitions: number };
}

interface SlaItem {
  readonly id: string;
  readonly slaCode: string;
  readonly name: string;
  readonly priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  readonly responseTargetMinutes: number;
  readonly resolutionTargetMinutes: number;
  readonly isActive: boolean;
  readonly version: number;
  readonly service: { readonly id: string; readonly code: string; readonly name: string };
  readonly calendar: { readonly id: string; readonly name: string; readonly timezone: string };
}

interface ServiceOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

const DAY_LABELS = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

function ServiceCalendarsContent({ auth }: { readonly auth: AuthMeData }) {
  const canManageCalendars = auth.permissions.includes("m2.calendars.manage");
  const canManageSla = auth.permissions.includes("m2.sla_definitions.manage");

  const [calendars, setCalendars] = useState<CalendarItem[]>([]);
  const [slas, setSlas] = useState<SlaItem[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Calendar form
  const [calName, setCalName] = useState("");
  const [calTimezone, setCalTimezone] = useState("Asia/Jakarta");
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("17:00");
  const [holidayDate, setHolidayDate] = useState("");
  const [holidayName, setHolidayName] = useState("");

  // SLA form
  const [slaServiceId, setSlaServiceId] = useState("");
  const [slaCalendarId, setSlaCalendarId] = useState("");
  const [slaCode, setSlaCode] = useState("");
  const [slaName, setSlaName] = useState("");
  const [priority, setPriority] = useState<"LOW" | "MEDIUM" | "HIGH" | "CRITICAL">("HIGH");
  const [responseMinutes, setResponseMinutes] = useState("30");
  const [resolutionMinutes, setResolutionMinutes] = useState("240");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [calRes, slaRes, svcRes] = await Promise.all([
        fetch("/api/v1/service-calendars?includeInactive=true", { credentials: "same-origin" }),
        fetch("/api/v1/sla-definitions?includeInactive=true", { credentials: "same-origin" }),
        fetch("/api/v1/services?pageSize=100", { credentials: "same-origin" }),
      ]);
      const calJson = (await calRes.json()) as { data?: CalendarItem[] };
      const slaJson = (await slaRes.json()) as { data?: SlaItem[] };
      const svcJson = (await svcRes.json()) as { data?: ServiceOption[] };

      const calList = calJson.data ?? [];
      const svcList = svcJson.data ?? [];
      setCalendars(calList);
      setSlas(slaJson.data ?? []);
      setServices(svcList);
      if (calList[0] && !slaCalendarId) setSlaCalendarId(calList[0].id);
      if (svcList[0] && !slaServiceId) setSlaServiceId(svcList[0].id);
    } catch {
      setError("Gagal memuat data kalender dan SLA.");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreateCalendar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const holidays =
      holidayDate && holidayName.trim()
        ? [{ date: holidayDate, name: holidayName.trim() }]
        : [];
    const workingHours = [1, 2, 3, 4, 5].map((dayOfWeek) => ({
      dayOfWeek,
      startTime,
      endTime,
    }));

    const res = await fetch("/api/v1/service-calendars", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: calName,
        timezone: calTimezone,
        workingHours,
        holidays,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal membuat kalender layanan.");
      return;
    }
    setSuccess(`Kalender "${calName}" berhasil dibuat.`);
    setCalName("");
    setHolidayDate("");
    setHolidayName("");
    await loadAll();
  }

  async function handleCreateSla(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const res = await fetch("/api/v1/sla-definitions", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        serviceId: slaServiceId,
        calendarId: slaCalendarId,
        slaCode,
        name: slaName,
        priority,
        responseTargetMinutes: Number(responseMinutes),
        resolutionTargetMinutes: Number(resolutionMinutes),
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal membuat definisi SLA.");
      return;
    }
    setSuccess(`Definisi SLA ${slaCode.toUpperCase()} berhasil disimpan.`);
    setSlaCode("");
    setSlaName("");
    await loadAll();
  }

  return (
    <div className="space-y-8">
      <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-4 py-3 text-[12px] text-[var(--text-secondary)]">
        Batas ruang lingkup M2: Halaman ini hanya mengelola konfigurasi kalender operasional dan definisi target SLA. Pemantauan pelanggaran SLA, skor kepatuhan, dan kalkulasi KPI berada pada modul M8 (Sprint 8).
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

      <section className="space-y-4">
        <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
          Kalender operasional layanan
        </h2>

        {canManageCalendars ? (
          <form
            onSubmit={handleCreateCalendar}
            className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Nama kalender</label>
                <input
                  required
                  value={calName}
                  onChange={(e) => setCalName(e.target.value)}
                  placeholder="Kalender Lab Praktikum Malam"
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Zona waktu IANA</label>
                <input
                  required
                  value={calTimezone}
                  onChange={(e) => setCalTimezone(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Jam mulai</label>
                  <input
                    required
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Jam selesai</label>
                  <input
                    required
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Tanggal libur opsional (YYYY-MM-DD)</label>
                <input
                  type="date"
                  value={holidayDate}
                  onChange={(e) => setHolidayDate(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Keterangan libur opsional</label>
                <input
                  value={holidayName}
                  onChange={(e) => setHolidayName(e.target.value)}
                  placeholder="Hari Libur Nasional"
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                />
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="submit"
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
              >
                Simpan kalender
              </button>
            </div>
          </form>
        ) : null}

        <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
                <th className="px-4 py-3">Nama kalender</th>
                <th className="px-4 py-3">Zona waktu</th>
                <th className="px-4 py-3">Jam operasional</th>
                <th className="px-4 py-3 text-right">Layanan / SLA</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                    Memuat kalender...
                  </td>
                </tr>
              ) : (
                calendars.map((c) => (
                  <tr key={c.id} className="border-b border-[var(--border-hairline)] last:border-b-0">
                    <td className="px-4 py-3 font-medium">{c.name}</td>
                    <td className="px-4 py-3 font-mono text-[12px]">{c.timezone}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[var(--text-secondary)]">
                      {c.workingHoursJson
                        .map((s) => `${DAY_LABELS[s.dayOfWeek]} ${s.startTime}-${s.endTime}`)
                        .join(", ")}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {c._count.services} / {c._count.slaDefinitions}
                    </td>
                    <td className="px-4 py-3 text-[12px]">{c.isActive ? "Aktif" : "Nonaktif"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-[16px] font-medium text-[var(--text-primary)]">
          Definisi target SLA
        </h2>

        {canManageSla ? (
          <form
            onSubmit={handleCreateSla}
            className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
          >
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Layanan</label>
                <select
                  required
                  value={slaServiceId}
                  onChange={(e) => setSlaServiceId(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                >
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Kalender SLA</label>
                <select
                  required
                  value={slaCalendarId}
                  onChange={(e) => setSlaCalendarId(e.target.value)}
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                >
                  {calendars.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Prioritas</label>
                <select
                  value={priority}
                  onChange={(e) =>
                    setPriority(e.target.value as "LOW" | "MEDIUM" | "HIGH" | "CRITICAL")
                  }
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                >
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="LOW">LOW</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Kode SLA</label>
                <input
                  required
                  value={slaCode}
                  onChange={(e) => setSlaCode(e.target.value)}
                  placeholder="SLA-NET-HIGH"
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Nama SLA</label>
                <input
                  required
                  value={slaName}
                  onChange={(e) => setSlaName(e.target.value)}
                  placeholder="Target Respons Prioritas Tinggi"
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Respons (menit)</label>
                  <input
                    required
                    type="number"
                    min={1}
                    value={responseMinutes}
                    onChange={(e) => setResponseMinutes(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Resolusi (menit)</label>
                  <input
                    required
                    type="number"
                    min={1}
                    value={resolutionMinutes}
                    onChange={(e) => setResolutionMinutes(e.target.value)}
                    className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                  />
                </div>
              </div>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                type="submit"
                disabled={services.length === 0 || calendars.length === 0}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
              >
                Simpan definisi SLA
              </button>
            </div>
          </form>
        ) : null}

        <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
                <th className="px-4 py-3">Kode SLA</th>
                <th className="px-4 py-3">Layanan</th>
                <th className="px-4 py-3">Prioritas</th>
                <th className="px-4 py-3 text-right">Target respons</th>
                <th className="px-4 py-3 text-right">Target resolusi</th>
                <th className="px-4 py-3">Kalender</th>
              </tr>
            </thead>
            <tbody>
              {slas.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[var(--text-muted)]">
                    Belum ada definisi SLA terdaftar.
                  </td>
                </tr>
              ) : (
                slas.map((sla) => (
                  <tr key={sla.id} className="border-b border-[var(--border-hairline)] last:border-b-0">
                    <td className="px-4 py-3 font-mono text-[12px] font-medium">{sla.slaCode}</td>
                    <td className="px-4 py-3">
                      <span className="font-mono text-[12px]">{sla.service.code}</span> · {sla.service.name}
                    </td>
                    <td className="px-4 py-3 font-mono text-[12px]">{sla.priority}</td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {sla.responseTargetMinutes} mnt
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {sla.resolutionTargetMinutes} mnt
                    </td>
                    <td className="px-4 py-3 text-[12px] text-[var(--text-secondary)]">
                      {sla.calendar.name}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export default function ServiceCalendarsPage() {
  return (
    <AppShell
      title="Kalender operasional dan definisi SLA"
      description="Konfigurasi jam operasional, zona waktu, hari libur, serta target respons/resolusi SLA dasar untuk katalog layanan TI."
      requiredPermission="m2.calendars.read"
    >
      {(auth) => <ServiceCalendarsContent auth={auth} />}
    </AppShell>
  );
}
