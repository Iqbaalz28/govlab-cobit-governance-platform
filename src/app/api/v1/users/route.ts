import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  createUserAccount,
  listUsers,
} from "@/server/application/identity/user-service";
import { CANONICAL_ROLE_CODES } from "@/server/domain/rbac/catalog";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const createUserSchema = z
  .object({
    fullName: z.string().trim().min(2, "Nama lengkap minimal 2 karakter").max(150),
    email: z.string().trim().email("Format email tidak valid").max(254),
    password: z.string().min(12, "Kata sandi minimal 12 karakter").max(128),
    defaultUnitId: z.string().uuid().nullable().optional(),
    initialRoleCode: z.enum(CANONICAL_ROLE_CODES).optional(),
  })
  .strict();

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? "1");
    const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
    const search = url.searchParams.get("search") ?? undefined;
    const statusParam = url.searchParams.get("status");
    const status =
      statusParam === "ACTIVE" || statusParam === "INACTIVE"
        ? statusParam
        : undefined;

    const result = await listUsers(prisma, ctx, {
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
      search,
      status,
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
    const body = await parseJsonBody(request, createUserSchema);

    const created = await createUserAccount(prisma, ctx, {
      fullName: body.fullName,
      email: body.email,
      password: body.password,
      defaultUnitId: body.defaultUnitId ?? null,
      initialRoleCode: body.initialRoleCode,
      correlationId,
    });

    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
