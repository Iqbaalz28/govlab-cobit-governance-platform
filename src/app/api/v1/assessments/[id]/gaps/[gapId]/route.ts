import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { updateGapStatusBodySchema } from "@/server/application/m7/assessment-schemas";
import { updateAssessmentGapStatus } from "@/server/application/m7/assessment-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; gapId: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id, gapId } = await context.params;
    const assessmentId = parseUuidParam(id, "id");
    const parsedGapId = parseUuidParam(gapId, "gapId");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateGapStatusBodySchema);
    const updated = await updateAssessmentGapStatus(
      prisma,
      ctx,
      assessmentId,
      parsedGapId,
      body,
      correlationId,
    );
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
