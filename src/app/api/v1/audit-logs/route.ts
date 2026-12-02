import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import {
  hasCrossUnitAccess,
  requireAuthenticatedContext,
  requirePermission,
} from "@/server/application/identity/authz-guard";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    requirePermission(ctx, "f0.audit_logs.read");

    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
    const pageSize = Math.min(
      100,
      Math.max(1, Number(url.searchParams.get("pageSize") ?? "20") || 20),
    );
    const action = url.searchParams.get("action")?.trim() || undefined;
    const entityType = url.searchParams.get("entityType")?.trim() || undefined;

    const isTechnicianOnly =
      ctx.roleCodes.includes("TECHNICIAN") &&
      !hasCrossUnitAccess(ctx) &&
      !ctx.roleCodes.includes("LAB_HEAD");

    const where = {
      ...(isTechnicianOnly
        ? { actorId: ctx.userId }
        : !hasCrossUnitAccess(ctx) && ctx.defaultUnitId
          ? { orgUnitId: ctx.defaultUnitId }
          : {}),
      ...(action ? { action } : {}),
      ...(entityType ? { entityType } : {}),
    };

    const [total, logs] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { sequenceNo: "desc" },
        include: {
          actor: { select: { id: true, fullName: true, email: true } },
        },
      }),
    ]);

    return okResponse(
      logs.map((log) => ({
        id: log.id,
        sequenceNo: log.sequenceNo.toString(),
        actor: log.actor,
        actorRoleContext: log.actorRoleContext,
        action: log.action,
        entityType: log.entityType,
        entityId: log.entityId,
        orgUnitId: log.orgUnitId,
        correlationId: log.correlationId,
        metadata: log.metadataJson,
        prevHash: log.prevHash,
        entryHash: log.entryHash,
        dataClassification: log.dataClassification,
        createdAt: log.createdAt.toISOString(),
      })),
      {
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.max(1, Math.ceil(total / pageSize)),
        },
        correlationId,
      },
    );
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
