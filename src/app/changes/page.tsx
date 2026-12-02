"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface OrgUnitRef {
  id: string;
  code: string;
  name: string;
}

interface AssetRef {
  id: string;
  assetTag: string;
  name: string;
  status: string;
}

interface ServiceRef {
  id: string;
  code: string;
  name: string;
  status: string;
}

interface RiskRef {
  id: string;
  riskCode: string;
  title: string;
  currentLevel: string;
}

interface IncidentRef {
  id: string;
  incidentNo: string;
  title: string;
}

interface ChangeItem {
  id: string;
  changeNo: string;
  changeType: string;
  title: string;
  riskLevel: string;
  status: string;
  scheduledStart: string | null;
  scheduledEnd: string | null;
  orgUnit: { code: string; name: string };
  proposer: { fullName: string };
  owner: { fullName: string } | null;
  relatedRisk: { riskCode: string; currentLevel: string } | null;
  _count: { impactedAssets: number; approvals: number; implementations: number };
}

interface ChangeSummary {
  totals: {
    totalChanges: number;
    awaitingApprovalCount: number;
    activeImplementationCount: number;
    rolledBackCount: number;
    closedCount: number;
    configurationEventCount: number;
  };
}

function statusPillClass(status: string): string {
  switch (status) {
    case "APPROVED":
    case "IMPLEMENTED":
    case "CLOSED":
      return "border-[var(--sem-success)]/40 bg-[var(--sem-success)]/10 text-[var(--sem-success)]";
    case "REJECTED":
    case "FAILED":
    case "ROLLED_BACK":
      return "border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 text-[var(--sem-danger)]";
    case "SUBMITTED":
    case "UNDER_REVIEW":
    case "REVISION_REQUIRED":
      return "border-[var(--sem-warning)]/40 bg-[var(--sem-warning)]/10 text-[var(--sem-warning)]";
    default:
      return "border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[var(--text-secondary)]";
  }
}

function ChangesWorkspace({ auth }: { auth: AuthMeData }) {
  const canCreate = auth.permissions.includes("m5.change.create");
  const [items, setItems] = useState<ChangeItem[]>([]);
  const [summary, setSummary] = useState<ChangeSummary | null>(null);
  const [units, setUnits] = useState<OrgUnitRef[]>([]);
  const [assets, setAssets] = useState<AssetRef[]>([]);
  const [services, setServices] = useState<ServiceRef[]>([]);
  const [risks, setRisks] = useState<RiskRef[]>([]);
  const [incidents, setIncidents] = useState<IncidentRef[]>([]);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [riskFilter, setRiskFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [orgUnitId, setOrgUnitId] = useState(auth.defaultUnitId ?? "");
  const [changeType, setChangeType] = useState("NORMAL");
  const [riskLevel, setRiskLevel] = useState("MEDIUM");
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [scopeDescription, setScopeDescription] = useState("");
  const [impactAnalysis, setImpactAnalysis] = useState("");
  const [implementationPlan, setImplementationPlan] = useState("");
  const [testPlan, setTestPlan] = useState("");
  const [rollbackPlan, setRollbackPlan] = useState("");
  const [relatedRiskId, setRelatedRiskId] = useState("");
  const [relatedIncidentId, setRelatedIncidentId] = useState("");
  const [selectedAssetId, setSelectedAssetId] = useState("");
  const [selectedServiceId, setSelectedServiceId] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("search", search.trim());
      if (statusFilter) qs.set("status", statusFilter);
      if (typeFilter) qs.set("changeType", typeFilter);
      if (riskFilter) qs.set("riskLevel", riskFilter);

      const [chgRes, sumRes] = await Promise.all([
        fetch(`/api/v1/changes?${qs.toString()}`, { credentials: "same-origin" }),
        fetch("/api/v1/changes/summary", { credentials: "same-origin" }),
      ]);
      const chgJson = (await chgRes.json()) as {
        data?: ChangeItem[];
        error?: { message?: string };
      };
      if (!chgRes.ok) {
        setError(chgJson.error?.message ?? "Gagal memuat daftar permintaan perubahan.");
      } else {
        setItems(chgJson.data ?? []);
      }

      if (sumRes.ok) {
        const sumJson = (await sumRes.json()) as { data?: ChangeSummary };
        setSummary(sumJson.data ?? null);
      }
    } catch {
      setError("Gagal terhubung ke server untuk memuat perubahan TI.");
    } finally {
      setLoading(false);
    }
  }, [riskFilter, search, statusFilter, typeFilter]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/organizations", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: null },
      ),
      fetch("/api/v1/assets?pageSize=100", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/services?pageSize=100", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/risks?pageSize=100", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
      fetch("/api/v1/incidents?pageSize=100", { credentials: "same-origin" }).then((r) =>
        r.ok ? r.json() : { data: [] },
      ),
    ])
      .then(([orgJ, assetJ, svcJ, riskJ, incJ]) => {
        const orgUnits = (orgJ.data?.units ?? []) as OrgUnitRef[];
        setUnits(orgUnits);
        if (!orgUnitId && orgUnits.length > 0) setOrgUnitId(orgUnits[0]!.id);
        setAssets(((assetJ.data ?? []) as AssetRef[]).filter((a) => a.status !== "RETIRED"));
        setServices(((svcJ.data ?? []) as ServiceRef[]).filter((s) => s.status !== "RETIRED"));
        setRisks((riskJ.data ?? []) as RiskRef[]);
        setIncidents((incJ.data ?? []) as IncidentRef[]);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const impactedResources: Array<{ assetId?: string; serviceId?: string }> = [];
      if (selectedAssetId) impactedResources.push({ assetId: selectedAssetId });
      if (selectedServiceId) impactedResources.push({ serviceId: selectedServiceId });

      const res = await fetch("/api/v1/changes", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgUnitId,
          changeType,
          riskLevel,
          title,
          reason,
          scopeDescription,
          impactAnalysis,
          implementationPlan: implementationPlan || null,
          testPlan: testPlan || null,
          rollbackPlan: rollbackPlan || null,
          relatedRiskId: relatedRiskId || null,
          relatedIncidentId: relatedIncidentId || null,
          impactedResources,
        }),
      });
      const json = (await res.json()) as {
        data?: { changeNo: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal membuat permintaan perubahan.");
        return;
      }
      setMessage(`Permintaan perubahan ${json.data?.changeNo ?? ""} berhasil disimpan sebagai DRAFT.`);
      setShowForm(false);
      setTitle("");
      setReason("");
      setScopeDescription("");
      setImpactAnalysis("");
      setImplementationPlan("");
      setTestPlan("");
      setRollbackPlan("");
      await loadData();
    } catch {
      setError("Kesalahan jaringan saat menyimpan perubahan.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      {summary ? (
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">Total perubahan tercatat</p>
            <p className="mt-1 font-mono text-[24px] font-medium">{summary.totals.totalChanges}</p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">Menunggu persetujuan</p>
            <p className="mt-1 font-mono text-[24px] font-medium text-[var(--sem-warning)]">
              {summary.totals.awaitingApprovalCount}
            </p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">Terjadwal &amp; implementasi</p>
            <p className="mt-1 font-mono text-[24px] font-medium text-[var(--accent-primary)]">
              {summary.totals.activeImplementationCount}
            </p>
          </div>
          <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <p className="text-[12px] text-[var(--text-muted)]">Event konfigurasi aset</p>
            <p className="mt-1 font-mono text-[24px] font-medium">
              {summary.totals.configurationEventCount}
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
              placeholder="Cari nomor CHG- atau judul..."
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
            />
            <select
              aria-label="Filter status perubahan"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              <option value="">Semua status</option>
              <option value="DRAFT">DRAFT</option>
              <option value="SUBMITTED">SUBMITTED</option>
              <option value="UNDER_REVIEW">UNDER_REVIEW</option>
              <option value="REVISION_REQUIRED">REVISION_REQUIRED</option>
              <option value="APPROVED">APPROVED</option>
              <option value="REJECTED">REJECTED</option>
              <option value="SCHEDULED">SCHEDULED</option>
              <option value="IMPLEMENTING">IMPLEMENTING</option>
              <option value="IMPLEMENTED">IMPLEMENTED</option>
              <option value="ROLLED_BACK">ROLLED_BACK</option>
              <option value="CLOSED">CLOSED</option>
            </select>
            <select
              aria-label="Filter klasifikasi perubahan"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              <option value="">Semua tipe</option>
              <option value="STANDARD">STANDARD</option>
              <option value="NORMAL">NORMAL</option>
              <option value="EMERGENCY">EMERGENCY</option>
            </select>
            <select
              aria-label="Filter level risiko perubahan"
              value={riskFilter}
              onChange={(e) => setRiskFilter(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              <option value="">Semua risiko</option>
              <option value="CRITICAL">CRITICAL</option>
              <option value="HIGH">HIGH</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="LOW">LOW</option>
            </select>
          </div>

          {canCreate ? (
            <button
              type="button"
              onClick={() => setShowForm((p) => !p)}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
            >
              {showForm ? "Tutup formulir" : "Ajukan perubahan baru"}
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
            onSubmit={handleCreate}
            className="mt-4 space-y-4 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-page)] p-4"
          >
            <h2 className="text-[15px] font-medium">Pembuatan Draft Permintaan Perubahan (M5)</h2>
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
                <label className="block text-[12px] text-[var(--text-secondary)]">Klasifikasi Perubahan</label>
                <select
                  value={changeType}
                  onChange={(e) => setChangeType(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="STANDARD">STANDARD (Low/Medium terstandar)</option>
                  <option value="NORMAL">NORMAL (Perubahan terencana penuh)</option>
                  <option value="EMERGENCY">EMERGENCY (Perubahan darurat teraudit)</option>
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Tingkat Risiko Perubahan</label>
                <select
                  value={riskLevel}
                  onChange={(e) => setRiskLevel(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM (BR-RULE-15 wajib test &amp; rollback plan)</option>
                  <option value="HIGH">HIGH (wajib tautan risiko M4)</option>
                  <option value="CRITICAL">CRITICAL (wajib tautan risiko M4)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[12px] text-[var(--text-secondary)]">Judul Perubahan</label>
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Pembaruan firmware switch inti dan segmentasi VLAN Lab 01"
                className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Justifikasi &amp; Alasan</label>
                <textarea
                  required
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Ruang Lingkup Perubahan</label>
                <textarea
                  required
                  rows={2}
                  value={scopeDescription}
                  onChange={(e) => setScopeDescription(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Analisis Dampak</label>
                <textarea
                  required
                  rows={2}
                  value={impactAnalysis}
                  onChange={(e) => setImpactAnalysis(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Rencana Implementasi</label>
                <textarea
                  rows={2}
                  value={implementationPlan}
                  onChange={(e) => setImplementationPlan(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Rencana Pengujian (Test Plan)</label>
                <textarea
                  rows={2}
                  value={testPlan}
                  onChange={(e) => setTestPlan(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Rencana Rollback</label>
                <textarea
                  rows={2}
                  value={rollbackPlan}
                  onChange={(e) => setRollbackPlan(e.target.value)}
                  className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[13px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Aset Terdampak (M2)</label>
                <select
                  value={selectedAssetId}
                  onChange={(e) => setSelectedAssetId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="">Pilih aset...</option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag} — {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Layanan Terdampak (M2)</label>
                <select
                  value={selectedServiceId}
                  onChange={(e) => setSelectedServiceId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="">Pilih layanan...</option>
                  {services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Risiko Terkait (M4)</label>
                <select
                  value={relatedRiskId}
                  onChange={(e) => setRelatedRiskId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[13px]"
                >
                  <option value="">Tidak ditautkan</option>
                  {risks.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.riskCode} ({r.currentLevel}) — {r.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[12px] text-[var(--text-secondary)]">Insiden Pemicu (M3 opsional)</label>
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

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submitting}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
              >
                {submitting ? "Menyimpan..." : "Simpan draft perubahan"}
              </button>
            </div>
          </form>
        ) : null}
      </section>

      <section className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead className="border-b border-[var(--border-hairline)] bg-[var(--bg-raised)] text-[12px] text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3 font-medium">Nomor &amp; Perubahan</th>
              <th className="px-4 py-3 font-medium">Klasifikasi / Risiko</th>
              <th className="px-4 py-3 font-medium">Pemohon &amp; Pelaksana</th>
              <th className="px-4 py-3 font-medium">Dampak &amp; Jadwal</th>
              <th className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                  Memuat daftar permintaan perubahan...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-[var(--text-muted)]">
                  Belum ada permintaan perubahan pada cakupan ini.
                </td>
              </tr>
            ) : (
              items.map((c) => (
                <tr key={c.id} className="hover:bg-[var(--bg-raised)]/50">
                  <td className="px-4 py-3">
                    <Link
                      href={`/changes/${c.id}`}
                      className="font-mono text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                    >
                      {c.changeNo}
                    </Link>
                    <p className="mt-0.5 font-medium text-[var(--text-primary)]">{c.title}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{c.orgUnit.code}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-mono text-[12px]">{c.changeType}</span>
                    <p className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                      Risiko: {c.riskLevel}
                      {c.relatedRisk ? ` · ${c.relatedRisk.riskCode}` : ""}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-[12px] text-[var(--text-secondary)]">
                    <p>Pemohon: {c.proposer.fullName}</p>
                    <p className="text-[var(--text-muted)]">
                      Pelaksana: {c.owner?.fullName ?? "Belum ditetapkan"}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-[12px] text-[var(--text-muted)]">
                    <p>{c._count.impactedAssets} objek terdampak · {c._count.approvals} approval</p>
                    <p>
                      {c.scheduledStart
                        ? new Date(c.scheduledStart).toLocaleString("id-ID")
                        : "Belum dijadwalkan"}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-[6px] border px-2 py-0.5 font-mono text-[11px] ${statusPillClass(c.status)}`}
                    >
                      {c.status}
                    </span>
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

export default function ChangesPage() {
  return (
    <AppShell
      title="Manajemen Perubahan TI (M5)"
      description="Pengajuan perubahan terkendali, analisis dampak aset/layanan/risiko, persetujuan ber-SoD, penjadwalan, pengujian, rollback, dan riwayat konfigurasi."
      requiredPermission="m5.change.read"
    >
      {(auth) => <ChangesWorkspace auth={auth} />}
    </AppShell>
  );
}
