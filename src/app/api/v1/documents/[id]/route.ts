import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { updateDocumentMetadataBodySchema } from "@/server/application/m6/policy-schemas";
import {
  getDocumentDetail,
  updateDraftDocumentMetadata,
} from "@/server/application/m6/policy-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const documentId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const detail = await getDocumentDetail(prisma, ctx, documentId);
    return okResponse(detail, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const documentId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateDocumentMetadataBodySchema);

    const updated = await updateDraftDocumentMetadata(
      prisma,
      ctx,
      documentId,
      body,
      correlationId,
    );
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
