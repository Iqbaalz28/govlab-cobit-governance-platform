import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors/app-error";
import {
  assertAssetDatesValid,
  assertAssetNotRetired,
  assertOptimisticVersion,
  assertValidAssetTransition,
  assertValidMaintenanceTransition,
  normalizeAssetTag,
  normalizeCategoryCode,
  normalizeSerialNo,
} from "@/server/domain/m2/asset-rules";
import {
  assertValidIanaTimezone,
  assertValidServiceTransition,
  assertValidSlaTargets,
  normalizeServiceCode,
  normalizeSlaCode,
  validateCalendarHolidaysAndExceptions,
  validateWorkingHoursSchedule,
} from "@/server/domain/m2/service-rules";

describe("M2 Asset & Maintenance Domain Rules", () => {
  it("validates and normalizes asset tags, category codes, and serial numbers", () => {
    expect(normalizeAssetTag(" lab01-pc-001 ")).toBe("LAB01-PC-001");
    expect(() => normalizeAssetTag("a")).toThrow(AppError);
    expect(() => normalizeAssetTag("bad tag!")).toThrow(AppError);

    expect(normalizeCategoryCode(" pc-desk ")).toBe("PC-DESK");
    expect(() => normalizeCategoryCode("x")).toThrow(AppError);
    expect(() => normalizeCategoryCode("BAD.CODE")).toThrow(AppError);

    expect(normalizeSerialNo("  SN-12345  ")).toBe("SN-12345");
    expect(normalizeSerialNo("   ")).toBeNull();
    expect(normalizeSerialNo(null)).toBeNull();
    expect(() => normalizeSerialNo("S".repeat(101))).toThrow(AppError);
  });

  it("enforces exact asset lifecycle state machine (DRAFT -> ACTIVE <-> IN_REPAIR -> RETIRED terminal)", () => {
    expect(() => assertValidAssetTransition("DRAFT", "ACTIVE")).not.toThrow();
    expect(() => assertValidAssetTransition("DRAFT", "RETIRED")).not.toThrow();
    expect(() => assertValidAssetTransition("ACTIVE", "IN_REPAIR")).not.toThrow();
    expect(() => assertValidAssetTransition("IN_REPAIR", "ACTIVE")).not.toThrow();
    expect(() => assertValidAssetTransition("ACTIVE", "RETIRED")).not.toThrow();
    expect(() => assertValidAssetTransition("IN_REPAIR", "RETIRED")).not.toThrow();

    // Disallowed transitions
    expect(() => assertValidAssetTransition("DRAFT", "IN_REPAIR")).toThrow(AppError);
    expect(() => assertValidAssetTransition("ACTIVE", "DRAFT")).toThrow(AppError);
    expect(() => assertValidAssetTransition("ACTIVE", "ACTIVE")).toThrow(AppError);
    expect(() => assertValidAssetTransition("RETIRED", "ACTIVE")).toThrow(AppError);
    expect(() => assertValidAssetTransition("RETIRED", "IN_REPAIR")).toThrow(AppError);

    expect(() => assertAssetNotRetired("ACTIVE")).not.toThrow();
    expect(() => assertAssetNotRetired("RETIRED")).toThrow(AppError);
  });

  it("validates warranty date ordering, maintenance transitions, and optimistic locking", () => {
    expect(() =>
      assertAssetDatesValid(new Date("2026-01-01"), new Date("2029-01-01")),
    ).not.toThrow();
    expect(() =>
      assertAssetDatesValid(new Date("2026-06-01"), new Date("2026-01-01")),
    ).toThrow(AppError);

    expect(() => assertValidMaintenanceTransition("SCHEDULED", "IN_PROGRESS")).not.toThrow();
    expect(() => assertValidMaintenanceTransition("SCHEDULED", "CANCELLED")).not.toThrow();
    expect(() => assertValidMaintenanceTransition("IN_PROGRESS", "COMPLETED")).not.toThrow();
    expect(() => assertValidMaintenanceTransition("SCHEDULED", "COMPLETED")).toThrow(AppError);
    expect(() => assertValidMaintenanceTransition("COMPLETED", "IN_PROGRESS")).toThrow(AppError);
    expect(() => assertValidMaintenanceTransition("CANCELLED", "SCHEDULED")).toThrow(AppError);

    expect(() => assertOptimisticVersion(2, 2, "aset")).not.toThrow();
    expect(() => assertOptimisticVersion(2, undefined, "aset")).not.toThrow();
    expect(() => assertOptimisticVersion(3, 2, "aset")).toThrow(AppError);
  });
});

describe("M2 Service Catalog, Service Calendar & SLA Definition Domain Rules", () => {
  it("validates service/SLA codes and service status transitions", () => {
    expect(normalizeServiceCode(" svc-lab-01 ")).toBe("SVC-LAB-01");
    expect(() => normalizeServiceCode("!")).toThrow(AppError);

    expect(normalizeSlaCode(" sla-high-01 ")).toBe("SLA-HIGH-01");
    expect(() => normalizeSlaCode("x")).toThrow(AppError);

    expect(() => assertValidServiceTransition("DRAFT", "ACTIVE")).not.toThrow();
    expect(() => assertValidServiceTransition("ACTIVE", "INACTIVE")).not.toThrow();
    expect(() => assertValidServiceTransition("INACTIVE", "ACTIVE")).not.toThrow();
    expect(() => assertValidServiceTransition("INACTIVE", "RETIRED")).not.toThrow();
    expect(() => assertValidServiceTransition("DRAFT", "INACTIVE")).toThrow(AppError);
    expect(() => assertValidServiceTransition("ACTIVE", "ACTIVE")).toThrow(AppError);
    expect(() => assertValidServiceTransition("RETIRED", "ACTIVE")).toThrow(AppError);
  });

  it("validates IANA timezones, detects overlapping working hours and invalid ranges", () => {
    expect(assertValidIanaTimezone("Asia/Jakarta")).toBe("Asia/Jakarta");
    expect(assertValidIanaTimezone("UTC")).toBe("UTC");
    expect(() => assertValidIanaTimezone("")).toThrow(AppError);
    expect(() => assertValidIanaTimezone("Mars/Olympus")).toThrow(AppError);

    expect(() =>
      validateWorkingHoursSchedule([
        { dayOfWeek: 1, startTime: "08:00", endTime: "12:00" },
        { dayOfWeek: 1, startTime: "13:00", endTime: "17:00" },
      ]),
    ).not.toThrow();

    expect(() => validateWorkingHoursSchedule([])).toThrow(AppError);
    expect(() =>
      validateWorkingHoursSchedule([
        { dayOfWeek: 7, startTime: "08:00", endTime: "17:00" },
      ]),
    ).toThrow(AppError);
    expect(() =>
      validateWorkingHoursSchedule([
        { dayOfWeek: 1, startTime: "17:00", endTime: "08:00" },
      ]),
    ).toThrow(AppError);
    expect(() =>
      validateWorkingHoursSchedule([
        { dayOfWeek: 1, startTime: "25:00", endTime: "26:00" },
      ]),
    ).toThrow(AppError);
    expect(() =>
      validateWorkingHoursSchedule([
        { dayOfWeek: 2, startTime: "08:00", endTime: "13:00" },
        { dayOfWeek: 2, startTime: "12:00", endTime: "17:00" },
      ]),
    ).toThrow(AppError);
  });

  it("validates calendar holidays, exceptions, and SLA target bounds", () => {
    expect(() =>
      validateCalendarHolidaysAndExceptions(
        [{ date: "2026-08-17", name: "Hari Kemerdekaan" }],
        [
          { date: "2026-12-24", closed: true, reason: "Cuti bersama" },
          {
            date: "2026-12-31",
            closed: false,
            startTime: "08:00",
            endTime: "12:00",
            reason: "Setengah hari",
          },
        ],
      ),
    ).not.toThrow();

    // Duplicate holiday
    expect(() =>
      validateCalendarHolidaysAndExceptions(
        [
          { date: "2026-08-17", name: "Libur A" },
          { date: "2026-08-17", name: "Libur B" },
        ],
        [],
      ),
    ).toThrow(AppError);

    // Invalid holiday date / empty name
    expect(() =>
      validateCalendarHolidaysAndExceptions(
        [{ date: "17-08-2026", name: "Salah Format" }],
        [],
      ),
    ).toThrow(AppError);
    expect(() =>
      validateCalendarHolidaysAndExceptions(
        [{ date: "2026-08-17", name: "   " }],
        [],
      ),
    ).toThrow(AppError);

    // Invalid exception (duplicate / open without times / end <= start)
    expect(() =>
      validateCalendarHolidaysAndExceptions([], [
        { date: "2026-12-31", closed: false, reason: "Missing hours" },
      ]),
    ).toThrow(AppError);
    expect(() =>
      validateCalendarHolidaysAndExceptions([], [
        {
          date: "2026-12-31",
          closed: false,
          startTime: "14:00",
          endTime: "12:00",
          reason: "Reversed",
        },
      ]),
    ).toThrow(AppError);

    // SLA target bounds
    expect(() =>
      assertValidSlaTargets({
        responseTargetMinutes: 30,
        resolutionTargetMinutes: 240,
        validFrom: new Date("2026-01-01"),
        validUntil: new Date("2026-12-31"),
      }),
    ).not.toThrow();
    expect(() =>
      assertValidSlaTargets({
        responseTargetMinutes: 0,
        resolutionTargetMinutes: 60,
      }),
    ).toThrow(AppError);
    expect(() =>
      assertValidSlaTargets({
        responseTargetMinutes: 120,
        resolutionTargetMinutes: 60,
      }),
    ).toThrow(AppError);
    expect(() =>
      assertValidSlaTargets({
        responseTargetMinutes: 30,
        resolutionTargetMinutes: 60,
        validFrom: new Date("2026-12-31"),
        validUntil: new Date("2026-01-01"),
      }),
    ).toThrow(AppError);
  });
});
