import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  getUserDetail,
  updateUserStatus,
} from "@/server/application/identity/user-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const updateUserSchema = z
  .object({
    status: z.enum(["ACTIVE", "INACTIVE"]),
    version: z.number().int().positive().optional(),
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
    const user = await getUserDetail(prisma, ctx, id);
    return okResponse(user, { correlationId });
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
    const body = await parseJsonBody(request, updateUserSchema);

    const updated = await updateUserStatus(prisma, ctx, {
      targetUserId: id,
      status: body.status,
      expectedVersion: body.version,
      correlationId,
    });

    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
