import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { finalizeAssessmentBodySchema } from "@/server/application/m7/assessment-schemas";
import { finalizeAssessment } from "@/server/application/m7/assessment-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const assessmentId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, finalizeAssessmentBodySchema);
    const finalized = await finalizeAssessment(
      prisma,
      ctx,
      assessmentId,
      body,
      correlationId,
    );
    return okResponse(finalized, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
