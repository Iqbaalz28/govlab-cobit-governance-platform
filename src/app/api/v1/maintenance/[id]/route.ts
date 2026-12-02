import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  getMaintenanceDetail,
  updateMaintenanceStatus,
} from "@/server/application/m2/maintenance-service";
import { ALLOWED_ASSET_CONDITIONS } from "@/server/domain/m2/asset-rules";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const updateMaintenanceStatusSchema = z
  .object({
    toStatus: z.enum(["SCHEDULED", "IN_PROGRESS", "COMPLETED", "CANCELLED"]),
    resultNotes: z.string().trim().max(2000).nullable().optional(),
    resultStatus: z.string().trim().max(30).nullable().optional(),
    nextDueDate: z.string().date().nullable().optional(),
    evidenceId: z.string().uuid().nullable().optional(),
    assetConditionAfter: z.enum(ALLOWED_ASSET_CONDITIONS).nullable().optional(),
    restoreAssetToActive: z.boolean().optional(),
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
    const record = await getMaintenanceDetail(prisma, ctx, id);
    return okResponse(record, { correlationId });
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
    const body = await parseJsonBody(request, updateMaintenanceStatusSchema);

    const updated = await updateMaintenanceStatus(prisma, ctx, {
      maintenanceId: id,
      ...body,
      correlationId,
    });

    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
