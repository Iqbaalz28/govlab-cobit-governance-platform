import type { DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getExecutiveDashboardSummary } from "@/server/application/m1/dashboard-service";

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

    const summary = await getExecutiveDashboardSummary(prisma, ctx, {
      orgUnitId: url.searchParams.get("orgUnitId") ?? undefined,
      dateFrom: url.searchParams.has("dateFrom")
        ? (url.searchParams.get("dateFrom") ?? "")
        : undefined,
      dateTo: url.searchParams.has("dateTo")
        ? (url.searchParams.get("dateTo") ?? "")
        : undefined,
      dataClassification,
    });

    return okResponse(summary, {
      correlationId,
      dataClassification: summary.scope.dataClassification,
      containsSimulatedData: summary.scope.containsSimulatedData,
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
