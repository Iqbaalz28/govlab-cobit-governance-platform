import type { PriorityLevel, TicketStatus } from "@prisma/client";
import {
  calculateBusinessMinutesBetween,
  calculatePausedBusinessMinutes,
  type OperationalCalendarInput,
  type UtcInterval,
} from "@/server/domain/m3/sla-calendar-engine";

/**
 * M8 Deterministic SLA Monitoring Engine
 *
 * Evaluates response time, resolution time, pause intervals, remaining time,
 * and breach status for Incidents and Service Requests using an explicit
 * `referenceTimestamp` (never reading wall-clock `new Date()` internally).
 */

export const SLA_MONITORING_FORMULA_VERSION = "M8-SLA-v1.0" as const;

export type SlaMonitoringStatus =
  | "NOT_STARTED"
  | "ON_TRACK"
  | "AT_RISK"
  | "BREACHED"
  | "PAUSED"
  | "COMPLETED"
  | "NOT_APPLICABLE";

export interface TicketStatusTransitionPoint {
  readonly fromStatus: TicketStatus | null;
  readonly toStatus: TicketStatus;
  readonly changedAt: Date;
}

export interface SlaCalendarOverrideRecord {
  readonly effectiveFrom: Date;
  readonly effectiveUntil: Date | null;
  readonly isActive: boolean;
  readonly calendar: OperationalCalendarInput;
}

export interface TicketSlaEvaluationInput {
  readonly ticketId: string;
  readonly ticketNo: string;
  readonly ticketKind: "INCIDENT" | "SERVICE_REQUEST";
  readonly orgUnitId: string;
  readonly serviceId: string;
  readonly priority: PriorityLevel;
  readonly status: TicketStatus;
  readonly openedAt: Date;
  readonly firstRespondedAt: Date | null;
  readonly resolvedAt: Date | null;
  readonly closedAt: Date | null;
  readonly slaResponseMinutesSnapshot: number;
  readonly slaResolutionMinutesSnapshot: number;
  readonly slaResponseDue: Date;
  readonly slaResolutionDue: Date;
  readonly slaPausedSeconds: number;
  readonly slaPausedAt: Date | null;
  readonly atRiskThresholdPct: number | null;
  readonly calendar: OperationalCalendarInput;
  readonly statusHistory: ReadonlyArray<TicketStatusTransitionPoint>;
  readonly referenceTimestamp: Date;
}

export interface TicketSlaEvaluationResult {
  readonly ticketId: string;
  readonly ticketNo: string;
  readonly ticketKind: "INCIDENT" | "SERVICE_REQUEST";
  readonly orgUnitId: string;
  readonly serviceId: string;
  readonly priority: PriorityLevel;
  readonly ticketStatus: TicketStatus;
  readonly slaStatus: SlaMonitoringStatus;
  readonly formulaVersion: string;
  readonly referenceTimestamp: string;
  readonly openedAt: string;
  readonly firstRespondedAt: string | null;
  readonly resolvedAt: string | null;
  readonly slaResponseDue: string;
  readonly slaResolutionDue: string;
  readonly responseTargetMinutes: number;
  readonly resolutionTargetMinutes: number;
  readonly responseBusinessMinutes: number | null;
  readonly elapsedBusinessMinutes: number;
  readonly pausedBusinessMinutes: number;
  readonly remainingBusinessMinutes: number;
  readonly responseBreached: boolean;
  readonly resolutionBreached: boolean;
  readonly isBreached: boolean;
  readonly isPaused: boolean;
  readonly reopenCount: number;
  readonly pauseIntervalCount: number;
  readonly atRiskThresholdPct: number | null;
  readonly responseBasisNote: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Resolves the effective OperationalCalendarInput for a given timestamp,
 * honoring date-bounded SlaCalendarOverrides when active.
 */
export function resolveEffectiveSlaCalendar(
  defaultCalendar: OperationalCalendarInput,
  overrides: ReadonlyArray<SlaCalendarOverrideRecord>,
  atUtc: Date,
): OperationalCalendarInput {
  const targetDay = atUtc.toISOString().slice(0, 10);
  const matching = overrides
    .filter((o) => {
      if (!o.isActive) return false;
      const fromDay = o.effectiveFrom.toISOString().slice(0, 10);
      const untilDay = o.effectiveUntil
        ? o.effectiveUntil.toISOString().slice(0, 10)
        : null;
      return targetDay >= fromDay && (untilDay === null || targetDay <= untilDay);
    })
    .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());

  return matching[0]?.calendar ?? defaultCalendar;
}

/**
 * Reconstructs non-overlapping PENDING pause intervals deterministically from
 * append-only `incident_status_history`. Handles multiple pause/resume cycles
 * and open PENDING intervals without double counting.
 */
export function extractPauseIntervalsFromHistory(params: {
  readonly statusHistory: ReadonlyArray<TicketStatusTransitionPoint>;
  readonly currentStatus: TicketStatus;
  readonly slaPausedAt: Date | null;
  readonly referenceTimestamp: Date;
}): Array<UtcInterval> {
  const sorted = [...params.statusHistory].sort(
    (a, b) => a.changedAt.getTime() - b.changedAt.getTime(),
  );

  const intervals: UtcInterval[] = [];
  let activePauseStart: Date | null = null;

  for (const point of sorted) {
    if (point.changedAt.getTime() > params.referenceTimestamp.getTime()) {
      break;
    }
    if (point.toStatus === "PENDING") {
      if (!activePauseStart) {
        activePauseStart = point.changedAt;
      }
    } else if (activePauseStart) {
      intervals.push({ start: activePauseStart, end: point.changedAt });
      activePauseStart = null;
    }
  }

  // If still paused as of referenceTimestamp
  if (activePauseStart) {
    intervals.push({ start: activePauseStart, end: params.referenceTimestamp });
  } else if (
    params.currentStatus === "PENDING" &&
    params.slaPausedAt &&
    params.slaPausedAt.getTime() < params.referenceTimestamp.getTime()
  ) {
    intervals.push({ start: params.slaPausedAt, end: params.referenceTimestamp });
  }

  return intervals;
}

/**
 * Pure, deterministic SLA evaluation for a single Incident or ServiceRequest.
 */
export function evaluateTicketSla(
  input: TicketSlaEvaluationInput,
): TicketSlaEvaluationResult {
  const reopenCount = input.statusHistory.filter(
    (h) =>
      h.toStatus === "REOPENED" &&
      h.changedAt.getTime() <= input.referenceTimestamp.getTime(),
  ).length;

  const baseCommon = {
    ticketId: input.ticketId,
    ticketNo: input.ticketNo,
    ticketKind: input.ticketKind,
    orgUnitId: input.orgUnitId,
    serviceId: input.serviceId,
    priority: input.priority,
    ticketStatus: input.status,
    formulaVersion: SLA_MONITORING_FORMULA_VERSION,
    referenceTimestamp: input.referenceTimestamp.toISOString(),
    openedAt: input.openedAt.toISOString(),
    firstRespondedAt: input.firstRespondedAt?.toISOString() ?? null,
    resolvedAt: input.resolvedAt?.toISOString() ?? null,
    slaResponseDue: input.slaResponseDue.toISOString(),
    slaResolutionDue: input.slaResolutionDue.toISOString(),
    responseTargetMinutes: input.slaResponseMinutesSnapshot,
    resolutionTargetMinutes: input.slaResolutionMinutesSnapshot,
    reopenCount,
    atRiskThresholdPct: input.atRiskThresholdPct,
    responseBasisNote:
      "First response tercatat pada first_responded_at saat triage/penugasan/penanganan petugas di M3.",
  };

  if (input.slaResolutionMinutesSnapshot <= 0) {
    return {
      ...baseCommon,
      slaStatus: "NOT_APPLICABLE",
      responseBusinessMinutes: null,
      elapsedBusinessMinutes: 0,
      pausedBusinessMinutes: 0,
      remainingBusinessMinutes: 0,
      responseBreached: false,
      resolutionBreached: false,
      isBreached: false,
      isPaused: false,
      pauseIntervalCount: 0,
    };
  }

  if (input.referenceTimestamp.getTime() < input.openedAt.getTime()) {
    return {
      ...baseCommon,
      slaStatus: "NOT_STARTED",
      responseBusinessMinutes: null,
      elapsedBusinessMinutes: 0,
      pausedBusinessMinutes: 0,
      remainingBusinessMinutes: input.slaResolutionMinutesSnapshot,
      responseBreached: false,
      resolutionBreached: false,
      isBreached: false,
      isPaused: false,
      pauseIntervalCount: 0,
    };
  }

  const isCompletedStatus = input.status === "RESOLVED" || input.status === "CLOSED";
  const isPaused = input.status === "PENDING";

  // Effective resolution endpoint: resolvedAt (fallback closedAt if resolvedAt missing on CLOSED), else referenceTimestamp
  const effectiveResolutionEnd = isCompletedStatus
    ? (input.resolvedAt ?? input.closedAt ?? input.referenceTimestamp)
    : input.referenceTimestamp;

  // Pause intervals reconstructed from history
  const pauseIntervals = extractPauseIntervalsFromHistory({
    statusHistory: input.statusHistory,
    currentStatus: input.status,
    slaPausedAt: input.slaPausedAt,
    referenceTimestamp: effectiveResolutionEnd,
  });

  const rawResolutionBusiness = calculateBusinessMinutesBetween(
    input.openedAt,
    effectiveResolutionEnd,
    input.calendar,
  );

  let pausedBusinessMinutes = calculatePausedBusinessMinutes({
    pauseIntervals,
    boundStart: input.openedAt,
    boundEnd: effectiveResolutionEnd,
    calendar: input.calendar,
  });

  // Fallback only when no history pause entries exist yet but slaPausedSeconds was recorded
  if (pauseIntervals.length === 0 && input.slaPausedSeconds > 0) {
    pausedBusinessMinutes = Math.min(
      rawResolutionBusiness,
      round2(input.slaPausedSeconds / 60),
    );
  }

  const elapsedBusinessMinutes = round2(
    Math.max(0, rawResolutionBusiness - pausedBusinessMinutes),
  );

  // First response business duration (excludes any pauses occurring before firstRespondedAt)
  let responseBusinessMinutes: number | null = null;
  if (input.firstRespondedAt) {
    const rawResp = calculateBusinessMinutesBetween(
      input.openedAt,
      input.firstRespondedAt,
      input.calendar,
    );
    const respPaused = calculatePausedBusinessMinutes({
      pauseIntervals,
      boundStart: input.openedAt,
      boundEnd: input.firstRespondedAt,
      calendar: input.calendar,
    });
    responseBusinessMinutes = round2(Math.max(0, rawResp - respPaused));
  }

  const responseBreached = input.firstRespondedAt
    ? input.firstRespondedAt.getTime() > input.slaResponseDue.getTime()
    : !isPaused && input.referenceTimestamp.getTime() > input.slaResponseDue.getTime();

  const resolutionBreached = isCompletedStatus
    ? effectiveResolutionEnd.getTime() > input.slaResolutionDue.getTime()
    : !isPaused && input.referenceTimestamp.getTime() > input.slaResolutionDue.getTime();

  const isBreached = responseBreached || resolutionBreached;

  // Remaining business time relative to slaResolutionDue (negative when overdue)
  let remainingBusinessMinutes = 0;
  if (isCompletedStatus) {
    remainingBusinessMinutes =
      effectiveResolutionEnd.getTime() <= input.slaResolutionDue.getTime()
        ? calculateBusinessMinutesBetween(
            effectiveResolutionEnd,
            input.slaResolutionDue,
            input.calendar,
          )
        : -calculateBusinessMinutesBetween(
            input.slaResolutionDue,
            effectiveResolutionEnd,
            input.calendar,
          );
  } else {
    const cursor = isPaused && input.slaPausedAt ? input.slaPausedAt : input.referenceTimestamp;
    remainingBusinessMinutes =
      cursor.getTime() <= input.slaResolutionDue.getTime()
        ? calculateBusinessMinutesBetween(cursor, input.slaResolutionDue, input.calendar)
        : -calculateBusinessMinutesBetween(input.slaResolutionDue, cursor, input.calendar);
  }
  remainingBusinessMinutes = round2(remainingBusinessMinutes);

  // Determine SLA status without arbitrary AT_RISK threshold!
  let slaStatus: SlaMonitoringStatus;
  if (isCompletedStatus) {
    slaStatus = resolutionBreached ? "BREACHED" : "COMPLETED";
  } else if (isPaused) {
    slaStatus = "PAUSED";
  } else if (isBreached) {
    slaStatus = "BREACHED";
  } else if (
    input.atRiskThresholdPct !== null &&
    input.slaResolutionMinutesSnapshot > 0 &&
    (elapsedBusinessMinutes / input.slaResolutionMinutesSnapshot) * 100 >=
      input.atRiskThresholdPct
  ) {
    slaStatus = "AT_RISK";
  } else {
    slaStatus = "ON_TRACK";
  }

  return {
    ...baseCommon,
    slaStatus,
    responseBusinessMinutes,
    elapsedBusinessMinutes,
    pausedBusinessMinutes,
    remainingBusinessMinutes,
    responseBreached,
    resolutionBreached,
    isBreached,
    isPaused,
    pauseIntervalCount: pauseIntervals.length,
  };
}
