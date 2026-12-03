import type { DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getAuditOverview } from "@/server/application/m9/audit-session-service";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const sp = url.searchParams;
    const data = await getAuditOverview(prisma, ctx, {
      orgUnitId: sp.get("orgUnitId") ?? undefined,
      dataClassification: (sp.get("dataClassification") as DataClassification | null) ?? undefined,
      periodStart: sp.has("periodStart") ? (sp.get("periodStart") ?? "") : undefined,
      periodEnd: sp.has("periodEnd") ? (sp.get("periodEnd") ?? "") : undefined,
    });
    return okResponse(data, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
