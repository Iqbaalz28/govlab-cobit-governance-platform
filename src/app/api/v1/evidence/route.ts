import crypto from "node:crypto";
import type { SensitivityLevel } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  AppError,
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { extractClientIp, okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  listEvidenceRecords,
  uploadEvidence,
} from "@/server/application/storage/evidence-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? "1") || 1;
    const pageSize = Number(url.searchParams.get("pageSize") ?? "20") || 20;

    const result = await listEvidenceRecords(prisma, ctx, { page, pageSize });
    return okResponse(result.items, {
      pagination: result.pagination,
      correlationId,
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function POST(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const formData = await request.formData();
    const fileEntry = formData.get("file");
    if (!(fileEntry instanceof File)) {
      throw new AppError({
        statusCode: 422,
        code: "FILE_REQUIRED",
        message: "File bukti wajib dilampirkan.",
      });
    }

    const title = String(formData.get("title") ?? "").trim();
    if (title.length < 3 || title.length > 200) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TITLE",
        message: "Judul bukti harus terdiri dari 3 hingga 200 karakter.",
      });
    }

    const evidenceType =
      String(formData.get("evidenceType") ?? "GENERAL_DOCUMENT").trim() ||
      "GENERAL_DOCUMENT";
    const entityType =
      String(formData.get("entityType") ?? "foundation_record").trim() ||
      "foundation_record";
    const rawEntityId = String(formData.get("entityId") ?? "").trim();
    const entityId =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        rawEntityId,
      )
        ? rawEntityId
        : crypto.randomUUID();

    const rawSensitivity = String(
      formData.get("sensitivityLevel") ?? "RESTRICTED",
    ).toUpperCase();
    const sensitivityLevel: SensitivityLevel =
      rawSensitivity === "PUBLIC_INTERNAL" ||
      rawSensitivity === "RESTRICTED" ||
      rawSensitivity === "CONFIDENTIAL"
        ? rawSensitivity
        : "RESTRICTED";

    let orgUnitId = String(formData.get("orgUnitId") ?? "").trim();
    if (!orgUnitId) {
      if (ctx.defaultUnitId) {
        orgUnitId = ctx.defaultUnitId;
      } else {
        const firstUnit = await prisma.organizationalUnit.findFirst({
          where: { organizationId: ctx.organizationId, deletedAt: null },
          select: { id: true },
        });
        if (!firstUnit) {
          throw new AppError({
            statusCode: 422,
            code: "ORG_UNIT_REQUIRED",
            message: "Unit organisasi belum tersedia.",
          });
        }
        orgUnitId = firstUnit.id;
      }
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const uploaded = await uploadEvidence(prisma, ctx, {
      title,
      evidenceType,
      entityType,
      entityId,
      orgUnitId,
      sensitivityLevel,
      fileName: fileEntry.name,
      mimeType: fileEntry.type || "application/octet-stream",
      buffer,
      ipAddress: extractClientIp(request),
      correlationId,
    });

    return okResponse(
      {
        id: uploaded.record.id,
        evidenceCode: uploaded.record.evidenceCode,
        title: uploaded.record.title,
        sensitivityLevel: uploaded.record.sensitivityLevel,
        originalFileName: uploaded.version.originalFileName,
        mimeType: uploaded.version.mimeType,
        sizeBytes: uploaded.version.sizeBytes,
        sha256Checksum: uploaded.version.sha256Checksum,
      },
      { status: 201, correlationId },
    );
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
