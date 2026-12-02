import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { archiveReasonBodySchema } from "@/server/application/m6/policy-schemas";
import { archiveDocumentVersion } from "@/server/application/m6/policy-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const versionId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, archiveReasonBodySchema);

    const retired = await archiveDocumentVersion(
      prisma,
      ctx,
      versionId,
      body.reason,
      correlationId,
    );
    return okResponse(retired, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
