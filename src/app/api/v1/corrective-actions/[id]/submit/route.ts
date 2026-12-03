import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { submitCorrectiveActionSchema } from "@/server/application/m9/audit-schemas";
import { submitCorrectiveActionForVerification } from "@/server/application/m9/corrective-action-service";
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
    const body = await parseJsonBody(request, submitCorrectiveActionSchema);
    const updated = await submitCorrectiveActionForVerification(
      prisma,
      ctx,
      id,
      body,
      correlationId,
    );
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
