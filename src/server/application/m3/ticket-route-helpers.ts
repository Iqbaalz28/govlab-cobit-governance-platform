import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  AppError,
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import {
  extractClientIp,
  okResponse,
  parseJsonBody,
} from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import type { TicketKind } from "@/server/domain/m3/ticket-rules";
import {
  addTicketComment,
  assignTicket,
  attachTicketEvidence,
  createTicket,
  getTicketDetail,
  listTickets,
  transitionTicketStatus,
  updateTicketFields,
} from "@/server/application/m3/ticket-service";

const createTicketSchema = z
  .object({
    serviceId: z.string().uuid(),
    assetId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(5).max(200),
    description: z.string().trim().min(10).max(5000),
    category: z.string().trim().min(2).max(60),
    impact: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
    urgency: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
    dataClassification: z.enum(["REAL", "TEST", "SYNTHETIC_DEMO"]).optional(),
  })
  .strict();

const updateTicketSchema = z
  .object({
    title: z.string().trim().min(5).max(200).optional(),
    description: z.string().trim().min(10).max(5000).optional(),
    category: z.string().trim().min(2).max(60).optional(),
    impact: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
    urgency: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
    version: z.number().int().positive(),
  })
  .strict();

const assignTicketSchema = z
  .object({
    assignedToId: z.string().uuid(),
    notes: z.string().trim().max(1000).nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

const transitionTicketSchema = z
  .object({
    toStatus: z.enum([
      "NEW",
      "TRIAGED",
      "ASSIGNED",
      "IN_PROGRESS",
      "PENDING",
      "RESOLVED",
      "CLOSED",
      "REOPENED",
    ]),
    reason: z.string().trim().max(1000).nullable().optional(),
    resolutionCategory: z.string().trim().max(60).nullable().optional(),
    resolutionSummary: z.string().trim().max(3000).nullable().optional(),
    version: z.number().int().positive(),
  })
  .strict();

const addCommentSchema = z
  .object({
    body: z.string().trim().min(2).max(3000),
    isInternal: z.boolean().optional(),
    isWorklog: z.boolean().optional(),
    durationMinutes: z.number().int().min(0).max(10080).nullable().optional(),
  })
  .strict();

export async function handleListTickets(request: Request, kind: TicketKind) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const page = Number(url.searchParams.get("page") ?? "1");
    const pageSize = Number(url.searchParams.get("pageSize") ?? "20");
    const search = url.searchParams.get("search") ?? undefined;
    const serviceId = url.searchParams.get("serviceId") ?? undefined;
    const unitId = url.searchParams.get("unitId") ?? undefined;
    const assignedToId = url.searchParams.get("assignedToId") ?? undefined;
    const mine = url.searchParams.get("mine") === "true";

    const statusParam = url.searchParams.get("status");
    const status =
      statusParam === "NEW" ||
      statusParam === "TRIAGED" ||
      statusParam === "ASSIGNED" ||
      statusParam === "IN_PROGRESS" ||
      statusParam === "PENDING" ||
      statusParam === "RESOLVED" ||
      statusParam === "CLOSED" ||
      statusParam === "REOPENED"
        ? statusParam
        : undefined;

    const prioParam = url.searchParams.get("priority");
    const priority =
      prioParam === "LOW" ||
      prioParam === "MEDIUM" ||
      prioParam === "HIGH" ||
      prioParam === "CRITICAL"
        ? prioParam
        : undefined;

    const sortByParam = url.searchParams.get("sortBy");
    const sortBy =
      sortByParam === "priority" ||
      sortByParam === "status" ||
      sortByParam === "slaResolutionDue" ||
      sortByParam === "openedAt"
        ? sortByParam
        : "openedAt";
    const sortDir = url.searchParams.get("sortDir") === "asc" ? "asc" : "desc";

    const result = await listTickets(prisma, ctx, kind, {
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 20,
      search,
      status,
      priority,
      serviceId,
      unitId,
      assignedToId,
      mine,
      sortBy,
      sortDir,
    });

    return okResponse(result.items, {
      pagination: result.pagination,
      correlationId,
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function handleCreateTicket(request: Request, kind: TicketKind) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, createTicketSchema);
    const created = await createTicket(prisma, ctx, kind, {
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function handleGetTicketDetail(ticketId: string, kind: TicketKind) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const detail = await getTicketDetail(prisma, ctx, kind, ticketId);
    return okResponse(detail, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function handleUpdateTicket(
  request: Request,
  ticketId: string,
  kind: TicketKind,
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateTicketSchema);
    const updated = await updateTicketFields(prisma, ctx, kind, {
      ticketId,
      ...body,
      correlationId,
    });
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function handleAssignTicket(
  request: Request,
  ticketId: string,
  kind: TicketKind,
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, assignTicketSchema);
    const updated = await assignTicket(prisma, ctx, kind, {
      ticketId,
      ...body,
      correlationId,
    });
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function handleTransitionTicket(
  request: Request,
  ticketId: string,
  kind: TicketKind,
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, transitionTicketSchema);
    const updated = await transitionTicketStatus(prisma, ctx, kind, {
      ticketId,
      ...body,
      correlationId,
    });
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function handleAddComment(
  request: Request,
  ticketId: string,
  kind: TicketKind,
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, addCommentSchema);
    const created = await addTicketComment(prisma, ctx, kind, {
      ticketId,
      ...body,
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function handleAttachEvidence(
  request: Request,
  ticketId: string,
  kind: TicketKind,
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const formData = await request.formData();
    const file = formData.get("file");
    const title = String(formData.get("title") ?? "").trim();

    if (!(file instanceof File)) {
      throw new AppError({
        statusCode: 422,
        code: "FILE_REQUIRED",
        message: "File lampiran wajib diunggah.",
      });
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await attachTicketEvidence(prisma, ctx, kind, {
      ticketId,
      title: title || file.name,
      fileName: file.name,
      mimeType: file.type,
      buffer,
      ipAddress: extractClientIp(request),
      correlationId,
    });

    return okResponse(result, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
