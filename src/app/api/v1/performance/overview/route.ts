import type { DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getPerformanceOverview } from "@/server/application/m8/performance-service";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const dc = url.searchParams.get("dataClassification");
    const dataClassification =
      dc === "REAL" || dc === "TEST" || dc === "SYNTHETIC_DEMO"
        ? (dc as DataClassification)
        : undefined;

    const overview = await getPerformanceOverview(prisma, ctx, {
      orgUnitId: url.searchParams.get("orgUnitId") ?? undefined,
      periodStart: url.searchParams.has("periodStart")
        ? (url.searchParams.get("periodStart") ?? "")
        : undefined,
      periodEnd: url.searchParams.has("periodEnd")
        ? (url.searchParams.get("periodEnd") ?? "")
        : undefined,
      referenceTimestamp: url.searchParams.has("referenceTimestamp")
        ? (url.searchParams.get("referenceTimestamp") ?? "")
        : undefined,
      dataClassification,
    });
    return okResponse(overview, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
