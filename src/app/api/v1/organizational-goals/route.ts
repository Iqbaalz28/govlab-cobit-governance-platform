import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { createOrganizationalGoalBodySchema } from "@/server/application/m7/assessment-schemas";
import {
  createOrganizationalGoal,
  listOrganizationalGoals,
} from "@/server/application/m7/framework-criteria-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET() {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const data = await listOrganizationalGoals(prisma, ctx);
    return okResponse(data, { correlationId });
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
    const body = await parseJsonBody(request, createOrganizationalGoalBodySchema);
    const created = await createOrganizationalGoal(
      prisma,
      ctx,
      body,
      correlationId,
    );
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
