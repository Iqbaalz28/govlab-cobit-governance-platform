import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { transitionAssetStatus } from "@/server/application/m2/asset-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const statusTransitionSchema = z
  .object({
    toStatus: z.enum(["DRAFT", "ACTIVE", "IN_REPAIR", "RETIRED"]),
    reason: z.string().trim().min(5).max(1000),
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
    const body = await parseJsonBody(request, statusTransitionSchema);

    const updated = await transitionAssetStatus(prisma, ctx, {
      assetId: id,
      ...body,
      correlationId,
    });

    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
