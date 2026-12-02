import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import {
  requireAuthenticatedContext,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import {
  recordAuditEvent,
  verifyPersistedAuditChain,
} from "@/server/infrastructure/audit/audit-service";

export const dynamic = "force-dynamic";

export async function GET() {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    requirePermission(ctx, "f0.audit_logs.verify");

    const verification = await verifyPersistedAuditChain(prisma);

    await recordAuditEvent(prisma, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "AUDIT_CHAIN_VERIFIED",
      entityType: "audit_log",
      correlationId,
      metadata: {
        valid: verification.valid,
        checkedCount: verification.checkedCount,
        brokenAtSequence: verification.brokenAtSequence,
      },
    });

    return okResponse(verification, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
