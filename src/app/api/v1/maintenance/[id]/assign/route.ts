import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assignMaintenanceTechnician } from "@/server/application/m2/maintenance-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const assignSchema = z
  .object({
    technicianId: z.string().uuid(),
    version: z.number().int().positive(),
  })
  .strict();

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, assignSchema);

    const updated = await assignMaintenanceTechnician(prisma, ctx, {
      maintenanceId: id,
      technicianId: body.technicianId,
      version: body.version,
      correlationId,
    });

    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
