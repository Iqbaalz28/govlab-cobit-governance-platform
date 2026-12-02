import * as z from "zod";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse, parseJsonBody } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import {
  getServiceCalendar,
  updateServiceCalendar,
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

const updateCalendarSchema = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    timezone: z.string().trim().min(2).max(64).optional(),
    workingHours: z.array(workingHourSlotSchema).min(1).optional(),
    holidays: z.array(holidaySchema).optional(),
    exceptions: z.array(exceptionSchema).optional(),
    isActive: z.boolean().optional(),
    version: z.number().int().positive(),
  })
  .strict();

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const calendar = await getServiceCalendar(prisma, ctx, id);
    return okResponse(calendar, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const correlationId = generateCorrelationId();
  try {
    assertSameOriginRequest(request);
    const { id } = await context.params;
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);
    const body = await parseJsonBody(request, updateCalendarSchema);

    const updated = await updateServiceCalendar(prisma, ctx, {
      calendarId: id,
      ...body,
      correlationId,
    });
    return okResponse(updated, { correlationId });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
