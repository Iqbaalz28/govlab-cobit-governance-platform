import { NextRequest } from "next/server";
import * as z from "zod";
import type {
  ChangeStatus,
  ChangeType,
  DataClassification,
  PriorityLevel,
} from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getPaginationQuery } from "@/server/application/m4/risk-route-helpers";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import {
  createChangeRequest,
  listChangeRequests,
} from "@/server/application/m5/change-service";

const impactedItemSchema = z
  .object({
    assetId: z.string().uuid().nullable().optional(),
    serviceId: z.string().uuid().nullable().optional(),
    impactNotes: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

const createChangeSchema = z
  .object({
    orgUnitId: z.string().uuid(),
    ownerId: z.string().uuid().nullable().optional(),
    relatedRiskId: z.string().uuid().nullable().optional(),
    relatedIncidentId: z.string().uuid().nullable().optional(),
    changeType: z.enum(["STANDARD", "NORMAL", "EMERGENCY"]).optional(),
    title: z.string().trim().min(5).max(200),
    reason: z.string().trim().min(5).max(4000),
    scopeDescription: z.string().trim().min(5).max(4000),
    impactAnalysis: z.string().trim().min(5).max(4000),
    implementationPlan: z.string().trim().max(5000).nullable().optional(),
    riskLevel: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
    scheduledStart: z.string().trim().max(60).nullable().optional(),
    scheduledEnd: z.string().trim().max(60).nullable().optional(),
    testPlan: z.string().trim().max(4000).nullable().optional(),
    rollbackPlan: z.string().trim().max(4000).nullable().optional(),
    impactedResources: z.array(impactedItemSchema).max(50).optional(),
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

    const result = await listChangeRequests(prisma, ctx, {
      orgUnitId: sp.get("orgUnitId") || undefined,
      status: (sp.get("status") as ChangeStatus | null) || undefined,
      changeType: (sp.get("changeType") as ChangeType | null) || undefined,
      riskLevel: (sp.get("riskLevel") as PriorityLevel | null) || undefined,
      relatedRiskId: sp.get("relatedRiskId") || undefined,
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
    const body = await parseJsonBody(request, createChangeSchema);
    const created = await createChangeRequest(prisma, ctx, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
