import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  createService,
  listServices,
} from "@/server/application/m2/service-catalog-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const createServiceSchema = z
  .object({
    orgUnitId: z.string().uuid(),
    code: z.string().trim().min(2).max(32),
    name: z.string().trim().min(2).max(150),
    category: z.string().trim().min(2).max(60),
    description: z.string().trim().min(5).max(3000),
    ownerId: z.string().uuid(),
    defaultCalendarId: z.string().uuid(),
    availabilityTarget: z.string().trim().max(60).nullable().optional(),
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
    const category = url.searchParams.get("category") ?? undefined;
    const unitId = url.searchParams.get("unitId") ?? undefined;
    const statusParam = url.searchParams.get("status");
    const status =
      statusParam === "DRAFT" ||
      statusParam === "ACTIVE" ||
      statusParam === "INACTIVE" ||
      statusParam === "RETIRED"
        ? statusParam
        : undefined;

    const result = await listServices(prisma, ctx, {
      search,
      category,
      unitId,
      status,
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

export async function POST(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createServiceSchema);

    const created = await createService(prisma, ctx, {
      ...body,
      correlationId,
    });

    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
