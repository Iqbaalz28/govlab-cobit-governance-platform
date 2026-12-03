"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  AlertCircle,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CalendarClock,
  ClipboardCheck,
  ClipboardList,
  CheckCircle2,
  Download,
  FileLock2,
  FileSearch,
  FileText,
  FolderKanban,
  Gauge,
  GitPullRequest,
  LayoutDashboard,
  Scale,
  HardDrive,
  History,
  Inbox,
  KeyRound,
  Layers,
  LogOut,
  ScrollText,
  Server,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Tag,
  Timer,
  UserCircle,
  Users,
  Wrench,
} from "lucide-react";

export interface AuthMeData {
  readonly userId: string;
  readonly fullName: string;
  readonly email: string;
  readonly organizationId: string;
  readonly defaultUnitId: string | null;
  readonly roles: ReadonlyArray<{
    readonly code: string;
    readonly name: string;
    readonly unitId: string | null;
  }>;
  readonly roleCodes: ReadonlyArray<string>;
  readonly permissions: ReadonlyArray<string>;
}

interface AppShellProps {
  readonly title: string;
  readonly description?: string;
  readonly requiredPermission?: string;
  readonly children: (ctx: AuthMeData) => ReactNode;
}

const M2_NAV_ITEMS = [
  { href: "/incidents", label: "Insiden", permission: "m3.ticket.read", icon: AlertCircle },
  { href: "/requests", label: "Permintaan layanan", permission: "m3.ticket.read", icon: Inbox },
  { href: "/assets", label: "Aset laboratorium", permission: "m2.assets.read", icon: HardDrive },
  { href: "/asset-categories", label: "Kategori aset", permission: "m2.categories.read", icon: Layers },
  { href: "/maintenance", label: "Pemeliharaan aset", permission: "m2.maintenance.read", icon: Wrench },
  { href: "/services", label: "Katalog layanan", permission: "m2.services.read", icon: Server },
  { href: "/service-calendars", label: "Kalender dan SLA", permission: "m2.calendars.read", icon: CalendarClock },
  { href: "/changes", label: "Perubahan TI", permission: "m5.change.read", icon: GitPullRequest },
  { href: "/configuration-history", label: "Riwayat konfigurasi", permission: "m5.configuration.read", icon: History },
] as const;

const M4_NAV_ITEMS = [
  { href: "/risks", label: "Register risiko", permission: "m4.risks.read", icon: ShieldAlert },
  { href: "/risk-categories", label: "Kategori risiko", permission: "m4.risk_categories.read", icon: Tag },
  { href: "/risk-methods", label: "Metode penilaian", permission: "m4.rating_methods.read", icon: SlidersHorizontal },
] as const;

const M6_NAV_ITEMS = [
  { href: "/policies", label: "Kebijakan dan SOP", permission: "m6.policy.read", icon: FileText },
  { href: "/documents", label: "Repositori dokumen", permission: "m6.documents.read", icon: FolderKanban },
  { href: "/assessments", label: "Asesmen tata kelola", permission: "m7.assessments.read", icon: ClipboardCheck },
  { href: "/assessment-criteria", label: "Kriteria dan pemetaan", permission: "m7.criteria.read", icon: Scale },
] as const;

const M1_NAV_ITEMS = [
  { href: "/dashboard", label: "Ringkasan tata kelola", permission: null, icon: Activity },
] as const;

const M8_NAV_ITEMS = [
  { href: "/performance", label: "Performa & laporan", permission: "m8.metrics.read", icon: BarChart3 },
  { href: "/sla-monitoring", label: "Pemantauan SLA", permission: "m8.sla.read", icon: Timer },
  { href: "/kpis", label: "Katalog & histori KPI", permission: "m8.kpis.read", icon: Gauge },
  { href: "/reports", label: "Pusat laporan CSV", permission: "m8.reports.export", icon: Download },
] as const;

const M9_NAV_ITEMS = [
  { href: "/audit-dashboard", label: "Dashboard audit", permission: "m9.audit_sessions.read", icon: LayoutDashboard },
  { href: "/audit-sessions", label: "Sesi audit", permission: "m9.audit_sessions.read", icon: FileSearch },
  { href: "/findings", label: "Register temuan", permission: "m9.findings.read", icon: ClipboardList },
  { href: "/corrective-actions", label: "Tindakan korektif", permission: "m9.actions.read", icon: CheckCircle2 },
  { href: "/verifications", label: "Antrean verifikasi", permission: "m9.action.verify", icon: ShieldCheck },
] as const;

const F0_NAV_ITEMS = [
  { href: "/organization", label: "Profil organisasi", permission: "f0.org.read", icon: Building2 },
  { href: "/users", label: "Pengguna", permission: "f0.users.read", icon: Users },
  { href: "/roles", label: "Peran dan izin", permission: "f0.roles.read", icon: KeyRound },
  { href: "/audit-logs", label: "Audit trail", permission: "f0.audit_logs.read", icon: ScrollText },
  { href: "/frameworks", label: "Referensi COBIT", permission: "f0.framework.read", icon: BookOpen },
  { href: "/evidence", label: "Repositori bukti", permission: "f0.evidence.read", icon: FileLock2 },
  { href: "/account", label: "Akun dan sesi", permission: null, icon: UserCircle },
] as const;

export function AppShell({
  title,
  description,
  requiredPermission,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [auth, setAuth] = useState<AuthMeData | null>(null);
  const [simulated, setSimulated] = useState(true);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<
    ReadonlyArray<{
      readonly id: string;
      readonly type: string;
      readonly title: string;
      readonly message: string;
      readonly readAt: string | null;
      readonly createdAt: string;
    }>
  >([]);

  async function loadNotifications() {
    setNotifLoading(true);
    setNotifError(null);
    try {
      const res = await fetch("/api/v1/notifications", { credentials: "same-origin" });
      if (!res.ok) throw new Error("Gagal memuat notifikasi.");
      const json = (await res.json()) as {
        data?: ReadonlyArray<{
          readonly id: string;
          readonly type: string;
          readonly title: string;
          readonly message: string;
          readonly readAt: string | null;
          readonly createdAt: string;
        }>;
      };
      setNotifications(json.data ?? []);
    } catch {
      setNotifError("Tidak dapat memuat daftar notifikasi.");
    } finally {
      setNotifLoading(false);
    }
  }

  async function handleMarkNotificationRead(id: string) {
    const res = await fetch(`/api/v1/notifications/${id}/read`, {
      method: "PATCH",
      credentials: "same-origin",
    });
    if (res.ok) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
      );
    }
  }

  useEffect(() => {
    let active = true;
    fetch("/api/v1/auth/me", { credentials: "same-origin" })
      .then(async (res) => {
        if (!active) return;
        if (res.status === 401) {
          setSessionError("Sesi Anda belum aktif atau telah berakhir.");
          setAuth(null);
          return;
        }
        const json = (await res.json()) as {
          data?: AuthMeData;
          meta?: { containsSimulatedData?: boolean };
          error?: { message?: string };
        };
        if (!res.ok || !json.data) {
          setSessionError(json.error?.message ?? "Gagal memuat sesi pengguna.");
          return;
        }
        setAuth(json.data);
        setSimulated(Boolean(json.meta?.containsSimulatedData));
      })
      .catch(() => {
        if (active) setSessionError("Tidak dapat terhubung ke server.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleLogout() {
    await fetch("/api/v1/auth/logout", {
      method: "POST",
      credentials: "same-origin",
    });
    router.push("/login");
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] p-6">
        <div className="space-y-2 text-center">
          <p className="font-mono text-[12px] text-[var(--text-muted)]">
            Memverifikasi sesi server
          </p>
        </div>
      </div>
    );
  }

  if (!auth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-page)] p-6">
        <div className="w-full max-w-[420px] rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-sm)]">
          <div className="flex items-center gap-2 text-[15px] font-medium text-[var(--text-primary)]">
            <ShieldAlert
              aria-hidden="true"
              className="h-[18px] w-[18px] text-[var(--sem-warning)]"
              strokeWidth={1.5}
            />
            <span>Akses memerlukan autentikasi</span>
          </div>
          <p className="mt-2 text-[13px] leading-5 text-[var(--text-secondary)]">
            {sessionError ?? "Silakan masuk dengan akun GOVLAB yang terdaftar."}
          </p>
          <div className="mt-5 flex items-center gap-3">
            <Link
              href="/login"
              className="inline-flex h-9 items-center rounded-[8px] bg-[var(--accent-primary)] px-4 text-[14px] font-medium text-[var(--accent-on-primary)] transition-colors duration-150 hover:bg-[var(--accent-primary-hover)]"
            >
              Masuk ke GOVLAB
            </Link>
            <Link
              href="/"
              className="text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Kembali ke beranda
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const permSet = new Set(auth.permissions);
  const denied = requiredPermission ? !permSet.has(requiredPermission) : false;

  return (
    <div className="flex min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      <aside className="hidden w-[256px] shrink-0 border-r border-[var(--border-hairline)] bg-[var(--bg-deep)] p-4 md:flex md:flex-col md:justify-between">
        <div>
          <Link
            href="/dashboard"
            className="flex h-10 items-center gap-2 px-2 text-[16px] font-medium text-[var(--text-primary)]"
          >
            <ShieldCheck
              aria-hidden="true"
              className="h-[18px] w-[18px] text-[var(--accent-primary)]"
              strokeWidth={1.5}
            />
            <span>GOVLAB</span>
          </Link>

          <p className="mt-6 mb-2 px-2 text-[12px] font-medium text-[var(--text-muted)]">
            Utama M1
          </p>
          <nav aria-label="Navigasi utama M1" className="space-y-1">
            {M1_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex h-9 items-center gap-2 rounded-[8px] px-2 text-[14px] transition-colors duration-150 ${
                    isActive
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                    <Icon
                      aria-hidden="true"
                      className="h-4 w-4 text-[var(--text-muted)]"
                      strokeWidth={1.5}
                    />
                  </span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <p className="mt-6 mb-2 px-2 text-[12px] font-medium text-[var(--text-muted)]">
            Operasional M2, M3 &amp; M5
          </p>
          <nav aria-label="Navigasi operasional M2" className="space-y-1">
            {M2_NAV_ITEMS.filter((item) => permSet.has(item.permission)).map(
              (item) => {
                const Icon = item.icon;
                const isActive =
                  pathname === item.href ||
                  pathname.startsWith(`${item.href}/`);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex h-9 items-center gap-2 rounded-[8px] px-2 text-[14px] transition-colors duration-150 ${
                      isActive
                        ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                      <Icon
                        aria-hidden="true"
                        className="h-4 w-4 text-[var(--text-muted)]"
                        strokeWidth={1.5}
                      />
                    </span>
                    <span>{item.label}</span>
                  </Link>
                );
              },
            )}
          </nav>

          {M4_NAV_ITEMS.some((item) => permSet.has(item.permission)) ? (
            <>
              <p className="mt-6 mb-2 px-2 text-[12px] font-medium text-[var(--text-muted)]">
                Risiko TI M4
              </p>
              <nav aria-label="Navigasi manajemen risiko M4" className="space-y-1">
                {M4_NAV_ITEMS.filter((item) => permSet.has(item.permission)).map(
                  (item) => {
                    const Icon = item.icon;
                    const isActive =
                      pathname === item.href ||
                      pathname.startsWith(`${item.href}/`);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`flex h-9 items-center gap-2 rounded-[8px] px-2 text-[14px] transition-colors duration-150 ${
                          isActive
                            ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          <Icon
                            aria-hidden="true"
                            className="h-4 w-4 text-[var(--text-muted)]"
                            strokeWidth={1.5}
                          />
                        </span>
                        <span>{item.label}</span>
                      </Link>
                    );
                  },
                )}
              </nav>
            </>
          ) : null}

          {M6_NAV_ITEMS.some((item) => permSet.has(item.permission)) ? (
            <>
              <p className="mt-6 mb-2 px-2 text-[12px] font-medium text-[var(--text-muted)]">
                Tata kelola M6 &amp; M7
              </p>
              <nav aria-label="Navigasi kebijakan dan dokumen M6" className="space-y-1">
                {M6_NAV_ITEMS.filter((item) => permSet.has(item.permission)).map(
                  (item) => {
                    const Icon = item.icon;
                    const isActive =
                      pathname === item.href ||
                      pathname.startsWith(`${item.href}/`);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`flex h-9 items-center gap-2 rounded-[8px] px-2 text-[14px] transition-colors duration-150 ${
                          isActive
                            ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          <Icon
                            aria-hidden="true"
                            className="h-4 w-4 text-[var(--text-muted)]"
                            strokeWidth={1.5}
                          />
                        </span>
                        <span>{item.label}</span>
                      </Link>
                    );
                  },
                )}
              </nav>
            </>
          ) : null}

          {M8_NAV_ITEMS.some((item) => permSet.has(item.permission)) ? (
            <>
              <p className="mt-6 mb-2 px-2 text-[12px] font-medium text-[var(--text-muted)]">
                Performa &amp; SLA M8
              </p>
              <nav aria-label="Navigasi performa dan SLA M8" className="space-y-1">
                {M8_NAV_ITEMS.filter((item) => permSet.has(item.permission)).map(
                  (item) => {
                    const Icon = item.icon;
                    const isActive =
                      pathname === item.href ||
                      pathname.startsWith(`${item.href}/`);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`flex h-9 items-center gap-2 rounded-[8px] px-2 text-[14px] transition-colors duration-150 ${
                          isActive
                            ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          <Icon
                            aria-hidden="true"
                            className="h-4 w-4 text-[var(--text-muted)]"
                            strokeWidth={1.5}
                          />
                        </span>
                        <span>{item.label}</span>
                      </Link>
                    );
                  },
                )}
              </nav>
            </>
          ) : null}

          {M9_NAV_ITEMS.some((item) => permSet.has(item.permission)) ? (
            <>
              <p className="mt-6 mb-2 px-2 text-[12px] font-medium text-[var(--text-muted)]">
                Audit &amp; Perbaikan M9
              </p>
              <nav aria-label="Navigasi audit dan perbaikan berkelanjutan M9" className="space-y-1">
                {M9_NAV_ITEMS.filter((item) => permSet.has(item.permission)).map(
                  (item) => {
                    const Icon = item.icon;
                    const isActive =
                      pathname === item.href ||
                      pathname.startsWith(`${item.href}/`);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        className={`flex h-9 items-center gap-2 rounded-[8px] px-2 text-[14px] transition-colors duration-150 ${
                          isActive
                            ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                          <Icon
                            aria-hidden="true"
                            className="h-4 w-4 text-[var(--text-muted)]"
                            strokeWidth={1.5}
                          />
                        </span>
                        <span>{item.label}</span>
                      </Link>
                    );
                  },
                )}
              </nav>
            </>
          ) : null}

          <p className="mt-6 mb-2 px-2 text-[12px] font-medium text-[var(--text-muted)]">
            Fondasi F0
          </p>
          <nav aria-label="Navigasi utama F0" className="space-y-1">
            {F0_NAV_ITEMS.filter(
              (item) => item.permission === null || permSet.has(item.permission),
            ).map((item) => {
              const Icon = item.icon;
              const isActive =
                pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex h-9 items-center gap-2 rounded-[8px] px-2 text-[14px] transition-colors duration-150 ${
                    isActive
                      ? "bg-[var(--bg-surface)] font-medium text-[var(--text-primary)] shadow-[var(--shadow-sm)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                    <Icon
                      aria-hidden="true"
                      className="h-4 w-4 text-[var(--text-muted)]"
                      strokeWidth={1.5}
                    />
                  </span>
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <p className="mt-6 mb-2 px-2 text-[12px] font-medium text-[var(--text-muted)]">
            Sistem
          </p>
          <a
            href="/api/health"
            className="flex h-9 items-center gap-2 rounded-[8px] px-2 text-[14px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center">
              <Activity
                aria-hidden="true"
                className="h-4 w-4 text-[var(--text-muted)]"
                strokeWidth={1.5}
              />
            </span>
            <span>Status kesehatan API</span>
          </a>
        </div>

        <div className="border-t border-[var(--border-hairline)] pt-4">
          <div className="px-2">
            <p className="truncate text-[13px] font-medium text-[var(--text-primary)]">
              {auth.fullName}
            </p>
            <p className="truncate font-mono text-[12px] text-[var(--text-muted)]">
              {auth.roleCodes.join(", ") || "Tanpa peran"}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="mt-3 flex h-9 w-full items-center gap-2 rounded-[8px] px-2 text-[13px] text-[var(--text-secondary)] transition-colors duration-150 hover:bg-[var(--bg-raised)] hover:text-[var(--text-primary)]"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center">
              <LogOut
                aria-hidden="true"
                className="h-4 w-4 text-[var(--text-muted)]"
                strokeWidth={1.5}
              />
            </span>
            <span>Keluar</span>
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {simulated ? (
          <div
            role="status"
            className="border-b border-[var(--border-hairline)] bg-[var(--bg-deep)] px-6 py-2 text-[12px] text-[var(--text-secondary)]"
          >
            <span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-[var(--sem-warning)]" />
            Mode data simulasi (<code className="font-mono">SYNTHETIC_DEMO</code>) — Bukan data operasional aktual
          </div>
        ) : null}

        <header className="relative flex h-14 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6">
          <h1 className="text-[16px] font-medium text-[var(--text-primary)]">
            {title}
          </h1>
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Notifikasi in-app"
              onClick={() => {
                const next = !notifOpen;
                setNotifOpen(next);
                if (next) void loadNotifications();
              }}
              className="relative inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-2.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Bell className="h-3.5 w-3.5" strokeWidth={1.5} />
              <span>Notifikasi</span>
              {notifications.filter((n) => !n.readAt).length > 0 ? (
                <span className="rounded-full bg-[var(--sem-warning-bg)] px-1.5 font-mono text-[11px] text-[var(--sem-warning)]">
                  {notifications.filter((n) => !n.readAt).length}
                </span>
              ) : null}
            </button>
            <span className="hidden font-mono text-[12px] text-[var(--text-muted)] sm:inline">
              {auth.email}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex h-8 items-center rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-raised)] px-3 text-[13px] text-[var(--text-primary)] md:hidden"
            >
              Keluar
            </button>
          </div>
          {notifOpen ? (
            <div className="absolute top-14 right-6 z-30 w-[360px] max-w-[90vw] rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[var(--shadow-sm)]">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-2">
                <span className="text-[13px] font-medium text-[var(--text-primary)]">
                  Notifikasi Akun Anda
                </span>
                <button
                  type="button"
                  onClick={() => setNotifOpen(false)}
                  className="text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Tutup
                </button>
              </div>
              {notifLoading ? (
                <p className="py-3 text-[12px] text-[var(--text-muted)]">Memuat notifikasi...</p>
              ) : notifError ? (
                <p className="py-3 text-[12px] text-[var(--sem-negative)]">{notifError}</p>
              ) : notifications.length === 0 ? (
                <p className="py-3 text-[12px] text-[var(--text-muted)]">
                  Tidak ada notifikasi untuk akun Anda saat ini.
                </p>
              ) : (
                <ul className="mt-2 max-h-[300px] divide-y divide-[var(--border-hairline)] overflow-y-auto text-[12px]">
                  {notifications.map((n) => (
                    <li key={n.id} className="py-2">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium text-[var(--text-primary)]">{n.title}</p>
                        {!n.readAt ? (
                          <button
                            type="button"
                            onClick={() => void handleMarkNotificationRead(n.id)}
                            className="shrink-0 text-[11px] text-[var(--accent-primary)] hover:underline"
                          >
                            Tandai dibaca
                          </button>
                        ) : (
                          <span className="shrink-0 text-[11px] text-[var(--text-muted)]">Dibaca</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[var(--text-secondary)]">{n.message}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-6 py-6 md:px-8">
          {description ? (
            <p className="mb-6 max-w-[760px] text-[13px] leading-5 text-[var(--text-secondary)]">
              {description}
            </p>
          ) : null}

          {denied ? (
            <div className="rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
              <div className="flex items-center gap-2 text-[15px] font-medium text-[var(--text-primary)]">
                <ShieldAlert
                  aria-hidden="true"
                  className="h-[18px] w-[18px] text-[var(--sem-negative)]"
                  strokeWidth={1.5}
                />
                <span>Akses ditolak</span>
              </div>
              <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
                Peran Anda tidak memiliki izin{" "}
                <code className="font-mono text-[12px] text-[var(--text-primary)]">
                  {requiredPermission}
                </code>{" "}
                untuk mengakses halaman ini.
              </p>
            </div>
          ) : (
            children(auth)
          )}
        </main>
      </div>
    </div>
  );
}
