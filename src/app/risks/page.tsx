"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface RiskCategoryItem {
  id: string;
  code: string;
  name: string;
}

interface ScaleEntry {
  score: number;
  label: string;
}

interface RatingMethodItem {
  id: string;
  name: string;
  version: string;
  likelihoodScaleJson: ScaleEntry[];
  impactScaleJson: ScaleEntry[];
}

interface OrgUnitItem {
  id: string;
  code: string;
  name: string;
}

interface AssetRef {
  id: string;
  assetTag: string;
  name: string;
}

interface ServiceRef {
  id: string;
  code: string;
  name: string;
}

interface IncidentRef {
  id: string;
  incidentNo: string;
  title: string;
}

interface UserRef {
  id: string;
  fullName: string;
  email: string;
}

interface RiskListItem {
  id: string;
  riskCode: string;
  title: string;
  status: string;
  inherentScore: number;
  inherentLevel: string;
  residualScore: number | null;
  residualLevel: string | null;
  currentLevel: string;
  isGovernanceGap: boolean;
  dueDate: string | null;
  orgUnit: { code: string; name: string };
  category: { code: string; name: string };
  relatedAsset: { id: string; assetTag: string; name: string } | null;
  relatedService: { id: string; code: string; name: string } | null;
  relatedIncident: { id: string; incidentNo: string; title: string } | null;
  owners: Array<{ user: { fullName: string } }>;
  _count: { assessments: number; treatments: number };
}

interface RiskReportData {
  totals: {
    totalRisks: number;
    governanceGapCount: number;
    withResidualAssessmentCount: number;
    totalTreatments: number;
    completedTreatments: number;
    overdueTreatments: number;
  };
  byLevel: { LOW: number; MEDIUM: number; HIGH: number; CRITICAL: number };
}

function levelBadgeClass(level: string): string {
  switch (level) {
    case "CRITICAL":
      return "border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 text-[var(--sem-danger)]";
    case "HIGH":
      return "border-[var(--sem-warning)]/40 bg-[var(--sem-warning)]/10 text-[var(--sem-warning)]";
    case "MEDIUM":
      return "border-[var(--accent-primary)]/40 bg-[var(--accent-primary)]/10 text-[var(--accent-primary)]";
    default:
      return "border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)]";
  }
}

function RiskRegisterWorkspace({ auth }: { auth: AuthMeData }) {
  const canCreate = auth.permissions.includes("m4.risks.create");
  const [items, setItems] = useState<RiskListItem[]>([]);
  const [report, setReport] = useState<RiskReportData | null>(null);
  const [categories, setCategories] = useState<RiskCategoryItem[]>([]);
  const [methods, setMethods] = useState<RatingMethodItem[]>([]);
  const [units, setUnits] = useState<OrgUnitItem[]>([]);
  const [assets, setAssets] = useState<AssetRef[]>([]);
  const [services, setServices] = useState<ServiceRef[]>([]);
  const [incidents, setIncidents] = useState<IncidentRef[]>([]);
  const [users, setUsers] = useState<UserRef[]>([]);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [levelFilter, setLevelFilter] = useState("");
  const [gapOnly, setGapOnly] = useState(false);

  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [orgUnitId, setOrgUnitId] = useState(auth.defaultUnitId ?? "");
  const [riskCode, setRiskCode] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [ratingMethodId, setRatingMethodId] = useState("");
  const [relatedAssetId, setRelatedAssetId] = useState("");
  const [relatedServiceId, setRelatedServiceId] = useState("");
  const [relatedIncidentId, setRelatedIncidentId] = useState("");
  const [ownerId, setOwnerId] = useState("");
  const [title, setTitle] = useState("");
  const [cause, setCause] = useState("");
  const [riskEvent, setRiskEvent] = useState("");
  const [impactDescription, setImpactDescription] = useState("");
  const [inherentLikelihood, setInherentLikelihood] = useState(3);
  const [inherentImpact, setInherentImpact] = useState(3);
  const [assessmentRationale, setAssessmentRationale] = useState("");
  const [dueDate, setDueDate] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (statusFilter) qs.set("status", statusFilter);
      if (levelFilter) qs.set("currentLevel", levelFilter);
      if (gapOnly) qs.set("isGovernanceGap", "true");

      const [risksRes, reportRes] = await Promise.all([
        fetch(`/api/v1/risks?${qs.toString()}`, { credentials: "same-origin" }),
        fetch("/api/v1/risks/report", { credentials: "same-origin" }),
      ]);
      const risksJson = (await risksRes.json()) as {
        data?: RiskListItem[];
        error?: { message?: string };
      };
      if (!risksRes.ok) {
        setError(risksJson.error?.message ?? "Gagal memuat register risiko.");
      } else {
        setItems(risksJson.data ?? []);
      }

      if (reportRes.ok) {
        const reportJson = (await reportRes.json()) as { data?: RiskReportData };
        setReport(reportJson.data ?? null);
      }
    } catch {
      setError("Gagal terhubung ke server untuk memuat data risiko.");
    } finally {
      setLoading(false);
    }
  }, [gapOnly, levelFilter, search, statusFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/risk-categories", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/risk-methods", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/organizations", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: null },
      ),
      fetch("/api/v1/assets?pageSize=100", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/services?pageSize=100", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/incidents?pageSize=100", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/users?pageSize=100", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
    ])
      .then(([catJ, metJ, orgJ, assetJ, srvJ, incJ, usrJ]) => {
        const cats = (catJ.data ?? []) as RiskCategoryItem[];
        const mets = (metJ.data ?? []) as RatingMethodItem[];
        setCategories(cats);
        setMethods(mets);
        if (cats.length > 0 && !categoryId) setCategoryId(cats[0]!.id);
        if (mets.length > 0 && !ratingMethodId) setRatingMethodId(mets[0]!.id);

        const orgUnits = ((orgJ.data?.units ?? []) as OrgUnitItem[]);
        setUnits(orgUnits);
        if (!orgUnitId && orgUnits.length > 0) setOrgUnitId(orgUnits[0]!.id);

        setAssets((assetJ.data ?? []) as AssetRef[]);
        setServices((srvJ.data ?? []) as ServiceRef[]);
        setIncidents((incJ.data ?? []) as IncidentRef[]);
        setUsers((usrJ.data ?? []) as UserRef[]);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreateRisk(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/risks", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgUnitId,
          riskCode,
          categoryId,
          ratingMethodId,
          relatedAssetId: relatedAssetId || null,
          relatedServiceId: relatedServiceId || null,
          relatedIncidentId: relatedIncidentId || null,
          title,
          cause,
          riskEvent,
          impactDescription,
          inherentLikelihood: Number(inherentLikelihood),
          inherentImpact: Number(inherentImpact),
          assessmentRationale,
          ownerId: ownerId || null,
          dueDate: dueDate || null,
        }),
      });
      const json = (await res.json()) as {
        data?: { risk?: { riskCode: string } };
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal mendaftarkan risiko baru.");
        return;
      }
      setMessage(
        `Risiko ${json.data?.risk?.riskCode ?? riskCode} berhasil didaftarkan dan dinilai.`,
      );
      setShowForm(false);
      setRiskCode("");
      setTitle("");
      setCause("");
      setRiskEvent("");
      setImpactDescription("");
      setAssessmentRationale("");
      await loadData();
    } catch {
      setError("Kesalahan jaringan saat menyimpan risiko.");
    } finally {
      setSubmitting(false);
    }
  }

  const activeMethod = methods.find((m) => m.id === ratingMethodId) ?? methods[0];

  return (
    <div className="space-y-6">
      {report ? (
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">Total risiko tercatat</p>
            <p className="mt-1 font-mono text-[24px] font-medium text-[var(--text-primary)]">
              {report.totals.totalRisks}
            </p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">High &amp; Critical</p>
            <p className="mt-1 font-mono text-[24px] font-medium text-[var(--sem-warning)]">
              {report.byLevel.HIGH + report.byLevel.CRITICAL}
            </p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">Celah tata kelola (BR-RULE-14)</p>
            <p className="mt-1 font-mono text-[24px] font-medium text-[var(--sem-danger)]">
              {report.totals.governanceGapCount}
            </p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">Treatment terlambat</p>
            <p className="mt-1 font-mono text-[24px] font-medium text-[var(--text-primary)]">
              {report.totals.overdueTreatments}
            </p>
          </div>
        </section>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode atau judul risiko..."
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
            />
            <select
              aria-label="Filter status risiko"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              <option value="">Semua status</option>
              <option value="IDENTIFIED">IDENTIFIED</option>
              <option value="ASSESSED">ASSESSED</option>
              <option value="TREATING">TREATING</option>
              <option value="MONITORING">MONITORING</option>
              <option value="CLOSED">CLOSED</option>
              <option value="ACCEPTED">ACCEPTED</option>
            </select>
            <select
              aria-label="Filter level risiko"
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              <option value="">Semua level</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
            <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={gapOnly}
                onChange={(e) => setGapOnly(e.target.checked)}
              />
              <span>Hanya celah tata kelola</span>
            </label>
          </div>

          {canCreate ? (
            <button
              type="button"
              onClick={() => setShowForm((prev) => !prev)}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] hover:bg-[var(--accent-primary-hover)]"
            >
              {showForm ? "Tutup formulir" : "Daftarkan risiko baru"}
            </button>
          ) : null}
        </div>

        {error ? (
          <p className="mt-3 rounded-[8px] border border-[var(--sem-danger)]/30 bg-[var(--sem-danger)]/10 px-3 py-2 text-[13px] text-[var(--sem-danger)]">
            {error}
          </p>
        ) : null}
        {message ? (
          <p className="mt-3 rounded-[8px] border border-[var(--sem-success)]/30 bg-[var(--sem-success)]/10 px-3 py-2 text-[13px] text-[var(--sem-success)]">
            {message}
          </p>
        ) : null}

        {showForm && canCreate ? (
          <form
            onSubmit={handleCreateRisk}
            className="mt-4 space-y-4 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-4"
          >
            <h2 className="text-[15px] font-medium">Registrasi &amp; Penilaian Inherent Risiko</h2>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Unit Organisasi</label>
                <select
                  required
                  value={orgUnitId}
                  onChange={(e) => setOrgUnitId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.code} — {u.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Kode Risiko</label>
                <input
                  required
                  value={riskCode}
                  onChange={(e) => setRiskCode(e.target.value)}
                  placeholder="RSK-LAB01-001"
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Kategori Risiko</label>
                <select
                  required
                  value={categoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Judul Risiko</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Kegagalan cadangan daya UPS pada server praktikum"
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">
                  Metode Penilaian Aktif (BR-RULE-13)
                </label>
                <select
                  required
                  value={ratingMethodId}
                  onChange={(e) => setRatingMethodId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  {methods.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} (v{m.version})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Penyebab (Cause)</label>
                <textarea
                  required
                  rows={2}
                  value={cause}
                  onChange={(e) => setCause(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Peristiwa Risiko (Event)</label>
                <textarea
                  required
                  rows={2}
                  value={riskEvent}
                  onChange={(e) => setRiskEvent(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Deskripsi Dampak</label>
                <textarea
                  required
                  rows={2}
                  value={impactDescription}
                  onChange={(e) => setImpactDescription(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Aset Terkait (M2 — opsional)</label>
                <select
                  value={relatedAssetId}
                  onChange={(e) => setRelatedAssetId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="">Tidak ditautkan</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Layanan Terkait (M2 — opsional)</label>
                <select
                  value={relatedServiceId}
                  onChange={(e) => setRelatedServiceId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="">Tidak ditautkan</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Insiden Terkait (M3 — opsional)</label>
                <select
                  value={relatedIncidentId}
                  onChange={(e) => setRelatedIncidentId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="">Tidak ditautkan</option>
                  {incidents.map((inc) => (
                    <option key={inc.id} value={inc.id}>
                      {inc.incidentNo} — {inc.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Inherent Likelihood</label>
                <select
                  value={inherentLikelihood}
                  onChange={(e) => setInherentLikelihood(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  {(activeMethod?.likelihoodScaleJson ?? [
                    { score: 1, label: "1" },
                    { score: 2, label: "2" },
                    { score: 3, label: "3" },
                    { score: 4, label: "4" },
                    { score: 5, label: "5" },
                  ]).map((s) => (
                    <option key={s.score} value={s.score}>
                      {s.score} — {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Inherent Impact</label>
                <select
                  value={inherentImpact}
                  onChange={(e) => setInherentImpact(Number(e.target.value))}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  {(activeMethod?.impactScaleJson ?? [
                    { score: 1, label: "1" },
                    { score: 2, label: "2" },
                    { score: 3, label: "3" },
                    { score: 4, label: "4" },
                    { score: 5, label: "5" },
                  ]).map((s) => (
                    <option key={s.score} value={s.score}>
                      {s.score} — {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Pemilik Risiko Awal (opsional)</label>
                <select
                  value={ownerId}
                  onChange={(e) => setOwnerId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="">Belum ditetapkan (memicu gap flag)</option>
                  {users.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Target Tinjauan (opsional)</label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[12px] text-[var(--text-secondary)]">
                Rasional Penilaian Inherent (wajib terdokumentasi)
              </label>
              <textarea
                required
                rows={2}
                value={assessmentRationale}
                onChange={(e) => setAssessmentRationale(e.target.value)}
                placeholder="Dasar empiris penetapan skor likelihood dan impact awal..."
                className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
              >
                {submitting ? "Menyimpan..." : "Simpan risiko"}
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3 font-medium">Kode &amp; Risiko</th>
              <th className="px-4 py-3 font-medium">Kategori / Unit</th>
              <th className="px-4 py-3 font-medium">Inherent / Residual</th>
              <th className="px-4 py-3 font-medium">Pemilik &amp; Keterkaitan</th>
              <th className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                  Memuat register risiko...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                  Belum ada catatan risiko pada cakupan filter ini.
                </td>
              </tr>
            ) : (
              items.map((r) => (
                <tr key={r.id} className="hover:bg-[var(--bg-raised)]/50">
                  <td className="px-4 py-3">
                    <Link
                      href={`/risks/${r.id}`}
                      className="font-mono text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      {r.riskCode}
                    </Link>
                    <p className="mt-0.5 font-medium text-[var(--text-primary)]">{r.title}</p>
                    {r.isGovernanceGap ? (
                      <span className="mt-1 inline-block rounded-[6px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-2 py-0.5 text-[11px] text-[var(--sem-danger)]">
                        Governance Gap (BR-RULE-14)
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-secondary)]">
                    <p>{r.category.code} — {r.category.name}</p>
                    <p className="text-[12px] text-[var(--text-muted)]">{r.orgUnit.code}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-[6px] border px-2 py-0.5 font-mono text-[11px] ${levelBadgeClass(r.currentLevel)}`}
                    >
                      {r.currentLevel}
                    </span>
                    <p className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                      Inh: {r.inherentScore} ({r.inherentLevel})
                      {r.residualScore !== null
                        ? ` · Res: ${r.residualScore} (${r.residualLevel})`
                        : " · Res: belum dinilai"}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-[12px] text-[var(--text-secondary)]">
                    <p>
                      Pemilik:{" "}
                      {r.owners.length > 0 ? (
                        r.owners[0]!.user.fullName
                      ) : (
                        <span className="text-[var(--sem-danger)]">Belum ditetapkan</span>
                      )}
                    </p>
                    <p className="mt-0.5 text-[var(--text-muted)]">
                      {[
                        r.relatedAsset ? `Aset ${r.relatedAsset.assetTag}` : null,
                        r.relatedService ? `Layanan ${r.relatedService.code}` : null,
                        r.relatedIncident ? `Insiden ${r.relatedIncident.incidentNo}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Tanpa tautan M2/M3"}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-block rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2 py-0.5 font-mono text-[11px]">
                      {r.status}
                    </span>
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                      {r._count.assessments} asesmen · {r._count.treatments} treatment
                    </p>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export default function RisksPage() {
  return (
    <AppShell
      title="Register Risiko TI (M4)"
      description="Identifikasi, penilaian inherent & residual berbasis metode aktif, kepemilikan, keterkaitan aset/layanan/insiden, dan penanganan risiko."
      requiredPermission="m4.risks.read"
    >
      {(auth) => <RiskRegisterWorkspace auth={auth} />}
    </AppShell>
  );
}
