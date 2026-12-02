import type { ReactNode } from "react";
import Link from "next/link";
import { Activity, ShieldCheck } from "lucide-react";

interface FoundationShellProps {
  readonly children: ReactNode;
  readonly caseStudyMode: "MODE_A" | "MODE_B";
  readonly dataClassification: "REAL" | "TEST" | "SYNTHETIC_DEMO";
}

export function FoundationShell({
  children,
  caseStudyMode,
  dataClassification,
}: FoundationShellProps) {
  const isSimulated =
    caseStudyMode === "MODE_B" || dataClassification === "SYNTHETIC_DEMO";

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      {isSimulated ? (
        <div
          role="status"
          className="border-b border-[var(--border-hairline)] bg-[var(--bg-deep)] px-6 py-2 text-[12px] leading-4 text-[var(--text-secondary)]"
        >
          <div className="mx-auto flex max-w-[1440px] items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block h-1.5 w-1.5 rounded-full bg-[var(--sem-warning)]"
            />
            <span>
              Mode konfigurasi simulasi (
              <code className="font-mono text-[var(--text-primary)]">
                {dataClassification}
              </code>
              ) — Belum memuat data operasional aktual organisasi
            </span>
          </div>
        </div>
      ) : null}

      <header className="h-14 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4">
          <Link
            href="/"
            className="flex items-center gap-2 text-[16px] font-medium leading-none text-[var(--text-primary)]"
          >
            <ShieldCheck
              aria-hidden="true"
              className="h-[18px] w-[18px] text-[var(--accent-primary)]"
              strokeWidth={1.5}
            />
            <span>GOVLAB</span>
          </Link>

          <nav aria-label="Navigasi fondasi" className="flex items-center gap-6">
            <Link
              href="/"
              className="text-[14px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:text-[var(--accent-primary)]"
            >
              Fondasi
            </Link>
            <Link
              href="/login"
              className="inline-flex items-center rounded-[8px] bg-[var(--accent-primary)] px-3 py-1.5 text-[13px] font-medium text-[var(--accent-on-primary)] transition-colors duration-150 hover:bg-[var(--accent-primary-hover)]"
            >
              Masuk
            </Link>
            <a
              href="/api/health"
              className="inline-flex items-center gap-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 py-1.5 text-[13px] font-medium text-[var(--text-primary)] transition-colors duration-150 hover:border-[var(--border-strong)]"
            >
              <Activity
                aria-hidden="true"
                className="h-4 w-4 text-[var(--text-muted)]"
                strokeWidth={1.5}
              />
              <span>Status sistem</span>
            </a>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] px-6 py-8 md:px-8">{children}</main>
    </div>
  );
}
