"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { FileBarChart2, Plus, Search } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  ASSESSMENT_STATUS_LABELS,
  formatShortDate,
  m7BadgeClass,
} from "@/components/m7/m7-labels";

interface AssessmentItem {
  id: string;
  assessmentCode: string;
  title: string;
  reviewType: string;
  isOfficialIsacaAssessment: boolean;
  status: string;
  periodStart: string;
  periodEnd: string;
  orgUnit: { id: string; code: string; name: string };
  frameworkVersion: {
    id: string;
    name: string;
    versionLabel: string;
    isHistoricalComparator: boolean;
  };
  assessor: { id: string; fullName: string };
  _count: {
    controlReviews: number;
    gaps: number;
    recommendations: number;
  };
}

interface FrameworkVersionRef {
  id: string;
  name: string;
  versionLabel: string;
  isHistoricalComparator: boolean;
}

interface OrgUnitRef {
  id: string;
  code: string;
  name: string;
}

function AssessmentsWorkspace({ auth }: { auth: AuthMeData }) {
  const isAuditor = auth.roleCodes.includes("INTERNAL_AUDITOR");
  const canCreate =
    auth.permissions.includes("m7.assessments.create") && !isAuditor;

  const [items, setItems] = useState<AssessmentItem[]>([]);
  const [frameworks, setFrameworks] = useState<FrameworkVersionRef[]>([]);
  const [units, setUnits] = useState<OrgUnitRef[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [orgUnitId, setOrgUnitId] = useState(auth.defaultUnitId ?? "");
  const [frameworkVersionId, setFrameworkVersionId] = useState("");
  const [title, setTitle] = useState("");
  const [purpose, setPurpose] = useState("");
  const [scopeDescription, setScopeDescription] = useState("");
  const [periodStart, setPeriodStart] = useState("2026-01-01");
  const [periodEnd, setPeriodEnd] = useState("2026-12-31");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (statusFilter) qs.set("status", statusFilter);

      const [asmRes, fwRes] = await Promise.all([
        fetch(`/api/v1/assessments?${qs.toString()}`, {
          credentials: "same-origin",
        }),
        fetch("/api/v1/frameworks/versions", { credentials: "same-origin" }),
      ]);
      const asmJson = await asmRes.json();
      if (!asmRes.ok) {
        throw new Error(asmJson?.detail ?? "Gagal memuat daftar asesmen.");
      }
      setItems(asmJson.data ?? []);

      if (fwRes.ok) {
        const fwJson = await fwRes.json();
        const fwList: FrameworkVersionRef[] = fwJson.data ?? [];
        setFrameworks(fwList);
        if (!frameworkVersionId && fwList[0]) {
          setFrameworkVersionId(fwList[0].id);
        }
      }

      if (canCreate) {
        const unitRes = await fetch("/api/v1/org-units", {
          credentials: "same-origin",
        });
        if (unitRes.ok) {
          const unitJson = await unitRes.json();
          const unitList: OrgUnitRef[] = unitJson.data ?? [];
          setUnits(unitList);
          if (!orgUnitId && unitList[0]) {
            setOrgUnitId(unitList[0].id);
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, canCreate, frameworkVersionId, orgUnitId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateAssessment(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/assessments", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgUnitId: orgUnitId || undefined,
          frameworkVersionId,
          title,
          purpose,
          scopeDescription,
          periodStart,
          periodEnd,
          isOfficialIsacaAssessment: false,
          reviewType: "STRUCTURED_CONTROL_EVIDENCE_REVIEW",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal membuat program asesmen.");
      }
      setMessage(
        `Program asesmen ${json.data.assessmentCode} berhasil dibuat.`,
      );
      setTitle("");
      setPurpose("");
      setScopeDescription("");
      setShowCreate(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat asesmen.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-4 py-3 text-[12px] text-[var(--text-secondary)]">
        <strong className="font-mono text-[var(--text-primary)]">
          STRUCTURED CONTROL-EVIDENCE REVIEW (DEC-008 OPEN)
        </strong>{" "}
        — Modul M7 mendukung evaluasi kesiapan kontrol dan kelengkapan bukti operasional F0–M6 secara terlacak. Hasil bukan skor kapabilitas resmi maupun sertifikasi ISACA COBIT 7 (`is_official_isaca_assessment = false`).
      </div>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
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
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari kode ASM atau judul..."
                className="h-9 w-64 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] pr-3 pl-9 text-[13px]"
              />
            </div>

            <select
              aria-label="Filter status asesmen"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            >
              <option value="">Semua status</option>
              {Object.entries(ASSESSMENT_STATUS_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/assessment-criteria"
              className="inline-flex h-9 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium"
            >
              Kriteria dan pemetaan
            </Link>
            {canCreate ? (
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--accent-primary)] px-3.5 text-[13px] font-medium text-white"
              >
                <Plus aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
                <span>Buat program asesmen</span>
              </button>
            ) : null}
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-4 rounded-[8px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-4 py-3 text-[13px] text-[var(--sem-danger)]"
          >
            {error}
          </div>
        ) : null}

        {message ? (
          <div className="mt-4 rounded-[8px] border border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 px-4 py-3 text-[13px] text-[var(--sem-success)]">
            {message}
          </div>
        ) : null}

        {showCreate && canCreate ? (
          <form
            onSubmit={handleCreateAssessment}
            className="mt-5 grid gap-4 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4 md:grid-cols-2"
          >
            <div>
              <label className="block text-[12px] font-medium">Unit organisasi</label>
              <select
                value={orgUnitId}
                onChange={(e) => setOrgUnitId(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              >
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code} — {u.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-medium">Versi framework</label>
              <select
                value={frameworkVersionId}
                onChange={(e) => setFrameworkVersionId(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              >
                {frameworks.map((fw) => (
                  <option key={fw.id} value={fw.id}>
                    {fw.name} ({fw.versionLabel})
                    {fw.isHistoricalComparator ? " — Historical Comparator" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium">Judul program asesmen</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                minLength={5}
                placeholder="Contoh: Tinjauan Kesiapan Kontrol Operasional Lab Semester Ganjil 2026"
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium">Periode mulai</label>
              <input
                type="date"
                value={periodStart}
                onChange={(e) => setPeriodStart(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div>
              <label className="block text-[12px] font-medium">Periode selesai</label>
              <input
                type="date"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
                required
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium">Tujuan asesmen</label>
              <textarea
                value={purpose}
                onChange={(e) => setPurpose(e.target.value)}
                required
                minLength={10}
                rows={2}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[13px]"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[12px] font-medium">Deskripsi ruang lingkup</label>
              <textarea
                value={scopeDescription}
                onChange={(e) => setScopeDescription(e.target.value)}
                required
                minLength={10}
                rows={2}
                className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[13px]"
              />
            </div>
            <div className="flex gap-2 md:col-span-2">
              <button
                type="submit"
                disabled={submitting}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white"
              >
                {submitting ? "Menyimpan..." : "Simpan program asesmen"}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
              >
                Batal
              </button>
            </div>
          </form>
        ) : null}

        <div className="mt-5 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                <th className="px-3.5 py-3 font-medium">Kode</th>
                <th className="px-3.5 py-3 font-medium">Program asesmen</th>
                <th className="px-3.5 py-3 font-medium">Framework</th>
                <th className="px-3.5 py-3 font-medium">Assessor</th>
                <th className="px-3.5 py-3 font-medium">Periode</th>
                <th className="px-3.5 py-3 font-medium">Kriteria / Celah / Rek.</th>
                <th className="px-3.5 py-3 font-medium">Status</th>
                <th className="px-3.5 py-3 font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-3.5 py-8 text-center text-[var(--text-muted)]"
                  >
                    Memuat program asesmen...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="px-3.5 py-8 text-center text-[var(--text-muted)]"
                  >
                    Belum ada program asesmen tata kelola pada unit Anda.
                  </td>
                </tr>
              ) : (
                items.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-[var(--border-hairline)] hover:bg-[var(--bg-raised)]/40"
                  >
                    <td className="px-3.5 py-3.5 font-mono text-[12px]">
                      <Link
                        href={`/assessments/${row.id}`}
                        className="text-[var(--accent-primary)] hover:underline"
                      >
                        {row.assessmentCode}
                      </Link>
                    </td>
                    <td className="px-3.5 py-3.5">
                      <Link
                        href={`/assessments/${row.id}`}
                        className="font-medium hover:underline"
                      >
                        {row.title}
                      </Link>
                      <p className="text-[12px] text-[var(--text-muted)]">
                        {row.orgUnit.code}
                      </p>
                    </td>
                    <td className="px-3.5 py-3.5 text-[12px]">
                      {row.frameworkVersion.name} ({row.frameworkVersion.versionLabel})
                    </td>
                    <td className="px-3.5 py-3.5 text-[12px]">
                      {row.assessor.fullName}
                    </td>
                    <td className="px-3.5 py-3.5 font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                      {formatShortDate(row.periodStart)} s.d.{" "}
                      {formatShortDate(row.periodEnd)}
                    </td>
                    <td className="px-3.5 py-3.5 font-mono text-[12px] tabular-nums">
                      {row._count.controlReviews} / {row._count.gaps} /{" "}
                      {row._count.recommendations}
                    </td>
                    <td className="px-3.5 py-3.5">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium ${m7BadgeClass(
                          row.status,
                        )}`}
                      >
                        {ASSESSMENT_STATUS_LABELS[row.status] ?? row.status}
                      </span>
                    </td>
                    <td className="px-3.5 py-3.5">
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/assessments/${row.id}`}
                          className="text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                        >
                          Ruang kerja
                        </Link>
                        {auth.permissions.includes("m7.reports.export") ? (
                          <Link
                            href={`/assessments/${row.id}/report`}
                            className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] px-2 py-1 text-[12px]"
                          >
                            <FileBarChart2
                              aria-hidden="true"
                              className="h-3.5 w-3.5"
                              strokeWidth={1.5}
                            />
                            <span>Laporan</span>
                          </Link>
                        ) : null}
                      </div>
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

export default function AssessmentsPage() {
  return (
    <AppShell
      title="Asesmen tata kelola"
      description="Structured Control-Evidence & Traceability Review berbasis bukti operasional F0–M6 dengan pemisahan versi framework."
      requiredPermission="m7.assessments.read"
    >
      {(auth) => <AssessmentsWorkspace auth={auth} />}
    </AppShell>
  );
}
