import type {
  DataClassification,
  FindingClassification,
  FindingStatus,
  PriorityLevel,
} from "@prisma/client";
import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { createAuditFindingSchema } from "@/server/application/m9/audit-schemas";
import {
  createAuditFinding,
  listAuditFindings,
} from "@/server/application/m9/audit-finding-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const sp = new URL(request.url).searchParams;
    const result = await listAuditFindings(prisma, ctx, {
      auditSessionId: sp.get("auditSessionId") ?? undefined,
      orgUnitId: sp.get("orgUnitId") ?? undefined,
      status: (sp.get("status") as FindingStatus | null) ?? undefined,
      classification: (sp.get("classification") as FindingClassification | null) ?? undefined,
      severity: (sp.get("severity") as PriorityLevel | null) ?? undefined,
      ownerId: sp.get("ownerId") ?? undefined,
      overdueOnly: sp.get("overdueOnly") === "true",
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
    const body = await parseJsonBody(request, createAuditFindingSchema);
    const created = await createAuditFinding(prisma, ctx, body, correlationId);
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
