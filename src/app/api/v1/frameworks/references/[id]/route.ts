import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { updateFrameworkReferenceVerification } from "@/server/application/framework/framework-service";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const updateVerificationSchema = z
  .object({
    verificationStatus: z.enum([
      "VERIFIED",
      "PARTIALLY_VERIFIED",
      "PROPOSED_MAPPING",
      "UNVERIFIED",
      "NOT_APPLICABLE",
    ]),
    pageOrSection: z.string().trim().max(150).nullable().optional(),
    sourceNotes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateVerificationSchema);

    const updated = await updateFrameworkReferenceVerification(prisma, ctx, {
      referenceId: id,
      verificationStatus: body.verificationStatus,
      pageOrSection: body.pageOrSection,
      sourceNotes: body.sourceNotes,
      correlationId,
    });

    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
