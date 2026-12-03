import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { updateAuditFindingSchema } from "@/server/application/m9/audit-schemas";
import {
  getAuditFindingDetail,
  updateAuditFinding,
} from "@/server/application/m9/audit-finding-service";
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
    const detail = await getAuditFindingDetail(prisma, ctx, id);
    return okResponse(detail, { correlationId });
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
    const body = await parseJsonBody(request, updateAuditFindingSchema);
    const updated = await updateAuditFinding(prisma, ctx, id, body, correlationId);
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
