import { NextRequest } from "next/server";
import type { VerificationStatus } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { createFrameworkPracticeBodySchema } from "@/server/application/m7/assessment-schemas";
import {
  createFrameworkPractice,
  listFrameworkPractices,
} from "@/server/application/m7/framework-criteria-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sp = request.nextUrl.searchParams;
    const data = await listFrameworkPractices(prisma, ctx, {
      frameworkObjectiveId: sp.get("frameworkObjectiveId") ?? undefined,
      verificationStatus:
        (sp.get("verificationStatus") as VerificationStatus | null) ?? undefined,
    });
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
    const body = await parseJsonBody(request, createFrameworkPracticeBodySchema);
    const created = await createFrameworkPractice(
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
