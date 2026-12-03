import type { AuditSessionStatus, AuditType, DataClassification } from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { createAuditSessionSchema } from "@/server/application/m9/audit-schemas";
import {
  createAuditSession,
  listAuditSessions,
} from "@/server/application/m9/audit-session-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sp = new URL(request.url).searchParams;
    const result = await listAuditSessions(prisma, ctx, {
      status: (sp.get("status") as AuditSessionStatus | null) ?? undefined,
      auditType: (sp.get("auditType") as AuditType | null) ?? undefined,
      orgUnitId: sp.get("orgUnitId") ?? undefined,
      dataClassification: (sp.get("dataClassification") as DataClassification | null) ?? undefined,
      search: sp.get("search") ?? undefined,
      page: sp.get("page") ? Number(sp.get("page")) : undefined,
      pageSize: sp.get("pageSize") ? Number(sp.get("pageSize")) : undefined,
    });
    return okResponse(result.items, { pagination: result.pagination, correlationId });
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
    const body = await parseJsonBody(request, createAuditSessionSchema);
    const created = await createAuditSession(prisma, ctx, body, correlationId);
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
