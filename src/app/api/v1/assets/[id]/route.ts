import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getAssetDetail, updateAsset } from "@/server/application/m2/asset-service";
import { ALLOWED_ASSET_CONDITIONS } from "@/server/domain/m2/asset-rules";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

// Note: `status` is intentionally NOT accepted here (mass-assignment guard);
// lifecycle transitions MUST go through POST /api/v1/assets/:id/status.
const updateAssetSchema = z
  .object({
    name: z.string().trim().min(2).max(150).optional(),
    categoryId: z.string().uuid().optional(),
    serialNo: z.string().trim().max(100).nullable().optional(),
    manufacturer: z.string().trim().max(100).nullable().optional(),
    model: z.string().trim().max(120).nullable().optional(),
    locationDetail: z.string().trim().max(150).nullable().optional(),
    ownerId: z.string().uuid().optional(),
    acquisitionDate: z.string().date().nullable().optional(),
    warrantyEndDate: z.string().date().nullable().optional(),
    condition: z.enum(ALLOWED_ASSET_CONDITIONS).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const asset = await getAssetDetail(prisma, ctx, id);
    return okResponse(asset, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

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
    const body = await parseJsonBody(request, updateAssetSchema);

    const updated = await updateAsset(prisma, ctx, {
      assetId: id,
      ...body,
      correlationId,
    });

    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
