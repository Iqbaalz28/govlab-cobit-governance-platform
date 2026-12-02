import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  createSlaDefinition,
  listSlaDefinitions,
} from "@/server/application/m2/service-catalog-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const createSlaSchema = z
  .object({
    serviceId: z.string().uuid(),
    calendarId: z.string().uuid(),
    slaCode: z.string().trim().min(2).max(40),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(2000).nullable().optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
    responseTargetMinutes: z.number().int().positive(),
    resolutionTargetMinutes: z.number().int().positive(),
    atRiskThresholdPct: z.number().int().min(1).max(99).nullable().optional(),
    validFrom: z.string().date().nullable().optional(),
    validUntil: z.string().date().nullable().optional(),
  })
  .strict();

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const serviceId = url.searchParams.get("serviceId") ?? undefined;
    const includeInactive = url.searchParams.get("includeInactive") === "true";

    const items = await listSlaDefinitions(prisma, ctx, {
      serviceId,
      includeInactive,
    });
    return okResponse(items, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createSlaSchema);

    const created = await createSlaDefinition(prisma, ctx, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
