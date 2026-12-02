import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { createSlaCalendarOverrideSchema } from "@/server/application/m8/performance-schemas";
import {
  createSlaCalendarOverride,
  listSlaCalendarOverrides,
} from "@/server/application/m8/performance-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const slaDefinitionId = url.searchParams.get("slaDefinitionId") ?? undefined;
    const includeInactive = url.searchParams.get("includeInactive") === "true";

    const items = await listSlaCalendarOverrides(prisma, ctx, {
      slaDefinitionId,
      includeInactive,
    });
    return okResponse(items, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createSlaCalendarOverrideSchema);
    const created = await createSlaCalendarOverride(prisma, ctx, body, correlationId);
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
