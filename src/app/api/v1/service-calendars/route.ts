import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  createServiceCalendar,
  listServiceCalendars,
} from "@/server/application/m2/service-catalog-service";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";

const workingHourSlotSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: z.string().trim(),
    endTime: z.string().trim(),
  })
  .strict();

const holidaySchema = z
  .object({
    date: z.string().trim(),
    name: z.string().trim().min(1).max(120),
  })
  .strict();

const exceptionSchema = z
  .object({
    date: z.string().trim(),
    closed: z.boolean(),
    startTime: z.string().trim().optional(),
    endTime: z.string().trim().optional(),
    reason: z.string().trim().min(1).max(200),
  })
  .strict();

const createCalendarSchema = z
  .object({
    name: z.string().trim().min(3).max(120),
    timezone: z.string().trim().min(2).max(64).default("Asia/Jakarta"),
    workingHours: z.array(workingHourSlotSchema).min(1),
    holidays: z.array(holidaySchema).optional(),
    exceptions: z.array(exceptionSchema).optional(),
  })
  .strict();

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const url = new URL(request.url);
    const includeInactive = url.searchParams.get("includeInactive") === "true";

    const calendars = await listServiceCalendars(prisma, ctx, {
      includeInactive,
    });
    return okResponse(calendars, { correlationId });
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
    const body = await parseJsonBody(request, createCalendarSchema);

    const created = await createServiceCalendar(prisma, ctx, {
      ...body,
      timezone: body.timezone ?? "Asia/Jakarta",
      correlationId,
    });
    return okResponse(created, { status: 201, correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
