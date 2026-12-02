import { NextRequest } from "next/server";
import type { CriteriaSourceType, VerificationStatus } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { createAssessmentCriterionBodySchema } from "@/server/application/m7/assessment-schemas";
import {
  createAssessmentCriterion,
  listAssessmentCriteria,
} from "@/server/application/m7/framework-criteria-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sp = request.nextUrl.searchParams;
    const data = await listAssessmentCriteria(prisma, ctx, {
      sourceType: (sp.get("sourceType") as CriteriaSourceType | null) ?? undefined,
      frameworkVersionId: sp.get("frameworkVersionId") ?? undefined,
      verificationStatus:
        (sp.get("verificationStatus") as VerificationStatus | null) ?? undefined,
      activeOnly: sp.get("activeOnly") === "true",
      search: sp.get("search") ?? undefined,
    });
    return okResponse(data, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function POST(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(
      request,
      createAssessmentCriterionBodySchema,
    );
    const created = await createAssessmentCriterion(
      prisma,
      ctx,
      body,
      correlationId,
    );
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
