import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";

/**
 * Validates Origin/Referer header on state-changing requests to mitigate CSRF
 * alongside SameSite=Lax session cookies (design/06_SECURITY_ARCHITECTURE.md).
 */
export function assertSameOriginRequest(request: Request): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return;
  }

  const originHeader = request.headers.get("origin");
  const refererHeader = request.headers.get("referer");
  const candidate = originHeader ?? refererHeader;

  // Non-browser API test clients without Origin/Referer are allowed only when not cross-site;
  // browsers always attach Origin on cross-origin POST/PATCH/DELETE.
  if (!candidate) {
    return;
  }

  const allowedOrigin = new URL(getEnv().APP_URL).origin;
  let candidateOrigin: string;
  try {
    candidateOrigin = new URL(candidate).origin;
  } catch {
    throw new AppError({
      statusCode: 403,
      code: "CSRF_ORIGIN_INVALID",
      message: "Permintaan ditolak karena asal permintaan tidak valid.",
    });
  }

  const requestHostOrigin = (() => {
    const host = request.headers.get("host");
    if (!host) return null;
    const proto = request.headers.get("x-forwarded-proto") ?? "http";
    return `${proto}://${host}`;
  })();

  if (
    candidateOrigin !== allowedOrigin &&
    candidateOrigin !== requestHostOrigin
  ) {
    throw new AppError({
      statusCode: 403,
      code: "CSRF_ORIGIN_MISMATCH",
      message: "Permintaan lintas asal (CSRF) ditolak oleh server.",
    });
  }
}
