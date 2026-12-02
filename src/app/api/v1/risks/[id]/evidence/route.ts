import { NextRequest } from "next/server";
import type { SensitivityLevel } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  AppError,
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { extractClientIp, okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { uploadRiskEvidence } from "@/server/application/m4/risk-service";

const VALID_SENSITIVITIES: ReadonlySet<string> = new Set([
  "PUBLIC_INTERNAL",
  "RESTRICTED",
  "CONFIDENTIAL",
]);

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const riskId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const formData = await request.formData();
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new AppError({
        statusCode: 422,
        code: "FILE_REQUIRED",
        message: "File bukti (field 'file') wajib disertakan.",
      });
    }

    const titleRaw = formData.get("title");
    const title =
      typeof titleRaw === "string" && titleRaw.trim().length >= 3
        ? titleRaw.trim()
        : file.name;

    const treatmentIdRaw = formData.get("treatmentId");
    const treatmentId =
      typeof treatmentIdRaw === "string" && treatmentIdRaw.trim().length > 0
        ? parseUuidParam(treatmentIdRaw.trim(), "treatmentId")
        : null;

    const sensitivityRaw = formData.get("sensitivityLevel");
    const sensitivityLevel: SensitivityLevel =
      typeof sensitivityRaw === "string" && VALID_SENSITIVITIES.has(sensitivityRaw)
        ? (sensitivityRaw as SensitivityLevel)
        : "RESTRICTED";

    const arrayBuffer = await file.arrayBuffer();
    const uploaded = await uploadRiskEvidence(prisma, ctx, riskId, {
      title,
      sensitivityLevel,
      treatmentId,
      fileName: file.name,
      mimeType: file.type || "application/octet-stream",
      buffer: Buffer.from(arrayBuffer),
      ipAddress: extractClientIp(request),
      correlationId,
    });

    return okResponse(uploaded, { status: 201, correlationId });
  } catch (error) {
    return toErrorNextResponse(error, correlationId);
  }
}
