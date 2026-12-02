import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { transitionServiceStatus } from "@/server/application/m2/service-catalog-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const serviceStatusSchema = z
  .object({
    toStatus: z.enum(["DRAFT", "ACTIVE", "INACTIVE", "RETIRED"]),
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
    const body = await parseJsonBody(request, serviceStatusSchema);

    const updated = await transitionServiceStatus(prisma, ctx, {
      serviceId: id,
      toStatus: body.toStatus,
      version: body.version,
      correlationId,
    });

    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
