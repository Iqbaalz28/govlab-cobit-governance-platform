"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  DATA_QUALITY_LABELS,
  formatMetricOrNa,
  KPI_ACHIEVEMENT_LABELS,
  KPI_ACHIEVEMENT_TONES,
  KPI_FORMULA_OPTIONS,
} from "@/components/m8/m8-labels";

interface KpiCalculationRow {
  readonly id: string;
  readonly calculationCode: string;
  readonly formulaVersion: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly sourceRecordCount: number;
  readonly eligibleRecordCount: number;
  readonly excludedRecordCount: number;
  readonly computedValue: string | number | null;
  readonly unit: string;
  readonly targetSnapshot: string | number | null;
  readonly achievementStatus: string;
  readonly dataQualityStatus: string;
  readonly calculationStatus: string;
  readonly computedAt: string;
  readonly supersedesCalculation?: { readonly calculationCode: string } | null;
}

interface KpiItem {
  readonly id: string;
  readonly kpiCode: string;
  readonly version: number;
  readonly name: string;
  readonly description: string;
  readonly category: string;
  readonly formulaKey: string;
  readonly formulaText: string;
  readonly formulaVersion: string;
  readonly unit: string;
  readonly periodType: string;
  readonly targetValue: string | number | null;
  readonly warningThreshold: string | number | null;
  readonly criticalThreshold: string | number | null;
  readonly targetDirection: string;
  readonly isActive: boolean;
  readonly orgUnit: { readonly id: string; readonly code: string; readonly name: string };
  readonly owner: { readonly id: string; readonly fullName: string };
  readonly governanceMappings: ReadonlyArray<{
    readonly id: string;
    readonly governanceMapping: { readonly id: string; readonly traceCode: string; readonly moduleCode: string };
  }>;
  readonly calculations: ReadonlyArray<KpiCalculationRow>;
}

interface OrgUnitOption {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

interface GovMappingOption {
  readonly id: string;
  readonly traceCode: string;
  readonly moduleCode: string;
  readonly controlMechanism: string;
}

function KpisContent({ auth }: { readonly auth: AuthMeData }) {
  const permSet = new Set(auth.permissions);
  const canManage = permSet.has("m8.kpis.manage");
  const canCalculate = permSet.has("m8.kpis.calculate");
  const canReadMappings = permSet.has("m7.criteria.read");

  const [kpis, setKpis] = useState<KpiItem[]>([]);
  const [units, setUnits] = useState<OrgUnitOption[]>([]);
  const [govMappings, setGovMappings] = useState<GovMappingOption[]>([]);
  const [selectedKpiId, setSelectedKpiId] = useState<string | null>(null);
  const [history, setHistory] = useState<KpiCalculationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create KPI form state
  const [orgUnitId, setOrgUnitId] = useState(auth.defaultUnitId ?? "");
  const [kpiCode, setKpiCode] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [formulaKey, setFormulaKey] = useState<string>(KPI_FORMULA_OPTIONS[0].key);
  const [periodType, setPeriodType] = useState("MONTHLY");
  const [targetValue, setTargetValue] = useState("90");
  const [activateNow, setActivateNow] = useState(true);
  const [saving, setSaving] = useState(false);

  // Inline Edit / Activate KPI state (PATCH /api/v1/kpis/[id])
  const [editTarget, setEditTarget] = useState<{
    id: string;
    kpiCode: string;
    name: string;
    targetValue: string;
    warningThreshold: string;
    criticalThreshold: string;
    isActive: boolean;
  } | null>(null);
  const [updatingKpi, setUpdatingKpi] = useState(false);

  // Inline M:N Governance Mapping linker state (POST /api/v1/kpis/[id]/mappings)
  const [linkTarget, setLinkTarget] = useState<{
    kpiId: string;
    kpiCode: string;
    governanceMappingId: string;
    notes: string;
  } | null>(null);
  const [linkingMapping, setLinkingMapping] = useState(false);

  // Calculation form state
  const [calcDays, setCalcDays] = useState(30);
  const [calcClass, setCalcClass] = useState<"SYNTHETIC_DEMO" | "REAL" | "TEST">("SYNTHETIC_DEMO");
  const [calculatingId, setCalculatingId] = useState<string | null>(null);

  const loadKpis = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const reqs: Promise<Response>[] = [
        fetch("/api/v1/kpis", { credentials: "same-origin" }),
        fetch("/api/v1/org-units", { credentials: "same-origin" }),
      ];
      if (canReadMappings) {
        reqs.push(fetch("/api/v1/governance-mappings", { credentials: "same-origin" }));
      }
      const [kRes, uRes, mRes] = await Promise.all(reqs);
      const kJson = (await kRes!.json()) as { data?: KpiItem[]; error?: { message?: string } };
      if (!kRes!.ok) throw new Error(kJson.error?.message ?? "Gagal memuat katalog KPI.");
      setKpis(kJson.data ?? []);

      if (uRes && uRes.ok) {
        const uJson = (await uRes.json()) as { data?: OrgUnitOption[] };
        const list = uJson.data ?? [];
        setUnits(list);
        if (list.length > 0 && !orgUnitId) setOrgUnitId(list[0]!.id);
      }
      if (mRes && mRes.ok) {
        const mJson = (await mRes.json()) as { data?: GovMappingOption[] };
        setGovMappings(mJson.data ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Terjadi kesalahan.");
    } finally {
      setLoading(false);
    }
  }, [orgUnitId, canReadMappings]);

  const loadHistory = useCallback(async (kpiId: string) => {
    setSelectedKpiId(kpiId);
    const res = await fetch(`/api/v1/kpis/${kpiId}/history`, { credentials: "same-origin" });
    if (res.ok) {
      const j = (await res.json()) as { data?: KpiCalculationRow[] };
      setHistory(j.data ?? []);
    }
  }, []);

  useEffect(() => {
    void loadKpis();
  }, [loadKpis]);

  async function handleCreateKpi(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const spec = KPI_FORMULA_OPTIONS.find((f) => f.key === formulaKey) ?? KPI_FORMULA_OPTIONS[0];
      const parsedTarget = targetValue.trim() === "" ? null : Number(targetValue);
      const res = await fetch("/api/v1/kpis", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orgUnitId,
          kpiCode,
          name,
          description,
          category: spec.category,
          formulaKey: spec.key,
          aggregationMethod: spec.method,
          unit: spec.unit,
          periodType,
          targetValue: parsedTarget,
          targetDirection: spec.direction,
          ownerId: auth.userId,
          isActive: activateNow,
        }),
      });
      const json = (await res.json()) as { data?: { kpiCode: string }; error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal menyimpan KPI.");
      setKpiCode("");
      setName("");
      setDescription("");
      setNotice(`KPI ${json.data?.kpiCode ?? ""} berhasil didaftarkan.`);
      await loadKpis();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal membuat KPI.");
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateKpi(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setUpdatingKpi(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        name: editTarget.name.trim(),
        targetValue: editTarget.targetValue.trim() === "" ? null : Number(editTarget.targetValue),
        warningThreshold:
          editTarget.warningThreshold.trim() === "" ? null : Number(editTarget.warningThreshold),
        criticalThreshold:
          editTarget.criticalThreshold.trim() === "" ? null : Number(editTarget.criticalThreshold),
        isActive: editTarget.isActive,
      };
      const res = await fetch(`/api/v1/kpis/${editTarget.id}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal memperbarui KPI.");
      setNotice(`Konfigurasi KPI ${editTarget.kpiCode} berhasil diperbarui.`);
      setEditTarget(null);
      await loadKpis();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memperbarui KPI.");
    } finally {
      setUpdatingKpi(false);
    }
  }

  async function handleLinkMapping(e: React.FormEvent) {
    e.preventDefault();
    if (!linkTarget || !linkTarget.governanceMappingId) return;
    setLinkingMapping(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/kpis/${linkTarget.kpiId}/mappings`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          governanceMappingId: linkTarget.governanceMappingId,
          notes: linkTarget.notes.trim() || null,
        }),
      });
      const json = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal menautkan governance mapping.");
      setNotice(`KPI ${linkTarget.kpiCode} berhasil ditautkan ke governance mapping.`);
      setLinkTarget(null);
      await loadKpis();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menautkan mapping.");
    } finally {
      setLinkingMapping(false);
    }
  }

  async function handleCalculate(kpiId: string, supersedesCalculationId?: string | null) {
    setCalculatingId(kpiId);
    setError(null);
    setNotice(null);
    try {
      const now = new Date();
      const start = new Date(now.getTime() - calcDays * 24 * 60 * 60 * 1000);
      const res = await fetch("/api/v1/kpis/calculate", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kpiId,
          periodStart: start.toISOString(),
          periodEnd: now.toISOString(),
          referenceTimestamp: now.toISOString(),
          dataClassification: calcClass,
          ...(supersedesCalculationId ? { supersedesCalculationId } : {}),
        }),
      });
      const json = (await res.json()) as {
        data?: { calculationCode: string; dataQualityStatus: string };
        error?: { message?: string };
      };
      if (!res.ok) throw new Error(json.error?.message ?? "Gagal menjalankan kalkulasi KPI.");
      setNotice(
        `Snapshot kalkulasi ${json.data?.calculationCode ?? ""} selesai (${DATA_QUALITY_LABELS[json.data?.dataQualityStatus ?? ""] ?? json.data?.dataQualityStatus}).`,
      );
      await loadKpis();
      await loadHistory(kpiId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal menghitung KPI.");
    } finally {
      setCalculatingId(null);
    }
  }

  return (
    <div className="space-y-6">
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

      {canManage ? (
        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Daftarkan Indikator Kinerja (KPI) Baru
          </h2>
          <p className="mt-1 text-[12px] text-[var(--text-muted)]">
            BR-RULE-22: KPI hanya dapat diaktifkan jika formula, sumber data, satuan, periode, target organisasi, dan pemilik terisi lengkap.
          </p>
          <form onSubmit={handleCreateKpi} className="mt-4 grid gap-3 sm:grid-cols-3">
            <select
              value={orgUnitId}
              onChange={(e) => setOrgUnitId(e.target.value)}
              required
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.code} — {u.name}</option>
              ))}
            </select>
            <input
              type="text"
              placeholder="Kode KPI (mis. KPI-SLA-01)"
              value={kpiCode}
              onChange={(e) => setKpiCode(e.target.value)}
              required
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
            />
            <input
              type="text"
              placeholder="Nama KPI"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
            />
            <select
              value={formulaKey}
              onChange={(e) => setFormulaKey(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px] sm:col-span-2"
            >
              {KPI_FORMULA_OPTIONS.map((f) => (
                <option key={f.key} value={f.key}>{f.label}</option>
              ))}
            </select>
            <select
              value={periodType}
              onChange={(e) => setPeriodType(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
            >
              <option value="WEEKLY">Mingguan</option>
              <option value="MONTHLY">Bulanan</option>
              <option value="QUARTERLY">Kuartalan</option>
              <option value="SEMESTER">Semesteran</option>
              <option value="ANNUAL">Tahunan</option>
            </select>
            <input
              type="text"
              placeholder="Deskripsi operasional KPI"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
              minLength={5}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px] sm:col-span-2"
            />
            <input
              type="number"
              step="0.01"
              placeholder="Target organisasi (kosongkan jika draft)"
              value={targetValue}
              onChange={(e) => setTargetValue(e.target.value)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
            />
            <div className="flex items-center justify-between sm:col-span-3">
              <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={activateNow}
                  onChange={(e) => setActivateNow(e.target.checked)}
                />
                Aktifkan KPI langsung (wajib memenuhi BR-RULE-22)
              </label>
              <button
                type="submit"
                disabled={saving}
                className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
              >
                {saving ? "Menyimpan..." : "Simpan KPI"}
              </button>
            </div>
          </form>
        </section>
      ) : null}

      {/* Inline Edit / Activate KPI Panel (PATCH /api/v1/kpis/[id]) */}
      {canManage && editTarget ? (
        <section className="rounded-[12px] border border-[var(--accent-primary)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
              Ubah &amp; Aktivasi KPI: <span className="font-mono">{editTarget.kpiCode}</span>
            </h2>
            <button
              type="button"
              onClick={() => setEditTarget(null)}
              className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Tutup
            </button>
          </div>
          <form onSubmit={handleUpdateKpi} className="mt-4 grid gap-3 sm:grid-cols-4">
            <input
              type="text"
              required
              minLength={3}
              value={editTarget.name}
              onChange={(e) => setEditTarget({ ...editTarget, name: e.target.value })}
              placeholder="Nama KPI"
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px] sm:col-span-2"
            />
            <input
              type="number"
              step="0.01"
              value={editTarget.targetValue}
              onChange={(e) => setEditTarget({ ...editTarget, targetValue: e.target.value })}
              placeholder="Target organisasi"
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
            />
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.01"
                value={editTarget.warningThreshold}
                onChange={(e) => setEditTarget({ ...editTarget, warningThreshold: e.target.value })}
                placeholder="Warn"
                className="h-9 w-1/2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
              />
              <input
                type="number"
                step="0.01"
                value={editTarget.criticalThreshold}
                onChange={(e) => setEditTarget({ ...editTarget, criticalThreshold: e.target.value })}
                placeholder="Crit"
                className="h-9 w-1/2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px]"
              />
            </div>
            <div className="flex items-center justify-between sm:col-span-4">
              <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={editTarget.isActive}
                  onChange={(e) => setEditTarget({ ...editTarget, isActive: e.target.checked })}
                />
                Status Aktif (memerlukan target valid sesuai BR-RULE-22)
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="h-8 rounded-[8px] border border-[var(--border-hairline)] px-3 text-[13px]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={updatingKpi}
                  className="h-8 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
                >
                  {updatingKpi ? "Menyimpan..." : "Simpan perubahan"}
                </button>
              </div>
            </div>
          </form>
        </section>
      ) : null}

      {/* Inline Governance Mapping M:N Linker Panel (POST /api/v1/kpis/[id]/mappings) */}
      {canManage && canReadMappings && linkTarget ? (
        <section className="rounded-[12px] border border-[var(--accent-primary)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
              Tautkan KPI <span className="font-mono">{linkTarget.kpiCode}</span> ke Governance Mapping (M:N)
            </h2>
            <button
              type="button"
              onClick={() => setLinkTarget(null)}
              className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              Tutup
            </button>
          </div>
          {govMappings.length === 0 ? (
            <p className="mt-3 text-[13px] text-[var(--text-muted)]">
              Belum ada governance mapping terdaftar di M7. Buat pemetaan terlebih dahulu pada halaman Kriteria dan pemetaan.
            </p>
          ) : (
            <form onSubmit={handleLinkMapping} className="mt-4 grid gap-3 sm:grid-cols-3">
              <select
                value={linkTarget.governanceMappingId}
                onChange={(e) =>
                  setLinkTarget({ ...linkTarget, governanceMappingId: e.target.value })
                }
                required
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[13px] sm:col-span-2"
              >
                {govMappings.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.traceCode} ({m.moduleCode}) — {m.controlMechanism.slice(0, 70)}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="Catatan keterkaitan (opsional)"
                maxLength={250}
                value={linkTarget.notes}
                onChange={(e) => setLinkTarget({ ...linkTarget, notes: e.target.value })}
                className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[13px]"
              />
              <div className="flex justify-end gap-2 sm:col-span-3">
                <button
                  type="button"
                  onClick={() => setLinkTarget(null)}
                  className="h-8 rounded-[8px] border border-[var(--border-hairline)] px-3 text-[13px]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={linkingMapping}
                  className="h-8 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
                >
                  {linkingMapping ? "Menautkan..." : "Simpan tautan"}
                </button>
              </div>
            </form>
          )}
        </section>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Katalog KPI ({kpis.length})
          </h2>
          {canCalculate ? (
            <div className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <span>Parameter kalkulasi:</span>
              <select
                value={calcDays}
                onChange={(e) => setCalcDays(Number(e.target.value))}
                className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[12px]"
              >
                <option value={7}>7 hari</option>
                <option value={30}>30 hari</option>
                <option value={90}>90 hari</option>
              </select>
              <select
                value={calcClass}
                onChange={(e) => setCalcClass(e.target.value as "SYNTHETIC_DEMO" | "REAL" | "TEST")}
                className="h-8 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-page)] px-2 text-[12px]"
              >
                <option value="SYNTHETIC_DEMO">SYNTHETIC_DEMO</option>
                <option value="REAL">REAL</option>
                <option value="TEST">TEST</option>
              </select>
            </div>
          ) : null}
        </div>

        {loading ? (
          <p className="mt-3 text-[13px] text-[var(--text-muted)]">Memuat katalog KPI...</p>
        ) : kpis.length === 0 ? (
          <p className="mt-3 text-[13px] text-[var(--text-muted)]">Belum ada KPI terdaftar.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Kode &amp; Versi</th>
                  <th className="py-2 pr-3 font-medium">Indikator &amp; Pemetaan</th>
                  <th className="py-2 pr-3 font-medium">Target</th>
                  <th className="py-2 pr-3 font-medium">Hasil Terakhir</th>
                  <th className="py-2 font-medium">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {kpis.map((k) => {
                  const latest = k.calculations[0] ?? null;
                  return (
                    <tr key={k.id}>
                      <td className="py-2.5 pr-3 font-mono text-[12px]">
                        <div>{k.kpiCode} v{k.version}</div>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {k.isActive ? "AKTIF" : "DRAFT"} • {k.orgUnit.code}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-[var(--text-primary)]">{k.name}</div>
                        <div className="text-[12px] text-[var(--text-muted)]">{k.formulaText}</div>
                        {k.governanceMappings.length > 0 ? (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {k.governanceMappings.map((gm) => (
                              <span
                                key={gm.id}
                                className="inline-flex rounded bg-[var(--bg-raised)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]"
                              >
                                {gm.governanceMapping.traceCode}
                              </span>
                            ))}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[12px]">
                        {k.targetValue !== null ? `${k.targetValue} ${k.unit}` : "Tanpa target"}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[12px]">
                        {latest
                          ? formatMetricOrNa(
                              latest.computedValue !== null ? Number(latest.computedValue) : null,
                              k.unit,
                            )
                          : "Belum dihitung"}
                      </td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {canCalculate ? (
                            <button
                              type="button"
                              disabled={calculatingId === k.id}
                              onClick={() => void handleCalculate(k.id, latest?.id ?? null)}
                              className="h-7 rounded-[6px] bg-[var(--accent-primary)] px-2.5 text-[12px] font-medium text-[var(--accent-on-primary)] disabled:opacity-50"
                            >
                              {calculatingId === k.id ? "Menghitung..." : latest ? "Rekalkulasi" : "Hitung"}
                            </button>
                          ) : null}
                          {canManage ? (
                            <button
                              type="button"
                              onClick={() =>
                                setEditTarget({
                                  id: k.id,
                                  kpiCode: k.kpiCode,
                                  name: k.name,
                                  targetValue: k.targetValue !== null ? String(k.targetValue) : "",
                                  warningThreshold:
                                    k.warningThreshold !== null ? String(k.warningThreshold) : "",
                                  criticalThreshold:
                                    k.criticalThreshold !== null ? String(k.criticalThreshold) : "",
                                  isActive: k.isActive,
                                })
                              }
                              className="h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px]"
                            >
                              Ubah
                            </button>
                          ) : null}
                          {canManage && canReadMappings ? (
                            <button
                              type="button"
                              onClick={() =>
                                setLinkTarget({
                                  kpiId: k.id,
                                  kpiCode: k.kpiCode,
                                  governanceMappingId: govMappings[0]?.id ?? "",
                                  notes: "",
                                })
                              }
                              className="h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px]"
                            >
                              Mapping
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => void loadHistory(k.id)}
                            className="h-7 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px]"
                          >
                            Histori
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedKpiId ? (
        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Histori Kalkulasi KPI (Append-Only &amp; Reproducible)
          </h2>
          {history.length === 0 ? (
            <p className="mt-3 text-[13px] text-[var(--text-muted)]">Belum ada histori kalkulasi untuk KPI ini.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Kode Snapshot</th>
                    <th className="py-2 pr-3 font-medium">Periode</th>
                    <th className="py-2 pr-3 font-medium">Populasi (Eligible/Excluded)</th>
                    <th className="py-2 pr-3 font-medium">Hasil</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium">Lineage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {history.map((h) => (
                    <tr key={h.id}>
                      <td className="py-2 pr-3 font-mono text-[12px]">
                        {h.calculationCode}
                        <div className="text-[11px] text-[var(--text-muted)]">{h.formulaVersion}</div>
                      </td>
                      <td className="py-2 pr-3 font-mono text-[12px]">
                        {h.periodStart.slice(0, 10)} s.d. {h.periodEnd.slice(0, 10)}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[12px]">
                        {h.eligibleRecordCount} / {h.excludedRecordCount} (total {h.sourceRecordCount})
                      </td>
                      <td className="py-2 pr-3 font-mono text-[12px]">
                        {formatMetricOrNa(h.computedValue !== null ? Number(h.computedValue) : null, h.unit)}
                      </td>
                      <td className="py-2 pr-3">
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${KPI_ACHIEVEMENT_TONES[h.achievementStatus] ?? ""}`}>
                          {KPI_ACHIEVEMENT_LABELS[h.achievementStatus] ?? h.achievementStatus}
                        </span>
                      </td>
                      <td className="py-2 font-mono text-[11px] text-[var(--text-muted)]">
                        {h.supersedesCalculation
                          ? `Rekalkulasi dari ${h.supersedesCalculation.calculationCode}`
                          : "Kalkulasi awal"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </div>
  );
}

export default function KpisPage() {
  return (
    <AppShell
      title="Katalog & histori KPI (M8)"
      description="Konfigurasi indikator kinerja, penegakan BR-RULE-22 & BR-RULE-23, eksekusi kalkulasi deterministik, tautan governance mapping, dan jejak histori append-only."
      requiredPermission="m8.kpis.read"
    >
      {(auth) => <KpisContent auth={auth} />}
    </AppShell>
  );
}
