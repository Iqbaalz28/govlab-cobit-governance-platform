import type { ServiceStatus } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";

/**
 * M2 Service Catalog, Service Calendar & SLA Definition Domain Rules
 * Authority: design/02_FINAL_SRS.md BR-RULE-08 & design/03_USE_CASES_AND_WORKFLOWS.md WF-04.
 *
 * NOTE: M2 manages SLA definitions and their binding to services and service calendars ONLY.
 * SLA breach monitoring and KPI scoring belong strictly to M8 (Sprint 8).
 */

const SERVICE_CODE_REGEX = /^[A-Z0-9][A-Z0-9._-]{1,31}$/;
const SLA_CODE_REGEX = /^[A-Z0-9][A-Z0-9._-]{1,39}$/;
const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export interface WorkingHourSlot {
  readonly dayOfWeek: number; // 0 (Sunday) .. 6 (Saturday)
  readonly startTime: string; // HH:MM
  readonly endTime: string;   // HH:MM
}

export interface CalendarHoliday {
  readonly date: string; // YYYY-MM-DD
  readonly name: string;
}

export interface CalendarException {
  readonly date: string;      // YYYY-MM-DD
  readonly closed: boolean;
  readonly startTime?: string;
  readonly endTime?: string;
  readonly reason: string;
}

export const ALLOWED_SERVICE_TRANSITIONS: Readonly<
  Record<ServiceStatus, ReadonlyArray<ServiceStatus>>
> = {
  DRAFT: ["ACTIVE", "RETIRED"],
  ACTIVE: ["INACTIVE", "RETIRED"],
  INACTIVE: ["ACTIVE", "RETIRED"],
  RETIRED: [],
};

export function normalizeServiceCode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase();
  if (!SERVICE_CODE_REGEX.test(normalized)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SERVICE_CODE",
      message:
        "Kode layanan harus 2–32 karakter alfanumerik huruf besar, titik, tanda hubung, atau garis bawah.",
      details: [{ field: "code", issue: "Format kode layanan tidak valid" }],
    });
  }
  return normalized;
}

export function normalizeSlaCode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase();
  if (!SLA_CODE_REGEX.test(normalized)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SLA_CODE",
      message:
        "Kode SLA harus 2–40 karakter alfanumerik huruf besar, titik, tanda hubung, atau garis bawah.",
      details: [{ field: "slaCode", issue: "Format kode SLA tidak valid" }],
    });
  }
  return normalized;
}

export function assertValidServiceTransition(
  from: ServiceStatus,
  to: ServiceStatus,
): void {
  if (from === to) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SERVICE_TRANSITION",
      message: `Layanan sudah berstatus ${to}.`,
    });
  }
  const allowed = ALLOWED_SERVICE_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SERVICE_TRANSITION",
      message:
        from === "RETIRED"
          ? "Layanan berstatus RETIRED bersifat terminal dan tidak dapat diubah kembali."
          : `Transisi status layanan dari ${from} ke ${to} tidak diizinkan.`,
      details: [
        {
          field: "toStatus",
          issue: `Allowed transitions from ${from}: ${allowed.join(", ") || "none (terminal)"}`,
        },
      ],
    });
  }
}

export function assertValidIanaTimezone(timezone: string): string {
  const trimmed = timezone.trim();
  if (!trimmed) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TIMEZONE",
      message: "Zona waktu IANA wajib diisi (mis. Asia/Jakarta).",
    });
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
  } catch {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TIMEZONE",
      message: `Zona waktu "${trimmed}" bukan pengenal IANA yang valid.`,
      details: [{ field: "timezone", issue: "Invalid IANA timezone" }],
    });
  }
  return trimmed;
}

function parseMinutes(hhmm: string, field: string): number {
  const match = TIME_HHMM_REGEX.exec(hhmm);
  if (!match) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TIME_RANGE",
      message: `Format jam "${hhmm}" tidak valid; gunakan format 24-jam HH:MM.`,
      details: [{ field, issue: "Expected HH:MM" }],
    });
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function validateWorkingHoursSchedule(
  slots: ReadonlyArray<WorkingHourSlot>,
): ReadonlyArray<WorkingHourSlot> {
  if (slots.length === 0) {
    throw new AppError({
      statusCode: 422,
      code: "EMPTY_WORKING_HOURS",
      message: "Kalender layanan harus memiliki minimal satu jadwal jam operasional.",
      details: [{ field: "workingHours", issue: "At least one operating slot required" }],
    });
  }

  const byDay = new Map<number, Array<{ start: number; end: number }>>();

  for (const slot of slots) {
    if (!Number.isInteger(slot.dayOfWeek) || slot.dayOfWeek < 0 || slot.dayOfWeek > 6) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_OPERATING_DAY",
        message: "Hari operasional harus bernilai 0 (Minggu) hingga 6 (Sabtu).",
        details: [{ field: "workingHours", issue: `Invalid dayOfWeek: ${slot.dayOfWeek}` }],
      });
    }

    const start = parseMinutes(slot.startTime, "workingHours.startTime");
    const end = parseMinutes(slot.endTime, "workingHours.endTime");

    if (end <= start) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_TIME_RANGE",
        message: `Jam selesai (${slot.endTime}) harus lebih besar dari jam mulai (${slot.startTime}).`,
        details: [{ field: "workingHours", issue: "endTime must be > startTime" }],
      });
    }

    const daySlots = byDay.get(slot.dayOfWeek) ?? [];
    for (const existing of daySlots) {
      if (start < existing.end && end > existing.start) {
        throw new AppError({
          statusCode: 422,
          code: "SCHEDULE_OVERLAP",
          message: `Terjadi tumpang tindih jam operasional pada hari ke-${slot.dayOfWeek}.`,
          details: [{ field: "workingHours", issue: "Overlapping time intervals on same day" }],
        });
      }
    }
    daySlots.push({ start, end });
    byDay.set(slot.dayOfWeek, daySlots);
  }

  return slots;
}

export function validateCalendarHolidaysAndExceptions(
  holidays: ReadonlyArray<CalendarHoliday>,
  exceptions: ReadonlyArray<CalendarException>,
): void {
  const seenHolidayDates = new Set<string>();
  for (const h of holidays) {
    if (!ISO_DATE_REGEX.test(h.date) || Number.isNaN(Date.parse(`${h.date}T00:00:00Z`))) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_HOLIDAY_DATE",
        message: `Tanggal libur "${h.date}" tidak valid (gunakan YYYY-MM-DD).`,
      });
    }
    if (!h.name.trim()) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_HOLIDAY_NAME",
        message: "Nama hari libur tidak boleh kosong.",
      });
    }
    if (seenHolidayDates.has(h.date)) {
      throw new AppError({
        statusCode: 422,
        code: "DUPLICATE_HOLIDAY_DATE",
        message: `Tanggal hari libur ${h.date} tercatat ganda.`,
      });
    }
    seenHolidayDates.add(h.date);
  }

  const seenExceptionDates = new Set<string>();
  for (const ex of exceptions) {
    if (!ISO_DATE_REGEX.test(ex.date) || Number.isNaN(Date.parse(`${ex.date}T00:00:00Z`))) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_EXCEPTION_DATE",
        message: `Tanggal pengecualian "${ex.date}" tidak valid (gunakan YYYY-MM-DD).`,
      });
    }
    if (seenExceptionDates.has(ex.date)) {
      throw new AppError({
        statusCode: 422,
        code: "DUPLICATE_EXCEPTION_DATE",
        message: `Tanggal pengecualian ${ex.date} tercatat ganda.`,
      });
    }
    seenExceptionDates.add(ex.date);

    if (!ex.closed) {
      if (!ex.startTime || !ex.endTime) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_TIME_RANGE",
          message: "Pengecualian jadwal terbuka wajib menyertakan jam mulai dan jam selesai.",
        });
      }
      const start = parseMinutes(ex.startTime, "exceptions.startTime");
      const end = parseMinutes(ex.endTime, "exceptions.endTime");
      if (end <= start) {
        throw new AppError({
          statusCode: 422,
          code: "INVALID_TIME_RANGE",
          message: "Jam selesai pengecualian harus lebih besar dari jam mulai.",
        });
      }
    }
  }
}

export function assertValidSlaTargets(params: {
  readonly responseTargetMinutes: number;
  readonly resolutionTargetMinutes: number;
  readonly validFrom?: Date | null;
  readonly validUntil?: Date | null;
}): void {
  if (
    !Number.isInteger(params.responseTargetMinutes) ||
    params.responseTargetMinutes <= 0
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SLA_TARGET",
      message: "Target waktu respons SLA harus berupa bilangan bulat positif (menit).",
      details: [{ field: "responseTargetMinutes", issue: "Must be > 0" }],
    });
  }
  if (
    !Number.isInteger(params.resolutionTargetMinutes) ||
    params.resolutionTargetMinutes <= 0
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SLA_TARGET",
      message: "Target waktu penyelesaian SLA harus berupa bilangan bulat positif (menit).",
      details: [{ field: "resolutionTargetMinutes", issue: "Must be > 0" }],
    });
  }
  if (params.resolutionTargetMinutes < params.responseTargetMinutes) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SLA_TARGET",
      message:
        "Target waktu penyelesaian SLA tidak boleh lebih kecil dari target waktu respons.",
      details: [
        {
          field: "resolutionTargetMinutes",
          issue: "Must be >= responseTargetMinutes",
        },
      ],
    });
  }
  if (
    params.validFrom &&
    params.validUntil &&
    params.validUntil < params.validFrom
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SLA_VALIDITY",
      message: "Tanggal akhir berlaku SLA tidak boleh lebih awal dari tanggal mulai berlaku.",
      details: [{ field: "validUntil", issue: "Must be >= validFrom" }],
    });
  }
}
