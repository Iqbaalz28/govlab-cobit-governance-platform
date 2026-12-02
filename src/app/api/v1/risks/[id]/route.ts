import { NextRequest } from "next/server";
import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { getRiskById, updateRisk } from "@/server/application/m4/risk-service";

const updateRiskSchema = z
  .object({
    categoryId: z.string().uuid().optional(),
    relatedAssetId: z.string().uuid().nullable().optional(),
    relatedServiceId: z.string().uuid().nullable().optional(),
    relatedIncidentId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(5).max(200).optional(),
    cause: z.string().trim().min(5).max(3000).optional(),
    riskEvent: z.string().trim().min(5).max(3000).optional(),
    impactDescription: z.string().trim().min(5).max(3000).optional(),
    dueDate: z.string().trim().max(40).nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const riskId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const detail = await getRiskById(prisma, ctx, riskId);
    return okResponse(detail, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const riskId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateRiskSchema);
    const updated = await updateRisk(prisma, ctx, riskId, {
      ...body,
      correlationId,
    });
    return okResponse(updated, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
