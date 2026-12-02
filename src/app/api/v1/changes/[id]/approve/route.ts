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
import { decideChangeApproval } from "@/server/application/m5/change-service";

const approveSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED", "REVISION_REQUIRED"]),
    comment: z.string().trim().min(10).max(2000),
    version: z.number().int().positive(),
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
    const changeId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, approveSchema);
    const result = await decideChangeApproval(prisma, ctx, changeId, {
      ...body,
      correlationId,
    });
    return okResponse(result, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
