import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  AppError,
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { extractClientIp, okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { parseUuidParam } from "@/server/application/m4/risk-route-helpers";
import {
  parseMultipartFileField,
  readOptionalFormString,
} from "@/server/application/m6/policy-schemas";
import { uploadNewDocumentVersion } from "@/server/application/m6/policy-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const documentId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const formData = await request.formData();
    const file = await parseMultipartFileField(formData);
    const versionNumber = readOptionalFormString(formData, "versionNumber");
    if (!versionNumber) {
      throw new AppError({
        statusCode: 422,
        code: "VERSION_NUMBER_REQUIRED",
        message: "Nomor versi baru wajib diisi (contoh: 1.1 atau 2.0).",
      });
    }

    const changeSummary =
      readOptionalFormString(formData, "changeSummary") ?? "";
    if (changeSummary.length < 5) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_CHANGE_SUMMARY",
        message: "Ringkasan perubahan versi minimal 5 karakter.",
      });
    }

    const created = await uploadNewDocumentVersion(
      prisma,
      ctx,
      documentId,
      {
        versionNumber,
        changeSummary,
        effectiveAt: readOptionalFormString(formData, "effectiveAt"),
        reviewDueAt: readOptionalFormString(formData, "reviewDueAt"),
        expiresAt: readOptionalFormString(formData, "expiresAt"),
        fileName: file.fileName,
        mimeType: file.mimeType,
        buffer: file.buffer,
        ipAddress: extractClientIp(request),
      },
      correlationId,
    );

    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
