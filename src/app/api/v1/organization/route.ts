import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { updateOrganizationSchema } from "@/server/application/m1/m1-schemas";
import {
  getOrganizationProfile,
  updateOrganizationProfile,
} from "@/server/application/m1/organization-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET() {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const data = await getOrganizationProfile(prisma, ctx);
    return okResponse(data, {
      correlationId,
      dataClassification: data.organization.caseStudyMode,
      containsSimulatedData: data.containsSimulatedData,
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function PATCH(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateOrganizationSchema);
    const updated = await updateOrganizationProfile(prisma, ctx, body, correlationId);
    return okResponse(updated, {
      correlationId,
      dataClassification: updated.caseStudyMode,
      containsSimulatedData: updated.caseStudyMode === "SYNTHETIC_DEMO",
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
