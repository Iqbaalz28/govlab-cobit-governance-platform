import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { createAsset, listAssets } from "@/server/application/m2/asset-service";
import { ALLOWED_ASSET_CONDITIONS } from "@/server/domain/m2/asset-rules";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const createAssetSchema = z
  .object({
    orgUnitId: z.string().uuid(),
    categoryId: z.string().uuid(),
    assetTag: z.string().trim().min(2).max(64),
    serialNo: z.string().trim().max(100).nullable().optional(),
    name: z.string().trim().min(2).max(150),
    manufacturer: z.string().trim().max(100).nullable().optional(),
    model: z.string().trim().max(120).nullable().optional(),
    locationDetail: z.string().trim().max(150).nullable().optional(),
    ownerId: z.string().uuid(),
    acquisitionDate: z.string().date().nullable().optional(),
    warrantyEndDate: z.string().date().nullable().optional(),
    condition: z.enum(ALLOWED_ASSET_CONDITIONS).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    initialStatus: z.enum(["DRAFT", "ACTIVE"]).optional(),
    dataClassification: z.enum(["REAL", "TEST", "SYNTHETIC_DEMO"]).optional(),
  })
  .strict();

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? "1");
    const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
    const search = url.searchParams.get("search") ?? undefined;
    const categoryId = url.searchParams.get("categoryId") ?? undefined;
    const unitId = url.searchParams.get("unitId") ?? undefined;

    const statusParam = url.searchParams.get("status");
    const status =
      statusParam === "DRAFT" ||
      statusParam === "ACTIVE" ||
      statusParam === "IN_REPAIR" ||
      statusParam === "RETIRED"
        ? statusParam
        : undefined;

    const classParam = url.searchParams.get("classification");
    const classification =
      classParam === "REAL" ||
      classParam === "TEST" ||
      classParam === "SYNTHETIC_DEMO"
        ? classParam
        : undefined;

    const sortByParam = url.searchParams.get("sortBy");
    const sortBy =
      sortByParam === "assetTag" ||
      sortByParam === "name" ||
      sortByParam === "status" ||
      sortByParam === "createdAt"
        ? sortByParam
        : "createdAt";
    const sortDir = url.searchParams.get("sortDir") === "asc" ? "asc" : "desc";

    const result = await listAssets(prisma, ctx, {
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
      search,
      status,
      categoryId,
      unitId,
      classification,
      sortBy,
      sortDir,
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
    const body = await parseJsonBody(request, createAssetSchema);

    const created = await createAsset(prisma, ctx, {
      ...body,
      correlationId,
    });

    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
