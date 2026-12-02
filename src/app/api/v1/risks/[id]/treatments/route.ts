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
  createRiskTreatment,
  listRiskTreatments,
} from "@/server/application/m4/risk-service";

const createTreatmentSchema = z
  .object({
    treatmentOption: z.enum(["MITIGATE", "AVOID", "TRANSFER", "ACCEPT"]),
    actionPlan: z.string().trim().min(5).max(3000),
    ownerId: z.string().uuid(),
    dueDate: z.string().trim().min(8).max(40),
    implementationNotes: z.string().trim().max(3000).nullable().optional(),
    evidenceId: z.string().uuid().nullable().optional(),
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
    const items = await listRiskTreatments(prisma, ctx, riskId);
    return okResponse(items, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}

export async function POST(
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
    const body = await parseJsonBody(request, createTreatmentSchema);
    const created = await createRiskTreatment(prisma, ctx, riskId, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
