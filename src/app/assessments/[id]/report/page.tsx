"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";
import { AppShell } from "@/components/layouts/AppShell";
import {
  ASSESSMENT_STATUS_LABELS,
  formatShortDate,
  GAP_CATEGORY_LABELS,
  READINESS_LABELS,
} from "@/components/m7/m7-labels";

interface AssessmentReportData {
  reportLabel: string;
  nonCertificationDisclaimer: string;
  generatedAtUtc: string;
  generatedBy: { fullName: string; roles: string[] };
  assessment: {
    id: string;
    assessmentCode: string;
    title: string;
    purpose: string;
    status: string;
    dataClassification: string;
    periodStart: string;
    periodEnd: string;
    scopeDescription: string;
    limitationsNote: string | null;
    orgUnit: { code: string; name: string };
    frameworkVersion: { name: string; versionLabel: string };
    assessor: { fullName: string };
    reviewer: { fullName: string } | null;
    finalizedBy: { fullName: string } | null;
    finalizedAt: string | null;
  };
  summaryCounts: {
    totalCriteria: number;
    readinessBreakdown: Record<string, number>;
    provenanceBreakdown: Record<string, number>;
    verificationBreakdown: Record<string, number>;
    evidence: {
      totalLinked: number;
      integrityVerifiedCount: number;
      verifiedRelevantCount: number;
      integrityOnlyNotRelevantCount: number;
      rejectedEvidenceCount: number;
    };
    totalGaps: number;
    totalRecommendations: number;
  };
  gaps: Array<{
    id: string;
    gapCode: string;
    gapCategory: string;
    expectedCondition: string;
    observedCondition: string;
    explanation: string;
    potentialImpact: string;
  }>;
  recommendations: Array<{
    id: string;
    recommendationCode: string;
    title: string;
    description: string;
    rationale: string;
    suggestedPriority: string;
  }>;
}

function AssessmentReportWorkspace() {
  const params = useParams<{ id: string }>();
  const [report, setReport] = useState<AssessmentReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`/api/v1/assessments/${params.id}/report`, {
      credentials: "same-origin",
    })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json?.detail ?? "Gagal menyusun laporan asesmen.");
        }
        setReport(json.data);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Gagal memuat laporan."),
      )
      .finally(() => setLoading(false));
  }, [params.id]);

  if (loading) {
    return (
      <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[13px] text-[var(--text-muted)]">
        Menyusun laporan langsung dari basis data...
      </div>
    );
  }

  if (!report) {
    return (
      <div
        role="alert"
        className="rounded-[12px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 p-5 text-[13px] text-[var(--sem-danger)]"
      >
        {error ?? "Laporan tidak tersedia."}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/assessments/${report.assessment.id}`}
          className="inline-flex items-center gap-1.5 text-[13px] text-[var(--accent-primary)] hover:underline"
        >
          <ArrowLeft aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
          <span>Kembali ke ruang kerja asesmen</span>
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex h-9 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-[13px] font-medium"
        >
          <Printer aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
          <span>Cetak laporan</span>
        </button>
      </div>

      <div className="rounded-[10px] border border-[var(--sem-warning)]/40 bg-[var(--sem-warning)]/10 p-4 text-[12px]">
        <p className="font-mono font-semibold">{report.reportLabel}</p>
        <p className="mt-1">{report.nonCertificationDisclaimer}</p>
      </div>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <p className="font-mono text-[12px] text-[var(--text-muted)]">
          {report.assessment.assessmentCode} · {report.assessment.orgUnit.code} ·{" "}
          {report.assessment.dataClassification} · Dibuat{" "}
          {report.generatedAtUtc}
        </p>
        <h2 className="mt-1 text-[18px] font-semibold">{report.assessment.title}</h2>
        <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
          {report.assessment.scopeDescription}
        </p>

        <dl className="mt-4 grid gap-4 border-t border-[var(--border-hairline)] pt-4 text-[12px] sm:grid-cols-4">
          <div>
            <dt className="text-[var(--text-muted)]">Framework</dt>
            <dd className="mt-0.5 font-medium">
              {report.assessment.frameworkVersion.name} (
              {report.assessment.frameworkVersion.versionLabel})
            </dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Status</dt>
            <dd className="mt-0.5 font-medium">
              {ASSESSMENT_STATUS_LABELS[report.assessment.status]}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Assessor / Peninjau</dt>
            <dd className="mt-0.5">
              {report.assessment.assessor.fullName} /{" "}
              {report.assessment.reviewer?.fullName ?? "—"}
            </dd>
          </div>
          <div>
            <dt className="text-[var(--text-muted)]">Periode</dt>
            <dd className="mt-0.5 font-mono">
              {formatShortDate(report.assessment.periodStart)} s.d.{" "}
              {formatShortDate(report.assessment.periodEnd)}
            </dd>
          </div>
        </dl>
      </section>

      <section className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <p className="text-[12px] text-[var(--text-muted)]">Total kriteria</p>
          <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums">
            {report.summaryCounts.totalCriteria}
          </p>
        </div>
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <p className="text-[12px] text-[var(--text-muted)]">
            Bukti relevan / total
          </p>
          <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums">
            {report.summaryCounts.evidence.verifiedRelevantCount} /{" "}
            {report.summaryCounts.evidence.totalLinked}
          </p>
        </div>
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <p className="text-[12px] text-[var(--text-muted)]">Celah teridentifikasi</p>
          <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums">
            {report.summaryCounts.totalGaps}
          </p>
        </div>
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
          <p className="text-[12px] text-[var(--text-muted)]">Rekomendasi M7</p>
          <p className="mt-1 font-mono text-[22px] font-semibold tabular-nums">
            {report.summaryCounts.totalRecommendations}
          </p>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h3 className="text-[14px] font-semibold">Ringkasan kesiapan kontrol</h3>
          <ul className="mt-3 space-y-1.5 text-[13px]">
            {Object.entries(report.summaryCounts.readinessBreakdown).map(
              ([k, count]) => (
                <li key={k} className="flex justify-between">
                  <span>{READINESS_LABELS[k] ?? k}</span>
                  <span className="font-mono tabular-nums">{count}</span>
                </li>
              ),
            )}
          </ul>
        </div>
        <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h3 className="text-[14px] font-semibold">
            Keterbatasan evaluasi &amp; status verifikasi DEC-008
          </h3>
          <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
            {report.assessment.limitationsNote ??
              "Belum ada catatan keterbatasan akhir."}
          </p>
          <div className="mt-3 border-t border-[var(--border-hairline)] pt-3 text-[12px]">
            {Object.entries(report.summaryCounts.verificationBreakdown).map(
              ([k, count]) => (
                <span key={k} className="mr-3 font-mono">
                  {k}: {count}
                </span>
              ),
            )}
          </div>
        </div>
      </section>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h3 className="text-[14px] font-semibold">Celah dan rekomendasi</h3>
        <div className="mt-3 space-y-3 text-[13px]">
          {report.gaps.map((g) => (
            <div
              key={g.id}
              className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3"
            >
              <p className="font-mono text-[12px] font-semibold">
                {g.gapCode} · {GAP_CATEGORY_LABELS[g.gapCategory] ?? g.gapCategory}
              </p>
              <p className="mt-1">{g.explanation}</p>
            </div>
          ))}
          {report.recommendations.map((r) => (
            <div
              key={r.id}
              className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3"
            >
              <p className="font-mono text-[12px] font-semibold">
                {r.recommendationCode} · Prioritas {r.suggestedPriority}
              </p>
              <p className="mt-1 font-medium">{r.title}</p>
              <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
                {r.rationale}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export default function AssessmentReportPage() {
  return (
    <AppShell
      title="Laporan asesmen tata kelola"
      description="Ringkasan langsung berbasis database atas kesiapan kontrol, verifikasi bukti, celah, dan rekomendasi."
      requiredPermission="m7.reports.export"
    >
      {() => <AssessmentReportWorkspace />}
    </AppShell>
  );
}
