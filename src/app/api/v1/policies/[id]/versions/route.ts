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
  parseDocumentTypeParam,
  parseMultipartFileField,
  parseSensitivityParam,
  readOptionalFormString,
} from "@/server/application/m6/policy-schemas";
import {
  createDocumentWithInitialVersion,
  getPolicyById,
  uploadNewDocumentVersion,
} from "@/server/application/m6/policy-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

/**
 * design/14_API_SPECIFICATION.md §2.7 endpoint alias:
 * GET /api/v1/policies/:id/versions -> all visible document versions under the policy
 * POST /api/v1/policies/:id/versions -> create new version on documentId OR create initial v1.0 document under policy
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const policyId = parseUuidParam(id, "id");
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const detail = await getPolicyById(prisma, ctx, policyId);
    const versions = detail.documents.flatMap((doc) =>
      doc.versions.map((ver) => ({
        ...ver,
        documentId: doc.id,
        docCode: doc.docCode,
        documentTitle: doc.title,
        docType: doc.docType,
        sensitivityLevel: doc.sensitivityLevel,
      })),
    );
    return okResponse(versions, { correlationId });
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
    const documentIdRaw = readOptionalFormString(formData, "documentId");

    if (documentIdRaw) {
      const documentId = parseUuidParam(documentIdRaw, "documentId");
      const versionNumber = readOptionalFormString(formData, "versionNumber");
      if (!versionNumber) {
        throw new AppError({
          statusCode: 422,
          code: "VERSION_NUMBER_REQUIRED",
          message: "Nomor versi baru wajib diisi.",
        });
      }
      const changeSummary =
        readOptionalFormString(formData, "changeSummary") ?? "";
      if (changeSummary.length < 5) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_CHANGE_SUMMARY",
          message: "Ringkasan perubahan minimal 5 karakter.",
        });
      }

      const uploaded = await uploadNewDocumentVersion(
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
      return okResponse(uploaded, { status: 201, correlationId });
    }

    const title = readOptionalFormString(formData, "title") ?? "";
    if (title.length < 3 || title.length > 200) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TITLE",
        message: "Judul dokumen harus terdiri dari 3 hingga 200 karakter.",
      });
    }

    const created = await createDocumentWithInitialVersion(
      prisma,
      ctx,
      {
        policyId,
        title,
        docType:
          parseDocumentTypeParam(readOptionalFormString(formData, "docType")) ??
          "POLICY",
        description: readOptionalFormString(formData, "description"),
        sensitivityLevel: parseSensitivityParam(
          readOptionalFormString(formData, "sensitivityLevel"),
        ),
        ownerId: readOptionalFormString(formData, "ownerId"),
        versionNumber: readOptionalFormString(formData, "versionNumber") ?? "1.0",
        changeSummary:
          readOptionalFormString(formData, "changeSummary") ??
          "Rilis awal dokumen kebijakan versi 1.0",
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
