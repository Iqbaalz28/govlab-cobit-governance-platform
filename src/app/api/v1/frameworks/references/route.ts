import * as z from "zod";
import type { VerificationStatus } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import {
  createFrameworkReference,
  listFrameworkReferences,
  MAX_ORIGINAL_SUMMARY_LENGTH,
} from "@/server/application/framework/framework-service";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const VERIFICATION_STATUSES = [
  "VERIFIED",
  "PARTIALLY_VERIFIED",
  "PROPOSED_MAPPING",
  "UNVERIFIED",
  "NOT_APPLICABLE",
] as const;

const createReferenceSchema = z
  .object({
    frameworkVersionId: z.string().uuid(),
    referenceCode: z.string().trim().min(2).max(40),
    title: z.string().trim().min(3).max(200),
    summaryOriginal: z.string().trim().min(10).max(MAX_ORIGINAL_SUMMARY_LENGTH),
    officialSourceUrl: z.string().trim().url().max(500),
    pageOrSection: z.string().trim().max(150).nullable().optional(),
    accessClassification: z.string().trim().max(40).optional(),
    verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
    sourceNotes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const frameworkVersionId =
      url.searchParams.get("frameworkVersionId") ?? undefined;
    const rawStatus = url.searchParams.get("verificationStatus");
    const verificationStatus = VERIFICATION_STATUSES.includes(
      rawStatus as (typeof VERIFICATION_STATUSES)[number],
    )
      ? (rawStatus as VerificationStatus)
      : undefined;
    const page = Number(url.searchParams.get("page") ?? "1") || 1;
    const pageSize = Number(url.searchParams.get("pageSize") ?? "20") || 20;

    const result = await listFrameworkReferences(prisma, ctx, {
      frameworkVersionId,
      verificationStatus,
      page,
      pageSize,
    });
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
    const body = await parseJsonBody(request, createReferenceSchema);

    const created = await createFrameworkReference(prisma, ctx, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
