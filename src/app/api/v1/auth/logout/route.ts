import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { logoutCurrentSession } from "@/server/application/identity/auth-service";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { SESSION_COOKIE_NAME } from "@/server/application/identity/session-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function POST(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    await logoutCurrentSession(prisma, ctx, correlationId);

    const response = okResponse({ loggedOut: true }, { correlationId });
    response.cookies.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
    });
    return response;
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
