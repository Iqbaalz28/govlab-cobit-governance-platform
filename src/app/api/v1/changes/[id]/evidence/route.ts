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
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import { uploadChangeEvidence } from "@/server/application/m5/change-service";

const VALID_SENSITIVITIES: ReadonlySet<string> = new Set([
  "PUBLIC_INTERNAL",
  "RESTRICTED",
  "CONFIDENTIAL",
]);

const VALID_PURPOSES: ReadonlySet<string> = new Set([
  "TEST_RESULT",
  "ROLLBACK",
  "PROPOSAL",
]);

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const changeId = parseUuidParam(id, "id");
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

    const purposeRaw = formData.get("evidencePurpose");
    const evidencePurpose =
      typeof purposeRaw === "string" && VALID_PURPOSES.has(purposeRaw)
        ? (purposeRaw as "TEST_RESULT" | "ROLLBACK" | "PROPOSAL")
        : "TEST_RESULT";

    const sensitivityRaw = formData.get("sensitivityLevel");
    const sensitivityLevel: SensitivityLevel =
      typeof sensitivityRaw === "string" && VALID_SENSITIVITIES.has(sensitivityRaw)
        ? (sensitivityRaw as SensitivityLevel)
        : "RESTRICTED";

    const arrayBuffer = await file.arrayBuffer();
    const uploaded = await uploadChangeEvidence(prisma, ctx, changeId, {
      title,
      evidencePurpose,
      sensitivityLevel,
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
