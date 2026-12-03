import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { getAuditSessionHistory } from "@/server/application/m9/audit-session-service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const items = await getAuditSessionHistory(prisma, ctx, id);
    return okResponse(items, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
