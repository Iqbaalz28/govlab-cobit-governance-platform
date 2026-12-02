"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus, Search } from "lucide-react";
import type { AuthMeData } from "@/components/layouts/AppShell";

interface TicketListItem {
  readonly id: string;
  readonly ticketNo: string;
  readonly title: string;
  readonly category: string;
  readonly priority: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
  readonly status: string;
  readonly slaResolutionDue: string;
  readonly openedAt: string;
  readonly service: { readonly code: string; readonly name: string };
  readonly asset: { readonly assetTag: string; readonly name: string } | null;
  readonly requester: { readonly fullName: string };
  readonly assignedTo: { readonly fullName: string } | null;
}

interface ServiceOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly status: string;
}

interface AssetOption {
  readonly id: string;
  readonly assetTag: string;
  readonly name: string;
  readonly status: string;
}

const PRIO_DOT: Record<TicketListItem["priority"], string> = {
  LOW: "bg-[var(--text-muted)]",
  MEDIUM: "bg-[var(--accent-primary)]",
  HIGH: "bg-[var(--sem-warning)]",
  CRITICAL: "bg-[var(--sem-negative)]",
};

function previewPriority(impact: string, urgency: string): string {
  if (impact === "CRITICAL" || urgency === "CRITICAL") return "CRITICAL";
  if (impact === "HIGH" && urgency === "HIGH") return "CRITICAL";
  if (
    (impact === "HIGH" && urgency === "MEDIUM") ||
    (impact === "MEDIUM" && urgency === "HIGH")
  )
    return "HIGH";
  if (
    (impact === "MEDIUM" && urgency === "MEDIUM") ||
    (impact === "HIGH" && urgency === "LOW") ||
    (impact === "LOW" && urgency === "HIGH")
  )
    return "MEDIUM";
  return "LOW";
}

export function TicketListView({
  auth,
  kind,
}: {
  readonly auth: AuthMeData;
  readonly kind: "INCIDENT" | "SERVICE_REQUEST";
}) {
  const apiBase =
    kind === "INCIDENT" ? "/api/v1/incidents" : "/api/v1/service-requests";
  const detailBase = kind === "INCIDENT" ? "/incidents" : "/requests";
  const canCreate = auth.permissions.includes("m3.ticket.create");
  const isTech = auth.roleCodes.includes("TECHNICIAN");

  const [items, setItems] = useState<TicketListItem[]>([]);
  const [services, setServices] = useState<ServiceOption[]>([]);
  const [assets, setAssets] = useState<AssetOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  // Create form
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serviceId, setServiceId] = useState("");
  const [assetId, setAssetId] = useState("");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState(
    kind === "INCIDENT" ? "Gangguan Perangkat" : "Instalasi Perangkat Lunak",
  );
  const [impact, setImpact] = useState<"LOW" | "MEDIUM" | "HIGH">("MEDIUM");
  const [urgency, setUrgency] = useState<"LOW" | "MEDIUM" | "HIGH">("MEDIUM");
  const [description, setDescription] = useState("");

  const loadTickets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: "20",
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
        ...(priorityFilter ? { priority: priorityFilter } : {}),
        ...(mineOnly ? { mine: "true" } : {}),
      });
      const res = await fetch(`${apiBase}?${qs.toString()}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: TicketListItem[];
        meta?: { pagination?: { total: number; totalPages: number } };
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat daftar tiket.");
        return;
      }
      setItems(json.data ?? []);
      setTotal(json.meta?.pagination?.total ?? 0);
      setTotalPages(json.meta?.pagination?.totalPages ?? 1);
    } finally {
      setLoading(false);
    }
  }, [apiBase, page, search, statusFilter, priorityFilter, mineOnly]);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    if (!canCreate) return;
    Promise.all([
      fetch("/api/v1/services?status=ACTIVE&pageSize=100", {
        credentials: "same-origin",
      }).then((r) => (r.ok ? r.json() : { data: [] })),
      fetch("/api/v1/assets?status=ACTIVE&pageSize=100", {
        credentials: "same-origin",
      }).then((r) => (r.ok ? r.json() : { data: [] })),
    ])
      .then(([svcJson, assetJson]) => {
        const activeSvcs = ((svcJson as { data?: ServiceOption[] }).data ?? []).filter(
          (s) => s.status === "ACTIVE",
        );
        const activeAssets = ((assetJson as { data?: AssetOption[] }).data ?? []).filter(
          (a) => a.status !== "RETIRED",
        );
        setServices(activeSvcs);
        setAssets(activeAssets);
        if (activeSvcs[0] && !serviceId) setServiceId(activeSvcs[0].id);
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
      const res = await fetch(apiBase, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          serviceId,
          assetId: assetId || null,
          title,
          category,
          impact,
          urgency,
          description,
        }),
      });
      const json = (await res.json()) as {
        data?: { ticketNo: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal mengirim tiket.");
        return;
      }
      setSuccess(`Tiket ${json.data?.ticketNo ?? ""} berhasil dibuat.`);
      setTitle("");
      setDescription("");
      setAssetId("");
      setShowForm(false);
      await loadTickets();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-[var(--text-muted)]"
              strokeWidth={1.5}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
              placeholder="Cari nomor atau judul tiket"
              className="h-9 w-[240px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] pr-3 pl-9 text-[13px]"
            />
          </div>

          <select
            aria-label="Filter status tiket"
            value={statusFilter}
            onChange={(e) => {
              setPage(1);
              setStatusFilter(e.target.value);
            }}
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
          >
            <option value="">Semua status</option>
            <option value="NEW">New</option>
            <option value="TRIAGED">Triaged</option>
            <option value="ASSIGNED">Assigned</option>
            <option value="IN_PROGRESS">In progress</option>
            <option value="PENDING">Pending</option>
            <option value="RESOLVED">Resolved</option>
            <option value="CLOSED">Closed</option>
            <option value="REOPENED">Reopened</option>
          </select>

          <select
            aria-label="Filter prioritas tiket"
            value={priorityFilter}
            onChange={(e) => {
              setPage(1);
              setPriorityFilter(e.target.value);
            }}
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
          >
            <option value="">Semua prioritas</option>
            <option value="CRITICAL">Critical</option>
            <option value="HIGH">High</option>
            <option value="MEDIUM">Medium</option>
            <option value="LOW">Low</option>
          </select>

          {isTech ? (
            <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={mineOnly}
                onChange={(e) => {
                  setPage(1);
                  setMineOnly(e.target.checked);
                }}
              />
              <span>Tugas saya</span>
            </label>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          <span className="font-mono text-[12px] text-[var(--text-muted)] tabular-nums">
            Total: {total}
          </span>
          {canCreate ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] hover:bg-[var(--accent-primary-hover)]"
            >
              <Plus aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
              <span>
                {showForm
                  ? "Tutup formulir"
                  : kind === "INCIDENT"
                    ? "Laporkan insiden"
                    : "Ajukan permintaan"}
              </span>
            </button>
          ) : null}
        </div>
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

      {showForm && canCreate ? (
        <form
          onSubmit={handleCreate}
          className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[15px] font-medium">
              {kind === "INCIDENT"
                ? "Formulir pelaporan insiden baru"
                : "Formulir pengajuan permintaan layanan baru"}
            </h2>
            <span className="font-mono text-[12px] text-[var(--text-secondary)]">
              Prioritas terhitung (BR-RULE-09): {previewPriority(impact, urgency)}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Judul</label>
              <input
                required
                minLength={5}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  kind === "INCIDENT"
                    ? "Contoh: PC Lab 01 nomor 12 gagal boot ke sistem operasi"
                    : "Contoh: Permintaan instalasi Python 3.12 dan VS Code untuk kelas praktikum"
                }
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
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Layanan aktif (M2)</label>
              <select
                required
                value={serviceId}
                onChange={(e) => setServiceId(e.target.value)}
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
              <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Aset terkait (opsional)</label>
              <select
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              >
                <option value="">Tidak ditautkan ke aset spesifik</option>
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetTag} — {a.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Impact</label>
                <select
                  value={impact}
                  onChange={(e) => setImpact(e.target.value as "LOW" | "MEDIUM" | "HIGH")}
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">Urgency</label>
                <select
                  value={urgency}
                  onChange={(e) => setUrgency(e.target.value as "LOW" | "MEDIUM" | "HIGH")}
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 font-mono text-[13px]"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                </select>
              </div>
            </div>
          </div>

          <div className="mt-4">
            <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
              Deskripsi lengkap (min. 10 karakter)
            </label>
            <textarea
              required
              minLength={10}
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Jelaskan gejala gangguan atau spesifikasi permintaan layanan secara rinci"
              className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
            />
          </div>

          <div className="mt-4 flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-4 text-[13px]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting || services.length === 0}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
            >
              {submitting ? "Mengirim..." : "Kirim tiket"}
            </button>
          </div>
        </form>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] font-medium text-[var(--text-muted)]">
              <th className="px-4 py-3">Nomor</th>
              <th className="px-4 py-3">Judul dan layanan</th>
              <th className="px-4 py-3">Prioritas</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Teknisi</th>
              <th className="px-4 py-3">Target resolusi</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Memuat daftar tiket...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[var(--text-muted)]">
                  Belum ada tiket pada cakupan filter ini.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="border-b border-[var(--border-hairline)] last:border-b-0 hover:bg-[var(--bg-raised)]">
                  <td className="px-4 py-3 font-mono text-[12px] font-medium">{item.ticketNo}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium">{item.title}</div>
                    <div className="text-[12px] text-[var(--text-muted)]">
                      {item.service.code} · {item.requester.fullName}
                      {item.asset ? ` · Aset ${item.asset.assetTag}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2 font-mono text-[12px]">
                      <span className={`h-1.5 w-1.5 rounded-full ${PRIO_DOT[item.priority]}`} />
                      {item.priority}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px]">{item.status}</td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">
                    {item.assignedTo?.fullName ?? "Belum ditugaskan"}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-secondary)] tabular-nums">
                    {new Date(item.slaResolutionDue).toLocaleString("id-ID")}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`${detailBase}/${item.id}`}
                      className="text-[13px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Buka detail
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 ? (
        <div className="flex items-center justify-between text-[13px] text-[var(--text-secondary)]">
          <span className="font-mono text-[12px] tabular-nums">
            Halaman {page} dari {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 disabled:opacity-40"
            >
              Sebelumnya
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 disabled:opacity-40"
            >
              Berikutnya
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
