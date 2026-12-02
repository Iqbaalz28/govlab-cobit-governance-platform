import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getDocumentReviewMonitor } from "@/server/application/m6/policy-service";

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const orgUnitId =
      request.nextUrl.searchParams.get("orgUnitId") ?? undefined;
    const summary = await getDocumentReviewMonitor(prisma, ctx, orgUnitId);
    return okResponse(summary, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
