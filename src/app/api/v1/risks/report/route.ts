import { NextRequest } from "next/server";
import type { DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getRiskOperationalReport } from "@/server/application/m4/risk-service";

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sp = request.nextUrl.searchParams;
    const report = await getRiskOperationalReport(prisma, ctx, {
      orgUnitId: sp.get("orgUnitId") || undefined,
      dataClassification:
        (sp.get("dataClassification") as DataClassification | null) || undefined,
    });
    return okResponse(report, { correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
