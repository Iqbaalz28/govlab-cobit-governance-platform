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
import { assignRiskOwner } from "@/server/application/m4/risk-service";

const assignOwnerSchema = z
  .object({
    userId: z.string().uuid(),
    isPrimary: z.boolean().optional(),
  })
  .strict();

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
    const body = await parseJsonBody(request, assignOwnerSchema);
    const result = await assignRiskOwner(prisma, ctx, riskId, {
      ...body,
      correlationId,
    });
    return okResponse(result, { status: 201, correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
