"use client";

import type { FormEvent } from "react";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShieldCheck } from "lucide-react";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);

    try {
      const response = await fetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email, password }),
      });

      const json = (await response.json()) as {
        error?: { message?: string; code?: string };
      };

      if (!response.ok) {
        setErrorMessage(json.error?.message ?? "Gagal masuk ke sistem.");
        return;
      }

      router.push("/account");
    } catch {
      setErrorMessage("Tidak dapat menghubungi server autentikasi.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] px-6 py-12">
      <div className="w-full max-w-[400px] space-y-6">
        <div className="space-y-2">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-[16px] font-medium text-[var(--text-primary)]"
          >
            <ShieldCheck
              aria-hidden="true"
              className="h-[18px] w-[18px] text-[var(--accent-primary)]"
              strokeWidth={1.5}
            />
            <span>GOVLAB</span>
          </Link>
          <h1 className="text-[24px] font-medium leading-[1.2] text-[var(--text-primary)]">
            Masuk ke platform
          </h1>
          <p className="text-[13px] leading-5 text-[var(--text-secondary)]">
            Gunakan akun institusi yang telah didaftarkan oleh administrator.
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-sm)]"
        >
          {errorMessage ? (
            <div
              role="alert"
              className="rounded-[8px] border border-[var(--sem-negative)]/30 bg-[var(--bg-raised)] px-3 py-2 text-[13px] text-[var(--sem-negative)]"
            >
              {errorMessage}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <label
              htmlFor="email"
              className="block text-[13px] font-medium text-[var(--text-secondary)]"
            >
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@institusi.ac.id"
              className="h-10 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="password"
              className="block text-[13px] font-medium text-[var(--text-secondary)]"
            >
              Kata sandi
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimal 12 karakter"
              className="h-10 w-full rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-10 w-full items-center justify-center rounded-[8px] bg-[var(--accent-primary)] px-4 text-[14px] font-medium text-[var(--accent-on-primary)] transition-colors duration-150 hover:bg-[var(--accent-primary-hover)] disabled:opacity-60"
          >
            {submitting ? "Memverifikasi" : "Masuk"}
          </button>
        </form>

        <p className="text-[12px] text-[var(--text-muted)]">
          Pendaftaran publik dinonaktifkan. Hubungi Super Admin laboratorium
          untuk penerbitan akun.
        </p>
      </div>
    </div>
  );
}
