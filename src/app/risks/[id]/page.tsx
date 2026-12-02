"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface RiskDetailData {
  id: string;
  riskCode: string;
  title: string;
  cause: string;
  riskEvent: string;
  impactDescription: string;
  inherentLikelihood: number;
  inherentImpact: number;
  inherentScore: number;
  inherentLevel: string;
  residualLikelihood: number | null;
  residualImpact: number | null;
  residualScore: number | null;
  residualLevel: string | null;
  currentLevel: string;
  dueDate: string | null;
  status: string;
  isGovernanceGap: boolean;
  version: number;
  orgUnit: { id: string; code: string; name: string };
  category: { id: string; code: string; name: string };
  ratingMethod: {
    id: string;
    name: string;
    version: string;
    likelihoodScaleJson: Array<{ score: number; label: string }>;
    impactScaleJson: Array<{ score: number; label: string }>;
  };
  relatedAsset: { id: string; assetTag: string; name: string; status: string } | null;
  relatedService: { id: string; code: string; name: string; status: string } | null;
  relatedIncident: { id: string; incidentNo: string; title: string; status: string } | null;
  owners: Array<{
    id: string;
    isPrimary: boolean;
    assignedAt: string;
    unassignedAt: string | null;
    user: { id: string; fullName: string; email: string };
  }>;
  assessments: Array<{
    id: string;
    assessmentStage: string;
    methodVersionSnapshot: string;
    likelihood: number;
    impact: number;
    score: number;
    ratingLevel: string;
    rationale: string;
    assessedAt: string;
    assessor: { fullName: string };
  }>;
  treatments: Array<{
    id: string;
    treatmentOption: string;
    actionPlan: string;
    dueDate: string;
    status: string;
    implementationNotes: string | null;
    version: number;
    owner: { id: string; fullName: string; email: string };
    evidence: {
      id: string;
      evidenceCode: string;
      title: string;
    } | null;
  }>;
  evidenceRecords: Array<{
    id: string;
    evidenceCode: string;
    title: string;
    sensitivityLevel: string;
    versions: Array<{ originalFileName: string; sizeBytes: number }>;
  }>;
}

interface UserItem {
  id: string;
  fullName: string;
  email: string;
}

function RiskDetailWorkspace({
  auth,
  riskId,
}: {
  auth: AuthMeData;
  riskId: string;
}) {
  const canUpdate = auth.permissions.includes("m4.risks.update");
  const canAssign = auth.permissions.includes("m4.risks.assign");
  const canAccept = auth.permissions.includes("m4.risks.accept");
  const canAssess = auth.permissions.includes("m4.assessments.create");
  const canManageTreatments = auth.permissions.includes("m4.treatments.manage");
  const canUpdateTreatments = auth.permissions.includes("m4.treatments.update");

  const [risk, setRisk] = useState<RiskDetailData | null>(null);
  const [users, setUsers] = useState<UserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  // Status transition
  const [targetStatus, setTargetStatus] = useState("TREATING");
  const [statusRationale, setStatusRationale] = useState("");

  // Owner assignment
  const [ownerUserId, setOwnerUserId] = useState("");

  // Assessment form
  const [stage, setStage] = useState<"INHERENT" | "RESIDUAL">("RESIDUAL");
  const [likelihood, setLikelihood] = useState(2);
  const [impact, setImpact] = useState(2);
  const [rationale, setRationale] = useState("");

  // Treatment creation form
  const [treatmentOption, setTreatmentOption] = useState("MITIGATE");
  const [actionPlan, setActionPlan] = useState("");
  const [treatmentOwnerId, setTreatmentOwnerId] = useState("");
  const [treatmentDueDate, setTreatmentDueDate] = useState("");

  // Evidence upload
  const [evidenceTitle, setEvidenceTitle] = useState("");
  const [evidenceTreatmentId, setEvidenceTreatmentId] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);

  const loadRisk = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/risks/${riskId}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: RiskDetailData;
        error?: { message?: string };
      };
      if (!res.ok || !json.data) {
        setError(json.error?.message ?? "Gagal memuat detail risiko.");
        setRisk(null);
      } else {
        setRisk(json.data);
      }
    } catch {
      setError("Kesalahan koneksi saat memuat detail risiko.");
    } finally {
      setLoading(false);
    }
  }, [riskId]);

  useEffect(() => {
    void loadRisk();
    fetch("/api/v1/users?pageSize=100", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { data: [] }))
      .then((j) => {
        const list = (j.data ?? []) as UserItem[];
        setUsers(list);
        if (list.length > 0) {
          setOwnerUserId(list[0]!.id);
          setTreatmentOwnerId(list[0]!.id);
        }
      })
      .catch(() => undefined);
  }, [loadRisk]);

  async function handleStatusTransition(e: React.FormEvent) {
    e.preventDefault();
    if (!risk) return;
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/risks/${risk.id}/status`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        targetStatus,
        rationale: statusRationale || null,
        version: risk.version,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal memperbarui status risiko.");
      return;
    }
    setMessage(`Status risiko diperbarui ke ${targetStatus}.`);
    setStatusRationale("");
    await loadRisk();
  }

  async function handleAssignOwner(e: React.FormEvent) {
    e.preventDefault();
    if (!risk || !ownerUserId) return;
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/risks/${risk.id}/owners`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: ownerUserId, isPrimary: true }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menetapkan pemilik risiko.");
      return;
    }
    setMessage("Pemilik risiko berhasil ditetapkan.");
    await loadRisk();
  }

  async function handleAddAssessment(e: React.FormEvent) {
    e.preventDefault();
    if (!risk) return;
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/risks/${risk.id}/assessments`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ratingMethodId: risk.ratingMethod.id,
        assessmentStage: stage,
        likelihood: Number(likelihood),
        impact: Number(impact),
        rationale,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal mencatat penilaian risiko.");
      return;
    }
    setMessage(`Penilaian ${stage} berhasil dicatat (append-only).`);
    setRationale("");
    await loadRisk();
  }

  async function handleCreateTreatment(e: React.FormEvent) {
    e.preventDefault();
    if (!risk) return;
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/risks/${risk.id}/treatments`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        treatmentOption,
        actionPlan,
        ownerId: treatmentOwnerId,
        dueDate: treatmentDueDate,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal menambahkan treatment risiko.");
      return;
    }
    setMessage("Rencana treatment risiko berhasil ditambahkan.");
    setActionPlan("");
    await loadRisk();
  }

  async function handleTreatmentStatus(
    treatment: RiskDetailData["treatments"][number],
    nextStatus: string,
  ) {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/risk-treatments/${treatment.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: nextStatus,
        evidenceId: treatment.evidence?.id ?? null,
        version: treatment.version,
      }),
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal memperbarui status treatment.");
      return;
    }
    setMessage(`Treatment diperbarui ke status ${nextStatus}.`);
    await loadRisk();
  }

  async function handleUploadEvidence(e: React.FormEvent) {
    e.preventDefault();
    if (!risk || !evidenceFile) return;
    setError(null);
    setMessage(null);
    const fd = new FormData();
    fd.append("file", evidenceFile);
    fd.append("title", evidenceTitle || evidenceFile.name);
    if (evidenceTreatmentId) fd.append("treatmentId", evidenceTreatmentId);
    const res = await fetch(`/api/v1/risks/${risk.id}/evidence`, {
      method: "POST",
      credentials: "same-origin",
      body: fd,
    });
    const json = (await res.json()) as { error?: { message?: string } };
    if (!res.ok) {
      setError(json.error?.message ?? "Gagal mengunggah file bukti.");
      return;
    }
    setMessage("Bukti privat berhasil diunggah dengan verifikasi SHA-256.");
    setEvidenceTitle("");
    setEvidenceFile(null);
    await loadRisk();
  }

  if (loading) {
    return <p className="text-[13px] text-[var(--text-muted)]">Memuat detail risiko...</p>;
  }
  if (!risk) {
    return (
      <div className="space-y-3">
        <p className="text-[13px] text-[var(--sem-danger)]">{error ?? "Risiko tidak ditemukan."}</p>
        <Link href="/risks" className="text-[13px] text-[var(--accent-primary)] hover:underline">
          Kembali ke register risiko
        </Link>
      </div>
    );
  }

  const activeOwners = risk.owners.filter((o) => !o.unassignedAt);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/risks" className="text-[13px] text-[var(--accent-primary)] hover:underline">
          &larr; Kembali ke Register Risiko
        </Link>
        <span className="font-mono text-[12px] text-[var(--text-muted)]">
          {risk.riskCode} · v{risk.version} · {risk.orgUnit.code}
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

      {risk.isGovernanceGap ? (
        <div className="rounded-[10px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 p-4 text-[13px] text-[var(--sem-danger)]">
          <strong>Peringatan Celah Tata Kelola (BR-RULE-14):</strong> Risiko aktif ini belum memiliki pemilik risiko aktif atau berlevel HIGH/CRITICAL tanpa rencana treatment.
        </div>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[12px] text-[var(--text-muted)]">
              {risk.category.code} — {risk.category.name}
            </p>
            <h2 className="mt-1 text-[18px] font-medium text-[var(--text-primary)]">{risk.title}</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1 font-mono text-[12px]">
              Status: {risk.status}
            </span>
            <span className="rounded-[6px] border border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 px-2.5 py-1 font-mono text-[12px] text-[var(--accent-primary)]">
              Current: {risk.currentLevel}
            </span>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-[8px] bg-[var(--bg-page)] p-3">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Penyebab (Cause)</p>
            <p className="mt-1 text-[13px]">{risk.cause}</p>
          </div>
          <div className="rounded-[8px] bg-[var(--bg-page)] p-3">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Peristiwa Risiko</p>
            <p className="mt-1 text-[13px]">{risk.riskEvent}</p>
          </div>
          <div className="rounded-[8px] bg-[var(--bg-page)] p-3">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Deskripsi Dampak</p>
            <p className="mt-1 text-[13px]">{risk.impactDescription}</p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[var(--border-hairline)] pt-4 md:grid-cols-3">
          <div>
            <p className="text-[12px] text-[var(--text-muted)]">Inherent Risk</p>
            <p className="mt-1 font-mono text-[14px]">
              L{risk.inherentLikelihood} × I{risk.inherentImpact} = {risk.inherentScore} ({risk.inherentLevel})
            </p>
          </div>
          <div>
            <p className="text-[12px] text-[var(--text-muted)]">Residual Risk</p>
            <p className="mt-1 font-mono text-[14px]">
              {risk.residualScore !== null
                ? `L${risk.residualLikelihood} × I${risk.residualImpact} = ${risk.residualScore} (${risk.residualLevel})`
                : "Belum ada penilaian residual"}
            </p>
          </div>
          <div>
            <p className="text-[12px] text-[var(--text-muted)]">Keterkaitan M2 / M3</p>
            <div className="mt-1 space-y-1 text-[13px]">
              {risk.relatedAsset ? (
                <p>
                  Aset:{" "}
                  <Link href={`/assets/${risk.relatedAsset.id}`} className="text-[var(--accent-primary)] hover:underline">
                    {risk.relatedAsset.assetTag} — {risk.relatedAsset.name}
                  </Link>
                </p>
              ) : null}
              {risk.relatedService ? (
                <p>
                  Layanan:{" "}
                  <Link href="/services" className="text-[var(--accent-primary)] hover:underline">
                    {risk.relatedService.code} — {risk.relatedService.name}
                  </Link>
                </p>
              ) : null}
              {risk.relatedIncident ? (
                <p>
                  Insiden:{" "}
                  <Link href={`/incidents/${risk.relatedIncident.id}`} className="text-[var(--accent-primary)] hover:underline">
                    {risk.relatedIncident.incidentNo} — {risk.relatedIncident.title}
                  </Link>
                </p>
              ) : null}
              {!risk.relatedAsset && !risk.relatedService && !risk.relatedIncident ? (
                <p className="text-[var(--text-muted)]">Belum ada entitas M2/M3 tertaut.</p>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
          <h3 className="text-[15px] font-medium">Pemilik Risiko &amp; Transisi Status</h3>
          <div className="text-[13px]">
            <p className="text-[12px] text-[var(--text-muted)]">Pemilik Aktif:</p>
            {activeOwners.length === 0 ? (
              <p className="mt-1 text-[var(--sem-danger)]">Belum ada pemilik aktif.</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {activeOwners.map((o) => (
                  <li key={o.id}>
                    {o.user.fullName} ({o.user.email}) {o.isPrimary ? "· Primary" : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {canAssign ? (
            <form onSubmit={handleAssignOwner} className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-hairline)]">
              <select
                value={ownerUserId}
                onChange={(e) => setOwnerUserId(e.target.value)}
                className="h-9 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
              >
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.fullName} ({u.email})
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium hover:bg-[var(--bg-page)]"
              >
                Tetapkan pemilik
              </button>
            </form>
          ) : null}

          {canUpdate ? (
            <form onSubmit={handleStatusTransition} className="space-y-2 pt-3 border-t border-[var(--border-hairline)]">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">Transisi Status Risiko</p>
              <div className="flex flex-wrap gap-2">
                <select
                  value={targetStatus}
                  onChange={(e) => setTargetStatus(e.target.value)}
                  className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
                >
                  <option value="ASSESSED">ASSESSED</option>
                  <option value="TREATING">TREATING</option>
                  <option value="MONITORING">MONITORING</option>
                  {canAccept ? <option value="CLOSED">CLOSED</option> : null}
                  {canAccept ? <option value="ACCEPTED">ACCEPTED</option> : null}
                </select>
                <input
                  value={statusRationale}
                  onChange={(e) => setStatusRationale(e.target.value)}
                  placeholder="Alasan transisi (wajib >= 10 karakter untuk ACCEPTED/CLOSED)"
                  className="h-9 flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
                />
                <button
                  type="submit"
                  className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-[var(--accent-on-primary)]"
                >
                  Ubah status
                </button>
              </div>
            </form>
          ) : null}
        </section>

        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
          <div>
            <h3 className="text-[15px] font-medium">Penilaian Risiko (Append-Only)</h3>
            <p className="text-[12px] text-[var(--text-muted)]">
              Metode aktif: {risk.ratingMethod.name} v{risk.ratingMethod.version}. Penilaian residual tidak diturunkan otomatis saat treatment selesai.
            </p>
          </div>

          {canAssess ? (
            <form onSubmit={handleAddAssessment} className="space-y-3 rounded-[8px] bg-[var(--bg-page)] p-3">
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={stage}
                  onChange={(e) => setStage(e.target.value as "INHERENT" | "RESIDUAL")}
                  className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="RESIDUAL">RESIDUAL</option>
                  <option value="INHERENT">INHERENT</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={likelihood}
                  onChange={(e) => setLikelihood(Number(e.target.value))}
                  aria-label="Likelihood"
                  className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                />
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={impact}
                  onChange={(e) => setImpact(Number(e.target.value))}
                  aria-label="Impact"
                  className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                />
              </div>
              <textarea
                required
                rows={2}
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                placeholder="Rasional penilaian (rujuk bukti pengendalian yang diterapkan)..."
                className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
              />
              <button
                type="submit"
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-[var(--accent-on-primary)]"
              >
                Catat penilaian baru
              </button>
            </form>
          ) : null}

          <div className="space-y-2">
            {risk.assessments.map((a) => (
              <div
                key={a.id}
                className="rounded-[8px] border border-[var(--border-hairline)] p-3 text-[12px]"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-medium">
                    {a.assessmentStage} · L{a.likelihood} × I{a.impact} = {a.score} ({a.ratingLevel})
                  </span>
                  <span className="text-[var(--text-muted)]">
                    {new Date(a.assessedAt).toLocaleString("id-ID")}
                  </span>
                </div>
                <p className="mt-1 text-[var(--text-secondary)]">{a.rationale}</p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                  Metode: {a.methodVersionSnapshot} · Penilai: {a.assessor.fullName}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4">
        <h3 className="text-[15px] font-medium">Rencana &amp; Pelaksanaan Treatment Risiko</h3>

        {canManageTreatments ? (
          <form onSubmit={handleCreateTreatment} className="grid grid-cols-1 gap-3 rounded-[8px] bg-[var(--bg-page)] p-3 md:grid-cols-4">
            <select
              value={treatmentOption}
              onChange={(e) => setTreatmentOption(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
            >
              <option value="MITIGATE">MITIGATE</option>
              <option value="AVOID">AVOID</option>
              <option value="TRANSFER">TRANSFER</option>
              <option value="ACCEPT">ACCEPT</option>
            </select>
            <select
              value={treatmentOwnerId}
              onChange={(e) => setTreatmentOwnerId(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
            >
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  PIC: {u.fullName}
                </option>
              ))}
            </select>
            <input
              type="date"
              required
              value={treatmentDueDate}
              onChange={(e) => setTreatmentDueDate(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
            />
            <button
              type="submit"
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-3 text-[13px] font-medium text-[var(--accent-on-primary)]"
            >
              Tambah treatment
            </button>
            <textarea
              required
              rows={2}
              value={actionPlan}
              onChange={(e) => setActionPlan(e.target.value)}
              placeholder="Rencana aksi mitigasi terukur..."
              className="md:col-span-4 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
            />
          </form>
        ) : null}

        {risk.treatments.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">Belum ada rencana treatment tercatat.</p>
        ) : (
          <div className="space-y-3">
            {risk.treatments.map((tr) => {
              const canTouch =
                canManageTreatments || (canUpdateTreatments && tr.owner.id === auth.userId);
              return (
                <div
                  key={tr.id}
                  className="rounded-[8px] border border-[var(--border-hairline)] p-3 text-[13px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[12px] font-medium">
                      {tr.treatmentOption} · Status: {tr.status}
                    </span>
                    <span className="text-[12px] text-[var(--text-muted)]">
                      PIC: {tr.owner.fullName} · Target: {new Date(tr.dueDate).toLocaleDateString("id-ID")}
                    </span>
                  </div>
                  <p className="mt-1">{tr.actionPlan}</p>
                  {tr.evidence ? (
                    <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                      Bukti tertaut:{" "}
                      <a
                        href={`/api/v1/evidence/${tr.evidence.id}/download`}
                        className="text-[var(--accent-primary)] hover:underline"
                      >
                        {tr.evidence.evidenceCode} — {tr.evidence.title}
                      </a>
                    </p>
                  ) : (
                    <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                      Belum ada bukti tertaut (wajib sebelum status COMPLETED).
                    </p>
                  )}
                  {canTouch && tr.status !== "COMPLETED" && tr.status !== "ACCEPTED" ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {tr.status === "PLANNED" ? (
                        <button
                          type="button"
                          onClick={() => void handleTreatmentStatus(tr, "IN_PROGRESS")}
                          className="h-8 rounded-[6px] border border-[var(--border-hairline)] px-2.5 text-[12px]"
                        >
                          Mulai (IN_PROGRESS)
                        </button>
                      ) : null}
                      {tr.status === "IN_PROGRESS" ? (
                        <button
                          type="button"
                          onClick={() => void handleTreatmentStatus(tr, "IMPLEMENTED")}
                          className="h-8 rounded-[6px] border border-[var(--border-hairline)] px-2.5 text-[12px]"
                        >
                          Tandai IMPLEMENTED
                        </button>
                      ) : null}
                      {tr.status === "IMPLEMENTED" || tr.status === "MONITORING" ? (
                        <button
                          type="button"
                          onClick={() => void handleTreatmentStatus(tr, "COMPLETED")}
                          className="h-8 rounded-[6px] bg-[var(--accent-primary)] px-2.5 text-[12px] text-[var(--accent-on-primary)]"
                        >
                          Selesaikan (COMPLETED)
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {canUpdate || canUpdateTreatments ? (
          <form onSubmit={handleUploadEvidence} className="space-y-2 border-t border-[var(--border-hairline)] pt-4">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">
              Unggah Bukti Privat Risiko / Treatment
            </p>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
              <input
                value={evidenceTitle}
                onChange={(e) => setEvidenceTitle(e.target.value)}
                placeholder="Judul bukti (mis. Berita Acara Uji UPS)"
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
              />
              <select
                value={evidenceTreatmentId}
                onChange={(e) => setEvidenceTreatmentId(e.target.value)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
              >
                <option value="">Tautkan ke risiko umum</option>
                {risk.treatments.map((tr) => (
                  <option key={tr.id} value={tr.id}>
                    Treatment: {tr.actionPlan.slice(0, 40)}
                  </option>
                ))}
              </select>
              <input
                type="file"
                required
                onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
                className="text-[12px]"
              />
              <button
                type="submit"
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium"
              >
                Unggah bukti
              </button>
            </div>
          </form>
        ) : null}
      </section>
    </div>
  );
}

export default function RiskDetailPage() {
  const params = useParams<{ id: string }>();
  const riskId = typeof params.id === "string" ? params.id : "";
  return (
    <AppShell
      title="Detail Risiko TI"
      description="Riwayat penilaian inherent & residual, kepemilikan, treatment, dan bukti privat teraudit."
      requiredPermission="m4.risks.read"
    >
      {(auth) => <RiskDetailWorkspace auth={auth} riskId={riskId} />}
    </AppShell>
  );
}
