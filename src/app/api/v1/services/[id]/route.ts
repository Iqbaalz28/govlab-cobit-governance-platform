import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  getServiceDetail,
  updateService,
} from "@/server/application/m2/service-catalog-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const updateServiceSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    category: z.string().trim().min(2).max(60).optional(),
    description: z.string().trim().min(5).max(3000).optional(),
    ownerId: z.string().uuid().optional(),
    defaultCalendarId: z.string().uuid().optional(),
    availabilityTarget: z.string().trim().max(60).nullable().optional(),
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
    const service = await getServiceDetail(prisma, ctx, id);
    return okResponse(service, { correlationId });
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
    const body = await parseJsonBody(request, updateServiceSchema);

    const updated = await updateService(prisma, ctx, {
      serviceId: id,
      ...body,
      correlationId,
    });

    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
