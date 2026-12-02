import type { KpiCategory } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { createKpiSchema } from "@/server/application/m8/performance-schemas";
import { createKpi, listKpis } from "@/server/application/m8/performance-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const isActiveParam = url.searchParams.get("isActive");
    const items = await listKpis(prisma, ctx, {
      orgUnitId: url.searchParams.get("orgUnitId") ?? undefined,
      category: (url.searchParams.get("category") as KpiCategory | null) ?? undefined,
      isActive:
        isActiveParam === "true"
          ? true
          : isActiveParam === "false"
            ? false
            : undefined,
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
    const body = await parseJsonBody(request, createKpiSchema);
    const created = await createKpi(prisma, ctx, body, correlationId);
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
