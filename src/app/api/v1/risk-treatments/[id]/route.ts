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
import {
  getRiskTreatmentById,
  updateRiskTreatment,
} from "@/server/application/m4/risk-service";

const updateTreatmentSchema = z
  .object({
    treatmentOption: z.enum(["MITIGATE", "AVOID", "TRANSFER", "ACCEPT"]).optional(),
    actionPlan: z.string().trim().min(5).max(3000).optional(),
    ownerId: z.string().uuid().optional(),
    dueDate: z.string().trim().min(8).max(40).optional(),
    status: z
      .enum([
        "PLANNED",
        "IN_PROGRESS",
        "IMPLEMENTED",
        "MONITORING",
        "COMPLETED",
        "DEFERRED",
        "ACCEPTED",
      ])
      .optional(),
    implementationNotes: z.string().trim().max(3000).nullable().optional(),
    evidenceId: z.string().uuid().nullable().optional(),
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
    const treatmentId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const detail = await getRiskTreatmentById(prisma, ctx, treatmentId);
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
    const treatmentId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateTreatmentSchema);
    const updated = await updateRiskTreatment(prisma, ctx, treatmentId, {
      ...body,
      correlationId,
    });
    return okResponse(updated, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
