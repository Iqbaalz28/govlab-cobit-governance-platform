import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { updateOrgUnitSchema } from "@/server/application/m1/m1-schemas";
import { updateOrgUnit } from "@/server/application/m1/organization-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateOrgUnitSchema);
    const updated = await updateOrgUnit(prisma, ctx, id, body, correlationId);
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
