import type { DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { listKpiCalculations } from "@/server/application/m8/performance-service";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const dc = url.searchParams.get("dataClassification");
    const dataClassification =
      dc === "REAL" || dc === "TEST" || dc === "SYNTHETIC_DEMO"
        ? (dc as DataClassification)
        : undefined;

    const history = await listKpiCalculations(prisma, ctx, id, {
      dataClassification,
    });
    return okResponse(history, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
