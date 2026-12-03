import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import {
  hasCrossUnitAccess,
  requireAuthenticatedContext,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import { createOrgUnitSchema } from "@/server/application/m1/m1-schemas";
import { createOrgUnit } from "@/server/application/m1/organization-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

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

export async function POST(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createOrgUnitSchema);
    const created = await createOrgUnit(prisma, ctx, body, correlationId);
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
