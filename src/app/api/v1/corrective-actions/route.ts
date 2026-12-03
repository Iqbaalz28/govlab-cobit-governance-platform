import type { CorrectiveActionStatus, DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { listCorrectiveActions } from "@/server/application/m9/corrective-action-service";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sp = new URL(request.url).searchParams;
    const result = await listCorrectiveActions(prisma, ctx, {
      findingId: sp.get("findingId") ?? undefined,
      ownerId: sp.get("ownerId") ?? undefined,
      assignedVerifierId: sp.get("assignedVerifierId") ?? undefined,
      status: (sp.get("status") as CorrectiveActionStatus | null) ?? undefined,
      overdueOnly: sp.get("overdueOnly") === "true",
      dataClassification: (sp.get("dataClassification") as DataClassification | null) ?? undefined,
      page: sp.get("page") ? Number(sp.get("page")) : undefined,
      pageSize: sp.get("pageSize") ? Number(sp.get("pageSize")) : undefined,
    });
    return okResponse(result.items, { pagination: result.pagination, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
