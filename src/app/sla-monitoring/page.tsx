"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import { SLA_STATUS_LABELS, SLA_STATUS_TONES } from "@/components/m8/m8-labels";

interface SlaMonitoringRow {
  readonly ticketId: string;
  readonly ticketNo: string;
  readonly ticketKind: "INCIDENT" | "SERVICE_REQUEST";
  readonly priority: string;
  readonly ticketStatus: string;
  readonly slaStatus: string;
  readonly slaResolutionDue: string;
  readonly responseBusinessMinutes: number | null;
  readonly elapsedBusinessMinutes: number;
  readonly pausedBusinessMinutes: number;
  readonly remainingBusinessMinutes: number;
  readonly responseBreached: boolean;
  readonly resolutionBreached: boolean;
  readonly reopenCount: number;
}

interface SlaMonitoringPayload {
  readonly formulaVersion: string;
  readonly referenceTimestamp: string;
  readonly dataClassification: string;
  readonly totalCount: number;
  readonly summaryByStatus: Readonly<Record<string, number>>;
  readonly items: ReadonlyArray<SlaMonitoringRow>;
}

interface SlaOverrideItem {
  readonly id: string;
  readonly effectiveFrom: string;
  readonly effectiveUntil: string | null;
  readonly reason: string;
  readonly slaDefinition: { readonly id: string; readonly slaCode: string; readonly name: string };
  readonly serviceCalendar: { readonly id: string; readonly name: string; readonly timezone: string };
}

interface SlaDefOption {
  readonly id: string;
  readonly slaCode: string;
  readonly name: string;
}

interface CalendarOption {
  readonly id: string;
  readonly name: string;
  readonly timezone: string;
}

function SlaMonitoringContent({ auth }: { readonly auth: AuthMeData }) {
  const canManage = new Set(auth.permissions).has("m8.sla.manage");

  const [ticketKind, setTicketKind] = useState<"ALL" | "INCIDENT" | "SERVICE_REQUEST">("ALL");
  const [slaStatus, setSlaStatus] = useState<string>("");
  const [dataClass, setDataClass] = useState<"SYNTHETIC_DEMO" | "REAL" | "TEST">("SYNTHETIC_DEMO");
  const [data, setData] = useState<SlaMonitoringPayload | null>(null);
  const [overrides, setOverrides] = useState<SlaOverrideItem[]>([]);
  const [slaDefs, setSlaDefs] = useState<SlaDefOption[]>([]);
  const [calendars, setCalendars] = useState<CalendarOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Override form
  const [slaDefId, setSlaDefId] = useState("");
  const [calId, setCalId] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("2026-12-20");
  const [effectiveUntil, setEffectiveUntil] = useState("2026-12-31");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        ticketKind,
        dataClassification: dataClass,
      });
      if (slaStatus) qs.set("slaStatus", slaStatus);

      const [monRes, ovRes, defRes, calRes] = await Promise.all([
        fetch(`/api/v1/sla-monitoring?${qs.toString()}`, { credentials: "same-origin" }),
        fetch("/api/v1/sla-calendars", { credentials: "same-origin" }),
        fetch("/api/v1/sla-definitions", { credentials: "same-origin" }),
        fetch("/api/v1/service-calendars", { credentials: "same-origin" }),
      ]);

      const monJson = (await monRes.json()) as { data?: SlaMonitoringPayload; error?: { message?: string } };
      if (!monRes.ok || !monJson.data) {
        throw new Error(monJson.error?.message ?? "Gagal memuat pemantauan SLA.");
      }
      setData(monJson.data);

      if (ovRes.ok) {
        const j = (await ovRes.json()) as { data?: SlaOverrideItem[] };
        setOverrides(j.data ?? []);
      }
      if (defRes.ok) {
        const j = (await defRes.json()) as { data?: SlaDefOption[] };
        const list = j.data ?? [];
        setSlaDefs(list);
        if (list.length > 0 && !slaDefId) setSlaDefId(list[0]!.id);
      }
      if (calRes.ok) {
        const j = (await calRes.json()) as { data?: CalendarOption[] };
        const list = j.data ?? [];
        setCalendars(list);
        if (list.length > 0 && !calId) setCalId(list[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan.");
    } finally {
      setLoading(false);
    }
  }, [ticketKind, slaStatus, dataClass, slaDefId, calId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreateOverride(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/v1/sla-calendars", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slaDefinitionId: slaDefId,
          serviceCalendarId: calId,
          effectiveFrom,
          effectiveUntil: effectiveUntil || null,
          reason,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        throw new Error(json.error?.message ?? "Gagal menambahkan override kalender SLA.");
      }
      setReason("");
      setNotice("Override kalender SLA berhasil disimpan.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menyimpan override.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="flex flex-wrap items-center gap-3">
          <select
            value={ticketKind}
            onChange={(e) => setTicketKind(e.target.value as "ALL" | "INCIDENT" | "SERVICE_REQUEST")}
            className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
          >
            <option value="ALL">Semua tiket (INC &amp; SRQ)</option>
            <option value="INCIDENT">Insiden (INC)</option>
            <option value="SERVICE_REQUEST">Permintaan layanan (SRQ)</option>
          </select>
          <select
            value={slaStatus}
            onChange={(e) => setSlaStatus(e.target.value)}
            className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
          >
            <option value="">Semua status SLA</option>
            <option value="ON_TRACK">Sesuai target</option>
            <option value="AT_RISK">Mendekati tenggat</option>
            <option value="BREACHED">Melanggar SLA</option>
            <option value="PAUSED">Dijeda (PENDING)</option>
            <option value="COMPLETED">Tercapai</option>
          </select>
          <select
            value={dataClass}
            onChange={(e) => setDataClass(e.target.value as "SYNTHETIC_DEMO" | "REAL" | "TEST")}
            className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
          >
            <option value="SYNTHETIC_DEMO">SYNTHETIC_DEMO</option>
            <option value="REAL">REAL</option>
            <option value="TEST">TEST</option>
          </select>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
        >
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
          Evaluasi ulang
        </button>
      </div>

      {error ? (
        <div role="alert" className="rounded-[10px] border border-[var(--sem-negative)] bg-[var(--sem-negative-bg)] px-4 py-3 text-[13px] text-[var(--sem-negative)]">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="rounded-[10px] border border-[var(--sem-positive)] bg-[var(--sem-positive-bg)] px-4 py-3 text-[13px] text-[var(--sem-positive)]">
          {notice}
        </div>
      ) : null}

      {data ? (
        <div className="grid gap-3 sm:grid-cols-5">
          {(["ON_TRACK", "AT_RISK", "BREACHED", "PAUSED", "COMPLETED"] as const).map((st) => (
            <div key={st} className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3">
              <p className="text-[12px] text-[var(--text-muted)]">{SLA_STATUS_LABELS[st]}</p>
              <p className="mt-1 font-mono text-[20px] font-medium text-[var(--text-primary)]">
                {data.summaryByStatus[st] ?? 0}
              </p>
            </div>
          ))}
        </div>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
          Daftar Pemantauan SLA Tiket ({data?.totalCount ?? 0})
        </h2>
        {loading ? (
          <p className="mt-3 text-[13px] text-[var(--text-muted)]">Memuat evaluasi SLA...</p>
        ) : !data || data.items.length === 0 ? (
          <p className="mt-3 text-[13px] text-[var(--text-muted)]">
            Tidak ada tiket pada filter dan klasifikasi data saat ini.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Tiket</th>
                  <th className="py-2 pr-3 font-medium">Status Tiket</th>
                  <th className="py-2 pr-3 font-medium">Status SLA</th>
                  <th className="py-2 pr-3 font-medium">Tenggat Resolusi (UTC)</th>
                  <th className="py-2 pr-3 font-medium">Waktu Bisnis</th>
                  <th className="py-2 pr-3 font-medium">Jeda</th>
                  <th className="py-2 font-medium">Sisa / Lewat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {data.items.map((item) => (
                  <tr key={item.ticketId}>
                    <td className="py-2 pr-3 font-mono text-[12px]">
                      {item.ticketNo}
                      <span className="ml-1.5 text-[11px] text-[var(--text-muted)]">{item.priority}</span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[12px]">{item.ticketStatus}</td>
                    <td className="py-2 pr-3">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${SLA_STATUS_TONES[item.slaStatus] ?? ""}`}>
                        {SLA_STATUS_LABELS[item.slaStatus] ?? item.slaStatus}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono text-[12px]">{item.slaResolutionDue.slice(0, 16).replace("T", " ")}</td>
                    <td className="py-2 pr-3 font-mono text-[12px]">{item.elapsedBusinessMinutes} mnt</td>
                    <td className="py-2 pr-3 font-mono text-[12px]">{item.pausedBusinessMinutes} mnt</td>
                    <td className="py-2 font-mono text-[12px]">
                      {item.remainingBusinessMinutes >= 0
                        ? `+${item.remainingBusinessMinutes} mnt`
                        : `${item.remainingBusinessMinutes} mnt (breach)`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
          Override Kalender SLA (`sla_calendars`)
        </h2>
        {canManage && slaDefs.length > 0 && calendars.length > 0 ? (
          <form onSubmit={handleCreateOverride} className="mt-4 grid gap-3 sm:grid-cols-5">
            <select
              value={slaDefId}
              onChange={(e) => setSlaDefId(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              {slaDefs.map((d) => (
                <option key={d.id} value={d.id}>{d.slaCode} — {d.name}</option>
              ))}
            </select>
            <select
              value={calId}
              onChange={(e) => setCalId(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              {calendars.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.timezone})</option>
              ))}
            </select>
            <input
              type="date"
              value={effectiveFrom}
              onChange={(e) => setEffectiveFrom(e.target.value)}
              required
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            />
            <input
              type="date"
              value={effectiveUntil}
              onChange={(e) => setEffectiveUntil(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            />
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Alasan override (min. 5 karakter)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                minLength={5}
                className="h-9 min-w-0 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
              />
              <button
                type="submit"
                disabled={submitting}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
              >
                Simpan
              </button>
            </div>
          </form>
        ) : null}

        {overrides.length === 0 ? (
          <p className="mt-3 text-[13px] text-[var(--text-muted)]">Belum ada override kalender SLA terdaftar.</p>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--border-hairline)] text-[13px]">
            {overrides.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span className="font-mono text-[12px]">{o.slaDefinition.slaCode}</span> &rarr;{" "}
                  <span className="font-medium">{o.serviceCalendar.name}</span> ({o.serviceCalendar.timezone})
                  <p className="text-[12px] text-[var(--text-muted)]">{o.reason}</p>
                </div>
                <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                  {o.effectiveFrom.slice(0, 10)} s.d. {o.effectiveUntil ? o.effectiveUntil.slice(0, 10) : "Seterusnya"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function SlaMonitoringPage() {
  return (
    <AppShell
      title="Pemantauan SLA & kalender (M8)"
      description="Evaluasi deterministik status SLA tiket berdasarkan kalender operasional, jeda PENDING, tenggat respons/resolusi, dan deteksi pelanggaran."
      requiredPermission="m8.sla.read"
    >
      {(auth) => <SlaMonitoringContent auth={auth} />}
    </AppShell>
  );
}
