import { NextRequest } from "next/server";
import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import {
  recordChangeImplementationResult,
  startChangeImplementation,
} from "@/server/application/m5/change-service";

const implementSchema = z.discriminatedUnion("phase", [
  z
    .object({
      phase: z.literal("START"),
      preChangeTestNotes: z.string().trim().max(3000).nullable().optional(),
      version: z.number().int().positive(),
    })
    .strict(),
  z
    .object({
      phase: z.literal("RESULT"),
      outcome: z.enum(["IMPLEMENTED", "FAILED", "ROLLED_BACK"]),
      testResultNotes: z.string().trim().min(10).max(4000),
      rollbackNotes: z.string().trim().max(4000).nullable().optional(),
      configurationSummary: z.string().trim().max(1000).nullable().optional(),
      testEvidenceId: z.string().uuid().nullable().optional(),
      rollbackEvidenceId: z.string().uuid().nullable().optional(),
      version: z.number().int().positive(),
    })
    .strict(),
]);

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const changeId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, implementSchema);

    if (body.phase === "START") {
      const started = await startChangeImplementation(prisma, ctx, changeId, {
        preChangeTestNotes: body.preChangeTestNotes,
        version: body.version,
        correlationId,
      });
      return okResponse(started, { correlationId });
    }

    const recorded = await recordChangeImplementationResult(
      prisma,
      ctx,
      changeId,
      {
        outcome: body.outcome,
        testResultNotes: body.testResultNotes,
        rollbackNotes: body.rollbackNotes,
        configurationSummary: body.configurationSummary,
        testEvidenceId: body.testEvidenceId,
        rollbackEvidenceId: body.rollbackEvidenceId,
        version: body.version,
        correlationId,
      },
    );
    return okResponse(recorded, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
