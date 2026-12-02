import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { revokeRoleAssignment } from "@/server/application/identity/user-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string; assignmentId: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { assignmentId } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    await revokeRoleAssignment(prisma, ctx, {
      assignmentId,
      correlationId,
    });

    return okResponse({ revoked: true, assignmentId }, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
