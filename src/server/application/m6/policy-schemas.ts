import type {
  DocumentType,
  PolicyStatus,
  PolicyVersionStatus,
  SensitivityLevel,
} from "@prisma/client";
import * as z from "zod";
import { AppError } from "@/lib/errors/app-error";

export const createPolicyBodySchema = z
  .object({
    orgUnitId: z.string().uuid().optional(),
    title: z.string().trim().min(3).max(200),
    category: z.string().trim().min(2).max(60),
    description: z.string().trim().max(4000).nullable().optional(),
    ownerId: z.string().uuid().optional(),
    relatedRiskId: z.string().uuid().nullable().optional(),
    relatedChangeId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const updatePolicyMetadataBodySchema = z
  .object({
    version: z.number().int().min(1),
    title: z.string().trim().min(3).max(200).optional(),
    category: z.string().trim().min(2).max(60).optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    ownerId: z.string().uuid().optional(),
    relatedRiskId: z.string().uuid().nullable().optional(),
    relatedChangeId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const archiveReasonBodySchema = z
  .object({
    reason: z.string().trim().min(5).max(500),
  })
  .strict();

export const updateDocumentMetadataBodySchema = z
  .object({
    version: z.number().int().min(1),
    title: z.string().trim().min(3).max(200).optional(),
    docType: z
      .enum([
        "POLICY",
        "SOP",
        "GUIDELINE",
        "WORK_INSTRUCTION",
        "MANUAL",
        "SUPPORTING",
      ])
      .optional(),
    description: z.string().trim().max(4000).nullable().optional(),
    sensitivityLevel: z
      .enum(["PUBLIC_INTERNAL", "RESTRICTED", "CONFIDENTIAL"])
      .optional(),
    ownerId: z.string().uuid().optional(),
    draftVersionId: z.string().uuid().optional(),
    changeSummary: z.string().trim().min(5).max(1000).optional(),
    effectiveAt: z.string().trim().nullable().optional(),
    reviewDueAt: z.string().trim().nullable().optional(),
    expiresAt: z.string().trim().nullable().optional(),
  })
  .strict();

export const submitVersionBodySchema = z
  .object({
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const reviewVersionBodySchema = z
  .object({
    outcome: z.enum(["REVIEW_PASSED", "REVISION_REQUIRED"]),
    comment: z.string().trim().min(5).max(2000),
  })
  .strict();

export const approveVersionBodySchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED"]),
    comment: z.string().trim().min(10).max(2000),
  })
  .strict();

export const publishVersionBodySchema = z
  .object({
    effectiveAt: z.string().trim().nullable().optional(),
    reviewDueAt: z.string().trim().nullable().optional(),
    expiresAt: z.string().trim().nullable().optional(),
  })
  .strict();

const DOCUMENT_TYPES = new Set<DocumentType>([
  "POLICY",
  "SOP",
  "GUIDELINE",
  "WORK_INSTRUCTION",
  "MANUAL",
  "SUPPORTING",
]);

const SENSITIVITIES = new Set<SensitivityLevel>([
  "PUBLIC_INTERNAL",
  "RESTRICTED",
  "CONFIDENTIAL",
]);

export const POLICY_STATUSES = new Set<PolicyStatus>(["ACTIVE", "RETIRED"]);
export const VERSION_STATUSES = new Set<PolicyVersionStatus>([
  "DRAFT",
  "IN_REVIEW",
  "REVISION_REQUIRED",
  "APPROVED",
  "REJECTED",
  "PUBLISHED",
  "SUPERSEDED",
  "RETIRED",
]);

export function parseDocumentTypeParam(
  raw: string | null | undefined,
): DocumentType | undefined {
  if (!raw) return undefined;
  const upper = raw.trim().toUpperCase() as DocumentType;
  if (!DOCUMENT_TYPES.has(upper)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DOCUMENT_TYPE",
      message: "Tipe dokumen tidak valid.",
    });
  }
  return upper;
}

export function parseSensitivityParam(
  raw: string | null | undefined,
): SensitivityLevel | undefined {
  if (!raw) return undefined;
  const upper = raw.trim().toUpperCase() as SensitivityLevel;
  if (!SENSITIVITIES.has(upper)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SENSITIVITY_LEVEL",
      message: "Tingkat sensitivitas dokumen tidak valid.",
    });
  }
  return upper;
}

export async function parseMultipartFileField(formData: FormData): Promise<{
  readonly fileName: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}> {
  const fileEntry = formData.get("file");
  if (!(fileEntry instanceof File)) {
    throw new AppError({
      statusCode: 422,
      code: "FILE_REQUIRED",
      message: "Berkas versi dokumen wajib diunggah.",
      details: [{ field: "file", issue: "File wajib dilampirkan" }],
    });
  }
  const arrayBuffer = await fileEntry.arrayBuffer();
  return {
    fileName: fileEntry.name || "document.pdf",
    mimeType: fileEntry.type || "application/octet-stream",
    buffer: Buffer.from(arrayBuffer),
  };
}

export function readOptionalFormString(
  formData: FormData,
  key: string,
): string | undefined {
  const val = formData.get(key);
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
