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

export const dynamic = "force-dynamic";

export async function GET() {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    requirePermission(ctx, "f0.roles.read");

    const [roles, units] = await Promise.all([
      prisma.role.findMany({
        orderBy: { code: "asc" },
        include: {
          rolePermissions: {
            include: { permission: true },
            orderBy: { permission: { code: "asc" } },
          },
          _count: { select: { userRoles: { where: { revokedAt: null } } } },
        },
      }),
      prisma.organizationalUnit.findMany({
        where: { organizationId: ctx.organizationId, deletedAt: null },
        orderBy: { code: "asc" },
        select: { id: true, code: true, name: true, location: true },
      }),
    ]);

    return okResponse(
      {
        roles: roles.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          description: r.description,
          activeAssignments: r._count.userRoles,
          permissions: r.rolePermissions.map((rp) => ({
            code: rp.permission.code,
            module: rp.permission.module,
            resource: rp.permission.resource,
            action: rp.permission.action,
            description: rp.permission.description,
          })),
        })),
        units,
      },
      { correlationId },
    );
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
