"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, FileBarChart2, Lock, Send } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  ASSESSMENT_STATUS_LABELS,
  CRITERIA_SOURCE_LABELS,
  formatShortDate,
  GAP_CATEGORY_LABELS,
  m7BadgeClass,
  READINESS_LABELS,
  RELEVANCE_LABELS,
  SUFFICIENCY_LABELS,
  VERIFICATION_LABELS,
} from "@/components/m7/m7-labels";

interface AssessmentDetail {
  id: string;
  assessmentCode: string;
  title: string;
  purpose: string;
  reviewType: string;
  assessmentTierMetadata: string;
  methodVersion: string;
  isOfficialIsacaAssessment: boolean;
  scopeDescription: string;
  includedModules: string[];
  periodStart: string;
  periodEnd: string;
  status: string;
  limitationsNote: string | null;
  version: number;
  orgUnit: { id: string; code: string; name: string };
  frameworkVersion: { id: string; name: string; versionLabel: string };
  assessor: { id: string; fullName: string };
  reviewer: { id: string; fullName: string } | null;
  finalizedBy: { id: string; fullName: string } | null;
  finalizedAt: string | null;
  controlReviews: Array<{
    id: string;
    readinessStatus: string;
    evidenceSufficiency: string;
    assessorNotes: string;
    rationale: string;
    limitations: string | null;
    isMandatory: boolean;
    version: number;
    criterion: {
      id: string;
      criteriaCode: string;
      title: string;
      sourceType: string;
      verificationStatus: string;
    };
    evidenceItems: Array<{
      id: string;
      sourceModule: string;
      sourceEntityType: string;
      sourceReferenceCode: string;
      integrityVerified: boolean;
      relevanceStatus: string;
      verificationNotes: string | null;
      checksumSnapshot: string | null;
    }>;
  }>;
  gaps: Array<{
    id: string;
    gapCode: string;
    gapCategory: string;
    expectedCondition: string;
    observedCondition: string;
    explanation: string;
    potentialImpact: string;
    status: string;
    criterion: { criteriaCode: string; title: string };
  }>;
  recommendations: Array<{
    id: string;
    recommendationCode: string;
    title: string;
    description: string;
    rationale: string;
    suggestedPriority: string;
    gap: { gapCode: string };
  }>;
  history: Array<{
    id: string;
    eventType: string;
    fromStatus: string | null;
    toStatus: string | null;
    comment: string | null;
    createdAt: string;
    actor: { fullName: string };
  }>;
}

interface CriterionOption {
  id: string;
  criteriaCode: string;
  title: string;
  sourceType: string;
}

function AssessmentDetailWorkspace({ auth }: { auth: AuthMeData }) {
  const params = useParams<{ id: string }>();
  const assessmentId = params.id;

  const isAuditor = auth.roleCodes.includes("INTERNAL_AUDITOR");
  const isPureSuperAdmin =
    auth.roleCodes.includes("SUPER_ADMIN") &&
    !auth.roleCodes.includes("GOVERNANCE_MANAGER") &&
    !auth.roleCodes.includes("LAB_HEAD");

  const canUpdate =
    auth.permissions.includes("m7.assessments.update") &&
    !isAuditor &&
    !isPureSuperAdmin;
  const canExecute =
    auth.permissions.includes("m7.assessment.execute") &&
    !isAuditor &&
    !isPureSuperAdmin;
  const canSubmit =
    auth.permissions.includes("m7.assessments.submit") &&
    !isAuditor &&
    !isPureSuperAdmin;
  const canReview =
    auth.permissions.includes("m7.assessments.review") &&
    !isAuditor &&
    !isPureSuperAdmin;
  const canFinalize =
    auth.permissions.includes("m7.assessments.finalize") &&
    !isAuditor &&
    !isPureSuperAdmin;
  const canVerifyEv =
    auth.permissions.includes("m7.evidence.review") &&
    !isAuditor &&
    !isPureSuperAdmin;
  const canAttachEv =
    auth.permissions.includes("m7.evidence.attach") && !isAuditor;
  const canCreateGap =
    auth.permissions.includes("m7.gaps.create") &&
    !isAuditor &&
    !isPureSuperAdmin;
  const canCreateRec =
    auth.permissions.includes("m7.recommendations.create") &&
    !isAuditor &&
    !isPureSuperAdmin;

  const [detail, setDetail] = useState<AssessmentDetail | null>(null);
  const [criteriaOptions, setCriteriaOptions] = useState<CriterionOption[]>([]);
  const [selectedCriterionId, setSelectedCriterionId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [reviewComment, setReviewComment] = useState("");
  const [limitationsInput, setLimitationsInput] = useState("");
  const [evalTarget, setEvalTarget] = useState<{
    reviewId: string;
    version: number;
    readinessStatus: string;
    evidenceSufficiency: string;
    rationale: string;
  } | null>(null);
  const [verifyTarget, setVerifyTarget] = useState<{
    evidenceId: string;
    relevanceStatus: "VERIFIED_RELEVANT" | "INTEGRITY_ONLY_NOT_RELEVANT" | "REJECTED";
    verificationNotes: string;
  } | null>(null);
  const [attachTarget, setAttachTarget] = useState<{
    reviewId: string;
    criteriaCode: string;
    sourceModule: "F0" | "M2" | "M3" | "M4" | "M5" | "M6" | "M8";
    sourceEntityType: string;
    sourceEntityId: string;
    relationNotes: string;
  } | null>(null);

  const [showGapForm, setShowGapForm] = useState(false);
  const [gapReviewId, setGapReviewId] = useState("");
  const [gapCategory, setGapCategory] = useState("MISSING_EVIDENCE");
  const [gapExpected, setGapExpected] = useState("");
  const [gapObserved, setGapObserved] = useState("");
  const [gapExplanation, setGapExplanation] = useState("");
  const [gapImpact, setGapImpact] = useState("");

  const [showRecForm, setShowRecForm] = useState(false);
  const [recGapId, setRecGapId] = useState("");
  const [recTitle, setRecTitle] = useState("");
  const [recDescription, setRecDescription] = useState("");
  const [recRationale, setRecRationale] = useState("");
  const [recPriority, setRecPriority] = useState("MEDIUM");

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [detRes, critRes] = await Promise.all([
        fetch(`/api/v1/assessments/${assessmentId}`, {
          credentials: "same-origin",
        }),
        fetch("/api/v1/assessment-criteria?activeOnly=true", {
          credentials: "same-origin",
        }),
      ]);
      const detJson = await detRes.json();
      if (!detRes.ok) {
        throw new Error(detJson?.detail ?? "Gagal memuat detail asesmen.");
      }
      setDetail(detJson.data);
      setLimitationsInput(detJson.data.limitationsNote ?? "");
      if (critRes.ok) {
        const critJson = await critRes.json();
        setCriteriaOptions(critJson.data ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  }, [assessmentId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  async function handleAddCriterion(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedCriterionId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/assessments/${assessmentId}/scope`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ criterionId: selectedCriterionId }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail ?? "Gagal menambah kriteria.");
      setMessage("Kriteria berhasil ditambahkan ke ruang lingkup asesmen.");
      setSelectedCriterionId("");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menambah kriteria.");
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyEvidence(e: React.FormEvent) {
    e.preventDefault();
    if (!verifyTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/v1/assessments/${assessmentId}/evidence/${verifyTarget.evidenceId}/verify`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            relevanceStatus: verifyTarget.relevanceStatus,
            verificationNotes: verifyTarget.verificationNotes,
          }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail ?? "Gagal memverifikasi bukti.");
      setMessage("Hasil verifikasi integritas & relevansi bukti dicatat.");
      setVerifyTarget(null);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verifikasi bukti gagal.");
    } finally {
      setBusy(false);
    }
  }

  async function handleEvaluateReview(e: React.FormEvent) {
    e.preventDefault();
    if (!evalTarget) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/v1/assessments/${assessmentId}/reviews/${evalTarget.reviewId}`,
        {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: evalTarget.version,
            readinessStatus: evalTarget.readinessStatus,
            evidenceSufficiency: evalTarget.evidenceSufficiency,
            rationale: evalTarget.rationale,
          }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail ?? "Gagal menyimpan hasil evaluasi.");
      setMessage("Hasil tinjauan kontrol berhasil disimpan.");
      setEvalTarget(null);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Evaluasi gagal.");
    } finally {
      setBusy(false);
    }
  }

  const MODULE_ENTITY_OPTIONS: Record<
    "F0" | "M2" | "M3" | "M4" | "M5" | "M6" | "M8",
    ReadonlyArray<{ value: string; label: string }>
  > = {
    F0: [{ value: "evidence_record", label: "Bukti privat F0 (evidence_record)" }],
    M2: [
      { value: "asset", label: "Aset lab (asset)" },
      { value: "service", label: "Layanan (service)" },
      { value: "maintenance_record", label: "Pemeliharaan aset (maintenance_record)" },
    ],
    M3: [
      { value: "incident", label: "Insiden (incident)" },
      { value: "service_request", label: "Permintaan layanan (service_request)" },
    ],
    M4: [
      { value: "risk", label: "Risiko (risk)" },
      { value: "risk_assessment", label: "Penilaian risiko (risk_assessment)" },
      { value: "risk_treatment", label: "Mitigasi risiko (risk_treatment)" },
    ],
    M5: [{ value: "change_request", label: "Permintaan perubahan (change_request)" }],
    M6: [
      { value: "policy", label: "Kebijakan (policy)" },
      { value: "document_version", label: "Versi dokumen SOP (document_version)" },
    ],
    M8: [
      { value: "kpi_calculation", label: "Snapshot Kalkulasi KPI M8 (kpi_calculation)" },
      { value: "service_metric", label: "Snapshot Metrik Layanan M8 (service_metric)" },
    ],
  };

  async function handleAttachEvidence(e: React.FormEvent) {
    e.preventDefault();
    if (!attachTarget) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/v1/assessments/${assessmentId}/reviews/${attachTarget.reviewId}/evidence`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceModule: attachTarget.sourceModule,
            sourceEntityType: attachTarget.sourceEntityType,
            sourceEntityId: attachTarget.sourceEntityId.trim(),
            relationNotes: attachTarget.relationNotes.trim() || null,
          }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail ?? "Gagal menautkan bukti operasional.");
      setMessage(
        `Bukti ${json.data.sourceReferenceCode} berhasil ditautkan ke ${attachTarget.criteriaCode}.`,
      );
      setAttachTarget(null);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menautkan bukti.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateGap(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/assessments/${assessmentId}/gaps`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          controlReviewId: gapReviewId,
          gapCategory,
          expectedCondition: gapExpected,
          observedCondition: gapObserved,
          explanation: gapExplanation,
          potentialImpact: gapImpact,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail ?? "Gagal mencatat kesenjangan.");
      setMessage(`Kesenjangan ${json.data.gapCode} berhasil dicatat.`);
      setShowGapForm(false);
      setGapExpected("");
      setGapObserved("");
      setGapExplanation("");
      setGapImpact("");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pencatatan celah gagal.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateGapStatus(gapId: string, status: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/v1/assessments/${assessmentId}/gaps/${gapId}`,
        {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail ?? "Gagal memperbarui status celah.");
      setMessage(`Status kesenjangan ${json.data.gapCode} diperbarui menjadi ${status}.`);
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pembaruan status gagal.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateRecommendation(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/v1/assessments/${assessmentId}/recommendations`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            gapId: recGapId,
            title: recTitle,
            description: recDescription,
            rationale: recRationale,
            suggestedPriority: recPriority,
          }),
        },
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail ?? "Gagal menyimpan rekomendasi.");
      setMessage(`Rekomendasi ${json.data.recommendationCode} berhasil dicatat.`);
      setShowRecForm(false);
      setRecTitle("");
      setRecDescription("");
      setRecRationale("");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pembuatan rekomendasi gagal.");
    } finally {
      setBusy(false);
    }
  }

  async function handleWorkflowPost(
    action: "submit" | "review" | "finalize",
    body: Record<string, unknown>,
  ) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/assessments/${assessmentId}/${action}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.detail ?? "Transisi status gagal.");
      setMessage("Status asesmen berhasil diperbarui.");
      setReviewComment("");
      await loadDetail();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Aksi gagal.");
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">
        Memuat ruang kerja asesmen...
      </div>
    );
  }

  if (!detail) {
    return (
      <div
        role="alert"
        className="rounded-[12px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 p-5 text-[13px] text-[var(--sem-danger)]"
      >
        {error ?? "Asesmen tidak ditemukan."}
      </div>
    );
  }

  const isLocked = detail.status === "FINALIZED";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/assessments"
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--accent-primary)] hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
          <span>Kembali ke daftar asesmen</span>
        </Link>

        {auth.permissions.includes("m7.reports.export") ? (
          <Link
            href={`/assessments/${detail.id}/report`}
            className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium"
          >
            <FileBarChart2 aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
            <span>Lihat laporan asesmen</span>
          </Link>
        ) : null}
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-[8px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-4 py-3 text-[13px] text-[var(--sem-danger)]"
        >
          {error}
        </div>
      ) : null}
      {message ? (
        <div className="rounded-[8px] border border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 px-4 py-3 text-[13px] text-[var(--sem-success)]">
          {message}
        </div>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="font-mono text-[12px] text-[var(--text-muted)]">
              {detail.assessmentCode} · {detail.orgUnit.code} ·{" "}
              {detail.frameworkVersion.name} ({detail.frameworkVersion.versionLabel}) ·{" "}
              STRUCTURED CONTROL-EVIDENCE REVIEW
            </p>
            <h2 className="mt-1 text-[18px] font-semibold">{detail.title}</h2>
            <p className="mt-1.5 max-w-3xl text-[13px] text-[var(--text-secondary)]">
              {detail.purpose}
            </p>
          </div>
          <span
            className={`inline-flex rounded-full border px-2.5 py-1 text-[12px] font-medium ${m7BadgeClass(
              detail.status,
            )}`}
          >
            {ASSESSMENT_STATUS_LABELS[detail.status] ?? detail.status}
          </span>
        </div>

        <dl className="mt-4 grid gap-4 border-t border-[var(--border-hairline)] pt-4 text-[12px] sm:grid-cols-4">
          <div>
            <dt className="text-[var(--text-muted)]">Assessor</dt>
            <dd className="mt-0.5 font-medium">{detail.assessor.fullName}</dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Periode</dt>
            <dd className="mt-0.5 font-mono">
              {formatShortDate(detail.periodStart)} s.d.{" "}
              {formatShortDate(detail.periodEnd)}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Peninjau</dt>
            <dd className="mt-0.5 font-medium">
              {detail.reviewer?.fullName ?? "Belum ditinjau"}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Klasifikasi instrumen</dt>
            <dd className="mt-0.5 font-mono">
              Non-official ISACA ({detail.methodVersion})
            </dd>
          </div>
        </dl>

        {!isLocked ? (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-[var(--border-hairline)] pt-4">
            {canSubmit &&
            (detail.status === "IN_PROGRESS" ||
              detail.status === "REVISION_REQUIRED") ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleWorkflowPost("submit", {})}
                className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--accent-primary)] px-3.5 text-[13px] font-medium text-white"
              >
                <Send aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
                <span>Ajukan untuk tinjauan</span>
              </button>
            ) : null}

            {canReview && detail.status === "SUBMITTED" ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  placeholder="Catatan tinjauan (min. 10 karakter)..."
                  className="h-9 w-72 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
                />
                <button
                  type="button"
                  disabled={busy || reviewComment.trim().length < 10}
                  onClick={() =>
                    handleWorkflowPost("review", {
                      decision: "REVIEWED",
                      comment: reviewComment,
                    })
                  }
                  className="inline-flex h-9 items-center gap-1 rounded-[8px] bg-[var(--sem-success)] px-3 text-[13px] font-medium text-white disabled:opacity-50"
                >
                  <CheckCircle2 aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
                  <span>Setujui tinjauan</span>
                </button>
                <button
                  type="button"
                  disabled={busy || reviewComment.trim().length < 10}
                  onClick={() =>
                    handleWorkflowPost("review", {
                      decision: "REVISION_REQUIRED",
                      comment: reviewComment,
                    })
                  }
                  className="h-9 rounded-[8px] border border-[var(--sem-warning)]/40 px-3 text-[13px] text-[var(--sem-warning)] disabled:opacity-50"
                >
                  Minta revisi
                </button>
              </div>
            ) : null}

            {canFinalize && detail.status === "REVIEWED" ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={limitationsInput}
                  onChange={(e) => setLimitationsInput(e.target.value)}
                  placeholder="Catatan keterbatasan evaluasi (wajib min. 10 karakter)..."
                  className="h-9 w-80 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
                />
                <button
                  type="button"
                  disabled={busy || limitationsInput.trim().length < 10}
                  onClick={() =>
                    handleWorkflowPost("finalize", {
                      limitationsNote: limitationsInput,
                    })
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--accent-primary)] px-3.5 text-[13px] font-medium text-white disabled:opacity-50"
                >
                  <Lock aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
                  <span>Finalisasi &amp; kunci</span>
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {canUpdate && !isLocked ? (
        <form
          onSubmit={handleAddCriterion}
          className="flex flex-wrap items-center gap-3 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4"
        >
          <select
            value={selectedCriterionId}
            onChange={(e) => setSelectedCriterionId(e.target.value)}
            className="h-9 min-w-[260px] flex-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
          >
            <option value="">Pilih kriteria untuk ditambahkan ke ruang lingkup...</option>
            {criteriaOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.criteriaCode} — {c.title} ({CRITERIA_SOURCE_LABELS[c.sourceType] ?? c.sourceType})
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={busy || !selectedCriterionId}
            className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white disabled:opacity-50"
          >
            Tambah ke ruang lingkup
          </button>
        </form>
      ) : null}

      {attachTarget ? (
        <form
          onSubmit={handleAttachEvidence}
          className="space-y-3 rounded-[12px] border border-[var(--accent-primary)]/40 bg-[var(--bg-surface)] p-5"
        >
          <h3 className="text-[14px] font-semibold">
            Tautkan bukti operasional F0–M6 ke {attachTarget.criteriaCode}
          </h3>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label className="block text-[12px] text-[var(--text-muted)]">
                Modul sumber
              </label>
              <select
                value={attachTarget.sourceModule}
                onChange={(e) => {
                  const mod = e.target.value as
                    | "F0"
                    | "M2"
                    | "M3"
                    | "M4"
                    | "M5"
                    | "M6"
                    | "M8";
                  const firstType = MODULE_ENTITY_OPTIONS[mod][0]!.value;
                  setAttachTarget({
                    ...attachTarget,
                    sourceModule: mod,
                    sourceEntityType: firstType,
                  });
                }}
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
              >
                <option value="F0">F0 — Repositori Bukti</option>
                <option value="M2">M2 — Aset &amp; Layanan</option>
                <option value="M3">M3 — Insiden &amp; Permintaan</option>
                <option value="M4">M4 — Manajemen Risiko</option>
                <option value="M5">M5 — Perubahan TI</option>
                <option value="M6">M6 — Kebijakan &amp; SOP</option>
                <option value="M8">M8 — Performa &amp; SLA</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] text-[var(--text-muted)]">
                Tipe entitas bukti
              </label>
              <select
                value={attachTarget.sourceEntityType}
                onChange={(e) =>
                  setAttachTarget({
                    ...attachTarget,
                    sourceEntityType: e.target.value,
                  })
                }
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
              >
                {MODULE_ENTITY_OPTIONS[attachTarget.sourceModule].map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[12px] text-[var(--text-muted)]">
              UUID entitas sumber (dalam unit asesmen)
            </label>
            <input
              type="text"
              required
              value={attachTarget.sourceEntityId}
              onChange={(e) =>
                setAttachTarget({
                  ...attachTarget,
                  sourceEntityId: e.target.value,
                })
              }
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 font-mono text-[13px]"
            />
          </div>
          <div>
            <label className="block text-[12px] text-[var(--text-muted)]">
              Catatan keterkaitan (opsional)
            </label>
            <input
              type="text"
              value={attachTarget.relationNotes}
              onChange={(e) =>
                setAttachTarget({
                  ...attachTarget,
                  relationNotes: e.target.value,
                })
              }
              maxLength={250}
              className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white disabled:opacity-50"
            >
              {busy ? "Menautkan..." : "Tautkan bukti"}
            </button>
            <button
              type="button"
              onClick={() => setAttachTarget(null)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
            >
              Batal
            </button>
          </div>
        </form>
      ) : null}

      {verifyTarget ? (
        <form
          onSubmit={handleVerifyEvidence}
          className="space-y-3 rounded-[12px] border border-[var(--accent-primary)]/40 bg-[var(--bg-surface)] p-5"
        >
          <h3 className="text-[14px] font-semibold">
            Verifikasi relevansi bukti (terpisah dari integritas SHA-256)
          </h3>
          <select
            value={verifyTarget.relevanceStatus}
            onChange={(e) =>
              setVerifyTarget({
                ...verifyTarget,
                relevanceStatus: e.target.value as
                  | "VERIFIED_RELEVANT"
                  | "INTEGRITY_ONLY_NOT_RELEVANT"
                  | "REJECTED",
              })
            }
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
          >
            <option value="VERIFIED_RELEVANT">Terverifikasi &amp; relevan</option>
            <option value="INTEGRITY_ONLY_NOT_RELEVANT">Integritas sah, namun tidak relevan</option>
            <option value="REJECTED">Ditolak</option>
          </select>
          <textarea
            value={verifyTarget.verificationNotes}
            onChange={(e) =>
              setVerifyTarget({ ...verifyTarget, verificationNotes: e.target.value })
            }
            required
            minLength={10}
            rows={2}
            placeholder="Catatan verifikasi bukti (min. 10 karakter)..."
            className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3 text-[13px]"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white"
            >
              Simpan verifikasi
            </button>
            <button
              type="button"
              onClick={() => setVerifyTarget(null)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
            >
              Batal
            </button>
          </div>
        </form>
      ) : null}

      {evalTarget ? (
        <form
          onSubmit={handleEvaluateReview}
          className="space-y-3 rounded-[12px] border border-[var(--accent-primary)]/40 bg-[var(--bg-surface)] p-5"
        >
          <h3 className="text-[14px] font-semibold">Catat hasil evaluasi kontrol</h3>
          <div className="grid gap-3 md:grid-cols-2">
            <select
              value={evalTarget.readinessStatus}
              onChange={(e) =>
                setEvalTarget({ ...evalTarget, readinessStatus: e.target.value })
              }
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            >
              {Object.entries(READINESS_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <select
              value={evalTarget.evidenceSufficiency}
              onChange={(e) =>
                setEvalTarget({ ...evalTarget, evidenceSufficiency: e.target.value })
              }
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            >
              {Object.entries(SUFFICIENCY_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <textarea
            value={evalTarget.rationale}
            onChange={(e) =>
              setEvalTarget({ ...evalTarget, rationale: e.target.value })
            }
            required
            minLength={10}
            rows={3}
            placeholder="Rasional evaluasi berbasis bukti (min. 10 karakter)..."
            className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3 text-[13px]"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white"
            >
              Simpan evaluasi
            </button>
            <button
              type="button"
              onClick={() => setEvalTarget(null)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
            >
              Batal
            </button>
          </div>
        </form>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h3 className="text-[15px] font-semibold">
          Daftar kriteria dan tinjauan bukti ({detail.controlReviews.length})
        </h3>
        <div className="mt-4 space-y-4">
          {detail.controlReviews.map((rev) => (
            <article
              key={rev.id}
              className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[12px] font-semibold">
                      {rev.criterion.criteriaCode}
                    </span>
                    <span className="text-[12px] text-[var(--text-muted)]">
                      {CRITERIA_SOURCE_LABELS[rev.criterion.sourceType]}
                    </span>
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${m7BadgeClass(
                        rev.criterion.verificationStatus,
                      )}`}
                    >
                      {VERIFICATION_LABELS[rev.criterion.verificationStatus]}
                    </span>
                  </div>
                  <h4 className="mt-1 text-[14px] font-medium">
                    {rev.criterion.title}
                  </h4>
                  <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                    {rev.rationale || "Belum ada rasional evaluasi."}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${m7BadgeClass(
                      rev.readinessStatus,
                    )}`}
                  >
                    {READINESS_LABELS[rev.readinessStatus]}
                  </span>
                  {canAttachEv && !isLocked ? (
                    <button
                      type="button"
                      onClick={() =>
                        setAttachTarget({
                          reviewId: rev.id,
                          criteriaCode: rev.criterion.criteriaCode,
                          sourceModule: "M6",
                          sourceEntityType: "document_version",
                          sourceEntityId: "",
                          relationNotes: "",
                        })
                      }
                      className="h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px]"
                    >
                      Tautkan bukti
                    </button>
                  ) : null}
                  {canExecute && !isLocked ? (
                    <button
                      type="button"
                      onClick={() =>
                        setEvalTarget({
                          reviewId: rev.id,
                          version: rev.version,
                          readinessStatus: rev.readinessStatus,
                          evidenceSufficiency: rev.evidenceSufficiency,
                          rationale: rev.rationale,
                        })
                      }
                      className="h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px]"
                    >
                      Evaluasi kontrol
                    </button>
                  ) : null}
                </div>
              </div>

              {rev.evidenceItems.length > 0 ? (
                <ul className="mt-3 space-y-1.5 border-t border-[var(--border-hairline)] pt-3 text-[12px]">
                  {rev.evidenceItems.map((ev) => (
                    <li
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2"
                    >
                      <span>
                        <strong className="font-mono">{ev.sourceModule}</strong> ·{" "}
                        <span className="font-mono">{ev.sourceReferenceCode}</span>{" "}
                        ({ev.sourceEntityType}) — Integritas:{" "}
                        <strong className="font-mono">
                          {ev.integrityVerified ? "SAH" : "GAGAL"}
                        </strong>
                      </span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${m7BadgeClass(
                            ev.relevanceStatus,
                          )}`}
                        >
                          {RELEVANCE_LABELS[ev.relevanceStatus]}
                        </span>
                        {canVerifyEv && !isLocked ? (
                          <button
                            type="button"
                            onClick={() =>
                              setVerifyTarget({
                                evidenceId: ev.id,
                                relevanceStatus: "VERIFIED_RELEVANT",
                                verificationNotes: ev.verificationNotes ?? "",
                              })
                            }
                            className="text-[11px] font-medium text-[var(--accent-primary)] hover:underline"
                          >
                            Verifikasi
                          </button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                  Belum ada bukti tertaut pada kriteria ini.
                </p>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold">
              Kesenjangan teridentifikasi ({detail.gaps.length})
            </h3>
            {canCreateGap && !isLocked && detail.controlReviews.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setGapReviewId(detail.controlReviews[0]!.id);
                  setShowGapForm((v) => !v);
                }}
                className="h-8 rounded-[6px] bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-white"
              >
                Catat kesenjangan
              </button>
            ) : null}
          </div>

          {showGapForm && canCreateGap && !isLocked ? (
            <form
              onSubmit={handleCreateGap}
              className="mt-3 space-y-2.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3.5 text-[12px]"
            >
              <select
                value={gapReviewId}
                onChange={(e) => setGapReviewId(e.target.value)}
                required
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5"
              >
                {detail.controlReviews.map((rev) => (
                  <option key={rev.id} value={rev.id}>
                    {rev.criterion.criteriaCode} — {rev.criterion.title}
                  </option>
                ))}
              </select>
              <select
                value={gapCategory}
                onChange={(e) => setGapCategory(e.target.value)}
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5"
              >
                {Object.entries(GAP_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                minLength={5}
                value={gapExpected}
                onChange={(e) => setGapExpected(e.target.value)}
                placeholder="Kondisi yang diharapkan (min. 5 karakter)..."
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5"
              />
              <input
                type="text"
                required
                minLength={5}
                value={gapObserved}
                onChange={(e) => setGapObserved(e.target.value)}
                placeholder="Kondisi teramati (min. 5 karakter)..."
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5"
              />
              <textarea
                required
                minLength={10}
                rows={2}
                value={gapExplanation}
                onChange={(e) => setGapExplanation(e.target.value)}
                placeholder="Penjelasan kesenjangan berbasis bukti (min. 10 karakter)..."
                className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5"
              />
              <input
                type="text"
                required
                minLength={5}
                value={gapImpact}
                onChange={(e) => setGapImpact(e.target.value)}
                placeholder="Dampak potensial (min. 5 karakter)..."
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-8 rounded-[6px] bg-[var(--accent-primary)] px-3 font-medium text-white disabled:opacity-50"
                >
                  {busy ? "Menyimpan..." : "Simpan celah"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowGapForm(false)}
                  className="h-8 rounded-[6px] border border-[var(--border-hairline)] px-3"
                >
                  Batal
                </button>
              </div>
            </form>
          ) : null}

          <div className="mt-3 space-y-3">
            {detail.gaps.length === 0 ? (
              <p className="text-[13px] text-[var(--text-muted)]">
                Belum ada kesenjangan yang dicatat.
              </p>
            ) : (
              detail.gaps.map((g) => (
                <div
                  key={g.id}
                  className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3 text-[12px]"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-mono font-semibold">
                      {g.gapCode} · {GAP_CATEGORY_LABELS[g.gapCategory] ?? g.gapCategory}
                    </p>
                    {canCreateGap && !isLocked ? (
                      <select
                        aria-label={`Status ${g.gapCode}`}
                        value={g.status}
                        disabled={busy}
                        onChange={(e) =>
                          handleUpdateGapStatus(g.id, e.target.value)
                        }
                        className="h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px]"
                      >
                        <option value="OPEN">OPEN</option>
                        <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
                        <option value="ADDRESSED_IN_PLAN">ADDRESSED_IN_PLAN</option>
                      </select>
                    ) : (
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {g.status}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[var(--text-primary)]">{g.explanation}</p>
                  <p className="mt-1 text-[var(--text-muted)]">
                    Dampak: {g.potentialImpact}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold">
              Rekomendasi perbaikan M7 ({detail.recommendations.length})
            </h3>
            {canCreateRec && !isLocked && detail.gaps.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setRecGapId(detail.gaps[0]!.id);
                  setShowRecForm((v) => !v);
                }}
                className="h-8 rounded-[6px] bg-[var(--accent-primary)] px-3 text-[12px] font-medium text-white"
              >
                Tambah rekomendasi
              </button>
            ) : null}
          </div>
          <p className="mt-1 text-[12px] text-[var(--text-muted)]">
            Rekomendasi M7 bersifat masukan asesmen (terpisah dari tindakan korektif formal M9).
          </p>

          {showRecForm && canCreateRec && !isLocked ? (
            <form
              onSubmit={handleCreateRecommendation}
              className="mt-3 space-y-2.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3.5 text-[12px]"
            >
              <select
                value={recGapId}
                onChange={(e) => setRecGapId(e.target.value)}
                required
                className="h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5"
              >
                {detail.gaps.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.gapCode} — {GAP_CATEGORY_LABELS[g.gapCategory] ?? g.gapCategory}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  minLength={5}
                  value={recTitle}
                  onChange={(e) => setRecTitle(e.target.value)}
                  placeholder="Judul rekomendasi..."
                  className="col-span-2 h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5"
                />
                <select
                  value={recPriority}
                  onChange={(e) => setRecPriority(e.target.value)}
                  className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="CRITICAL">CRITICAL</option>
                </select>
              </div>
              <textarea
                required
                minLength={10}
                rows={2}
                value={recDescription}
                onChange={(e) => setRecDescription(e.target.value)}
                placeholder="Deskripsi langkah perbaikan yang disarankan (min. 10 karakter)..."
                className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5"
              />
              <textarea
                required
                minLength={10}
                rows={2}
                value={recRationale}
                onChange={(e) => setRecRationale(e.target.value)}
                placeholder="Rasional berbasis bukti dan celah (min. 10 karakter)..."
                className="w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="h-8 rounded-[6px] bg-[var(--accent-primary)] px-3 font-medium text-white disabled:opacity-50"
                >
                  {busy ? "Menyimpan..." : "Simpan rekomendasi"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowRecForm(false)}
                  className="h-8 rounded-[6px] border border-[var(--border-hairline)] px-3"
                >
                  Batal
                </button>
              </div>
            </form>
          ) : null}

          <div className="mt-3 space-y-3">
            {detail.recommendations.length === 0 ? (
              <p className="text-[13px] text-[var(--text-muted)]">
                Belum ada rekomendasi perbaikan.
              </p>
            ) : (
              detail.recommendations.map((r) => (
                <div
                  key={r.id}
                  className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3 text-[12px]"
                >
                  <p className="font-mono font-semibold">
                    {r.recommendationCode} · {r.gap.gapCode} · Prioritas{" "}
                    {r.suggestedPriority}
                  </p>
                  <p className="mt-1 font-medium text-[var(--text-primary)]">
                    {r.title}
                  </p>
                  <p className="mt-1 text-[var(--text-secondary)]">{r.rationale}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h3 className="text-[15px] font-semibold">
          Riwayat asesmen permanen (append-only)
        </h3>
        <ul className="mt-3 space-y-2 text-[12px]">
          {detail.history.map((h) => (
            <li
              key={h.id}
              className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2"
            >
              <span>
                <strong className="font-mono">{h.eventType}</strong> oleh{" "}
                {h.actor.fullName} — {h.comment ?? "—"}
              </span>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                {formatShortDate(h.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default function AssessmentDetailPage() {
  return (
    <AppShell
      title="Ruang kerja asesmen"
      description="Peninjauan kriteria berbasis bukti, verifikasi integritas vs relevansi, pencatatan celah, serta finalisasi historis."
      requiredPermission="m7.assessments.read"
    >
      {(auth) => <AssessmentDetailWorkspace auth={auth} />}
    </AppShell>
  );
}
