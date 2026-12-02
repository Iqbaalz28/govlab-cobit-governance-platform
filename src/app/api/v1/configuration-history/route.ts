import { NextRequest } from "next/server";
import type { DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getPaginationQuery } from "@/server/application/m4/risk-route-helpers";
import { listConfigurationHistory } from "@/server/application/m5/change-service";

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sp = request.nextUrl.searchParams;
    const { page, pageSize } = getPaginationQuery(request);

    const result = await listConfigurationHistory(prisma, ctx, {
      assetId: sp.get("assetId") || undefined,
      changeId: sp.get("changeId") || undefined,
      orgUnitId: sp.get("orgUnitId") || undefined,
      dataClassification:
        (sp.get("dataClassification") as DataClassification | null) || undefined,
      page,
      pageSize,
    });

    return okResponse(result.items, {
      correlationId,
      pagination: result.pagination,
    });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
