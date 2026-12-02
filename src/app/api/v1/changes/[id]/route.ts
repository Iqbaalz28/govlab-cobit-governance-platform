import { NextRequest } from "next/server";
import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import {
  getChangeRequestById,
  updateChangeRequest,
} from "@/server/application/m5/change-service";

// Intentionally omits `status` so status cannot be bypassed via generic PATCH (intruksi8.md §6.3)
const updateChangeSchema = z
  .object({
    ownerId: z.string().uuid().nullable().optional(),
    relatedRiskId: z.string().uuid().nullable().optional(),
    relatedIncidentId: z.string().uuid().nullable().optional(),
    changeType: z.enum(["STANDARD", "NORMAL", "EMERGENCY"]).optional(),
    title: z.string().trim().min(5).max(200).optional(),
    reason: z.string().trim().min(5).max(4000).optional(),
    scopeDescription: z.string().trim().min(5).max(4000).optional(),
    impactAnalysis: z.string().trim().min(5).max(4000).optional(),
    implementationPlan: z.string().trim().max(5000).nullable().optional(),
    riskLevel: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
    scheduledStart: z.string().trim().max(60).nullable().optional(),
    scheduledEnd: z.string().trim().max(60).nullable().optional(),
    testPlan: z.string().trim().max(4000).nullable().optional(),
    rollbackPlan: z.string().trim().max(4000).nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const changeId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const detail = await getChangeRequestById(prisma, ctx, changeId);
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
    const changeId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateChangeSchema);
    const updated = await updateChangeRequest(prisma, ctx, changeId, {
      ...body,
      correlationId,
    });
    return okResponse(updated, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
