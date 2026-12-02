import type {
  DataClassification,
  PriorityLevel,
  Prisma,
  PrismaClient,
  TicketStatus,
} from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import { assertAuditorIndependence } from "@/server/domain/rbac/sod-policy";
import { assertOptimisticVersion } from "@/server/domain/m2/asset-rules";
import type {
  CalendarException,
  CalendarHoliday,
  WorkingHourSlot,
} from "@/server/domain/m2/service-rules";
import {
  assertReopenReason,
  assertTicketResolutionGate,
  assertValidTicketTransition,
  computeTicketPriority,
  formatTicketNumber,
  type TicketKind,
} from "@/server/domain/m3/ticket-rules";
import {
  calculateCalendarDeadline,
  computeSlaResumeAdjustment,
  type OperationalCalendarInput,
} from "@/server/domain/m3/sla-calendar-engine";
import { recordAuditEvent } from "@/server/infrastructure/audit/audit-service";
import type { AuthenticatedContext } from "@/server/application/identity/session-service";
import {
  assertUnitScope,
  hasCrossUnitAccess,
  requirePermission,
} from "@/server/application/identity/authz-guard";
import { uploadEvidence } from "@/server/application/storage/evidence-service";
import {
  createStorageAdapter,
  type StorageAdapter,
} from "@/server/infrastructure/storage/storage-adapter";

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

function toOperationalCalendar(cal: {
  timezone: string;
  workingHoursJson: Prisma.JsonValue;
  holidaysJson: Prisma.JsonValue;
  exceptionsJson: Prisma.JsonValue;
}): OperationalCalendarInput {
  return {
    timezone: cal.timezone,
    workingHours: (cal.workingHoursJson ?? []) as unknown as ReadonlyArray<WorkingHourSlot>,
    holidays: (cal.holidaysJson ?? []) as unknown as ReadonlyArray<CalendarHoliday>,
    exceptions: (cal.exceptionsJson ?? []) as unknown as ReadonlyArray<CalendarException>,
  };
}

/**
 * Concurrency-safe sequential ticket number generator using PostgreSQL row lock.
 */
async function nextTicketNumber(
  tx: Prisma.TransactionClient,
  kind: TicketKind,
  now: Date,
): Promise<string> {
  const year = now.getUTCFullYear();
  const prefix = `${kind === "INCIDENT" ? "INC" : "SRQ"}-${year}`;

  await tx.ticketSequence.upsert({
    where: { prefix },
    update: {},
    create: { prefix, lastNumber: 0 },
  });

  const rows = await tx.$queryRaw<Array<{ last_number: number }>>`
    SELECT last_number FROM ticket_sequences WHERE prefix = ${prefix} FOR UPDATE
  `;
  const nextSeq = (rows[0]?.last_number ?? 0) + 1;

  await tx.ticketSequence.update({
    where: { prefix },
    data: { lastNumber: nextSeq },
  });

  return formatTicketNumber(kind, year, nextSeq);
}

function assertTicketReadAccess(
  ctx: AuthenticatedContext,
  ticket: { readonly requesterId: string; readonly orgUnitId: string },
): void {
  if (isPureRequester(ctx)) {
    if (ticket.requesterId !== ctx.userId) {
      throw new AppError({
        statusCode: 403,
        code: "FORBIDDEN",
        message: "Anda hanya diperbolehkan mengakses tiket yang Anda ajukan sendiri.",
      });
    }
    return;
  }
  assertUnitScope(ctx, ticket.orgUnitId);
}

// ============================================================================
// List & Detail (Shared Engine across distinct Incident & ServiceRequest tables)
// ============================================================================

export async function listTickets(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kind: TicketKind,
  params: {
    readonly page?: number;
    readonly pageSize?: number;
    readonly search?: string;
    readonly status?: TicketStatus;
    readonly priority?: PriorityLevel;
    readonly serviceId?: string;
    readonly unitId?: string;
    readonly assignedToId?: string;
    readonly mine?: boolean;
    readonly sortBy?: "openedAt" | "priority" | "status" | "slaResolutionDue";
    readonly sortDir?: "asc" | "desc";
  } = {},
) {
  requirePermission(ctx, "m3.ticket.read");

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 20));
  const search = params.search?.trim();
  const requesterOnly = isPureRequester(ctx);

  if (params.unitId && !requesterOnly) {
    assertUnitScope(ctx, params.unitId);
  }

  const crossUnit = hasCrossUnitAccess(ctx);
  const allowedUnits = getActorAllowedUnitIds(ctx);
  if (!requesterOnly && !crossUnit && allowedUnits.length === 0) {
    return { items: [], pagination: { page, pageSize, total: 0, totalPages: 1 } };
  }

  const scopeFilter = requesterOnly
    ? { requesterId: ctx.userId }
    : {
        ...(params.unitId
          ? { orgUnitId: params.unitId }
          : !crossUnit
            ? { orgUnitId: { in: allowedUnits } }
            : {}),
        ...(params.mine ? { assignedToId: ctx.userId } : {}),
        ...(params.assignedToId ? { assignedToId: params.assignedToId } : {}),
      };

  const sortBy = params.sortBy ?? "openedAt";
  const sortDir = params.sortDir ?? "desc";

  const include = {
    orgUnit: { select: { id: true, code: true, name: true } },
    service: { select: { id: true, code: true, name: true } },
    asset: { select: { id: true, assetTag: true, name: true } },
    requester: { select: { id: true, fullName: true, email: true } },
    assignedTo: { select: { id: true, fullName: true, email: true } },
    slaDefinition: {
      select: { id: true, slaCode: true, name: true, priority: true },
    },
  };

  if (kind === "INCIDENT") {
    const where: Prisma.IncidentWhereInput = {
      organizationId: ctx.organizationId,
      ...scopeFilter,
      ...(params.status ? { status: params.status } : {}),
      ...(params.priority ? { priority: params.priority } : {}),
      ...(params.serviceId ? { serviceId: params.serviceId } : {}),
      ...(search
        ? {
            OR: [
              { incidentNo: { contains: search, mode: "insensitive" } },
              { title: { contains: search, mode: "insensitive" } },
              { description: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      prisma.incident.count({ where }),
      prisma.incident.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { [sortBy]: sortDir },
        include,
      }),
    ]);

    return {
      items: items.map((i) => ({ ...i, ticketNo: i.incidentNo, ticketKind: "INCIDENT" as const })),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    };
  }

  const where: Prisma.ServiceRequestWhereInput = {
    organizationId: ctx.organizationId,
    ...scopeFilter,
    ...(params.status ? { status: params.status } : {}),
    ...(params.priority ? { priority: params.priority } : {}),
    ...(params.serviceId ? { serviceId: params.serviceId } : {}),
    ...(search
      ? {
          OR: [
            { requestNo: { contains: search, mode: "insensitive" } },
            { title: { contains: search, mode: "insensitive" } },
            { description: { contains: search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, items] = await Promise.all([
    prisma.serviceRequest.count({ where }),
    prisma.serviceRequest.findMany({
      where,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: { [sortBy]: sortDir },
      include,
    }),
  ]);

  return {
    items: items.map((r) => ({ ...r, ticketNo: r.requestNo, ticketKind: "SERVICE_REQUEST" as const })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}

export async function getTicketDetail(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kind: TicketKind,
  ticketId: string,
) {
  requirePermission(ctx, "m3.ticket.read");
  const canSeeInternal = ctx.permissions.has("m3.ticket.internal_note");

  const include = {
    orgUnit: { select: { id: true, code: true, name: true } },
    service: {
      select: {
        id: true,
        code: true,
        name: true,
        defaultCalendar: { select: { id: true, name: true, timezone: true } },
      },
    },
    asset: { select: { id: true, assetTag: true, name: true, status: true } },
    requester: { select: { id: true, fullName: true, email: true } },
    assignedTo: { select: { id: true, fullName: true, email: true } },
    slaDefinition: {
      select: {
        id: true,
        slaCode: true,
        name: true,
        priority: true,
        calendar: { select: { id: true, name: true, timezone: true } },
      },
    },
    assignments: {
      orderBy: { assignedAt: "desc" as const },
      include: {
        assignedTo: { select: { id: true, fullName: true } },
        assignedBy: { select: { id: true, fullName: true } },
      },
    },
    comments: {
      where: canSeeInternal ? {} : { isInternal: false },
      orderBy: { createdAt: "asc" as const },
      include: {
        author: { select: { id: true, fullName: true } },
      },
    },
    statusHistory: {
      orderBy: { changedAt: "asc" as const },
      include: {
        actor: { select: { id: true, fullName: true } },
      },
    },
  };

  const record =
    kind === "INCIDENT"
      ? await prisma.incident.findFirst({
          where: { id: ticketId, organizationId: ctx.organizationId },
          include,
        })
      : await prisma.serviceRequest.findFirst({
          where: { id: ticketId, organizationId: ctx.organizationId },
          include,
        });

  if (!record) {
    throw new AppError({
      statusCode: 404,
      code: "TICKET_NOT_FOUND",
      message: kind === "INCIDENT" ? "Insiden tidak ditemukan." : "Permintaan layanan tidak ditemukan.",
    });
  }

  assertTicketReadAccess(ctx, record);

  const entityType = kind === "INCIDENT" ? "incident" : "service_request";
  const attachments = await prisma.evidenceRecord.findMany({
    where: {
      orgUnitId: record.orgUnitId,
      entityType,
      entityId: record.id,
      status: "ACTIVE",
    },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      evidenceCode: true,
      title: true,
      evidenceType: true,
      sensitivityLevel: true,
      createdAt: true,
      uploader: { select: { id: true, fullName: true } },
      versions: {
        orderBy: { versionNo: "desc" },
        take: 1,
        select: {
          originalFileName: true,
          mimeType: true,
          sizeBytes: true,
          sha256Checksum: true,
        },
      },
    },
  });

  const ticketNo =
    "incidentNo" in record ? record.incidentNo : record.requestNo;

  return {
    ...record,
    ticketNo,
    ticketKind: kind,
    attachments,
  };
}

// ============================================================================
// Create Ticket (Incident or Service Request)
// ============================================================================

export async function createTicket(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kind: TicketKind,
  input: {
    readonly serviceId: string;
    readonly assetId?: string | null;
    readonly title: string;
    readonly description: string;
    readonly category: string;
    readonly impact: PriorityLevel;
    readonly urgency: PriorityLevel;
    readonly dataClassification?: DataClassification;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M3",
    targetResource: kind === "INCIDENT" ? "incident" : "service_request",
    action: "create",
  });
  requirePermission(ctx, "m3.ticket.create");

  const priority = computeTicketPriority(input.impact, input.urgency);
  const now = new Date();
  const classification =
    input.dataClassification ?? getEnv().DEFAULT_DATA_CLASSIFICATION;

  return prisma.$transaction(async (tx) => {
    const service = await tx.service.findFirst({
      where: {
        id: input.serviceId,
        organizationId: ctx.organizationId,
      },
      include: {
        defaultCalendar: true,
        slaDefinitions: {
          where: { isActive: true },
          include: { calendar: true },
        },
      },
    });

    if (!service || service.status !== "ACTIVE") {
      throw new AppError({
        statusCode: 422,
        code: "SERVICE_NOT_ACTIVE",
        message: "Layanan tidak ditemukan atau belum berstatus ACTIVE pada katalog layanan.",
        details: [{ field: "serviceId", issue: "Must reference an ACTIVE service" }],
      });
    }

    if (!isPureRequester(ctx)) {
      assertUnitScope(ctx, service.orgUnitId);
    }

    if (input.assetId) {
      const asset = await tx.asset.findFirst({
        where: {
          id: input.assetId,
          organizationId: ctx.organizationId,
          deletedAt: null,
        },
      });
      if (!asset) {
        throw new AppError({
          statusCode: 404,
          code: "ASSET_NOT_FOUND",
          message: "Aset terkait tidak ditemukan.",
        });
      }
      if (asset.orgUnitId !== service.orgUnitId) {
        throw new AppError({
          statusCode: 422,
          code: "ASSET_UNIT_MISMATCH",
          message: "Aset terkait harus berada pada unit organisasi yang sama dengan layanan.",
        });
      }
      if (asset.status === "RETIRED") {
        throw new AppError({
          statusCode: 422,
          code: "ASSET_RETIRED_READONLY",
          message: "Aset berstatus RETIRED tidak dapat ditautkan ke tiket baru (BR-RULE-07).",
        });
      }
    }

    // Resolve active SLA definition matching computed priority (deterministic M2 integration)
    const matchedSla = service.slaDefinitions.find(
      (sla) =>
        sla.priority === priority &&
        sla.calendar.isActive &&
        !sla.calendar.deletedAt,
    );

    if (!matchedSla) {
      throw new AppError({
        statusCode: 422,
        code: "SLA_NOT_CONFIGURED_FOR_PRIORITY",
        message: `Layanan ${service.code} belum memiliki definisi SLA aktif untuk prioritas ${priority}.`,
        details: [
          {
            field: "priority",
            issue: `No active SLA definition for service ${service.code} at priority ${priority}`,
          },
        ],
      });
    }

    const calendarInput = toOperationalCalendar(matchedSla.calendar);
    const slaResponseDue = calculateCalendarDeadline(
      now,
      matchedSla.responseTargetMinutes,
      calendarInput,
    );
    const slaResolutionDue = calculateCalendarDeadline(
      now,
      matchedSla.resolutionTargetMinutes,
      calendarInput,
    );

    const ticketNo = await nextTicketNumber(tx, kind, now);

    const baseData = {
      organizationId: ctx.organizationId,
      orgUnitId: service.orgUnitId,
      serviceId: service.id,
      assetId: input.assetId ?? null,
      requesterId: ctx.userId,
      slaDefinitionId: matchedSla.id,
      slaResponseMinutesSnapshot: matchedSla.responseTargetMinutes,
      slaResolutionMinutesSnapshot: matchedSla.resolutionTargetMinutes,
      title: input.title.trim(),
      description: input.description.trim(),
      category: input.category.trim(),
      impact: input.impact,
      urgency: input.urgency,
      priority,
      status: "NEW" as const,
      slaResponseDue,
      slaResolutionDue,
      dataClassification: classification,
      openedAt: now,
    };

    if (kind === "INCIDENT") {
      const created = await tx.incident.create({
        data: { incidentNo: ticketNo, ...baseData },
        include: {
          service: { select: { id: true, code: true, name: true } },
          asset: { select: { id: true, assetTag: true, name: true } },
          requester: { select: { id: true, fullName: true } },
          slaDefinition: { select: { id: true, slaCode: true, name: true } },
        },
      });

      await tx.incidentStatusHistory.create({
        data: {
          incidentId: created.id,
          actorId: ctx.userId,
          fromStatus: null,
          toStatus: "NEW",
          reason: `Insiden ${created.incidentNo} dilaporkan dengan prioritas ${created.priority}.`,
          changedAt: now,
        },
      });

      await recordAuditEvent(tx, {
        actorId: ctx.userId,
        actorRoleContext: ctx.roleCodes.join(","),
        action: "TICKET_CREATED",
        entityType: "incident",
        entityId: created.id,
        orgUnitId: created.orgUnitId,
        correlationId: input.correlationId,
        metadata: {
          ticketNo: created.incidentNo,
          serviceCode: service.code,
          priority: created.priority,
          slaCode: matchedSla.slaCode,
        },
        dataClassification: classification,
      });

      return { ...created, ticketNo: created.incidentNo, ticketKind: "INCIDENT" as const };
    }

    const created = await tx.serviceRequest.create({
      data: { requestNo: ticketNo, ...baseData },
      include: {
        service: { select: { id: true, code: true, name: true } },
        asset: { select: { id: true, assetTag: true, name: true } },
        requester: { select: { id: true, fullName: true } },
        slaDefinition: { select: { id: true, slaCode: true, name: true } },
      },
    });

    await tx.incidentStatusHistory.create({
      data: {
        serviceRequestId: created.id,
        actorId: ctx.userId,
        fromStatus: null,
        toStatus: "NEW",
        reason: `Permintaan layanan ${created.requestNo} diajukan dengan prioritas ${created.priority}.`,
        changedAt: now,
      },
    });

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: "REQUEST_CREATED",
      entityType: "service_request",
      entityId: created.id,
      orgUnitId: created.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        ticketNo: created.requestNo,
        serviceCode: service.code,
        priority: created.priority,
        slaCode: matchedSla.slaCode,
      },
      dataClassification: classification,
    });

    return { ...created, ticketNo: created.requestNo, ticketKind: "SERVICE_REQUEST" as const };
  });
}

// ============================================================================
// Update Permitted Ticket Fields & Priority (BR-RULE-12 + Optimistic Locking)
// ============================================================================

export async function updateTicketFields(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kind: TicketKind,
  input: {
    readonly ticketId: string;
    readonly title?: string;
    readonly description?: string;
    readonly category?: string;
    readonly impact?: PriorityLevel;
    readonly urgency?: PriorityLevel;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M3",
    targetResource: kind === "INCIDENT" ? "incident" : "service_request",
    action: "update",
  });
  requirePermission(ctx, "m3.ticket.update");

  return prisma.$transaction(async (tx) => {
    const existing =
      kind === "INCIDENT"
        ? await tx.incident.findFirst({
            where: { id: input.ticketId, organizationId: ctx.organizationId },
          })
        : await tx.serviceRequest.findFirst({
            where: { id: input.ticketId, organizationId: ctx.organizationId },
          });

    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "TICKET_NOT_FOUND",
        message: "Tiket tidak ditemukan.",
      });
    }

    assertTicketReadAccess(ctx, existing);
    assertOptimisticVersion(existing.version, input.version, "tiket");

    if (isPureRequester(ctx)) {
      // BR-RULE-12: Requester can edit title/description ONLY while status === 'NEW'
      if (existing.status !== "NEW") {
        throw new AppError({
          statusCode: 403,
          code: "REQUESTER_EDIT_WINDOW_CLOSED",
          message: "Requester hanya dapat memperbarui deskripsi tiket selama status masih NEW.",
        });
      }
      if (input.impact !== undefined || input.urgency !== undefined) {
        throw new AppError({
          statusCode: 403,
          code: "PRIORITY_CHANGE_FORBIDDEN",
          message: "Requester tidak berwenang mengubah impact/urgency setelah tiket dibuat.",
        });
      }
    } else if (
      !ctx.permissions.has("m3.ticket.assign") &&
      existing.assignedToId !== ctx.userId
    ) {
      throw new AppError({
        statusCode: 403,
        code: "TICKET_NOT_ASSIGNED_TO_ACTOR",
        message: "Teknisi hanya dapat memperbarui tiket yang ditugaskan kepadanya.",
      });
    }

    const nextImpact = input.impact ?? existing.impact;
    const nextUrgency = input.urgency ?? existing.urgency;
    const nextPriority = computeTicketPriority(nextImpact, nextUrgency);
    const priorityChanged = nextPriority !== existing.priority;

    const updateData = {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined
        ? { description: input.description.trim() }
        : {}),
      ...(input.category !== undefined ? { category: input.category.trim() } : {}),
      impact: nextImpact,
      urgency: nextUrgency,
      priority: nextPriority,
      version: { increment: 1 },
    };

    const updated =
      kind === "INCIDENT"
        ? await tx.incident.update({ where: { id: existing.id }, data: updateData })
        : await tx.serviceRequest.update({ where: { id: existing.id }, data: updateData });

    const ticketNo = "incidentNo" in updated ? updated.incidentNo : updated.requestNo;

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: priorityChanged ? "TICKET_PRIORITY_CHANGED" : "TICKET_UPDATED",
      entityType: kind === "INCIDENT" ? "incident" : "service_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        ticketNo,
        previousPriority: existing.priority,
        newPriority: updated.priority,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return { ...updated, ticketNo, ticketKind: kind };
  });
}

// ============================================================================
// Ticket Assignment / Reassignment (Dispatcher capability: m3.ticket.assign)
// ============================================================================

export async function assignTicket(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kind: TicketKind,
  input: {
    readonly ticketId: string;
    readonly assignedToId: string;
    readonly notes?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M3",
    targetResource: kind === "INCIDENT" ? "incident" : "service_request",
    action: "update",
  });
  requirePermission(ctx, "m3.ticket.assign");

  return prisma.$transaction(async (tx) => {
    const existing =
      kind === "INCIDENT"
        ? await tx.incident.findFirst({
            where: { id: input.ticketId, organizationId: ctx.organizationId },
          })
        : await tx.serviceRequest.findFirst({
            where: { id: input.ticketId, organizationId: ctx.organizationId },
          });

    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "TICKET_NOT_FOUND",
        message: "Tiket tidak ditemukan.",
      });
    }

    assertUnitScope(ctx, existing.orgUnitId);
    assertOptimisticVersion(existing.version, input.version, "tiket");

    if (existing.status === "RESOLVED" || existing.status === "CLOSED") {
      throw new AppError({
        statusCode: 422,
        code: "TICKET_ALREADY_RESOLVED",
        message: "Tiket yang sudah RESOLVED atau CLOSED tidak dapat ditugaskan tanpa dibuka kembali.",
      });
    }

    // Validate technician eligibility within same org & unit scope
    const assignee = await tx.user.findFirst({
      where: {
        id: input.assignedToId,
        organizationId: ctx.organizationId,
        status: "ACTIVE",
      },
      include: {
        userRoles: {
          where: { revokedAt: null },
          include: { role: true },
        },
      },
    });

    if (!assignee) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_ASSIGNEE",
        message: "Teknisi tujuan tidak ditemukan atau berstatus nonaktif.",
      });
    }

    const eligibleForUnit = assignee.userRoles.some(
      (ur) =>
        (ur.role.code === "TECHNICIAN" || ur.role.code === "LAB_HEAD") &&
        (ur.unitId === existing.orgUnitId || ur.unitId === null),
    );
    if (!eligibleForUnit) {
      throw new AppError({
        statusCode: 422,
        code: "INELIGIBLE_TECHNICIAN",
        message:
          "Pengguna tujuan tidak memiliki peran TECHNICIAN/LAB_HEAD aktif pada unit tiket ini.",
      });
    }

    const isReassign = Boolean(existing.assignedToId);
    const shouldTransitionToAssigned =
      existing.status === "NEW" ||
      existing.status === "TRIAGED" ||
      existing.status === "REOPENED";
    const nextStatus: TicketStatus = shouldTransitionToAssigned
      ? "ASSIGNED"
      : existing.status;
    const now = new Date();

    const updateData = {
      assignedToId: assignee.id,
      status: nextStatus,
      firstRespondedAt: existing.firstRespondedAt ?? now,
      version: { increment: 1 },
    };

    const updated =
      kind === "INCIDENT"
        ? await tx.incident.update({ where: { id: existing.id }, data: updateData })
        : await tx.serviceRequest.update({ where: { id: existing.id }, data: updateData });

    await tx.incidentAssignment.create({
      data: {
        ...(kind === "INCIDENT"
          ? { incidentId: existing.id }
          : { serviceRequestId: existing.id }),
        assignedToId: assignee.id,
        assignedById: ctx.userId,
        notes: input.notes?.trim() || null,
        assignedAt: now,
      },
    });

    if (nextStatus !== existing.status) {
      await tx.incidentStatusHistory.create({
        data: {
          ...(kind === "INCIDENT"
            ? { incidentId: existing.id }
            : { serviceRequestId: existing.id }),
          actorId: ctx.userId,
          fromStatus: existing.status,
          toStatus: nextStatus,
          reason:
            input.notes?.trim() ||
            `Tiket ditugaskan kepada ${assignee.fullName}.`,
          changedAt: now,
        },
      });
    }

    const ticketNo = "incidentNo" in updated ? updated.incidentNo : updated.requestNo;
    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: isReassign ? "TICKET_REASSIGNED" : "TICKET_ASSIGNED",
      entityType: kind === "INCIDENT" ? "incident" : "service_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        ticketNo,
        previousAssigneeId: existing.assignedToId,
        assignedToId: assignee.id,
        status: updated.status,
      },
      dataClassification: updated.dataClassification,
    });

    return { ...updated, ticketNo, ticketKind: kind };
  });
}

// ============================================================================
// Ticket 8-State Lifecycle Transition (with SLA Pause/Resume & SOD-06 Closure Gate)
// ============================================================================

export async function transitionTicketStatus(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kind: TicketKind,
  input: {
    readonly ticketId: string;
    readonly toStatus: TicketStatus;
    readonly reason?: string | null;
    readonly resolutionCategory?: string | null;
    readonly resolutionSummary?: string | null;
    readonly version: number;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M3",
    targetResource: kind === "INCIDENT" ? "incident" : "service_request",
    action: "update",
  });

  return prisma.$transaction(async (tx) => {
    const include = {
      slaDefinition: { include: { calendar: true } },
    };
    const existing =
      kind === "INCIDENT"
        ? await tx.incident.findFirst({
            where: { id: input.ticketId, organizationId: ctx.organizationId },
            include,
          })
        : await tx.serviceRequest.findFirst({
            where: { id: input.ticketId, organizationId: ctx.organizationId },
            include,
          });

    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "TICKET_NOT_FOUND",
        message: "Tiket tidak ditemukan.",
      });
    }

    assertTicketReadAccess(ctx, existing);
    assertOptimisticVersion(existing.version, input.version, "tiket");
    assertValidTicketTransition(existing.status, input.toStatus);

    const isDispatcher = ctx.permissions.has("m3.ticket.assign");
    const isAssignedTech = existing.assignedToId === ctx.userId;
    const isRequesterOwner = existing.requesterId === ctx.userId;

    // Fine-grained RBAC & ownership enforcement per target state
    switch (input.toStatus) {
      case "TRIAGED":
        requirePermission(ctx, "m3.ticket.assign");
        break;
      case "ASSIGNED":
        throw new AppError({
          statusCode: 422,
          code: "USE_ASSIGN_ENDPOINT",
          message: "Gunakan endpoint penugasan (/assign) untuk menetapkan teknisi dan mengubah status ke ASSIGNED.",
        });
      case "IN_PROGRESS":
      case "PENDING":
        requirePermission(ctx, "m3.ticket.update");
        if (!isDispatcher && !isAssignedTech) {
          throw new AppError({
            statusCode: 403,
            code: "TICKET_NOT_ASSIGNED_TO_ACTOR",
            message: "Hanya teknisi yang ditugaskan atau Dispatcher yang dapat memproses tiket ini.",
          });
        }
        break;
      case "RESOLVED":
        requirePermission(ctx, "m3.ticket.resolve");
        if (!isDispatcher && !isAssignedTech) {
          throw new AppError({
            statusCode: 403,
            code: "TICKET_NOT_ASSIGNED_TO_ACTOR",
            message: "Hanya teknisi yang ditugaskan atau Dispatcher yang dapat menyelesaikan tiket ini.",
          });
        }
        assertTicketResolutionGate({
          resolutionCategory: input.resolutionCategory ?? existing.resolutionCategory,
          resolutionSummary: input.resolutionSummary ?? existing.resolutionSummary,
        });
        break;
      case "CLOSED":
        requirePermission(ctx, "m3.ticket.verify");
        if (!isDispatcher && !isRequesterOwner) {
          throw new AppError({
            statusCode: 403,
            code: "CLOSURE_VERIFICATION_FORBIDDEN",
            message: "Penutupan tiket hanya dapat diverifikasi oleh Requester pemilik tiket atau Kepala Lab.",
          });
        }
        // Double-enforce SOD-06 on every closure path
        assertTicketResolutionGate({
          resolutionCategory: input.resolutionCategory ?? existing.resolutionCategory,
          resolutionSummary: input.resolutionSummary ?? existing.resolutionSummary,
        });
        break;
      case "REOPENED":
        requirePermission(ctx, "m3.ticket.verify");
        if (!isDispatcher && !isRequesterOwner) {
          throw new AppError({
            statusCode: 403,
            code: "REOPEN_FORBIDDEN",
            message: "Hanya Requester pemilik tiket atau Kepala Lab yang dapat membuka kembali tiket.",
          });
        }
        assertReopenReason(input.reason);
        break;
      default:
        throw new AppError({
          statusCode: 422,
          code: "INVALID_TICKET_TRANSITION",
          message: "Status tujuan tidak valid.",
        });
    }

    const now = new Date();
    let slaPausedAt = existing.slaPausedAt;
    let slaPausedSeconds = existing.slaPausedSeconds;
    let slaResolutionDue = existing.slaResolutionDue;

    // BR-RULE-10: Pause SLA clock when entering PENDING; resume when leaving PENDING
    if (input.toStatus === "PENDING") {
      slaPausedAt = now;
    } else if (existing.status === "PENDING" && input.toStatus === "IN_PROGRESS" && existing.slaPausedAt) {
      const adj = computeSlaResumeAdjustment({
        currentResolutionDue: existing.slaResolutionDue,
        pausedAt: existing.slaPausedAt,
        resumedAt: now,
        calendar: toOperationalCalendar(existing.slaDefinition.calendar),
      });
      slaPausedSeconds += adj.addedPausedSeconds;
      slaResolutionDue = adj.newResolutionDue;
      slaPausedAt = null;
    }

    const updateData = {
      status: input.toStatus,
      slaPausedAt,
      slaPausedSeconds,
      slaResolutionDue,
      firstRespondedAt:
        existing.firstRespondedAt ??
        (input.toStatus === "TRIAGED" || input.toStatus === "IN_PROGRESS"
          ? now
          : null),
      resolvedAt:
        input.toStatus === "RESOLVED"
          ? now
          : input.toStatus === "REOPENED"
            ? null
            : existing.resolvedAt,
      closedAt:
        input.toStatus === "CLOSED"
          ? now
          : input.toStatus === "REOPENED"
            ? null
            : existing.closedAt,
      resolutionCategory:
        input.resolutionCategory?.trim() ?? existing.resolutionCategory,
      resolutionSummary:
        input.resolutionSummary?.trim() ?? existing.resolutionSummary,
      version: { increment: 1 },
    };

    const updated =
      kind === "INCIDENT"
        ? await tx.incident.update({ where: { id: existing.id }, data: updateData })
        : await tx.serviceRequest.update({ where: { id: existing.id }, data: updateData });

    await tx.incidentStatusHistory.create({
      data: {
        ...(kind === "INCIDENT"
          ? { incidentId: existing.id }
          : { serviceRequestId: existing.id }),
        actorId: ctx.userId,
        fromStatus: existing.status,
        toStatus: input.toStatus,
        reason:
          input.reason?.trim() ||
          input.resolutionSummary?.trim() ||
          `Status berubah dari ${existing.status} ke ${input.toStatus}.`,
        changedAt: now,
      },
    });

    const ticketNo = "incidentNo" in updated ? updated.incidentNo : updated.requestNo;
    const auditAction =
      input.toStatus === "CLOSED"
        ? "TICKET_CLOSED"
        : input.toStatus === "RESOLVED"
          ? "TICKET_RESOLVED"
          : input.toStatus === "REOPENED"
            ? "TICKET_REOPENED"
            : "TICKET_STATUS_CHANGED";

    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: auditAction,
      entityType: kind === "INCIDENT" ? "incident" : "service_request",
      entityId: updated.id,
      orgUnitId: updated.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        ticketNo,
        fromStatus: existing.status,
        toStatus: updated.status,
        slaPausedSeconds: updated.slaPausedSeconds,
        version: updated.version,
      },
      dataClassification: updated.dataClassification,
    });

    return { ...updated, ticketNo, ticketKind: kind };
  });
}

// ============================================================================
// Ticket Comments & Worklogs (Strict Internal Note Separation)
// ============================================================================

export async function addTicketComment(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kind: TicketKind,
  input: {
    readonly ticketId: string;
    readonly body: string;
    readonly isInternal?: boolean;
    readonly isWorklog?: boolean;
    readonly durationMinutes?: number | null;
    readonly correlationId: string;
  },
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M3",
    targetResource: kind === "INCIDENT" ? "incident" : "service_request",
    action: "create",
  });
  requirePermission(ctx, "m3.ticket.comment");

  const bodyText = input.body.trim();
  if (bodyText.length < 2) {
    throw new AppError({
      statusCode: 422,
      code: "EMPTY_COMMENT",
      message: "Isi komentar minimal 2 karakter.",
    });
  }

  const isInternal = Boolean(input.isInternal);
  const isWorklog = Boolean(input.isWorklog);

  if ((isInternal || isWorklog) && !ctx.permissions.has("m3.ticket.internal_note")) {
    throw new AppError({
      statusCode: 403,
      code: "INTERNAL_NOTE_FORBIDDEN",
      message: "Peran Anda tidak diizinkan menambahkan catatan internal atau worklog teknis.",
    });
  }

  if (
    input.durationMinutes !== undefined &&
    input.durationMinutes !== null &&
    (!Number.isInteger(input.durationMinutes) || input.durationMinutes < 0)
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_WORKLOG_DURATION",
      message: "Durasi worklog harus berupa bilangan bulat >= 0 menit.",
    });
  }

  return prisma.$transaction(async (tx) => {
    const existing =
      kind === "INCIDENT"
        ? await tx.incident.findFirst({
            where: { id: input.ticketId, organizationId: ctx.organizationId },
            select: {
              id: true,
              incidentNo: true,
              orgUnitId: true,
              requesterId: true,
              dataClassification: true,
            },
          })
        : await tx.serviceRequest.findFirst({
            where: { id: input.ticketId, organizationId: ctx.organizationId },
            select: {
              id: true,
              requestNo: true,
              orgUnitId: true,
              requesterId: true,
              dataClassification: true,
            },
          });

    if (!existing) {
      throw new AppError({
        statusCode: 404,
        code: "TICKET_NOT_FOUND",
        message: "Tiket tidak ditemukan.",
      });
    }

    assertTicketReadAccess(ctx, existing);

    const created = await tx.incidentComment.create({
      data: {
        ...(kind === "INCIDENT"
          ? { incidentId: existing.id }
          : { serviceRequestId: existing.id }),
        authorId: ctx.userId,
        body: bodyText,
        isInternal,
        isWorklog,
        durationMinutes: isWorklog ? input.durationMinutes ?? 0 : null,
      },
      include: {
        author: { select: { id: true, fullName: true } },
      },
    });

    const ticketNo = "incidentNo" in existing ? existing.incidentNo : existing.requestNo;
    await recordAuditEvent(tx, {
      actorId: ctx.userId,
      actorRoleContext: ctx.roleCodes.join(","),
      action: isWorklog ? "TICKET_WORKLOG_ADDED" : "TICKET_COMMENT_ADDED",
      entityType: kind === "INCIDENT" ? "incident" : "service_request",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      correlationId: input.correlationId,
      metadata: {
        ticketNo,
        commentId: created.id,
        isInternal,
        isWorklog,
      },
      dataClassification: existing.dataClassification,
    });

    return created;
  });
}

// ============================================================================
// Private Evidence Attachment Integration (Reuses Sprint 1 StorageAdapter!)
// ============================================================================

export async function attachTicketEvidence(
  prisma: PrismaClient,
  ctx: AuthenticatedContext,
  kind: TicketKind,
  input: {
    readonly ticketId: string;
    readonly title: string;
    readonly fileName: string;
    readonly mimeType: string;
    readonly buffer: Buffer;
    readonly ipAddress?: string | null;
    readonly correlationId: string;
  },
  storage: StorageAdapter = createStorageAdapter(),
) {
  assertAuditorIndependence({
    actorRoles: ctx.roleCodes,
    targetModule: "M3",
    targetResource: "evidence",
    action: "create",
  });

  const existing =
    kind === "INCIDENT"
      ? await prisma.incident.findFirst({
          where: { id: input.ticketId, organizationId: ctx.organizationId },
          select: {
            id: true,
            orgUnitId: true,
            requesterId: true,
            dataClassification: true,
          },
        })
      : await prisma.serviceRequest.findFirst({
          where: { id: input.ticketId, organizationId: ctx.organizationId },
          select: {
            id: true,
            orgUnitId: true,
            requesterId: true,
            dataClassification: true,
          },
        });

  if (!existing) {
    throw new AppError({
      statusCode: 404,
      code: "TICKET_NOT_FOUND",
      message: "Tiket tidak ditemukan.",
    });
  }

  assertTicketReadAccess(ctx, existing);

  return uploadEvidence(
    prisma,
    ctx,
    {
      title: input.title,
      evidenceType: kind === "INCIDENT" ? "INCIDENT_ATTACHMENT" : "REQUEST_ATTACHMENT",
      entityType: kind === "INCIDENT" ? "incident" : "service_request",
      entityId: existing.id,
      orgUnitId: existing.orgUnitId,
      sensitivityLevel: "RESTRICTED",
      fileName: input.fileName,
      mimeType: input.mimeType,
      buffer: input.buffer,
      ipAddress: input.ipAddress,
      dataClassification: existing.dataClassification,
      correlationId: input.correlationId,
    },
    storage,
  );
}
