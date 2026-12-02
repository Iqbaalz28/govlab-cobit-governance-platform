import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  createMaintenanceRecord,
  listMaintenanceRecords,
} from "@/server/application/m2/maintenance-service";
import { ALLOWED_MAINTENANCE_TYPES } from "@/server/domain/m2/asset-rules";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const createAssetMaintenanceSchema = z
  .object({
    technicianId: z.string().uuid().optional(),
    maintenanceType: z.enum(ALLOWED_MAINTENANCE_TYPES),
    scheduledFor: z.string().datetime().nullable().optional(),
    summary: z.string().trim().min(5).max(2000),
    nextDueDate: z.string().date().nullable().optional(),
    evidenceId: z.string().uuid().nullable().optional(),
    startImmediately: z.boolean().optional(),
  })
  .strict();

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? "1");
    const pageSize = Number(url.searchParams.get("pageSize") ?? "20");

    const result = await listMaintenanceRecords(prisma, ctx, {
      assetId: id,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
    });

    return okResponse(result.items, {
      pagination: result.pagination,
      correlationId,
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createAssetMaintenanceSchema);

    const created = await createMaintenanceRecord(prisma, ctx, {
      assetId: id,
      ...body,
      correlationId,
    });

    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
