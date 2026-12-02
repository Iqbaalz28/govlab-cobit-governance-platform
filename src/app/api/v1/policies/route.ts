import { NextRequest } from "next/server";
import type { PolicyStatus } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  AppError,
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getPaginationQuery } from "@/server/application/m4/risk-route-helpers";
import {
  createPolicyBodySchema,
  POLICY_STATUSES,
} from "@/server/application/m6/policy-schemas";
import { createPolicy, listPolicies } from "@/server/application/m6/policy-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const { page, pageSize } = getPaginationQuery(request);
    const sp = request.nextUrl.searchParams;

    const rawStatus = sp.get("status")?.trim().toUpperCase();
    let status: PolicyStatus | undefined;
    if (rawStatus) {
      if (!POLICY_STATUSES.has(rawStatus as PolicyStatus)) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_POLICY_STATUS",
          message: "Status kebijakan tidak valid.",
        });
      }
      status = rawStatus as PolicyStatus;
    }

    const result = await listPolicies(prisma, ctx, {
      page,
      pageSize,
      search: sp.get("search") ?? undefined,
      category: sp.get("category") ?? undefined,
      status,
      orgUnitId: sp.get("orgUnitId") ?? undefined,
      onlyPublished: sp.get("onlyPublished") === "true",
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
    const body = await parseJsonBody(request, createPolicyBodySchema);

    const created = await createPolicy(prisma, ctx, body, correlationId);
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
