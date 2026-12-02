import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assignRoleToUser } from "@/server/application/identity/user-service";
import { CANONICAL_ROLE_CODES } from "@/server/domain/rbac/catalog";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const assignRoleSchema = z
  .object({
    roleCode: z.enum(CANONICAL_ROLE_CODES),
    unitId: z.string().uuid().nullable().optional(),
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
    const body = await parseJsonBody(request, assignRoleSchema);

    const assignment = await assignRoleToUser(prisma, ctx, {
      targetUserId: id,
      roleCode: body.roleCode,
      unitId: body.unitId,
      correlationId,
    });

    return okResponse(
      {
        assignmentId: assignment.id,
        roleCode: assignment.role.code,
        roleName: assignment.role.name,
        unitId: assignment.unitId,
        unitName: assignment.unit?.name ?? null,
        assignedAt: assignment.assignedAt.toISOString(),
      },
      { status: 201, correlationId },
    );
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
