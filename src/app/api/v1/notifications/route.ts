import { getPrismaClient } from "@/lib/database/prisma";
import { generateCorrelationId, toErrorNextResponse } from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { listUserNotifications } from "@/server/application/m8/performance-service";

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const unreadOnly = url.searchParams.get("unreadOnly") === "true";
    const items = await listUserNotifications(prisma, ctx, { unreadOnly });
    return okResponse(items, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
