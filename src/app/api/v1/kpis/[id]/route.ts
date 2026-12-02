import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { updateKpiSchema } from "@/server/application/m8/performance-schemas";
import { getKpiDetail, updateKpi } from "@/server/application/m8/performance-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const kpi = await getKpiDetail(prisma, ctx, id);
    return okResponse(kpi, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateKpiSchema);
    const updated = await updateKpi(prisma, ctx, id, body, correlationId);
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
