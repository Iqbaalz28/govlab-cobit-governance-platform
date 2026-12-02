import { NextRequest } from "next/server";
import type { PolicyVersionStatus } from "@prisma/client";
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
  VERSION_STATUSES,
} from "@/server/application/m6/policy-schemas";
import {
  createDocumentWithInitialVersion,
  listDocuments,
} from "@/server/application/m6/policy-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const { page, pageSize } = getPaginationQuery(request);
    const sp = request.nextUrl.searchParams;

    const rawPolicyId = sp.get("policyId");
    const policyId = rawPolicyId
      ? parseUuidParam(rawPolicyId, "policyId")
      : undefined;

    const rawVersionStatus = sp.get("versionStatus")?.trim().toUpperCase();
    let versionStatus: PolicyVersionStatus | undefined;
    if (rawVersionStatus) {
      if (!VERSION_STATUSES.has(rawVersionStatus as PolicyVersionStatus)) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_VERSION_STATUS",
          message: "Status versi dokumen tidak valid.",
        });
      }
      versionStatus = rawVersionStatus as PolicyVersionStatus;
    }

    const result = await listDocuments(prisma, ctx, {
      page,
      pageSize,
      search: sp.get("search") ?? undefined,
      policyId,
      docType: parseDocumentTypeParam(sp.get("docType")),
      sensitivityLevel: parseSensitivityParam(sp.get("sensitivityLevel")),
      versionStatus,
      reviewDueOnly: sp.get("reviewDueOnly") === "true",
      orgUnitId: sp.get("orgUnitId") ?? undefined,
    });

    return okResponse(result.items, {
      pagination: result.pagination,
      correlationId,
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function POST(request: NextRequest) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const formData = await request.formData();
    const file = await parseMultipartFileField(formData);
    const policyId = parseUuidParam(
      readOptionalFormString(formData, "policyId") ?? "",
      "policyId",
    );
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

    const created = await createDocumentWithInitialVersion(
      prisma,
      ctx,
      {
        policyId,
        title,
        docType:
          parseDocumentTypeParam(readOptionalFormString(formData, "docType")) ??
          "SOP",
        description: readOptionalFormString(formData, "description"),
        sensitivityLevel: parseSensitivityParam(
          readOptionalFormString(formData, "sensitivityLevel"),
        ),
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
