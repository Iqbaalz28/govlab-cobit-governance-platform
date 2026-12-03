import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { manageSessionAuditorSchema } from "@/server/application/m9/audit-schemas";
import { manageSessionAuditor } from "@/server/application/m9/audit-session-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, manageSessionAuditorSchema);
    const result = await manageSessionAuditor(prisma, ctx, id, body, correlationId);
    return okResponse(result, { status: body.action === "ASSIGN" ? 201 : 200, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
