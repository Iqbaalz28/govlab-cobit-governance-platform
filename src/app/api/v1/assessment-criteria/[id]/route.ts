import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { updateAssessmentCriterionBodySchema } from "@/server/application/m7/assessment-schemas";
import { updateAssessmentCriterion } from "@/server/application/m7/framework-criteria-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const criterionId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(
      request,
      updateAssessmentCriterionBodySchema,
    );
    const updated = await updateAssessmentCriterion(
      prisma,
      ctx,
      criterionId,
      body,
      correlationId,
    );
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
