import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { linkKpiGovernanceMappingSchema } from "@/server/application/m8/performance-schemas";
import { linkKpiToGovernanceMapping } from "@/server/application/m8/performance-service";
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
    const body = await parseJsonBody(request, linkKpiGovernanceMappingSchema);
    const linked = await linkKpiToGovernanceMapping(
      prisma,
      ctx,
      id,
      body,
      correlationId,
    );
    return okResponse(linked, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
