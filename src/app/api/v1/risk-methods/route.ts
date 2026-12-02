import { NextRequest } from "next/server";
import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import {
  createRiskRatingMethod,
  listRiskRatingMethods,
} from "@/server/application/m4/risk-service";

const scaleEntrySchema = z
  .object({
    score: z.number().int().positive(),
    label: z.string().trim().min(2).max(80),
    description: z.string().trim().max(300).optional(),
  })
  .strict();

const thresholdSchema = z
  .object({
    level: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
    minScore: z.number().int().positive(),
    maxScore: z.number().int().positive(),
  })
  .strict();

const createMethodSchema = z
  .object({
    name: z.string().trim().min(3).max(120),
    version: z.string().trim().min(1).max(20),
    description: z.string().trim().max(1000).nullable().optional(),
    likelihoodScaleJson: z.array(scaleEntrySchema).min(2).max(10),
    impactScaleJson: z.array(scaleEntrySchema).min(2).max(10),
    matrixFormula: z
      .object({
        operation: z.literal("MULTIPLY"),
        minLikelihood: z.number().int().positive(),
        maxLikelihood: z.number().int().positive(),
        minImpact: z.number().int().positive(),
        maxImpact: z.number().int().positive(),
        thresholds: z.array(thresholdSchema).min(1).max(10),
      })
      .strict(),
    isActive: z.boolean().optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const includeInactive =
      request.nextUrl.searchParams.get("includeInactive") === "true";
    const items = await listRiskRatingMethods(prisma, ctx, { includeInactive });
    return okResponse(items, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}

export async function POST(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createMethodSchema);
    const created = await createRiskRatingMethod(prisma, ctx, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
