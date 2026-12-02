import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  createAssetCategory,
  listAssetCategories,
} from "@/server/application/m2/asset-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const createCategorySchema = z
  .object({
    code: z.string().trim().min(2).max(32),
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(1000).nullable().optional(),
  })
  .strict();

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const includeInactive = url.searchParams.get("includeInactive") === "true";
    const search = url.searchParams.get("search") ?? undefined;
    const page = Number(url.searchParams.get("page") ?? "1");
    const pageSize = Number(url.searchParams.get("pageSize") ?? "50");

    const result = await listAssetCategories(prisma, ctx, {
      search,
      includeInactive,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 50,
    });

    return okResponse(result.items, {
      pagination: result.pagination,
      correlationId,
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createCategorySchema);

    const created = await createAssetCategory(prisma, ctx, {
      ...body,
      correlationId,
    });

    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
