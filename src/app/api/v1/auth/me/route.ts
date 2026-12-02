import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";

export const dynamic = "force-dynamic";

export async function GET() {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    return okResponse(
      {
        userId: ctx.userId,
        fullName: ctx.fullName,
        email: ctx.email,
        organizationId: ctx.organizationId,
        defaultUnitId: ctx.defaultUnitId,
        roles: ctx.roles,
        roleCodes: ctx.roleCodes,
        permissions: Array.from(ctx.permissions).sort(),
      },
      { correlationId },
    );
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
