import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import {
  createFrameworkVersion,
  listFrameworkVersions,
} from "@/server/application/framework/framework-service";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const createVersionSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    versionLabel: z.string().trim().min(2).max(40),
    publisher: z.string().trim().min(2).max(100),
    releaseDate: z.string().date().nullable().optional(),
    officialUrl: z.string().trim().url().max(500),
    isPrimary: z.boolean().optional(),
    isHistoricalComparator: z.boolean().optional(),
  })
  .strict();

export async function GET() {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const versions = await listFrameworkVersions(prisma, ctx);
    return okResponse(versions, { correlationId });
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
    const body = await parseJsonBody(request, createVersionSchema);
    const created = await createFrameworkVersion(prisma, ctx, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
