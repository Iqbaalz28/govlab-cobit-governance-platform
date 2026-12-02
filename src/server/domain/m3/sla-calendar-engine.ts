import { AppError } from "@/lib/errors/app-error";
import type {
  CalendarException,
  CalendarHoliday,
  WorkingHourSlot,
} from "@/server/domain/m2/service-rules";

/**
 * M3 Calendar-Aware Operational SLA Deadline Engine (design/02_FINAL_SRS.md BR-RULE-10)
 *
 * Computes operational sla_response_due and sla_resolution_due timestamps in UTC
 * honoring the service calendar's IANA timezone, operating days/hours, holidays,
 * and exception overrides.
 *
 * NOTE: Strictly limited to operational ticket deadline calculation in M3.
 * SLA compliance analytics, breach scoring, and KPI reporting belong to M8 (Sprint 8).
 */

export interface OperationalCalendarInput {
  readonly timezone: string;
  readonly workingHours: ReadonlyArray<WorkingHourSlot>;
  readonly holidays: ReadonlyArray<CalendarHoliday>;
  readonly exceptions: ReadonlyArray<CalendarException>;
}

interface LocalDateParts {
  readonly isoDate: string; // YYYY-MM-DD
  readonly dayOfWeek: number; // 0..6
  readonly minuteOfDay: number; // 0..1439
}

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function parseHhmmToMinute(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function getLocalParts(utcDate: Date, timezone: string): LocalDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(utcDate);
  let year = "1970";
  let month = "01";
  let day = "01";
  let weekday = "Thu";
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
    else if (part.type === "weekday") weekday = part.value;
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
  }

  return {
    isoDate: `${year}-${month}-${day}`,
    dayOfWeek: WEEKDAY_MAP[weekday] ?? 0,
    minuteOfDay: hour * 60 + minute,
  };
}

function getOperatingWindowsForDate(
  isoDate: string,
  dayOfWeek: number,
  calendar: OperationalCalendarInput,
): Array<{ readonly start: number; readonly end: number }> {
  // 1. Check explicit calendar exception first (overrides holidays and default schedule)
  const exception = calendar.exceptions.find((e) => e.date === isoDate);
  if (exception) {
    if (exception.closed || !exception.startTime || !exception.endTime) {
      return [];
    }
    return [
      {
        start: parseHhmmToMinute(exception.startTime),
        end: parseHhmmToMinute(exception.endTime),
      },
    ];
  }

  // 2. Check holidays
  if (calendar.holidays.some((h) => h.date === isoDate)) {
    return [];
  }

  // 3. Regular operating hours for this day of week, sorted ascending
  return calendar.workingHours
    .filter((slot) => slot.dayOfWeek === dayOfWeek)
    .map((slot) => ({
      start: parseHhmmToMinute(slot.startTime),
      end: parseHhmmToMinute(slot.endTime),
    }))
    .sort((a, b) => a.start - b.start);
}

/**
 * Advances a UTC start timestamp by `targetMinutes` of active business time
 * according to the provided Service Calendar.
 */
export function calculateCalendarDeadline(
  startUtc: Date,
  targetMinutes: number,
  calendar: OperationalCalendarInput,
): Date {
  if (!Number.isFinite(targetMinutes) || targetMinutes <= 0) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SLA_TARGET",
      message: "Target SLA harus berupa menit positif.",
    });
  }

  if (calendar.workingHours.length === 0) {
    throw new AppError({
      statusCode: 422,
      code: "EMPTY_WORKING_HOURS",
      message: "Kalender layanan tidak memiliki jam operasional aktif.",
    });
  }

  let cursorMs = startUtc.getTime();
  let remainingMinutes = Math.ceil(targetMinutes);

  // Safety guard: max 365 days lookahead to avoid infinite loops on misconfigured calendars
  const maxCursorMs = cursorMs + 365 * 24 * 60 * 60 * 1000;

  while (remainingMinutes > 0) {
    if (cursorMs > maxCursorMs) {
      throw new AppError({
        statusCode: 422,
        code: "CALENDAR_DEADLINE_UNRESOLVABLE",
        message: "Tidak dapat menghitung tenggat SLA dalam rentang 365 hari pada kalender ini.",
      });
    }

    const local = getLocalParts(new Date(cursorMs), calendar.timezone);
    const windows = getOperatingWindowsForDate(
      local.isoDate,
      local.dayOfWeek,
      calendar,
    );

    const activeWindow = windows.find(
      (w) => local.minuteOfDay >= w.start && local.minuteOfDay < w.end,
    );

    if (activeWindow) {
      const availableInWindow = activeWindow.end - local.minuteOfDay;
      const consume = Math.min(remainingMinutes, availableInWindow);
      cursorMs += consume * 60_000;
      remainingMinutes -= consume;
      continue;
    }

    // Check if there is a later window today
    const nextWindowToday = windows.find((w) => w.start > local.minuteOfDay);
    if (nextWindowToday) {
      const jumpMinutes = nextWindowToday.start - local.minuteOfDay;
      cursorMs += jumpMinutes * 60_000;
      continue;
    }

    // Otherwise jump to start of next local day (00:00)
    const minutesUntilNextDay = 1440 - local.minuteOfDay;
    cursorMs += minutesUntilNextDay * 60_000;
  }

  return new Date(cursorMs);
}

/**
 * Computes elapsed paused seconds when resuming a PENDING ticket and extends
 * slaResolutionDue cleanly along the operating calendar.
 */
export function computeSlaResumeAdjustment(params: {
  readonly currentResolutionDue: Date;
  readonly pausedAt: Date;
  readonly resumedAt: Date;
  readonly calendar: OperationalCalendarInput;
}): { readonly addedPausedSeconds: number; readonly newResolutionDue: Date } {
  const diffMs = Math.max(0, params.resumedAt.getTime() - params.pausedAt.getTime());
  const addedPausedSeconds = Math.floor(diffMs / 1000);
  if (addedPausedSeconds < 60) {
    return {
      addedPausedSeconds,
      newResolutionDue: new Date(
        params.currentResolutionDue.getTime() + addedPausedSeconds * 1000,
      ),
    };
  }
  const addedMinutes = Math.ceil(addedPausedSeconds / 60);
  return {
    addedPausedSeconds,
    newResolutionDue: calculateCalendarDeadline(
      params.currentResolutionDue,
      addedMinutes,
      params.calendar,
    ),
  };
}
