"use client";

import { useCallback, useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { AppShell, type AuthMeData } from "@/components/layouts/AppShell";

interface AuditLogRow {
  readonly id: string;
  readonly sequenceNo: string;
  readonly actor: { readonly fullName: string; readonly email: string } | null;
  readonly actorRoleContext: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly correlationId: string;
  readonly entryHash: string;
  readonly createdAt: string;
}

interface ChainVerifyResult {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly brokenAtSequence: string | null;
  readonly reason: string | null;
}

function AuditLogsContent({ auth }: { readonly auth: AuthMeData }) {
  const canVerify = auth.permissions.includes("f0.audit_logs.verify");
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chainResult, setChainResult] = useState<ChainVerifyResult | null>(null);

  const loadLogs = useCallback(async (action: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ pageSize: "50" });
      if (action.trim()) params.set("action", action.trim());
      const res = await fetch(`/api/v1/audit-logs?${params.toString()}`, {
        credentials: "same-origin",
      });
      const json = (await res.json()) as {
        data?: AuditLogRow[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(json.error?.message ?? "Gagal memuat audit trail.");
        return;
      }
      setLogs(json.data ?? []);
    } catch {
      setError("Gagal menghubungi server.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs("");
  }, [loadLogs]);

  async function handleVerifyChain() {
    setError(null);
    const res = await fetch("/api/v1/audit-logs/verify-chain", {
      credentials: "same-origin",
    });
    const json = (await res.json()) as {
      data?: ChainVerifyResult;
      error?: { message?: string };
    };
    if (!res.ok || !json.data) {
      setError(json.error?.message ?? "Gagal memverifikasi rantai hash.");
      return;
    }
    setChainResult(json.data);
    await loadLogs(actionFilter);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void loadLogs(actionFilter);
          }}
          className="flex items-center gap-2"
        >
          <input
            type="search"
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            placeholder="Filter aksi (mis. AUTH_LOGIN_SUCCESS)"
            className="h-9 w-72 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[13px]"
          />
          <button
            type="submit"
            className="h-9 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] font-medium"
          >
            Terapkan
          </button>
        </form>

        {canVerify ? (
          <button
            type="button"
            onClick={() => void handleVerifyChain()}
            className="inline-flex h-9 items-center gap-2 rounded-[8px] bg-[var(--accent-primary)] px-4 text-[13px] font-medium text-[var(--accent-on-primary)]"
          >
            <ShieldCheck aria-hidden="true" className="h-4 w-4" strokeWidth={1.5} />
            <span>Verifikasi rantai hash</span>
          </button>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="rounded-[8px] border border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] px-4 py-3 text-[13px] text-[var(--sem-negative)]">
          {error}
        </div>
      ) : null}

      {chainResult ? (
        <div
          role="status"
          className={`rounded-[8px] border px-4 py-3 text-[13px] ${
            chainResult.valid
              ? "border-[var(--sem-positive)]/30 bg-[var(--bg-surface)] text-[var(--sem-positive)]"
              : "border-[var(--sem-negative)]/30 bg-[var(--bg-surface)] text-[var(--sem-negative)]"
          }`}
        >
          {chainResult.valid
            ? `Rantai hash SHA-256 valid (${chainResult.checkedCount} entri diperiksa secara berurutan).`
            : `Anomali terdeteksi pada urutan #${chainResult.brokenAtSequence}: ${chainResult.reason}`}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <table className="w-full border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] text-[12px] text-[var(--text-muted)]">
              <th className="px-4 py-3 font-medium">Seq</th>
              <th className="px-4 py-3 font-medium">Waktu (UTC)</th>
              <th className="px-4 py-3 font-medium">Aktor</th>
              <th className="px-4 py-3 font-medium">Aksi</th>
              <th className="px-4 py-3 font-medium">Entitas</th>
              <th className="px-4 py-3 font-medium">Correlation ID</th>
              <th className="px-4 py-3 text-right font-medium">Hash SHA-256</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-[var(--text-muted)]">
                  Memuat audit trail
                </td>
              </tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-[var(--text-muted)]">
                  Belum ada catatan audit pada filter ini.
                </td>
              </tr>
            ) : (
              logs.map((row) => (
                <tr key={row.id} className="hover:bg-[var(--bg-raised)]/60">
                  <td className="px-4 py-3 font-mono tabular-nums text-[var(--text-muted)]">
                    #{row.sequenceNo}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {row.createdAt.replace("T", " ").slice(0, 19)}
                  </td>
                  <td className="px-4 py-3">
                    {row.actor ? row.actor.fullName : "Sistem"}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-primary)]">
                    {row.action}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-secondary)]">
                    {row.entityType}
                  </td>
                  <td className="px-4 py-3 font-mono text-[12px] text-[var(--text-muted)]">
                    {row.correlationId}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[12px] text-[var(--text-muted)]">
                    {row.entryHash.slice(0, 12)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function AuditLogsPage() {
  return (
    <AppShell
      title="Audit trail"
      description="Catatan aktivitas keamanan dan tata kelola bersifat append-only dengan rantai hash SHA-256 tamper-evident (bukan klaim WORM immutable absolut)."
      requiredPermission="f0.audit_logs.read"
    >
      {(auth) => <AuditLogsContent auth={auth} />}
    </AppShell>
  );
}
