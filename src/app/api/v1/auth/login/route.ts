import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import {
  extractClientIp,
  okResponse,
  parseJsonBody,
} from "@/lib/http/response";
import { loginWithEmailPassword } from "@/server/application/identity/auth-service";
import { buildSessionCookieOptions } from "@/server/application/identity/session-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const loginSchema = z
  .object({
    email: z.string().trim().email("Format email tidak valid"),
    password: z.string().min(1, "Kata sandi wajib diisi"),
  })
  .strict();

export async function POST(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const body = await parseJsonBody(request, loginSchema);
    const prisma = getPrismaClient();

    const result = await loginWithEmailPassword(prisma, {
      email: body.email,
      password: body.password,
      ipAddress: extractClientIp(request),
      userAgent: request.headers.get("user-agent"),
      correlationId,
    });

    const response = okResponse({ user: result.user }, { correlationId });
    const cookieOpts = buildSessionCookieOptions(result.expiresAt);
    response.cookies.set(cookieOpts.name, result.rawToken, cookieOpts);
    return response;
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
