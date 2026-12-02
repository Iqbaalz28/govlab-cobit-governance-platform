import type { DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getSlaMonitoringList } from "@/server/application/m8/performance-service";
import type { SlaMonitoringStatus } from "@/server/domain/m8/sla-monitoring-engine";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);

    const ticketKindParam = url.searchParams.get("ticketKind");
    const ticketKind =
      ticketKindParam === "INCIDENT" || ticketKindParam === "SERVICE_REQUEST"
        ? ticketKindParam
        : "ALL";
    const dataClassParam = url.searchParams.get("dataClassification");
    const dataClassification =
      dataClassParam === "REAL" ||
      dataClassParam === "TEST" ||
      dataClassParam === "SYNTHETIC_DEMO"
        ? (dataClassParam as DataClassification)
        : undefined;

    const result = await getSlaMonitoringList(prisma, ctx, {
      orgUnitId: url.searchParams.get("orgUnitId") ?? undefined,
      serviceId: url.searchParams.get("serviceId") ?? undefined,
      ticketKind,
      slaStatus: (url.searchParams.get("slaStatus") as SlaMonitoringStatus | null) ?? undefined,
      dataClassification,
      referenceTimestamp: url.searchParams.has("referenceTimestamp")
        ? (url.searchParams.get("referenceTimestamp") ?? "")
        : undefined,
      page: url.searchParams.get("page") ? Number(url.searchParams.get("page")) : undefined,
      pageSize: url.searchParams.get("pageSize")
        ? Number(url.searchParams.get("pageSize"))
        : undefined,
    });
    return okResponse(result, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
