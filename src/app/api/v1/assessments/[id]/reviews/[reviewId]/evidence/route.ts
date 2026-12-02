import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { attachEvidenceBodySchema } from "@/server/application/m7/assessment-schemas";
import { attachAssessmentEvidence } from "@/server/application/m7/assessment-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; reviewId: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id, reviewId } = await context.params;
    const assessmentId = parseUuidParam(id, "id");
    const controlReviewId = parseUuidParam(reviewId, "reviewId");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, attachEvidenceBodySchema);
    const linked = await attachAssessmentEvidence(
      prisma,
      ctx,
      assessmentId,
      controlReviewId,
      body,
      correlationId,
    );
    return okResponse(linked, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
