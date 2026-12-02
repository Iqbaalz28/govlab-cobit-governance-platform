import { NextRequest } from "next/server";
import * as z from "zod";
import type {
  DataClassification,
  PriorityLevel,
  RiskStatus,
} from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import { getPaginationQuery } from "@/server/application/m4/risk-route-helpers";
import { createRisk, listRisks } from "@/server/application/m4/risk-service";

const createRiskSchema = z
  .object({
    orgUnitId: z.string().uuid(),
    riskCode: z.string().trim().min(3).max(32),
    categoryId: z.string().uuid(),
    ratingMethodId: z.string().uuid(),
    relatedAssetId: z.string().uuid().nullable().optional(),
    relatedServiceId: z.string().uuid().nullable().optional(),
    relatedIncidentId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(5).max(200),
    cause: z.string().trim().min(5).max(3000),
    riskEvent: z.string().trim().min(5).max(3000),
    impactDescription: z.string().trim().min(5).max(3000),
    inherentLikelihood: z.number().int().min(1).max(10),
    inherentImpact: z.number().int().min(1).max(10),
    assessmentRationale: z.string().trim().min(5).max(3000),
    ownerId: z.string().uuid().nullable().optional(),
    dueDate: z.string().trim().max(40).nullable().optional(),
    dataClassification: z.enum(["REAL", "TEST", "SYNTHETIC_DEMO"]).optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sp = request.nextUrl.searchParams;
    const { page, pageSize } = getPaginationQuery(request);

    const gapParam = sp.get("isGovernanceGap");
    const result = await listRisks(prisma, ctx, {
      orgUnitId: sp.get("orgUnitId") || undefined,
      categoryId: sp.get("categoryId") || undefined,
      status: (sp.get("status") as RiskStatus | null) || undefined,
      currentLevel: (sp.get("currentLevel") as PriorityLevel | null) || undefined,
      isGovernanceGap:
        gapParam === "true" ? true : gapParam === "false" ? false : undefined,
      relatedAssetId: sp.get("relatedAssetId") || undefined,
      relatedServiceId: sp.get("relatedServiceId") || undefined,
      relatedIncidentId: sp.get("relatedIncidentId") || undefined,
      dataClassification:
        (sp.get("dataClassification") as DataClassification | null) || undefined,
      search: sp.get("search") || undefined,
      page,
      pageSize,
    });

    return okResponse(result.items, {
      correlationId,
      pagination: result.pagination,
    });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}

export async function POST(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createRiskSchema);
    const created = await createRisk(prisma, ctx, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
