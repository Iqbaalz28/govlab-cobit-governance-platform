import Link from "next/link";
import {
  Activity,
  ClipboardCheck,
  FileCheck2,
  Layers,
  Lock,
  ShieldCheck,
} from "lucide-react";
import { FoundationShell } from "@/components/layouts/FoundationShell";
import { parseEnv } from "@/lib/config/env";

const PLATFORM_CAPABILITIES = [
  {
    code: "F0 + M1",
    title: "Identitas, RBAC, audit trail, dan ringkasan eksekutif",
    detail:
      "6 peran kanonik dengan 115 izin granular, rantai hash kriptografi append-only, profil organisasi, dan dashboard eksekutif live.",
    status: "Aktif",
    icon: Lock,
  },
  {
    code: "M2 + M3",
    title: "Aset, katalog layanan, insiden, dan mesin SLA",
    detail:
      "Inventaris aset ber-timeline, katalog layanan terikat kalender SLA, serta penanganan insiden dan permintaan layanan 8-status.",
    status: "Aktif",
    icon: Layers,
  },
  {
    code: "M4 + M5 + M6",
    title: "Risiko TI, manajemen perubahan SoD, dan kebijakan berversi",
    detail:
      "Register risiko matriks 5x5 dengan penanda governance gap, manajemen perubahan anti self-approval (SOD-01), dan SOP berversi.",
    status: "Aktif",
    icon: ShieldCheck,
  },
  {
    code: "M7 + M8",
    title: "Evaluasi kontrol COBIT, performa layanan, dan KPI",
    detail:
      "Structured Control-Evidence Review non-ISACA (DEC-008 terbuka), pemantauan SLA, kalkulasi KPI deterministik, dan ekspor CSV.",
    status: "Aktif",
    icon: ClipboardCheck,
  },
  {
    code: "M9",
    title: "Audit internal, temuan, CAPA, dan verifikasi independen",
    detail:
      "Sesi audit, bukti 5 kelas tanpa SHA-256 palsu, tindakan korektif terikat bukti privat F0, dan verifikasi SoD 4 lapis (SOD-02).",
    status: "Aktif",
    icon: FileCheck2,
  },
] as const;

export default function HomePage() {
  const envResult = parseEnv(process.env);
  const caseStudyMode = envResult.data?.CASE_STUDY_MODE ?? "MODE_B";
  const dataClassification =
    envResult.data?.DEFAULT_DATA_CLASSIFICATION ?? "SYNTHETIC_DEMO";

  return (
    <FoundationShell
      caseStudyMode={caseStudyMode}
      dataClassification={dataClassification}
    >
      <div className="space-y-6">
        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-2xl">
              <p className="font-mono text-[12px] text-[var(--accent-primary)]">
                GOVLAB — Platform Tata Kelola TI Berbasis COBIT 7 &amp; Manajemen Layanan
              </p>
              <h1 className="mt-2 text-[28px] font-medium leading-[1.15] text-[var(--text-primary)]">
                Instrumen tata kelola, risiko, layanan, dan audit laboratorium TI
              </h1>
              <p className="mt-2 text-[14px] text-[var(--text-secondary)]">
                Seluruh modul F0 dan M1–M9 terintegrasi dalam arsitektur monolit modular dengan isolasi tenant, kontrol SoD berlapis, dan jejak audit kriptografis.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/dashboard"
                className="inline-flex h-10 items-center gap-2 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[14px] font-medium text-white hover:opacity-90"
              >
                <Activity className="h-4 w-4" strokeWidth={1.5} />
                Buka ringkasan tata kelola
              </Link>
              <Link
                href="/login"
                className="inline-flex h-10 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-4 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-page)]"
              >
                Masuk akun
              </Link>
            </div>
          </div>
        </section>

        <section className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {PLATFORM_CAPABILITIES.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.code}
                className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[12px] text-[var(--text-muted)]">
                    {item.code}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--sem-positive)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--sem-positive)]" />
                    {item.status}
                  </span>
                </div>
                <div className="mt-3 flex items-start gap-2.5">
                  <Icon
                    aria-hidden="true"
                    className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]"
                    strokeWidth={1.5}
                  />
                  <div>
                    <h2 className="text-[14px] font-medium text-[var(--text-primary)]">
                      {item.title}
                    </h2>
                    <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                      {item.detail}
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </FoundationShell>
  );
}
