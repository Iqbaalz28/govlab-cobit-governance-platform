"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface ChangeDetailData {
  id: string;
  changeNo: string;
  changeType: string;
  title: string;
  reason: string;
  scopeDescription: string;
  impactAnalysis: string;
  implementationPlan: string | null;
  testPlan: string | null;
  rollbackPlan: string | null;
  riskLevel: string;
  status: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  version: number;
  orgUnit: { id: string; code: string; name: string };
  proposer: { id: string; fullName: string; email: string };
  owner: { id: string; fullName: string; email: string } | null;
  relatedRisk: { id: string; riskCode: string; title: string; currentLevel: string } | null;
  relatedIncident: { id: string; incidentNo: string; title: string } | null;
  impactedAssets: Array<{
    id: string;
    impactNotes: string | null;
    asset: { id: string; assetTag: string; name: string; status: string } | null;
    service: { id: string; code: string; name: string; status: string } | null;
  }>;
  approvals: Array<{
    id: string;
    decision: string;
    comment: string;
    changeVersion: number;
    decidedAt: string;
    approver: { fullName: string; email: string };
  }>;
  implementations: Array<{
    id: string;
    outcome: string;
    startedAt: string;
    finishedAt: string | null;
    preChangeTestNotes: string | null;
    testResultNotes: string;
    postChangeVerifyNotes: string | null;
    rollbackExecuted: boolean;
    rollbackNotes: string | null;
    pirSuccessful: boolean | null;
    pirIncidentsCaused: boolean | null;
    pirFollowUpRequired: boolean | null;
    pirNotes: string | null;
    implementer: { fullName: string };
    verifiedBy: { fullName: string } | null;
    pirReviewer: { fullName: string } | null;
    testEvidence: { id: string; evidenceCode: string; title: string } | null;
    rollbackEvidence: { id: string; evidenceCode: string; title: string } | null;
  }>;
  history: Array<{
    id: string;
    fromStatus: string | null;
    toStatus: string;
    comment: string | null;
    changedAt: string;
    actor: { fullName: string };
  }>;
  assetEvents: Array<{
    id: string;
    eventType: string;
    notes: string;
    eventAt: string;
    asset: { id: string; assetTag: string; name: string };
    actor: { fullName: string };
  }>;
}

interface UserOption {
  id: string;
  fullName: string;
  email: string;
}

function ChangeDetailWorkspace({
  auth,
  changeId,
}: {
  auth: AuthMeData;
  changeId: string;
}) {
  const canSubmit = auth.permissions.includes("m5.change.submit");
  const canApprove = auth.permissions.includes("m5.change.approve");
  const canSchedule = auth.permissions.includes("m5.change.schedule");
  const canImplement = auth.permissions.includes("m5.change.implement");
  const canVerify = auth.permissions.includes("m5.change.verify");
  const isPureSuperAdmin =
    auth.roleCodes.includes("SUPER_ADMIN") &&
    !auth.roleCodes.includes("GOVERNANCE_MANAGER") &&
    !auth.roleCodes.includes("LAB_HEAD");

  const [change, setChange] = useState<ChangeDetailData | null>(null);
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [approvalComment, setApprovalComment] = useState("");
  const [scheduledStart, setScheduledStart] = useState("");
  const [scheduledEnd, setScheduledEnd] = useState("");
  const [scheduleOwnerId, setScheduleOwnerId] = useState("");
  const [preTestNotes, setPreTestNotes] = useState("");
  const [implOutcome, setImplOutcome] = useState<"IMPLEMENTED" | "FAILED" | "ROLLED_BACK">(
    "IMPLEMENTED",
  );
  const [testResultNotes, setTestResultNotes] = useState("");
  const [rollbackNotes, setRollbackNotes] = useState("");
  const [configSummary, setConfigSummary] = useState("");
  const [verifyNotes, setVerifyNotes] = useState("");
  const [pirNotes, setPirNotes] = useState("");
  const [pirSuccessful, setPirSuccessful] = useState(true);
  const [pirIncidentsCaused, setPirIncidentsCaused] = useState(false);
  const [pirFollowUpRequired, setPirFollowUpRequired] = useState(false);
  const [evidencePurpose, setEvidencePurpose] = useState<"TEST_RESULT" | "ROLLBACK" | "PROPOSAL">(
    "TEST_RESULT",
  );
  const [evidenceTitle, setEvidenceTitle] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/changes/${changeId}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: ChangeDetailData;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        setError(json.error?.message ?? "Gagal memuat detail permintaan perubahan.");
        setChange(null);
      } else {
        setChange(json.data);
      }
    } catch {
      setError("Kesalahan jaringan saat memuat detail perubahan.");
    } finally {
      setLoading(false);
    }
  }, [changeId]);

  useEffect(() => {
    void load();
    fetch("/api/v1/users?pageSize=100", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => {
        const list = (j.data ?? []) as UserOption[];
        setUsers(list);
        if (list.length > 0 && !scheduleOwnerId) setScheduleOwnerId(list[0]!.id);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  async function postJson(path: string, body: unknown, okMsg: string) {
    setError(null);
    setMessage(null);
    const res = await fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Operasi gagal.");
      return;
    }
    setMessage(okMsg);
    await load();
  }

  async function handleUploadEvidence(e: React.FormEvent) {
    e.preventDefault();
    if (!change || !evidenceFile) return;
    setError(null);
    setMessage(null);
    const fd = new FormData();
    fd.append("file", evidenceFile);
    fd.append("title", evidenceTitle || evidenceFile.name);
    fd.append("evidencePurpose", evidencePurpose);
    const res = await fetch(`/api/v1/changes/${change.id}/evidence`, {
      method: "POST",
      credentials: "same-origin",
      body: fd,
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal mengunggah bukti.");
      return;
    }
    setMessage("Bukti perubahan privat berhasil diunggah dan ditautkan.");
    setEvidenceFile(null);
    setEvidenceTitle("");
    await load();
  }

  if (loading) {
    return <p className="text-[13px] text-[var(--text-muted)]">Memuat detail permintaan perubahan...</p>;
  }
  if (!change) {
    return (
      <div className="space-y-2">
        <p className="text-[13px] text-[var(--sem-danger)]">{error ?? "Perubahan tidak ditemukan."}</p>
        <Link href="/changes" className="text-[13px] text-[var(--accent-primary)] hover:underline">
          Kembali ke daftar perubahan
        </Link>
      </div>
    );
  }

  const isProposerSelf = auth.userId === change.proposer.id;
  const latestImpl = change.implementations[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/changes" className="text-[13px] text-[var(--accent-primary)] hover:underline">
          &larr; Kembali ke Manajemen Perubahan TI
        </Link>
        <span className="font-mono text-[12px] text-[var(--text-muted)]">
          {change.changeNo} · v{change.version} · {change.orgUnit.code}
        </span>
      </div>

      {error ? (
        <div className="rounded-[8px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-4 py-3 text-[13px] text-[var(--sem-danger)]">
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="rounded-[8px] border border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 px-4 py-3 text-[13px] text-[var(--sem-success)]">
          {message}
        </div>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[12px] text-[var(--text-muted)]">
              {change.changeType} CHANGE · Risiko {change.riskLevel} · Pemohon: {change.proposer.fullName}
            </p>
            <h2 className="mt-1 text-[18px] font-medium">{change.title}</h2>
          </div>
          <span className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1 font-mono text-[12px]">
            {change.status}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-[8px] bg-[var(--bg-page)] p-3 text-[13px]">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Alasan &amp; Ruang Lingkup</p>
            <p className="mt-1">{change.reason}</p>
            <p className="mt-2 text-[var(--text-secondary)]">Lingkup: {change.scopeDescription}</p>
          </div>
          <div className="rounded-[8px] bg-[var(--bg-page)] p-3 text-[13px]">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Analisis Dampak &amp; Relasi</p>
            <p className="mt-1">{change.impactAnalysis}</p>
            <div className="mt-2 space-y-1 text-[12px]">
              {change.relatedRisk ? (
                <p>
                  Risiko M4:{" "}
                  <Link href={`/risks/${change.relatedRisk.id}`} className="text-[var(--accent-primary)] hover:underline">
                    {change.relatedRisk.riskCode} ({change.relatedRisk.currentLevel}) — {change.relatedRisk.title}
                  </Link>
                </p>
              ) : null}
              {change.relatedIncident ? (
                <p>
                  Insiden M3:{" "}
                  <Link href={`/incidents/${change.relatedIncident.id}`} className="text-[var(--accent-primary)] hover:underline">
                    {change.relatedIncident.incidentNo} — {change.relatedIncident.title}
                  </Link>
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-[13px]">
          <div className="rounded-[8px] border border-[var(--border-hairline)] p-3">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Implementation Plan</p>
            <p className="mt-1">{change.implementationPlan ?? "Belum diisi"}</p>
          </div>
          <div className="rounded-[8px] border border-[var(--border-hairline)] p-3">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Test Plan (BR-RULE-15)</p>
            <p className="mt-1">{change.testPlan ?? "Belum diisi"}</p>
          </div>
          <div className="rounded-[8px] border border-[var(--border-hairline)] p-3">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Rollback Plan (BR-RULE-15)</p>
            <p className="mt-1">{change.rollbackPlan ?? "Belum diisi"}</p>
          </div>
        </div>

        <div>
          <p className="text-[12px] font-medium text-[var(--text-muted)]">Aset &amp; Layanan Terdampak</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {change.impactedAssets.map((imp) => (
              <span
                key={imp.id}
                className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2.5 py-1 text-[12px]"
              >
                {imp.asset ? `Aset: ${imp.asset.assetTag} (${imp.asset.name})` : ""}
                {imp.service ? `Layanan: ${imp.service.code} (${imp.service.name})` : ""}
              </span>
            ))}
          </div>
        </div>

        {canSubmit && (change.status === "DRAFT" || change.status === "REVISION_REQUIRED") ? (
          <div className="pt-2 border-t border-[var(--border-hairline)]">
            <button
              type="button"
              onClick={() =>
                void postJson(
                  `/api/v1/changes/${change.id}/submit`,
                  { version: change.version },
                  "Permintaan perubahan diajukan ke antrean persetujuan.",
                )
              }
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
            >
              Ajukan persetujuan (Submit)
            </button>
          </div>
        ) : null}
      </section>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <h3 className="text-[15px] font-medium">Persetujuan &amp; Segregation of Duties (SOD-01 &amp; SOD-04)</h3>

        {isProposerSelf ? (
          <p className="rounded-[8px] border border-[var(--sem-warning)]/40 bg-[var(--sem-warning)]/10 px-3 py-2 text-[12px] text-[var(--sem-warning)]">
            <strong>SOD-01 Aktif:</strong> Anda ({change.proposer.fullName}) adalah pemohon perubahan ini sehingga dilarang menyetujui atau menolak pengajuan Anda sendiri.
          </p>
        ) : null}
        {isPureSuperAdmin ? (
          <p className="rounded-[8px] border border-[var(--sem-warning)]/40 bg-[var(--sem-warning)]/10 px-3 py-2 text-[12px] text-[var(--sem-warning)]">
            <strong>SOD-04 Aktif:</strong> Peran teknis Super Admin tidak berwenang memberikan persetujuan perubahan tata kelola.
          </p>
        ) : null}

        {canApprove && (change.status === "SUBMITTED" || change.status === "UNDER_REVIEW") ? (
          <div className="space-y-3 rounded-[8px] bg-[var(--bg-page)] p-3">
            {change.status === "SUBMITTED" ? (
              <button
                type="button"
                onClick={() =>
                  void postJson(
                    `/api/v1/changes/${change.id}/review`,
                    { version: change.version },
                    "Status diubah ke UNDER_REVIEW.",
                  )
                }
                className="h-8 rounded-[6px] border border-[var(--border-hairline)] px-3 text-[12px]"
              >
                Mulai tinjauan (UNDER_REVIEW)
              </button>
            ) : null}

            <textarea
              rows={2}
              value={approvalComment}
              onChange={(e) => setApprovalComment(e.target.value)}
              placeholder="Catatan keputusan persetujuan (minimal 10 karakter)..."
              className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  void postJson(
                    `/api/v1/changes/${change.id}/approve`,
                    { decision: "APPROVED", comment: approvalComment, version: change.version },
                    "Perubahan disetujui (APPROVED).",
                  )
                }
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-[var(--accent-on-primary)]"
              >
                Setujui (APPROVED)
              </button>
              <button
                type="button"
                onClick={() =>
                  void postJson(
                    `/api/v1/changes/${change.id}/approve`,
                    {
                      decision: "REVISION_REQUIRED",
                      comment: approvalComment,
                      version: change.version,
                    },
                    "Permintaan revisi dikirim ke pemohon.",
                  )
                }
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-3 text-[13px]"
              >
                Minta revisi
              </button>
              <button
                type="button"
                onClick={() =>
                  void postJson(
                    `/api/v1/changes/${change.id}/approve`,
                    { decision: "REJECTED", comment: approvalComment, version: change.version },
                    "Perubahan ditolak (REJECTED).",
                  )
                }
                className="h-9 rounded-[8px] border border-[var(--sem-danger)]/40 px-3 text-[13px] text-[var(--sem-danger)]"
              >
                Tolak (REJECTED)
              </button>
            </div>
          </div>
        ) : null}

        <div className="space-y-2">
          <p className="text-[12px] font-medium text-[var(--text-muted)]">Histori Persetujuan (Append-Only)</p>
          {change.approvals.length === 0 ? (
            <p className="text-[12px] text-[var(--text-muted)]">Belum ada keputusan persetujuan.</p>
          ) : (
            change.approvals.map((ap) => (
              <div key={ap.id} className="rounded-[8px] border border-[var(--border-hairline)] p-3 text-[12px]">
                <div className="flex justify-between">
                  <span className="font-mono font-medium">
                    {ap.decision} · v{ap.changeVersion} · {ap.approver.fullName}
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {new Date(ap.decidedAt).toLocaleString("id-ID")}
                  </span>
                </div>
                <p className="mt-1 text-[var(--text-secondary)]">{ap.comment}</p>
              </div>
            ))
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
          <h3 className="text-[15px] font-medium">Penjadwalan &amp; Pelaksanaan Implementasi</h3>

          {canSchedule && (change.status === "APPROVED" || change.status === "SCHEDULED") ? (
            <div className="space-y-2 rounded-[8px] bg-[var(--bg-page)] p-3">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">Tetapkan Jadwal Perubahan (BR-RULE-17)</p>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                <input
                  type="datetime-local"
                  value={scheduledStart}
                  onChange={(e) => setScheduledStart(e.target.value)}
                  aria-label="Scheduled Start"
                  className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[12px]"
                />
                <input
                  type="datetime-local"
                  value={scheduledEnd}
                  onChange={(e) => setScheduledEnd(e.target.value)}
                  aria-label="Scheduled End"
                  className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[12px]"
                />
              </div>
              <div className="flex gap-2">
                <select
                  value={scheduleOwnerId}
                  onChange={(e) => setScheduleOwnerId(e.target.value)}
                  className="h-9 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[12px]"
                >
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      PIC: {u.fullName}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    void postJson(
                      `/api/v1/changes/${change.id}/schedule`,
                      {
                        scheduledStart: scheduledStart ? new Date(scheduledStart).toISOString() : "",
                        scheduledEnd: scheduledEnd ? new Date(scheduledEnd).toISOString() : "",
                        ownerId: scheduleOwnerId || null,
                        version: change.version,
                      },
                      "Jadwal perubahan berhasil ditetapkan.",
                    )
                  }
                  className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-[var(--accent-on-primary)]"
                >
                  Jadwalkan
                </button>
              </div>
            </div>
          ) : null}

          {canImplement && change.status === "SCHEDULED" ? (
            <div className="space-y-2 rounded-[8px] bg-[var(--bg-page)] p-3">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">Mulai Pelaksanaan</p>
              <textarea
                rows={2}
                value={preTestNotes}
                onChange={(e) => setPreTestNotes(e.target.value)}
                placeholder="Catatan uji pra-implementasi / backup..."
                className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[12px]"
              />
              <button
                type="button"
                onClick={() =>
                  void postJson(
                    `/api/v1/changes/${change.id}/implement`,
                    { phase: "START", preChangeTestNotes: preTestNotes || null, version: change.version },
                    "Implementasi perubahan dimulai (IMPLEMENTING).",
                  )
                }
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-[var(--accent-on-primary)]"
              >
                Mulai implementasi
              </button>
            </div>
          ) : null}

          {canImplement && (change.status === "IMPLEMENTING" || change.status === "FAILED") ? (
            <div className="space-y-2 rounded-[8px] bg-[var(--bg-page)] p-3">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">Catat Hasil Implementasi / Rollback Manual</p>
              <select
                value={implOutcome}
                onChange={(e) =>
                  setImplOutcome(e.target.value as "IMPLEMENTED" | "FAILED" | "ROLLED_BACK")
                }
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[12px]"
              >
                <option value="IMPLEMENTED">IMPLEMENTED (Uji lulus + catat asset_events)</option>
                <option value="FAILED">FAILED (Implementasi gagal)</option>
                <option value="ROLLED_BACK">ROLLED_BACK (Rollback manual dijalankan + catat asset_events)</option>
              </select>
              <textarea
                rows={2}
                value={testResultNotes}
                onChange={(e) => setTestResultNotes(e.target.value)}
                placeholder="Hasil uji & validasi teknis (min 10 karakter)..."
                className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[12px]"
              />
              <input
                value={configSummary}
                onChange={(e) => setConfigSummary(e.target.value)}
                placeholder="Ringkasan perubahan konfigurasi aset (untuk CONFIGURATION_CHANGE)"
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[12px]"
              />
              {implOutcome === "ROLLED_BACK" ? (
                <textarea
                  rows={2}
                  value={rollbackNotes}
                  onChange={(e) => setRollbackNotes(e.target.value)}
                  placeholder="Dokumentasi langkah rollback manual yang dieksekusi (wajib min 10 karakter)..."
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[12px]"
                />
              ) : null}
              <button
                type="button"
                onClick={() =>
                  void postJson(
                    `/api/v1/changes/${change.id}/implement`,
                    {
                      phase: "RESULT",
                      outcome: implOutcome,
                      testResultNotes,
                      rollbackNotes: rollbackNotes || null,
                      configurationSummary: configSummary || null,
                      version: change.version,
                    },
                    `Hasil implementasi (${implOutcome}) tercatat.`,
                  )
                }
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-[var(--accent-on-primary)]"
              >
                Simpan hasil implementasi
              </button>
            </div>
          ) : null}

          <form onSubmit={handleUploadEvidence} className="space-y-2 border-t border-[var(--border-hairline)] pt-3">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Unggah Bukti Perubahan Privat</p>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <select
                value={evidencePurpose}
                onChange={(e) =>
                  setEvidencePurpose(e.target.value as "TEST_RESULT" | "ROLLBACK" | "PROPOSAL")
                }
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[12px]"
              >
                <option value="TEST_RESULT">Bukti Hasil Uji</option>
                <option value="ROLLBACK">Bukti Rollback</option>
                <option value="PROPOSAL">Dokumen Proposal</option>
              </select>
              <input
                value={evidenceTitle}
                onChange={(e) => setEvidenceTitle(e.target.value)}
                placeholder="Judul bukti..."
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[12px]"
              />
            </div>
            <div className="flex items-center gap-2">
              <input
                type="file"
                required
                onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
                className="text-[12px]"
              />
              <button
                type="submit"
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[12px] font-medium"
              >
                Unggah bukti
              </button>
            </div>
          </form>
        </section>

        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
          <h3 className="text-[15px] font-medium">Verifikasi, Post-Implementation Review &amp; Penutupan</h3>

          {latestImpl ? (
            <div className="rounded-[8px] bg-[var(--bg-page)] p-3 text-[12px] space-y-1">
              <p className="font-mono font-medium">
                Outcome: {latestImpl.outcome} · Pelaksana: {latestImpl.implementer.fullName}
              </p>
              <p>Hasil uji: {latestImpl.testResultNotes || "—"}</p>
              {latestImpl.rollbackExecuted ? <p>Rollback: {latestImpl.rollbackNotes}</p> : null}
              <p>
                Verifikasi:{" "}
                {latestImpl.verifiedBy
                  ? `${latestImpl.verifiedBy.fullName} (${latestImpl.postChangeVerifyNotes})`
                  : "Belum diverifikasi"}
              </p>
              <p>
                PIR:{" "}
                {latestImpl.pirReviewer
                  ? `${latestImpl.pirReviewer.fullName} — Sukses: ${latestImpl.pirSuccessful ? "Ya" : "Tidak"} (${latestImpl.pirNotes})`
                  : "Belum dicatat"}
              </p>
            </div>
          ) : (
            <p className="text-[12px] text-[var(--text-muted)]">Belum ada catatan implementasi.</p>
          )}

          {canVerify &&
          (change.status === "IMPLEMENTED" ||
            change.status === "ROLLED_BACK" ||
            change.status === "FAILED") ? (
            <div className="space-y-3">
              <div className="space-y-2 rounded-[8px] border border-[var(--border-hairline)] p-3">
                <p className="text-[12px] font-medium text-[var(--text-muted)]">1. Verifikasi Pasca-Implementasi</p>
                <textarea
                  rows={2}
                  value={verifyNotes}
                  onChange={(e) => setVerifyNotes(e.target.value)}
                  placeholder="Catatan hasil verifikasi pasca-perubahan..."
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-2 text-[12px]"
                />
                <button
                  type="button"
                  onClick={() =>
                    void postJson(
                      `/api/v1/changes/${change.id}/verify`,
                      { verificationNotes: verifyNotes },
                      "Verifikasi implementasi berhasil dicatat.",
                    )
                  }
                  className="h-8 rounded-[6px] border border-[var(--border-hairline)] px-3 text-[12px] font-medium"
                >
                  Verifikasi hasil implementasi
                </button>
              </div>

              <div className="space-y-2 rounded-[8px] border border-[var(--border-hairline)] p-3">
                <p className="text-[12px] font-medium text-[var(--text-muted)]">2. Post-Implementation Review (PIR)</p>
                <div className="flex flex-wrap gap-3 text-[12px]">
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={pirSuccessful}
                      onChange={(e) => setPirSuccessful(e.target.checked)}
                    />
                    <span>Tujuan tercapai</span>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={pirIncidentsCaused}
                      onChange={(e) => setPirIncidentsCaused(e.target.checked)}
                    />
                    <span>Menimbulkan insiden baru</span>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={pirFollowUpRequired}
                      onChange={(e) => setPirFollowUpRequired(e.target.checked)}
                    />
                    <span>Perlu tindak lanjut</span>
                  </label>
                </div>
                <textarea
                  rows={2}
                  value={pirNotes}
                  onChange={(e) => setPirNotes(e.target.value)}
                  placeholder="Evaluasi pasca-implementasi (layanan, jadwal, tindak lanjut)..."
                  className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-2 text-[12px]"
                />
                <button
                  type="button"
                  onClick={() =>
                    void postJson(
                      `/api/v1/changes/${change.id}/pir`,
                      {
                        pirSuccessful,
                        pirIncidentsCaused,
                        pirFollowUpRequired,
                        pirNotes,
                      },
                      "Post-Implementation Review berhasil dicatat.",
                    )
                  }
                  className="h-8 rounded-[6px] border border-[var(--border-hairline)] px-3 text-[12px] font-medium"
                >
                  Simpan PIR
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  void postJson(
                    `/api/v1/changes/${change.id}/close`,
                    { version: change.version },
                    "Perubahan resmi ditutup (CLOSED).",
                  )
                }
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
              >
                Tutup perubahan (CLOSED)
              </button>
            </div>
          ) : null}
        </section>
      </div>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
        <h3 className="text-[15px] font-medium">Riwayat Konfigurasi Aset (CONFIGURATION_CHANGE) &amp; Timeline Status</h3>
        {change.assetEvents.length > 0 ? (
          <div className="space-y-2">
            {change.assetEvents.map((ev) => (
              <div key={ev.id} className="rounded-[8px] border border-[var(--border-hairline)] p-3 text-[12px]">
                <div className="flex justify-between">
                  <span className="font-mono font-medium">
                    {ev.eventType} · {ev.asset.assetTag} ({ev.asset.name})
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {new Date(ev.eventAt).toLocaleString("id-ID")}
                  </span>
                </div>
                <p className="mt-1 text-[var(--text-secondary)]">{ev.notes}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-[12px] text-[var(--text-muted)]">
            Event CONFIGURATION_CHANGE akan otomatis dicatat setelah implementasi atau rollback selesai.
          </p>
        )}

        <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-3">
          {change.history.map((h) => (
            <p key={h.id} className="text-[12px] text-[var(--text-secondary)]">
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {new Date(h.changedAt).toLocaleString("id-ID")}
              </span>{" "}
              · <span className="font-mono">{h.fromStatus ?? "START"} &rarr; {h.toStatus}</span> ·{" "}
              {h.actor.fullName}
              {h.comment ? ` — ${h.comment}` : ""}
            </p>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function ChangeDetailPage() {
  const params = useParams<{ id: string }>();
  const changeId = typeof params.id === "string" ? params.id : "";
  return (
    <AppShell
      title="Detail Perubahan TI"
      description="Siklus lengkap analisis dampak, persetujuan ber-SoD, pelaksanaan, rollback, PIR, dan riwayat konfigurasi aset."
      requiredPermission="m5.change.read"
    >
      {(auth) => <ChangeDetailWorkspace auth={auth} changeId={changeId} />}
    </AppShell>
  );
}
