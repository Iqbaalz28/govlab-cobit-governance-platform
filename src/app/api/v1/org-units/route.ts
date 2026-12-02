import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import {
  hasCrossUnitAccess,
  requireAuthenticatedContext,
  requirePermission,
} from "@/server/application/identity/authz-guard";

export async function GET() {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    requirePermission(ctx, "f0.org.read");

    const allowedUnits = Array.from(
      new Set([
        ...ctx.roles
          .map((r) => r.unitId)
          .filter((id): id is string => Boolean(id)),
        ...(ctx.defaultUnitId ? [ctx.defaultUnitId] : []),
      ]),
    );

    const units = await prisma.organizationalUnit.findMany({
      where: {
        organizationId: ctx.organizationId,
        deletedAt: null,
        ...(!hasCrossUnitAccess(ctx) && allowedUnits.length > 0
          ? { id: { in: allowedUnits } }
          : {}),
      },
      orderBy: { code: "asc" },
      select: { id: true, code: true, name: true, location: true, status: true },
    });

    return okResponse(units, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
