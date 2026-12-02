"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";
import {
  CRITERIA_SOURCE_LABELS,
  m7BadgeClass,
  VERIFICATION_LABELS,
} from "@/components/m7/m7-labels";

interface CriterionRow {
  id: string;
  criteriaCode: string;
  title: string;
  description: string;
  sourceType: string;
  verificationStatus: string;
  referenceLocation: string | null;
  owner: { fullName: string };
  frameworkVersion: { name: string; versionLabel: string } | null;
  frameworkReference: { referenceCode: string; verificationStatus: string } | null;
}

interface MappingRow {
  id: string;
  traceCode: string;
  moduleCode: string;
  requirementCodes: string;
  controlMechanism: string;
  mappingStatus: string;
  orgGoal: { goalCode: string; title: string };
  frameworkReference: {
    referenceCode: string;
    title: string;
    verificationStatus: string;
  };
}

interface FrameworkVersionRef {
  id: string;
  name: string;
  versionLabel: string;
}

function CriteriaWorkspace({ auth }: { auth: AuthMeData }) {
  const canManage =
    auth.permissions.includes("m7.criteria.manage") &&
    !auth.roleCodes.includes("INTERNAL_AUDITOR");

  const [criteria, setCriteria] = useState<CriterionRow[]>([]);
  const [mappings, setMappings] = useState<MappingRow[]>([]);
  const [frameworks, setFrameworks] = useState<FrameworkVersionRef[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [sourceType, setSourceType] = useState("LOCAL_CONTROL_CRITERIA");
  const [frameworkVersionId, setFrameworkVersionId] = useState("");
  const [referenceLocation, setReferenceLocation] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [critRes, mapRes, fwRes] = await Promise.all([
        fetch("/api/v1/assessment-criteria", { credentials: "same-origin" }),
        fetch("/api/v1/governance-mappings", { credentials: "same-origin" }),
        fetch("/api/v1/frameworks/versions", { credentials: "same-origin" }),
      ]);
      const critJson = await critRes.json();
      if (!critRes.ok) {
        throw new Error(critJson?.detail ?? "Gagal memuat kriteria asesmen.");
      }
      setCriteria(critJson.data ?? []);

      if (mapRes.ok) {
        const mapJson = await mapRes.json();
        setMappings(mapJson.data ?? []);
      }
      if (fwRes.ok) {
        const fwJson = await fwRes.json();
        const list: FrameworkVersionRef[] = fwJson.data ?? [];
        setFrameworks(list);
        if (!frameworkVersionId && list[0]) setFrameworkVersionId(list[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal memuat data.");
    } finally {
      setLoading(false);
    }
  }, [frameworkVersionId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleCreateCriterion(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/assessment-criteria", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          description,
          sourceType,
          frameworkVersionId: frameworkVersionId || null,
          referenceLocation: referenceLocation.trim() || null,
          verificationStatus:
            sourceType === "LOCAL_CONTROL_CRITERIA" ||
            sourceType === "SYNTHETIC_DEMO_CRITERIA" ||
            sourceType === "ORGANIZATION_DEFINED"
              ? "PROPOSED_MAPPING"
              : "UNVERIFIED",
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail ?? "Gagal menambahkan kriteria.");
      }
      setMessage(`Kriteria ${json.data.criteriaCode} berhasil ditambahkan.`);
      setTitle("");
      setDescription("");
      setReferenceLocation("");
      setShowForm(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Pembuatan kriteria gagal.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-[var(--text-secondary)]">
          Kriteria lokal dan kriteria demonstrasi sintetik dipisahkan secara tegas dari referensi resmi ISACA (`DEC-008`).
        </p>
        <div className="flex items-center gap-2">
          <Link
            href="/assessments"
            className="inline-flex h-9 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
          >
            Daftar asesmen
          </Link>
          {canManage ? (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-[var(--accent-primary)] px-3.5 text-[13px] font-medium text-white"
            >
              <Plus aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
              <span>Tambah kriteria</span>
            </button>
          ) : null}
        </div>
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

      {showForm && canManage ? (
        <form
          onSubmit={handleCreateCriterion}
          className="grid gap-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 md:grid-cols-2"
        >
          <div>
            <label className="block text-[12px] font-medium">Sumber provenance kriteria</label>
            <select
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value)}
              className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            >
              <option value="LOCAL_CONTROL_CRITERIA">Kriteria kontrol lokal</option>
              <option value="ORGANIZATION_DEFINED">Kriteria definisi organisasi</option>
              <option value="SYNTHETIC_DEMO_CRITERIA">Kriteria demonstrasi sintetik</option>
              <option value="OFFICIAL_FRAMEWORK_REFERENCE">Referensi framework resmi (wajib VERIFIED)</option>
            </select>
          </div>
          <div>
            <label className="block text-[12px] font-medium">Versi framework terkait</label>
            <select
              value={frameworkVersionId}
              onChange={(e) => setFrameworkVersionId(e.target.value)}
              className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            >
              <option value="">Tanpa versi framework</option>
              {frameworks.map((fw) => (
                <option key={fw.id} value={fw.id}>
                  {fw.name} ({fw.versionLabel})
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="block text-[12px] font-medium">Judul kriteria</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              minLength={3}
              className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[12px] font-medium">Deskripsi kriteria kontrol</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              required
              minLength={10}
              rows={3}
              className="mt-1 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] p-3 text-[13px]"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[12px] font-medium">Lokasi referensi (opsional)</label>
            <input
              type="text"
              value={referenceLocation}
              onChange={(e) => setReferenceLocation(e.target.value)}
              placeholder="Contoh: SOP Lab Pasal 4 atau Referensi Lokal"
              className="mt-1 h-9 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-deep)] px-3 text-[13px]"
            />
          </div>
          <div className="flex gap-2 md:col-span-2">
            <button
              type="submit"
              disabled={submitting}
              className="h-9 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-white"
            >
              Simpan kriteria
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="h-9 rounded-[8px] border border-[var(--border-hairline)] px-4 text-[13px]"
            >
              Batal
            </button>
          </div>
        </form>
      ) : null}

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-[15px] font-semibold">Katalog kriteria asesmen</h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                <th className="px-3.5 py-3 font-medium">Kode</th>
                <th className="px-3.5 py-3 font-medium">Kriteria</th>
                <th className="px-3.5 py-3 font-medium">Provenance</th>
                <th className="px-3.5 py-3 font-medium">Status verifikasi</th>
                <th className="px-3.5 py-3 font-medium">Framework</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-3.5 py-8 text-center text-[var(--text-muted)]">
                    Memuat kriteria...
                  </td>
                </tr>
              ) : criteria.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3.5 py-8 text-center text-[var(--text-muted)]">
                    Belum ada kriteria asesmen yang terdaftar.
                  </td>
                </tr>
              ) : (
                criteria.map((c) => (
                  <tr
                    key={c.id}
                    className="border-b border-[var(--border-hairline)]"
                  >
                    <td className="px-3.5 py-3.5 font-mono text-[12px]">
                      {c.criteriaCode}
                    </td>
                    <td className="px-3.5 py-3.5">
                      <p className="font-medium">{c.title}</p>
                      <p className="text-[12px] text-[var(--text-muted)]">
                        {c.description}
                      </p>
                    </td>
                    <td className="px-3.5 py-3.5 text-[12px]">
                      {CRITERIA_SOURCE_LABELS[c.sourceType] ?? c.sourceType}
                    </td>
                    <td className="px-3.5 py-3.5">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium ${m7BadgeClass(
                          c.verificationStatus,
                        )}`}
                      >
                        {VERIFICATION_LABELS[c.verificationStatus] ??
                          c.verificationStatus}
                      </span>
                    </td>
                    <td className="px-3.5 py-3.5 text-[12px] text-[var(--text-secondary)]">
                      {c.frameworkVersion
                        ? `${c.frameworkVersion.name} (${c.frameworkVersion.versionLabel})`
                        : "Lokal"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5">
        <h2 className="text-[15px] font-semibold">
          Matriks pemetaan tata kelola (Tujuan organisasi → Referensi → Modul)
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
                <th className="px-3.5 py-3 font-medium">Kode jejak</th>
                <th className="px-3.5 py-3 font-medium">Tujuan organisasi</th>
                <th className="px-3.5 py-3 font-medium">Referensi</th>
                <th className="px-3.5 py-3 font-medium">Modul &amp; kontrol</th>
                <th className="px-3.5 py-3 font-medium">Status pemetaan</th>
              </tr>
            </thead>
            <tbody>
              {mappings.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3.5 py-6 text-center text-[var(--text-muted)]">
                    Belum ada pemetaan tata kelola terdaftar.
                  </td>
                </tr>
              ) : (
                mappings.map((m) => (
                  <tr key={m.id} className="border-b border-[var(--border-hairline)]">
                    <td className="px-3.5 py-3 font-mono text-[12px]">{m.traceCode}</td>
                    <td className="px-3.5 py-3 text-[12px]">
                      {m.orgGoal.goalCode} — {m.orgGoal.title}
                    </td>
                    <td className="px-3.5 py-3 text-[12px]">
                      {m.frameworkReference.referenceCode} ({m.frameworkReference.verificationStatus})
                    </td>
                    <td className="px-3.5 py-3 text-[12px]">
                      <span className="font-mono">{m.moduleCode}</span> · {m.controlMechanism}
                    </td>
                    <td className="px-3.5 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium ${m7BadgeClass(
                          m.mappingStatus,
                        )}`}
                      >
                        {VERIFICATION_LABELS[m.mappingStatus] ?? m.mappingStatus}
                      </span>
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

export default function AssessmentCriteriaPage() {
  return (
    <AppShell
      title="Kriteria dan pemetaan"
      description="Manajemen kriteria kontrol lokal, referensi framework terverifikasi, serta matriks keterlacakan tata kelola."
      requiredPermission="m7.criteria.read"
    >
      {(auth) => <CriteriaWorkspace auth={auth} />}
    </AppShell>
  );
}
