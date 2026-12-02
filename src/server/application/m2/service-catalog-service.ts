import type {
  DataClassification,
  PriorityLevel,
  Prisma,
  PrismaClient,
  ServiceStatus,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import { assertAuditorIndependence } from "@/server/domain/rbac/sod-policy";
import { assertOptimisticVersion } from "@/server/domain/m2/asset-rules";
import {
  assertValidIanaTimezone,
  assertValidServiceTransition,
  assertValidSlaTargets,
  normalizeServiceCode,
  normalizeSlaCode,
  validateCalendarHolidaysAndExceptions,
  validateWorkingHoursSchedule,
  type CalendarException,
  type CalendarHoliday,
  type WorkingHourSlot,
} from "@/server/domain/m2/service-rules";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";

function isPureRequester(ctx: AuthenticatedContext): boolean {
  return ctx.roleCodes.length === 1 && ctx.roleCodes[0] === "REQUESTER";
}

function getActorAllowedUnitIds(ctx: AuthenticatedContext): string[] {
  const units = new Set<string>();
  for (const r of ctx.roles) {
    if (r.unitId) units.add(r.unitId);
  }
  if (ctx.defaultUnitId) units.add(ctx.defaultUnitId);
  return Array.from(units);
}

// ============================================================================
// M2.7 — Service Calendars
// ============================================================================

export async function listServiceCalendars(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: { readonly includeInactive?: boolean } = {},
) {
  requirePermission(ctx, "m2.calendars.read");
  return prisma.serviceCalendar.findMany({
    where: {
      organizationId: ctx.organizationId,
      deletedAt: null,
      ...(params.includeInactive ? {} : { isActive: true }),
    },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
    include: {
      _count: { select: { services: true, slaDefinitions: true } },
    },
  });
}

export async function getServiceCalendar(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  calendarId: string,
) {
  requirePermission(ctx, "m2.calendars.read");
  const calendar = await prisma.serviceCalendar.findFirst({
    where: {
      id: calendarId,
      organizationId: ctx.organizationId,
      deletedAt: null,
    },
    include: {
      _count: { select: { services: true, slaDefinitions: true } },
    },
  });
  if (!calendar) {
    throw new AppError({
      statusCode: 404,
      code: "CALENDAR_NOT_FOUND",
      message: "Kalender operasional layanan tidak ditemukan.",
    });
  }
  return calendar;
}

export async function createServiceCalendar(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly name: string;
    readonly timezone: string;
    readonly workingHours: ReadonlyArray<WorkingHourSlot>;
    readonly holidays?: ReadonlyArray<CalendarHoliday>;
    readonly exceptions?: ReadonlyArray<CalendarException>;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "service_calendar",
    action: "create",
  });
  requirePermission(ctx, "m2.calendars.manage");

  const name = input.name.trim();
  if (name.length < 3) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_CALENDAR_NAME",
      message: "Nama kalender layanan minimal 3 karakter.",
    });
  }

  const timezone = assertValidIanaTimezone(input.timezone);
  const workingHours = validateWorkingHoursSchedule(input.workingHours);
  const holidays = input.holidays ?? [];
  const exceptions = input.exceptions ?? [];
  validateCalendarHolidaysAndExceptions(holidays, exceptions);

  const dup = await prisma.serviceCalendar.findUnique({
    where: {
      organizationId_name: { organizationId: ctx.organizationId, name },
    },
    select: { id: true },
  });
  if (dup) {
    throw new AppError({
      statusCode: 409,
      code: "CALENDAR_NAME_EXISTS",
      message: `Kalender dengan nama "${name}" sudah terdaftar.`,
    });
  }

  return prisma.$transaction(async (tx) => {
    const created = await tx.serviceCalendar.create({
      data: {
        organizationId: ctx.organizationId,
        name,
        timezone,
        workingHoursJson: workingHours as unknown as Prisma.InputJsonValue,
        holidaysJson: holidays as unknown as Prisma.InputJsonValue,
        exceptionsJson: exceptions as unknown as Prisma.InputJsonValue,
        isActive: true,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "SERVICE_CALENDAR_CREATED",
      entityType: "service_calendar",
      entityId: created.id,
      correlationId: input.correlationId,
      metadata: {
        name: created.name,
        timezone: created.timezone,
        slotsCount: workingHours.length,
        holidaysCount: holidays.length,
      },
    });

    return created;
  });
}

export async function updateServiceCalendar(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly calendarId: string;
    readonly name?: string;
    readonly timezone?: string;
    readonly workingHours?: ReadonlyArray<WorkingHourSlot>;
    readonly holidays?: ReadonlyArray<CalendarHoliday>;
    readonly exceptions?: ReadonlyArray<CalendarException>;
    readonly isActive?: boolean;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "service_calendar",
    action: "update",
  });
  requirePermission(ctx, "m2.calendars.manage");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.serviceCalendar.findFirst({
      where: {
        id: input.calendarId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "CALENDAR_NOT_FOUND",
        message: "Kalender operasional layanan tidak ditemukan.",
      });
    }

    assertOptimisticVersion(existing.version, input.version, "kalender layanan");

    const nextTimezone =
      input.timezone !== undefined
        ? assertValidIanaTimezone(input.timezone)
        : existing.timezone;

    if (input.workingHours !== undefined) {
      validateWorkingHoursSchedule(input.workingHours);
    }

    const nextHolidays =
      input.holidays ??
      (existing.holidaysJson as unknown as ReadonlyArray<CalendarHoliday>);
    const nextExceptions =
      input.exceptions ??
      (existing.exceptionsJson as unknown as ReadonlyArray<CalendarException>);
    if (input.holidays !== undefined || input.exceptions !== undefined) {
      validateCalendarHolidaysAndExceptions(nextHolidays, nextExceptions);
    }

    const updated = await tx.serviceCalendar.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        timezone: nextTimezone,
        ...(input.workingHours !== undefined
          ? {
              workingHoursJson:
                input.workingHours as unknown as Prisma.InputJsonValue,
            }
          : {}),
        ...(input.holidays !== undefined
          ? { holidaysJson: input.holidays as unknown as Prisma.InputJsonValue }
          : {}),
        ...(input.exceptions !== undefined
          ? {
              exceptionsJson:
                input.exceptions as unknown as Prisma.InputJsonValue,
            }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        version: { increment: 1 },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "CALENDAR_UPDATED",
      entityType: "service_calendar",
      entityId: updated.id,
      correlationId: input.correlationId,
      metadata: {
        name: updated.name,
        timezone: updated.timezone,
        isActive: updated.isActive,
        version: updated.version,
      },
    });

    return updated;
  });
}

// ============================================================================
// M2.6 — IT Service Catalog
// ============================================================================

export async function listServices(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly search?: string;
    readonly status?: ServiceStatus;
    readonly category?: string;
    readonly unitId?: string;
    readonly page?: number;
    readonly pageSize?: number;
  } = {},
) {
  requirePermission(ctx, "m2.services.read");

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
  const search = params.search?.trim();
  const requesterOnly = isPureRequester(ctx);

  if (params.unitId && !requesterOnly) {
    assertUnitScope(ctx, params.unitId);
  }

  const crossUnit = hasCrossUnitAccess(ctx);
  const allowedUnits = getActorAllowedUnitIds(ctx);

  const where: Prisma.ServiceWhereInput = {
    organizationId: ctx.organizationId,
    ...(requesterOnly
      ? { status: "ACTIVE" }
      : params.status
        ? { status: params.status }
        : {}),
    ...(!requesterOnly && params.unitId
      ? { orgUnitId: params.unitId }
      : !requesterOnly && !crossUnit
        ? { orgUnitId: { in: allowedUnits } }
        : {}),
    ...(params.category
      ? { category: { equals: params.category.trim(), mode: "insensitive" } }
      : {}),
    ...(search
      ? {
          OR: [
            { code: { contains: search, mode: "insensitive" } },
            { name: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.service.count({ where }),
    prisma.service.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ status: "asc" }, { code: "asc" }],
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true } },
        defaultCalendar: {
          select: { id: true, name: true, timezone: true, isActive: true },
        },
        slaDefinitions: {
          where: { isActive: true },
          orderBy: { priority: "asc" },
          select: {
            id: true,
            slaCode: true,
            name: true,
            priority: true,
            responseTargetMinutes: true,
            resolutionTargetMinutes: true,
          },
        },
      },
    }),
  ]);

  // Strip internal administrative metadata for pure REQUESTER role
  const projected = requesterOnly
    ? items.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        category: s.category,
        description: s.description,
        availabilityTarget: s.availabilityTarget,
        status: s.status,
        orgUnit: s.orgUnit,
        defaultCalendar: {
          name: s.defaultCalendar.name,
          timezone: s.defaultCalendar.timezone,
        },
        slaDefinitions: s.slaDefinitions,
      }))
    : items;

  return {
    items: projected,
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function getServiceDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  serviceId: string,
) {
  requirePermission(ctx, "m2.services.read");

  const service = await prisma.service.findFirst({
    where: { id: serviceId, organizationId: ctx.organizationId },
    include: {
      orgUnit: { select: { id: true, code: true, name: true } },
      owner: { select: { id: true, fullName: true, email: true, status: true } },
      defaultCalendar: true,
      slaDefinitions: {
        orderBy: [{ isActive: "desc" }, { priority: "asc" }],
        include: {
          calendar: { select: { id: true, name: true, timezone: true, isActive: true } },
        },
      },
    },
  });

  if (!service) {
    throw new AppError({
      statusCode: 404,
      code: "SERVICE_NOT_FOUND",
      message: "Layanan tidak ditemukan.",
    });
  }

  if (isPureRequester(ctx)) {
    if (service.status !== "ACTIVE") {
      throw new AppError({
        statusCode: 403,
        code: "FORBIDDEN",
        message: "Layanan belum dipublikasikan untuk pengguna umum.",
      });
    }
    return {
      id: service.id,
      code: service.code,
      name: service.name,
      category: service.category,
      description: service.description,
      availabilityTarget: service.availabilityTarget,
      status: service.status,
      orgUnit: service.orgUnit,
      defaultCalendar: {
        id: service.defaultCalendar.id,
        name: service.defaultCalendar.name,
        timezone: service.defaultCalendar.timezone,
        workingHoursJson: service.defaultCalendar.workingHoursJson,
      },
      slaDefinitions: service.slaDefinitions.filter((sla) => sla.isActive),
    };
  }

  assertUnitScope(ctx, service.orgUnitId);
  return service;
}

export async function createService(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly orgUnitId: string;
    readonly code: string;
    readonly name: string;
    readonly category: string;
    readonly description: string;
    readonly ownerId: string;
    readonly defaultCalendarId: string;
    readonly availabilityTarget?: string | null;
    readonly dataClassification?: DataClassification;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "service",
    action: "create",
  });
  requirePermission(ctx, "m2.services.create");
  assertUnitScope(ctx, input.orgUnitId);

  const code = normalizeServiceCode(input.code);
  const classification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    const unit = await tx.organizationalUnit.findFirst({
      where: {
        id: input.orgUnitId,
        organizationId: ctx.organizationId,
        deletedAt: null,
      },
    });
    if (!unit) {
      throw new AppError({
        statusCode: 404,
        code: "ORG_UNIT_NOT_FOUND",
        message: "Unit organisasi tidak ditemukan.",
      });
    }

    const owner = await tx.user.findFirst({
      where: {
        id: input.ownerId,
        organizationId: ctx.organizationId,
        status: "ACTIVE",
      },
    });
    if (!owner) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_SERVICE_OWNER",
        message: "Pemilik layanan harus pengguna aktif pada organisasi yang sama.",
      });
    }

    const calendar = await tx.serviceCalendar.findFirst({
      where: {
        id: input.defaultCalendarId,
        organizationId: ctx.organizationId,
        isActive: true,
        deletedAt: null,
      },
    });
    if (!calendar) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_SERVICE_CALENDAR",
        message: "Kalender layanan tidak ditemukan atau tidak aktif.",
      });
    }

    const dup = await tx.service.findUnique({
      where: { orgUnitId_code: { orgUnitId: unit.id, code } },
      select: { id: true },
    });
    if (dup) {
      throw new AppError({
        statusCode: 409,
        code: "DUPLICATE_SERVICE_CODE",
        message: `Kode layanan "${code}" sudah terdaftar pada unit ini.`,
      });
    }

    const created = await tx.service.create({
      data: {
        organizationId: ctx.organizationId,
        orgUnitId: unit.id,
        code,
        name: input.name.trim(),
        category: input.category.trim(),
        description: input.description.trim(),
        ownerId: owner.id,
        defaultCalendarId: calendar.id,
        availabilityTarget: input.availabilityTarget?.trim() || null,
        status: "DRAFT",
        dataClassification: classification,
        createdById: ctx.userId,
        updatedById: ctx.userId,
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true } },
        defaultCalendar: { select: { id: true, name: true, timezone: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "SERVICE_CREATED",
      entityType: "service",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        code: created.code,
        name: created.name,
        ownerId: owner.id,
        calendarId: calendar.id,
      },
      dataClassification: classification,
    });

    return created;
  });
}

export async function updateService(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly serviceId: string;
    readonly name?: string;
    readonly category?: string;
    readonly description?: string;
    readonly ownerId?: string;
    readonly defaultCalendarId?: string;
    readonly availabilityTarget?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "service",
    action: "update",
  });
  requirePermission(ctx, "m2.services.update");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.service.findFirst({
      where: { id: input.serviceId, organizationId: ctx.organizationId },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "SERVICE_NOT_FOUND",
        message: "Layanan tidak ditemukan.",
      });
    }

    assertUnitScope(ctx, existing.orgUnitId);
    assertOptimisticVersion(existing.version, input.version, "layanan");

    if (existing.status === "RETIRED") {
      throw new AppError({
        statusCode: 422,
        code: "SERVICE_RETIRED_READONLY",
        message: "Layanan berstatus RETIRED tidak dapat diperbarui.",
      });
    }

    if (input.ownerId && input.ownerId !== existing.ownerId) {
      const owner = await tx.user.findFirst({
        where: {
          id: input.ownerId,
          organizationId: ctx.organizationId,
          status: "ACTIVE",
        },
      });
      if (!owner) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_SERVICE_OWNER",
          message: "Pemilik layanan baru harus pengguna aktif pada organisasi ini.",
        });
      }
    }

    if (
      input.defaultCalendarId &&
      input.defaultCalendarId !== existing.defaultCalendarId
    ) {
      const cal = await tx.serviceCalendar.findFirst({
        where: {
          id: input.defaultCalendarId,
          organizationId: ctx.organizationId,
          isActive: true,
          deletedAt: null,
        },
      });
      if (!cal) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_SERVICE_CALENDAR",
          message: "Kalender layanan tujuan tidak ditemukan atau tidak aktif.",
        });
      }
    }

    const updated = await tx.service.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.category !== undefined
          ? { category: input.category.trim() }
          : {}),
        ...(input.description !== undefined
          ? { description: input.description.trim() }
          : {}),
        ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
        ...(input.defaultCalendarId !== undefined
          ? { defaultCalendarId: input.defaultCalendarId }
          : {}),
        ...(input.availabilityTarget !== undefined
          ? { availabilityTarget: input.availabilityTarget?.trim() || null }
          : {}),
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true } },
        defaultCalendar: { select: { id: true, name: true, timezone: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "SERVICE_UPDATED",
      entityType: "service",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: { code: updated.code, version: updated.version },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

export async function transitionServiceStatus(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly serviceId: string;
    readonly toStatus: ServiceStatus;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "service",
    action: "update",
  });
  requirePermission(ctx, "m2.services.manage");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.service.findFirst({
      where: { id: input.serviceId, organizationId: ctx.organizationId },
      include: {
        owner: { select: { id: true, status: true } },
        defaultCalendar: { select: { id: true, isActive: true, deletedAt: true } },
        slaDefinitions: {
          where: { isActive: true },
          include: { calendar: { select: { isActive: true, deletedAt: true } } },
        },
      },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "SERVICE_NOT_FOUND",
        message: "Layanan tidak ditemukan.",
      });
    }

    assertUnitScope(ctx, existing.orgUnitId);
    assertOptimisticVersion(existing.version, input.version, "layanan");
    assertValidServiceTransition(existing.status, input.toStatus);

    // BR-RULE-08: Service Readiness Gate before transitioning to ACTIVE
    if (input.toStatus === "ACTIVE") {
      if (existing.owner.status !== "ACTIVE") {
        throw new AppError({
          statusCode: 422,
          code: "SERVICE_NOT_READY",
          message:
            "Layanan tidak dapat diaktifkan karena pemilik layanan (owner) tidak aktif.",
        });
      }
      if (!existing.defaultCalendar.isActive || existing.defaultCalendar.deletedAt) {
        throw new AppError({
          statusCode: 422,
          code: "SERVICE_NOT_READY",
          message:
            "Layanan tidak dapat diaktifkan karena kalender operasional default tidak aktif.",
        });
      }
      const validSlas = existing.slaDefinitions.filter(
        (s) => s.calendar.isActive && !s.calendar.deletedAt,
      );
      if (validSlas.length === 0) {
        throw new AppError({
          statusCode: 422,
          code: "SERVICE_NOT_READY",
          message:
            "Layanan tidak dapat diaktifkan sebelum memiliki minimal 1 definisi SLA aktif yang terhubung ke kalender layanan aktif (BR-RULE-08).",
          details: [
            {
              field: "slaDefinitions",
              issue: "At least one active SLA definition with active calendar is required",
            },
          ],
        });
      }
    }

    const updated = await tx.service.update({
      where: { id: existing.id },
      data: {
        status: input.toStatus,
        updatedById: ctx.userId,
        version: { increment: 1 },
      },
      include: {
        orgUnit: { select: { id: true, code: true, name: true } },
        owner: { select: { id: true, fullName: true } },
        defaultCalendar: { select: { id: true, name: true, timezone: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "SERVICE_STATUS_CHANGED",
      entityType: "service",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        code: updated.code,
        fromStatus: existing.status,
        toStatus: updated.status,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return updated;
  });
}

// ============================================================================
// M2.8 — SLA Definitions (Definition & Binding ONLY — NO M8 Monitoring!)
// ============================================================================

export async function listSlaDefinitions(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  params: {
    readonly serviceId?: string;
    readonly includeInactive?: boolean;
  } = {},
) {
  requirePermission(ctx, "m2.sla_definitions.read");

  const crossUnit = hasCrossUnitAccess(ctx);
  const allowedUnits = getActorAllowedUnitIds(ctx);

  return prisma.slaDefinition.findMany({
    where: {
      service: {
        organizationId: ctx.organizationId,
        ...(!crossUnit ? { orgUnitId: { in: allowedUnits } } : {}),
      },
      ...(params.serviceId ? { serviceId: params.serviceId } : {}),
      ...(params.includeInactive ? {} : { isActive: true }),
    },
    orderBy: [{ service: { code: "asc" } }, { priority: "asc" }],
    include: {
      service: {
        select: { id: true, code: true, name: true, orgUnitId: true, status: true },
      },
      calendar: { select: { id: true, name: true, timezone: true, isActive: true } },
    },
  });
}

export async function getSlaDefinition(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  slaId: string,
) {
  requirePermission(ctx, "m2.sla_definitions.read");

  const sla = await prisma.slaDefinition.findFirst({
    where: {
      id: slaId,
      service: { organizationId: ctx.organizationId },
    },
    include: {
      service: {
        select: { id: true, code: true, name: true, orgUnitId: true, status: true },
      },
      calendar: { select: { id: true, name: true, timezone: true, isActive: true } },
    },
  });
  if (!sla) {
    throw new AppError({
      statusCode: 404,
      code: "SLA_DEFINITION_NOT_FOUND",
      message: "Definisi SLA tidak ditemukan.",
    });
  }

  assertUnitScope(ctx, sla.service.orgUnitId);
  return sla;
}

export async function createSlaDefinition(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly serviceId: string;
    readonly calendarId: string;
    readonly slaCode: string;
    readonly name: string;
    readonly description?: string | null;
    readonly priority: PriorityLevel;
    readonly responseTargetMinutes: number;
    readonly resolutionTargetMinutes: number;
    readonly atRiskThresholdPct?: number | null;
    readonly validFrom?: string | null;
    readonly validUntil?: string | null;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "sla_definition",
    action: "create",
  });
  requirePermission(ctx, "m2.sla_definitions.manage");

  const slaCode = normalizeSlaCode(input.slaCode);
  const validFrom = input.validFrom ? new Date(input.validFrom) : null;
  const validUntil = input.validUntil ? new Date(input.validUntil) : null;

  assertValidSlaTargets({
    responseTargetMinutes: input.responseTargetMinutes,
    resolutionTargetMinutes: input.resolutionTargetMinutes,
    validFrom,
    validUntil,
  });

  return prisma.$transaction(async (tx) => {
    const service = await tx.service.findFirst({
      where: { id: input.serviceId, organizationId: ctx.organizationId },
    });
    if (!service) {
      throw new AppError({
        statusCode: 404,
        code: "SERVICE_NOT_FOUND",
        message: "Layanan tidak ditemukan.",
      });
    }
    assertUnitScope(ctx, service.orgUnitId);

    const calendar = await tx.serviceCalendar.findFirst({
      where: {
        id: input.calendarId,
        organizationId: ctx.organizationId,
        isActive: true,
        deletedAt: null,
      },
    });
    if (!calendar) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_SERVICE_CALENDAR",
        message: "Kalender layanan tidak ditemukan atau tidak aktif.",
      });
    }

    const dup = await tx.slaDefinition.findUnique({
      where: {
        serviceId_priority: { serviceId: service.id, priority: input.priority },
      },
      select: { id: true },
    });
    if (dup) {
      throw new AppError({
        statusCode: 409,
        code: "DUPLICATE_SLA_PRIORITY",
        message: `Definisi SLA untuk prioritas ${input.priority} pada layanan ${service.code} sudah ada.`,
      });
    }

    const created = await tx.slaDefinition.create({
      data: {
        serviceId: service.id,
        calendarId: calendar.id,
        slaCode,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        priority: input.priority,
        responseTargetMinutes: input.responseTargetMinutes,
        resolutionTargetMinutes: input.resolutionTargetMinutes,
        atRiskThresholdPct: input.atRiskThresholdPct ?? null,
        validFrom,
        validUntil,
        isActive: true,
      },
      include: {
        service: { select: { id: true, code: true, name: true } },
        calendar: { select: { id: true, name: true, timezone: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "SLA_DEFINITION_CREATED",
      entityType: "sla_definition",
      entityId: created.id,
      orgUnitId: service.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        slaCode: created.slaCode,
        serviceCode: service.code,
        priority: created.priority,
        responseTargetMinutes: created.responseTargetMinutes,
        resolutionTargetMinutes: created.resolutionTargetMinutes,
      },
      dataClassification: service.dataClassification,
    });

    return created;
  });
}

export async function updateSlaDefinition(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  input: {
    readonly slaId: string;
    readonly name?: string;
    readonly description?: string | null;
    readonly calendarId?: string;
    readonly responseTargetMinutes?: number;
    readonly resolutionTargetMinutes?: number;
    readonly atRiskThresholdPct?: number | null;
    readonly validFrom?: string | null;
    readonly validUntil?: string | null;
    readonly isActive?: boolean;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M2",
    targetResource: "sla_definition",
    action: "update",
  });
  requirePermission(ctx, "m2.sla_definitions.manage");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.slaDefinition.findFirst({
      where: {
        id: input.slaId,
        service: { organizationId: ctx.organizationId },
      },
      include: { service: true },
    });
    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "SLA_DEFINITION_NOT_FOUND",
        message: "Definisi SLA tidak ditemukan.",
      });
    }

    assertUnitScope(ctx, existing.service.orgUnitId);
    assertOptimisticVersion(existing.version, input.version, "definisi SLA");

    const nextResp =
      input.responseTargetMinutes ?? existing.responseTargetMinutes;
    const nextRes =
      input.resolutionTargetMinutes ?? existing.resolutionTargetMinutes;
    const nextFrom =
      input.validFrom !== undefined
        ? input.validFrom
          ? new Date(input.validFrom)
          : null
        : existing.validFrom;
    const nextUntil =
      input.validUntil !== undefined
        ? input.validUntil
          ? new Date(input.validUntil)
          : null
        : existing.validUntil;

    assertValidSlaTargets({
      responseTargetMinutes: nextResp,
      resolutionTargetMinutes: nextRes,
      validFrom: nextFrom,
      validUntil: nextUntil,
    });

    if (input.calendarId && input.calendarId !== existing.calendarId) {
      const cal = await tx.serviceCalendar.findFirst({
        where: {
          id: input.calendarId,
          organizationId: ctx.organizationId,
          isActive: true,
          deletedAt: null,
        },
      });
      if (!cal) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_SERVICE_CALENDAR",
          message: "Kalender layanan tujuan tidak ditemukan atau tidak aktif.",
        });
      }
    }

    // Prevent deactivating the last active SLA on an ACTIVE service (BR-RULE-08)
    if (
      input.isActive === false &&
      existing.isActive &&
      existing.service.status === "ACTIVE"
    ) {
      const otherActiveCount = await tx.slaDefinition.count({
        where: {
          serviceId: existing.serviceId,
          isActive: true,
          NOT: { id: existing.id },
        },
      });
      if (otherActiveCount === 0) {
        throw new AppError({
          statusCode: 422,
          code: "LAST_ACTIVE_SLA_ON_ACTIVE_SERVICE",
          message:
            "Tidak dapat menonaktifkan satu-satunya definisi SLA aktif pada layanan yang sedang ACTIVE.",
        });
      }
    }

    const updated = await tx.slaDefinition.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description?.trim() || null }
          : {}),
        ...(input.calendarId !== undefined
          ? { calendarId: input.calendarId }
          : {}),
        responseTargetMinutes: nextResp,
        resolutionTargetMinutes: nextRes,
        ...(input.atRiskThresholdPct !== undefined
          ? { atRiskThresholdPct: input.atRiskThresholdPct }
          : {}),
        validFrom: nextFrom,
        validUntil: nextUntil,
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        version: { increment: 1 },
      },
      include: {
        service: { select: { id: true, code: true, name: true } },
        calendar: { select: { id: true, name: true, timezone: true } },
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "SERVICE_SLA_UPDATED",
      entityType: "sla_definition",
      entityId: updated.id,
      orgUnitId: existing.service.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        slaCode: updated.slaCode,
        isActive: updated.isActive,
        version: updated.version,
      },
      dataClassification: existing.service.dataClassification,
    });

    return updated;
  });
}
