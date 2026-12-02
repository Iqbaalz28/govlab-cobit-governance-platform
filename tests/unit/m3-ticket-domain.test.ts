import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors/app-error";
import {
  assertReopenReason,
  assertTicketResolutionGate,
  assertValidTicketTransition,
  computeTicketPriority,
  formatTicketNumber,
} from "@/server/domain/m3/ticket-rules";
import {
  calculateCalendarDeadline,
  computeSlaResumeAdjustment,
  type OperationalCalendarInput,
} from "@/server/domain/m3/sla-calendar-engine";

describe("M3 Ticket Domain Rules (BR-RULE-09, BR-RULE-11, SOD-06, 8-State Machine)", () => {
  it("computes deterministic priority matrix per BR-RULE-09", () => {
    expect(computeTicketPriority("HIGH", "HIGH")).toBe("CRITICAL");
    expect(computeTicketPriority("CRITICAL", "LOW")).toBe("CRITICAL");
    expect(computeTicketPriority("LOW", "CRITICAL")).toBe("CRITICAL");
    expect(computeTicketPriority("HIGH", "MEDIUM")).toBe("HIGH");
    expect(computeTicketPriority("MEDIUM", "HIGH")).toBe("HIGH");
    expect(computeTicketPriority("MEDIUM", "MEDIUM")).toBe("MEDIUM");
    expect(computeTicketPriority("HIGH", "LOW")).toBe("MEDIUM");
    expect(computeTicketPriority("LOW", "HIGH")).toBe("MEDIUM");
    expect(computeTicketPriority("LOW", "MEDIUM")).toBe("LOW");
    expect(computeTicketPriority("MEDIUM", "LOW")).toBe("LOW");
    expect(computeTicketPriority("LOW", "LOW")).toBe("LOW");
  });

  it("formats distinct ticket numbers for INCIDENT (INC) and SERVICE_REQUEST (SRQ)", () => {
    expect(formatTicketNumber("INCIDENT", 2026, 1)).toBe("INC-2026-0001");
    expect(formatTicketNumber("SERVICE_REQUEST", 2026, 42)).toBe("SRQ-2026-0042");
    expect(() => formatTicketNumber("INCIDENT", 2026, 0)).toThrow(AppError);
    expect(() => formatTicketNumber("INCIDENT", 2026, -3)).toThrow(AppError);
  });

  it("enforces exact 8-state ticket machine transitions", () => {
    expect(() => assertValidTicketTransition("NEW", "TRIAGED")).not.toThrow();
    expect(() => assertValidTicketTransition("NEW", "ASSIGNED")).not.toThrow();
    expect(() => assertValidTicketTransition("TRIAGED", "ASSIGNED")).not.toThrow();
    expect(() => assertValidTicketTransition("ASSIGNED", "IN_PROGRESS")).not.toThrow();
    expect(() => assertValidTicketTransition("ASSIGNED", "PENDING")).not.toThrow();
    expect(() => assertValidTicketTransition("IN_PROGRESS", "PENDING")).not.toThrow();
    expect(() => assertValidTicketTransition("PENDING", "IN_PROGRESS")).not.toThrow();
    expect(() => assertValidTicketTransition("IN_PROGRESS", "RESOLVED")).not.toThrow();
    expect(() => assertValidTicketTransition("RESOLVED", "CLOSED")).not.toThrow();
    expect(() => assertValidTicketTransition("RESOLVED", "REOPENED")).not.toThrow();
    expect(() => assertValidTicketTransition("CLOSED", "REOPENED")).not.toThrow();
    expect(() => assertValidTicketTransition("REOPENED", "IN_PROGRESS")).not.toThrow();

    // Disallowed transitions
    expect(() => assertValidTicketTransition("NEW", "NEW")).toThrow(AppError);
    expect(() => assertValidTicketTransition("NEW", "CLOSED")).toThrow(AppError);
    expect(() => assertValidTicketTransition("NEW", "RESOLVED")).toThrow(AppError);
    expect(() => assertValidTicketTransition("PENDING", "RESOLVED")).toThrow(AppError);
    expect(() => assertValidTicketTransition("ASSIGNED", "CLOSED")).toThrow(AppError);
    expect(() => assertValidTicketTransition("CLOSED", "IN_PROGRESS")).toThrow(AppError);
  });

  it("enforces BR-RULE-11 and SOD-06 resolution gate (empty, <10 chars, exact 10 chars) and reopen reason", () => {
    // Missing category
    expect(() =>
      assertTicketResolutionGate({
        resolutionCategory: "",
        resolutionSummary: "Switch port diganti dan normal.",
      }),
    ).toThrow(AppError);

    // Empty / <10 chars summary blocked by SOD-06
    expect(() =>
      assertTicketResolutionGate({
        resolutionCategory: "Hardware",
        resolutionSummary: "",
      }),
    ).toThrow(AppError);
    expect(() =>
      assertTicketResolutionGate({
        resolutionCategory: "Hardware",
        resolutionSummary: "123456789", // 9 chars
      }),
    ).toThrow(AppError);

    // Exact 10 chars passes
    expect(() =>
      assertTicketResolutionGate({
        resolutionCategory: "Hardware",
        resolutionSummary: "1234567890", // exactly 10 chars
      }),
    ).not.toThrow();

    // Reopen reason
    expect(() => assertReopenReason("no")).toThrow(AppError);
    expect(assertReopenReason("  Masalah kambuh lagi  ")).toBe("Masalah kambuh lagi");
  });
});

describe("M3 Calendar-Aware Operational SLA Engine (BR-RULE-10)", () => {
  const standardWibCalendar: OperationalCalendarInput = {
    timezone: "Asia/Jakarta", // UTC+7
    workingHours: [
      { dayOfWeek: 1, startTime: "08:00", endTime: "17:00" },
      { dayOfWeek: 2, startTime: "08:00", endTime: "17:00" },
      { dayOfWeek: 3, startTime: "08:00", endTime: "17:00" },
      { dayOfWeek: 4, startTime: "08:00", endTime: "17:00" },
      { dayOfWeek: 5, startTime: "08:00", endTime: "17:00" },
    ],
    holidays: [{ date: "2026-12-08", name: "Libur Uji" }], // Tuesday
    exceptions: [
      {
        date: "2026-12-09", // Wednesday half-day
        closed: false,
        startTime: "08:00",
        endTime: "12:00",
        reason: "Setengah hari",
      },
      {
        date: "2026-12-10", // Thursday closed exception
        closed: true,
        reason: "Tutup pemeliharaan gedung",
      },
    ],
  };

  it("adds business minutes within same day and rolls over overnight & weekends", () => {
    // Monday 2026-12-07 09:00 WIB = 02:00 UTC + 30 min -> 09:30 WIB (02:30 UTC)
    const sameDay = calculateCalendarDeadline(
      new Date("2026-12-07T02:00:00Z"),
      30,
      standardWibCalendar,
    );
    expect(sameDay.toISOString()).toBe("2026-12-07T02:30:00.000Z");

    // Friday 2026-12-04 16:30 WIB (09:30 UTC) + 60 min:
    // 30 min Friday (16:30-17:00) + skip Sat/Sun + 30 min Monday 08:00-08:30 WIB (01:30 UTC)
    const overWeekend = calculateCalendarDeadline(
      new Date("2026-12-04T09:30:00Z"),
      60,
      standardWibCalendar,
    );
    expect(overWeekend.toISOString()).toBe("2026-12-07T01:30:00.000Z");
  });

  it("skips holidays and respects open/closed calendar exceptions", () => {
    // Monday 2026-12-07 16:30 WIB (09:30 UTC) + 300 min (5h):
    // 30m Mon (16:30-17:00) -> skip Tue 12-08 holiday -> 240m Wed 12-09 exception (08:00-12:00)
    // -> skip Thu 12-10 closed exception -> 30m Fri 12-11 (08:00-08:30 WIB = 01:30 UTC)
    const acrossHolidayAndExceptions = calculateCalendarDeadline(
      new Date("2026-12-07T09:30:00Z"),
      300,
      standardWibCalendar,
    );
    expect(acrossHolidayAndExceptions.toISOString()).toBe("2026-12-11T01:30:00.000Z");
  });

  it("computes SLA pause/resume adjustments and rejects invalid calendar/target inputs", () => {
    const shortPause = computeSlaResumeAdjustment({
      currentResolutionDue: new Date("2026-12-07T04:00:00Z"),
      pausedAt: new Date("2026-12-07T02:00:00Z"),
      resumedAt: new Date("2026-12-07T02:00:30Z"),
      calendar: standardWibCalendar,
    });
    expect(shortPause.addedPausedSeconds).toBe(30);
    expect(shortPause.newResolutionDue.toISOString()).toBe("2026-12-07T04:00:30.000Z");

    const longPause = computeSlaResumeAdjustment({
      currentResolutionDue: new Date("2026-12-07T04:00:00Z"), // 11:00 WIB
      pausedAt: new Date("2026-12-07T02:00:00Z"),
      resumedAt: new Date("2026-12-07T02:15:00Z"), // 15 min
      calendar: standardWibCalendar,
    });
    expect(longPause.addedPausedSeconds).toBe(900);
    expect(longPause.newResolutionDue.toISOString()).toBe("2026-12-07T04:15:00.000Z");

    expect(() =>
      calculateCalendarDeadline(new Date("2026-12-07T02:00:00Z"), 0, standardWibCalendar),
    ).toThrow(AppError);
    expect(() =>
      calculateCalendarDeadline(new Date("2026-12-07T02:00:00Z"), 30, {
        timezone: "Asia/Jakarta",
        workingHours: [],
        holidays: [],
        exceptions: [],
      }),
    ).toThrow(AppError);
  });
});
