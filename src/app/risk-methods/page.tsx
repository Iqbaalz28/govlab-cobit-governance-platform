"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface MethodRow {
  id: string;
  name: string;
  version: string;
  description: string | null;
  isActive: boolean;
  likelihoodScaleJson: Array<{ score: number; label: string; description?: string }>;
  impactScaleJson: Array<{ score: number; label: string; description?: string }>;
  matrixFormula: {
    operation: string;
    thresholds: Array<{ level: string; minScore: number; maxScore: number }>;
  };
  _count: { risks: number; assessments: number };
}

function RiskMethodsWorkspace({ auth }: { auth: AuthMeData }) {
  const canManage = auth.permissions.includes("m4.rating_methods.manage");
  const [methods, setMethods] = useState<MethodRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/risk-methods?includeInactive=true", {
      credentials: "same-origin",
    });
    if (res.ok) {
      const j = (await res.json()) as { data?: MethodRow[] };
      setMethods(j.data ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleMethod(m: MethodRow) {
    setError(null);
    const res = await fetch(`/api/v1/risk-methods/${m.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !m.isActive }),
    });
    if (!res.ok) {
      const j = (await res.json()) as { error?: { message?: string } };
      setError(j.error?.message ?? "Gagal mengubah status metode penilaian.");
      return;
    }
    await load();
  }

  return (
    <div className="space-y-6">
      {error ? (
        <p className="rounded-[8px] border border-[var(--sem-danger)]/40 bg-[var(--sem-danger)]/10 px-4 py-2 text-[13px] text-[var(--sem-danger)]">
          {error}
        </p>
      ) : null}

      {methods.map((m) => (
        <section
          key={m.id}
          className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-medium">
                {m.name} <span className="font-mono text-[13px] text-[var(--text-muted)]">v{m.version}</span>
              </h2>
              {m.description ? (
                <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{m.description}</p>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              <span className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 py-1 font-mono text-[12px]">
                {m.isActive ? "ACTIVE" : "INACTIVE"} · {m._count.assessments} asesmen
              </span>
              {canManage ? (
                <button
                  type="button"
                  onClick={() => void toggleMethod(m)}
                  className="text-[12px] text-[var(--accent-primary)] hover:underline"
                >
                  {m.isActive ? "Nonaktifkan" : "Aktifkan"}
                </button>
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-[8px] bg-[var(--bg-page)] p-3">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">Skala Likelihood</p>
              <ul className="mt-2 space-y-1 text-[12px]">
                {m.likelihoodScaleJson.map((s) => (
                  <li key={s.score}>
                    <span className="font-mono font-medium">{s.score}</span> — {s.label}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-[8px] bg-[var(--bg-page)] p-3">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">Skala Impact</p>
              <ul className="mt-2 space-y-1 text-[12px]">
                {m.impactScaleJson.map((s) => (
                  <li key={s.score}>
                    <span className="font-mono font-medium">{s.score}</span> — {s.label}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-[8px] bg-[var(--bg-page)] p-3">
              <p className="text-[12px] font-medium text-[var(--text-muted)]">
                Ambang Batas ({m.matrixFormula.operation})
              </p>
              <ul className="mt-2 space-y-1 font-mono text-[12px]">
                {m.matrixFormula.thresholds.map((t) => (
                  <li key={t.level}>
                    {t.minScore}–{t.maxScore} &rarr; {t.level}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      ))}
    </div>
  );
}

export default function RiskMethodsPage() {
  return (
    <AppShell
      title="Metode Penilaian Risiko (BR-RULE-13)"
      description="Skala likelihood, skala impact, dan ambang batas matriks terdokumentasi yang menjadi rujukan wajib setiap asesmen risiko."
      requiredPermission="m4.rating_methods.read"
    >
      {(auth) => <RiskMethodsWorkspace auth={auth} />}
    </AppShell>
  );
}
