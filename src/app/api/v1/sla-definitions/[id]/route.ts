import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  getSlaDefinition,
  updateSlaDefinition,
} from "@/server/application/m2/service-catalog-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const updateSlaSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    calendarId: z.string().uuid().optional(),
    responseTargetMinutes: z.number().int().positive().optional(),
    resolutionTargetMinutes: z.number().int().positive().optional(),
    atRiskThresholdPct: z.number().int().min(1).max(99).nullable().optional(),
    validFrom: z.string().date().nullable().optional(),
    validUntil: z.string().date().nullable().optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sla = await getSlaDefinition(prisma, ctx, id);
    return okResponse(sla, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateSlaSchema);

    const updated = await updateSlaDefinition(prisma, ctx, {
      slaId: id,
      ...body,
      correlationId,
    });
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
