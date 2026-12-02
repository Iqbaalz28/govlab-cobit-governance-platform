"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Paperclip } from "lucide-react";
import type { AuthMeData } from "@/components/layouts/AppShell";

interface TicketDetail {
  readonly id: string;
  readonly ticketNo: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly impact: string;
  readonly urgency: string;
  readonly priority: string;
  readonly status: string;
  readonly version: number;
  readonly slaResponseMinutesSnapshot: number;
  readonly slaResolutionMinutesSnapshot: number;
  readonly slaResponseDue: string;
  readonly slaResolutionDue: string;
  readonly slaPausedSeconds: number;
  readonly resolutionCategory: string | null;
  readonly resolutionSummary: string | null;
  readonly openedAt: string;
  readonly service: { readonly code: string; readonly name: string };
  readonly asset: { readonly id: string; readonly assetTag: string; readonly name: string } | null;
  readonly requester: { readonly id: string; readonly fullName: string };
  readonly assignedTo: { readonly id: string; readonly fullName: string } | null;
  readonly slaDefinition: {
    readonly slaCode: string;
    readonly name: string;
    readonly calendar: { readonly name: string; readonly timezone: string };
  };
  readonly comments: ReadonlyArray<{
    readonly id: string;
    readonly body: string;
    readonly isInternal: boolean;
    readonly isWorklog: boolean;
    readonly durationMinutes: number | null;
    readonly createdAt: string;
    readonly author: { readonly fullName: string };
  }>;
  readonly statusHistory: ReadonlyArray<{
    readonly id: string;
    readonly fromStatus: string | null;
    readonly toStatus: string;
    readonly reason: string | null;
    readonly changedAt: string;
    readonly actor: { readonly fullName: string };
  }>;
  readonly attachments: ReadonlyArray<{
    readonly id: string;
    readonly evidenceCode: string;
    readonly title: string;
    readonly versions: ReadonlyArray<{
      readonly originalFileName: string;
      readonly sizeBytes: number;
      readonly sha256Checksum: string;
    }>;
  }>;
}

interface UserOption {
  readonly id: string;
  readonly fullName: string;
  readonly roles: ReadonlyArray<{ readonly roleCode: string }>;
}

export function TicketDetailView({
  auth,
  kind,
  ticketId,
}: {
  readonly auth: AuthMeData;
  readonly kind: "INCIDENT" | "SERVICE_REQUEST";
  readonly ticketId: string;
}) {
  const apiBase =
    kind === "INCIDENT" ? "/api/v1/incidents" : "/api/v1/service-requests";
  const backHref = kind === "INCIDENT" ? "/incidents" : "/requests";

  const canAssign = auth.permissions.includes("m3.ticket.assign");
  const canUpdate = auth.permissions.includes("m3.ticket.update");
  const canResolve = auth.permissions.includes("m3.ticket.resolve");
  const canVerify = auth.permissions.includes("m3.ticket.verify");
  const canComment = auth.permissions.includes("m3.ticket.comment");
  const canInternalNote = auth.permissions.includes("m3.ticket.internal_note");
  const canAttach = auth.permissions.includes("f0.evidence.create");

  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [techUsers, setTechUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Assign form
  const [assigneeId, setAssigneeId] = useState("");
  const [assignNotes, setAssignNotes] = useState("");

  // Transition / Resolution form
  const [resolutionCategory, setResolutionCategory] = useState("Perbaikan Perangkat");
  const [resolutionSummary, setResolutionSummary] = useState("");
  const [reopenReason, setReopenReason] = useState("");

  // Comment form
  const [commentBody, setCommentBody] = useState("");
  const [isInternal, setIsInternal] = useState(false);
  const [isWorklog, setIsWorklog] = useState(false);
  const [durationMinutes, setDurationMinutes] = useState("15");

  // Attachment form
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase}/${ticketId}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: TicketDetail;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        setError(json.error?.message ?? "Gagal memuat detail tiket.");
        return;
      }
      setTicket(json.data);
      if (json.data.resolutionCategory) setResolutionCategory(json.data.resolutionCategory);
      if (json.data.resolutionSummary) setResolutionSummary(json.data.resolutionSummary);
    } finally {
      setLoading(false);
    }
  }, [apiBase, ticketId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    if (!canAssign) return;
    fetch("/api/v1/users?status=ACTIVE&pageSize=100", {
      credentials: "same-origin",
    })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((json: { data?: UserOption[] }) => {
        const eligible = (json.data ?? []).filter((u) =>
          u.roles.some(
            (r) => r.roleCode === "TECHNICIAN" || r.roleCode === "LAB_HEAD",
          ),
        );
        setTechUsers(eligible);
        if (eligible[0] && !assigneeId) setAssigneeId(eligible[0].id);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canAssign]);

  async function handleAssign(e: React.FormEvent) {
    e.preventDefault();
    if (!ticket) return;
    setError(null);
    setSuccess(null);
    const res = await fetch(`${apiBase}/${ticket.id}/assign`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assignedToId: assigneeId,
        notes: assignNotes.trim() || null,
        version: ticket.version,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menugaskan tiket.");
      return;
    }
    setSuccess("Teknisi berhasil ditugaskan.");
    setAssignNotes("");
    await loadDetail();
  }

  async function handleTransition(
    toStatus: string,
    extra?: {
      reason?: string;
      resolutionCategory?: string;
      resolutionSummary?: string;
    },
  ) {
    if (!ticket) return;
    setError(null);
    setSuccess(null);
    const res = await fetch(`${apiBase}/${ticket.id}/transition`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        toStatus,
        version: ticket.version,
        ...extra,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal mengubah status tiket.");
      return;
    }
    setSuccess(`Status tiket berubah menjadi ${toStatus}.`);
    setReopenReason("");
    await loadDetail();
  }

  async function handleComment(e: React.FormEvent) {
    e.preventDefault();
    if (!ticket) return;
    setError(null);
    setSuccess(null);
    const res = await fetch(`${apiBase}/${ticket.id}/comments`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: commentBody,
        isInternal: canInternalNote ? isInternal : false,
        isWorklog: canInternalNote ? isWorklog : false,
        durationMinutes: canInternalNote && isWorklog ? Number(durationMinutes) : null,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menambahkan komentar.");
      return;
    }
    setCommentBody("");
    setSuccess("Komentar berhasil ditambahkan.");
    await loadDetail();
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!ticket || !file) return;
    setUploading(true);
    setError(null);
    setSuccess(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("title", `Lampiran ${ticket.ticketNo} — ${file.name}`);
      const res = await fetch(`${apiBase}/${ticket.id}/attachments`, {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal mengunggah lampiran privat.");
        return;
      }
      setFile(null);
      setSuccess("Lampiran bukti berhasil disimpan pada penyimpanan privat.");
      await loadDetail();
    } finally {
      setUploading(false);
    }
  }

  if (loading) {
    return <p className="text-[13px] text-[var(--text-muted)]">Memuat detail tiket...</p>;
  }
  if (!ticket) {
    return (
      <div className="space-y-3">
        <p className="text-[13px] text-[var(--sem-negative)]">{error ?? "Tiket tidak ditemukan."}</p>
        <Link href={backHref} className="text-[13px] text-[var(--accent-primary)] hover:underline">
          Kembali ke daftar
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href={backHref}
          className="inline-flex items-center gap-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
          <span>Kembali ke daftar</span>
        </Link>
        <span className="font-mono text-[12px] text-[var(--text-muted)] tabular-nums">
          {ticket.ticketNo} · Versi {ticket.version}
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
        <section className="space-y-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 lg:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-mono text-[12px] text-[var(--text-muted)]">
                {ticket.ticketNo} · {ticket.category}
              </p>
              <h2 className="mt-1 text-[20px] font-medium">{ticket.title}</h2>
            </div>
            <span className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1 font-mono text-[12px] font-medium">
              {ticket.status}
            </span>
          </div>

          <p className="whitespace-pre-wrap text-[14px] leading-6 text-[var(--text-secondary)]">
            {ticket.description}
          </p>

          <dl className="grid grid-cols-2 gap-4 border-t border-[var(--border-hairline)] pt-4 text-[13px] md:grid-cols-3">
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Prioritas (BR-RULE-09)</dt>
              <dd className="mt-1 font-mono">
                {ticket.priority} ({ticket.impact} × {ticket.urgency})
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Layanan</dt>
              <dd className="mt-1">{ticket.service.code} — {ticket.service.name}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Aset terkait</dt>
              <dd className="mt-1">
                {ticket.asset ? (
                  <Link href={`/assets/${ticket.asset.id}`} className="font-mono text-[var(--accent-primary)] hover:underline">
                    {ticket.asset.assetTag}
                  </Link>
                ) : (
                  "—"
                )}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Target respons SLA</dt>
              <dd className="mt-1 font-mono text-[12px] tabular-nums">
                {new Date(ticket.slaResponseDue).toLocaleString("id-ID")} ({ticket.slaResponseMinutesSnapshot} mnt)
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Target resolusi SLA</dt>
              <dd className="mt-1 font-mono text-[12px] tabular-nums">
                {new Date(ticket.slaResolutionDue).toLocaleString("id-ID")} ({ticket.slaResolutionMinutesSnapshot} mnt)
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-[var(--text-muted)]">Jeda SLA (PENDING)</dt>
              <dd className="mt-1 font-mono text-[12px] tabular-nums">
                {ticket.slaPausedSeconds} detik · {ticket.slaDefinition.calendar.timezone}
              </dd>
            </div>
          </dl>

          {ticket.resolutionSummary ? (
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-4">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">
                Ringkasan penyelesaian ({ticket.resolutionCategory})
              </p>
              <p className="mt-1 text-[13px] text-[var(--text-primary)]">
                {ticket.resolutionSummary}
              </p>
            </div>
          ) : null}
        </section>

        <section className="space-y-5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div>
            <h3 className="text-[14px] font-medium">Aksi alur kerja tiket</h3>
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">
              Teknisi saat ini: {ticket.assignedTo?.fullName ?? "Belum ditugaskan"}
            </p>
          </div>

          {canAssign && ticket.status !== "RESOLVED" && ticket.status !== "CLOSED" ? (
            <form onSubmit={handleAssign} className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
              <label className="block text-[12px] font-medium text-[var(--text-secondary)]">
                Penugasan Dispatcher (m3.ticket.assign)
              </label>
              <select
                required
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              >
                {techUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName}
                  </option>
                ))}
              </select>
              <input
                value={assignNotes}
                onChange={(e) => setAssignNotes(e.target.value)}
                placeholder="Catatan penugasan opsional"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
              />
              <button
                type="submit"
                disabled={!assigneeId}
                className="h-9 w-full rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
              >
                Tugaskan teknisi
              </button>
            </form>
          ) : null}

          <div className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
            {canAssign && ticket.status === "NEW" ? (
              <button
                type="button"
                onClick={() => handleTransition("TRIAGED")}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[13px] font-medium"
              >
                Tandai TRIAGED
              </button>
            ) : null}

            {canUpdate &&
            (ticket.status === "ASSIGNED" ||
              ticket.status === "PENDING" ||
              ticket.status === "REOPENED") ? (
              <button
                type="button"
                onClick={() => handleTransition("IN_PROGRESS")}
                className="h-9 w-full rounded-[8px] bg-[var(--accent-primary)] text-[13px] font-medium text-[var(--accent-on-primary)]"
              >
                {ticket.status === "PENDING" ? "Lanjutkan IN_PROGRESS (Resume SLA)" : "Mulai IN_PROGRESS"}
              </button>
            ) : null}

            {canUpdate && ticket.status === "IN_PROGRESS" ? (
              <button
                type="button"
                onClick={() =>
                  handleTransition("PENDING", {
                    reason: "Menunggu informasi tambahan atau suku cadang.",
                  })
                }
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[13px]"
              >
                Jeda ke PENDING (Pause SLA)
              </button>
            ) : null}

            {canResolve && ticket.status === "IN_PROGRESS" ? (
              <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
                <p className="text-[12px] font-medium text-[var(--text-secondary)]">
                  Penyelesaian (SOD-06: min. 10 karakter)
                </p>
                <input
                  value={resolutionCategory}
                  onChange={(e) => setResolutionCategory(e.target.value)}
                  placeholder="Kategori penyelesaian"
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                />
                <textarea
                  rows={3}
                  value={resolutionSummary}
                  onChange={(e) => setResolutionSummary(e.target.value)}
                  placeholder="Ringkasan penyelesaian minimal 10 karakter"
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
                />
                <button
                  type="button"
                  onClick={() =>
                    handleTransition("RESOLVED", {
                      resolutionCategory,
                      resolutionSummary,
                    })
                  }
                  className="h-9 w-full rounded-[8px] bg-[var(--sem-positive)] text-[13px] font-medium text-white"
                >
                  Tandai RESOLVED
                </button>
              </div>
            ) : null}

            {canVerify && ticket.status === "RESOLVED" ? (
              <button
                type="button"
                onClick={() => handleTransition("CLOSED")}
                className="h-9 w-full rounded-[8px] bg-[var(--accent-primary)] text-[13px] font-medium text-[var(--accent-on-primary)]"
              >
                Verifikasi dan tutup (CLOSED)
              </button>
            ) : null}

            {canVerify && (ticket.status === "RESOLVED" || ticket.status === "CLOSED") ? (
              <div className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
                <input
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="Alasan pembukaan kembali (min. 5 karakter)"
                  className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px]"
                />
                <button
                  type="button"
                  onClick={() => handleTransition("REOPENED", { reason: reopenReason })}
                  className="h-9 w-full rounded-[8px] border border-[var(--sem-warning)]/50 bg-[var(--bg-raised)] text-[13px]"
                >
                  Buka kembali (REOPENED)
                </button>
              </div>
            ) : null}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h3 className="text-[14px] font-medium">Komentar dan catatan penanganan</h3>

          {ticket.comments.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">Belum ada komentar pada tiket ini.</p>
          ) : (
            <ul className="space-y-3">
              {ticket.comments.map((c) => (
                <li
                  key={c.id}
                  className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3"
                >
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-medium text-[var(--text-primary)]">
                      {c.author.fullName}
                      {c.isInternal ? " · Catatan internal" : ""}
                      {c.isWorklog ? ` · Worklog (${c.durationMinutes ?? 0} mnt)` : ""}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {new Date(c.createdAt).toLocaleString("id-ID")}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[13px] text-[var(--text-secondary)]">{c.body}</p>
                </li>
              ))}
            </ul>
          )}

          {canComment ? (
            <form onSubmit={handleComment} className="space-y-3 border-t border-[var(--border-hairline)] pt-4">
              <textarea
                required
                rows={2}
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Tambahkan komentar atau catatan progres"
                className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] p-3 text-[13px]"
              />
              {canInternalNote ? (
                <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--text-secondary)]">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={isInternal}
                      onChange={(e) => setIsInternal(e.target.checked)}
                    />
                    <span>Catatan internal (tersembunyi dari Requester)</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={isWorklog}
                      onChange={(e) => setIsWorklog(e.target.checked)}
                    />
                    <span>Worklog (menit)</span>
                  </label>
                  {isWorklog ? (
                    <input
                      type="number"
                      min={0}
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(e.target.value)}
                      className="h-7 w-20 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 font-mono text-[12px]"
                    />
                  ) : null}
                </div>
              ) : null}
              <button
                type="submit"
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
              >
                Kirim komentar
              </button>
            </form>
          ) : null}
        </section>

        <div className="space-y-6">
          <section className="space-y-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <div className="flex items-center gap-2">
              <Paperclip aria-hidden="true" className="h-4 w-4 text-[var(--text-muted)]" strokeWidth={1.5} />
              <h3 className="text-[14px] font-medium">Lampiran bukti privat (F0 StorageAdapter)</h3>
            </div>

            {ticket.attachments.length === 0 ? (
              <p className="text-[13px] text-[var(--text-muted)]">Belum ada lampiran bukti.</p>
            ) : (
              <ul className="space-y-2">
                {ticket.attachments.map((att) => (
                  <li
                    key={att.id}
                    className="flex items-center justify-between rounded-[8px] border border-[var(--border-hairline)] px-3 py-2 text-[12px]"
                  >
                    <div>
                      <p className="font-medium text-[var(--text-primary)]">{att.title}</p>
                      <p className="font-mono text-[11px] text-[var(--text-muted)]">
                        {att.evidenceCode} · SHA-256: {att.versions[0]?.sha256Checksum.slice(0, 12)}...
                      </p>
                    </div>
                    <a
                      href={`/api/v1/evidence/${att.id}/download`}
                      className="font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      Unduh
                    </a>
                  </li>
                ))}
              </ul>
            )}

            {canAttach ? (
              <form onSubmit={handleUpload} className="flex flex-wrap items-center gap-3 border-t border-[var(--border-hairline)] pt-3">
                <input
                  type="file"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="text-[12px]"
                />
                <button
                  type="submit"
                  disabled={!file || uploading}
                  className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium disabled:opacity-50"
                >
                  {uploading ? "Mengunggah..." : "Unggah lampiran"}
                </button>
              </form>
            ) : null}
          </section>

          <section className="space-y-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <h3 className="text-[14px] font-medium">Riwayat transisi status (append-only)</h3>
            <ul className="space-y-2">
              {ticket.statusHistory.map((h) => (
                <li
                  key={h.id}
                  className="border-b border-[var(--border-hairline)] pb-2 text-[12px] last:border-b-0"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-medium">
                      {h.fromStatus ?? "START"} {"->"} {h.toStatus}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {new Date(h.changedAt).toLocaleString("id-ID")}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[var(--text-secondary)]">
                    {h.actor.fullName} — {h.reason ?? "Perubahan status"}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
