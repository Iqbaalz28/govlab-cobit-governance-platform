import { NextRequest } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  AppError,
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { extractClientIp, okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  getPaginationQuery,
  parseUuidParam,
} from "@/server/application/m4/risk-route-helpers";
import {
  parseDocumentTypeParam,
  parseMultipartFileField,
  parseSensitivityParam,
  readOptionalFormString,
} from "@/server/application/m6/policy-schemas";
import {
  createDocumentWithInitialVersion,
  listDocuments,
} from "@/server/application/m6/policy-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const policyId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const { page, pageSize } = getPaginationQuery(request);

    const result = await listDocuments(prisma, ctx, {
      page,
      pageSize,
      policyId,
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
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const policyId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const formData = await request.formData();
    const file = await parseMultipartFileField(formData);
    const title = readOptionalFormString(formData, "title") ?? "";
    if (title.length < 3 || title.length > 200) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TITLE",
        message: "Judul dokumen harus terdiri dari 3 hingga 200 karakter.",
      });
    }

    const changeSummary =
      readOptionalFormString(formData, "changeSummary") ??
      "Rilis awal dokumen versi 1.0";
    if (changeSummary.length < 5) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_CHANGE_SUMMARY",
        message: "Ringkasan perubahan minimal 5 karakter.",
      });
    }

    const docType =
      parseDocumentTypeParam(readOptionalFormString(formData, "docType")) ??
      "SOP";
    const sensitivityLevel = parseSensitivityParam(
      readOptionalFormString(formData, "sensitivityLevel"),
    );

    const created = await createDocumentWithInitialVersion(
      prisma,
      ctx,
      {
        policyId,
        title,
        docType,
        description: readOptionalFormString(formData, "description"),
        sensitivityLevel,
        ownerId: readOptionalFormString(formData, "ownerId"),
        versionNumber: readOptionalFormString(formData, "versionNumber") ?? "1.0",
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
