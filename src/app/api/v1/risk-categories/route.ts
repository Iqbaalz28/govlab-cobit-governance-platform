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
  createRiskCategory,
  listRiskCategories,
} from "@/server/application/m4/risk-service";

const createCategorySchema = z
  .object({
    code: z.string().trim().min(2).max(32),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const includeInactive =
      request.nextUrl.searchParams.get("includeInactive") === "true";
    const items = await listRiskCategories(prisma, ctx, { includeInactive });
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
    const body = await parseJsonBody(request, createCategorySchema);
    const created = await createRiskCategory(prisma, ctx, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
