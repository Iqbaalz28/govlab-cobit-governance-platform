import {
  Database,
  FileCheck2,
  Layers,
  Lock,
  Terminal,
} from "lucide-react";
import { FoundationShell } from "@/components/layouts/FoundationShell";
import { parseEnv } from "@/lib/config/env";

const FOUNDATION_ITEMS = [
  {
    code: "FND-01",
    title: "Modular Monolith & TypeScript strict",
    detail:
      "Struktur lapisan presentasi, aplikasi, domain, dan infrastruktur tanpa mencampur modul bisnis pada Sprint 0.",
    status: "Aktif",
    icon: Layers,
  },
  {
    code: "FND-02",
    title: "Validasi konfigurasi & keamanan dasar",
    detail:
      "Skema Zod memvalidasi variabel lingkungan, mencegah penyimpanan bukti di direktori public, dan menyaring log sensitif.",
    status: "Aktif",
    icon: Lock,
  },
  {
    code: "FND-03",
    title: "Konektivitas PostgreSQL & Prisma",
    detail:
      "Prisma Client singleton siap terhubung melalui DATABASE_URL. Migrasi 48 entitas dan seed belum dijalankan pada Sprint 0.",
    status: "Siap konfigurasi",
    icon: Database,
  },
  {
    code: "FND-04",
    title: "Pemisahan versi COBIT 7",
    detail:
      "Tidak ada objective COBIT yang dikunci sebagai VERIFIED sebelum gerbang validasi sumber resmi ISACA diselesaikan.",
    status: "Gerbang terbuka",
    icon: FileCheck2,
  },
  {
    code: "FND-05",
    title: "Pengujian otomatis & CI",
    detail:
      "Vitest untuk uji unit konfigurasi/error handling, Playwright untuk smoke test, serta pipeline CI GitHub Actions.",
    status: "Aktif",
    icon: Terminal,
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
      <div className="space-y-8">
        <section className="max-w-[760px] space-y-3">
          <div className="inline-flex items-center gap-2 font-mono text-[12px] text-[var(--text-muted)]">
            <span
              aria-hidden="true"
              className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--accent-primary)]"
            />
            <span>Sprint 0 — Development foundation</span>
          </div>
          <h1 className="text-[28px] font-medium leading-[1.15] text-[var(--text-primary)] md:text-[32px]">
            GOVLAB untuk tata kelola dan layanan TI laboratorium komputer
          </h1>
          <p className="text-[14px] leading-6 text-[var(--text-secondary)]">
            Halaman ini menandai fondasi teknis Sprint 0. Modul operasional,
            autentikasi, RBAC, register risiko, dan dashboard kinerja belum
            diaktifkan pada tahap ini sehingga tidak ada angka metrik fiktif
            yang ditampilkan.
          </p>
        </section>

        <section
          aria-labelledby="foundation-heading"
          className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-4">
            <h2
              id="foundation-heading"
              className="text-[15px] font-medium text-[var(--text-primary)]"
            >
              Status komponen fondasi
            </h2>
            <a
              href="/api/health"
              className="font-mono text-[12px] text-[var(--accent-primary)] hover:underline"
            >
              GET /api/health
            </a>
          </div>

          <ul className="divide-y divide-[var(--border-hairline)]">
            {FOUNDATION_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <li
                  key={item.code}
                  className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
                      <Icon
                        aria-hidden="true"
                        className="h-4 w-4 text-[var(--text-muted)]"
                        strokeWidth={1.5}
                      />
                    </span>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <code className="font-mono text-[12px] text-[var(--text-muted)]">
                          {item.code}
                        </code>
                        <span className="text-[14px] font-medium text-[var(--text-primary)]">
                          {item.title}
                        </span>
                      </div>
                      <p className="text-[13px] leading-5 text-[var(--text-secondary)]">
                        {item.detail}
                      </p>
                    </div>
                  </div>

                  <span className="inline-flex shrink-0 items-center gap-2 self-start rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1 font-mono text-[12px] text-[var(--text-secondary)]">
                    <span
                      aria-hidden="true"
                      className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--sem-positive)]"
                    />
                    {item.status}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-5">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
            Tahap berikutnya
          </h2>
          <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
            Implementasi modul bisnis dimulai pada Sprint 1 (F0 — Identity,
            RBAC, Security, Audit Trail, dan Private Storage) setelah seluruh
            kriteria penerimaan Sprint 0 terverifikasi dan instruksi lanjutan
            diberikan.
          </p>
        </section>
      </div>
    </FoundationShell>
  );
}
