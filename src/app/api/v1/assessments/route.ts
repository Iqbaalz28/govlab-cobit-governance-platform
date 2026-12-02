import { NextRequest } from "next/server";
import type { AssessmentStatus } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getPaginationQuery } from "@/server/application/m4/risk-route-helpers";
import { createAssessmentBodySchema } from "@/server/application/m7/assessment-schemas";
import {
  createAssessment,
  listAssessments,
} from "@/server/application/m7/assessment-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const { page, pageSize } = getPaginationQuery(request);
    const sp = request.nextUrl.searchParams;
    const result = await listAssessments(prisma, ctx, {
      page,
      pageSize,
      search: sp.get("search") ?? undefined,
      status: (sp.get("status") as AssessmentStatus | null) ?? undefined,
      frameworkVersionId: sp.get("frameworkVersionId") ?? undefined,
      orgUnitId: sp.get("orgUnitId") ?? undefined,
    });
    return okResponse(result.items, {
      pagination: result.pagination,
      correlationId,
    });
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
    const body = await parseJsonBody(request, createAssessmentBodySchema);
    const created = await createAssessment(prisma, ctx, body, correlationId);
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
