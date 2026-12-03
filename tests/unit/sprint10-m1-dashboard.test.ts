import { describe, expect, it } from "vitest";
import {
  aggregateMonthlyTrend,
  assertM1DateRange,
  buildGovernanceCsvDocument,
  computeSafeRatePercentage,
  parseM1StrictDateParam,
  resolveEffectiveClassification,
  sanitizeCsvCell,
} from "@/server/domain/m1/dashboard-rules";

describe("Sprint 10 — M1 Executive Dashboard & Report Domain Rules", () => {
  it("S10-UNIT-01: parses strict calendar dates and rejects non-existent dates (2026-02-31)", () => {
    expect(parseM1StrictDateParam(undefined, "dateFrom")).toBeUndefined();
    expect(parseM1StrictDateParam("", "dateFrom")).toBeUndefined();

    const start = parseM1StrictDateParam("2026-12-01", "dateFrom", false);
    const end = parseM1StrictDateParam("2026-12-31", "dateTo", true);
    expect(start?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    expect(end?.toISOString()).toBe("2026-12-31T23:59:59.999Z");
    expect(() => assertM1DateRange(start, end)).not.toThrow();

    expect(() => parseM1StrictDateParam("2026-02-31", "dateFrom")).toThrow(
      /Tanggal kalender/,
    );
    expect(() => parseM1StrictDateParam("12/01/2026", "dateFrom")).toThrow(
      /YYYY-MM-DD/,
    );
    expect(() => assertM1DateRange(end, start)).toThrow(/dateTo/);
  });

  it("S10-UNIT-02: resolves classification isolation and simulated transparency flag (BR-RULE-04/06)", () => {
    expect(
      resolveEffectiveClassification({ organizationMode: "SYNTHETIC_DEMO" }),
    ).toEqual({
      classification: "SYNTHETIC_DEMO",
      containsSimulatedData: true,
    });

    expect(
      resolveEffectiveClassification({
        requested: "REAL",
        organizationMode: "REAL",
      }),
    ).toEqual({
      classification: "REAL",
      containsSimulatedData: false,
    });

    expect(
      resolveEffectiveClassification({
        requested: "SYNTHETIC_DEMO",
        organizationMode: "REAL",
      }),
    ).toEqual({
      classification: "SYNTHETIC_DEMO",
      containsSimulatedData: true,
    });
  });

  it("S10-UNIT-03: enforces BR-RULE-23 zero-denominator INSUFFICIENT_DATA guard", () => {
    expect(computeSafeRatePercentage(0, 0)).toEqual({
      valuePct: null,
      dataQualityStatus: "INSUFFICIENT_DATA",
    });
    expect(computeSafeRatePercentage(3, 4)).toEqual({
      valuePct: 75,
      dataQualityStatus: "SUFFICIENT",
    });
  });

  it("S10-UNIT-04: sanitizes CSV cells against formula injection and embeds audit metadata headers (TC-012)", () => {
    expect(sanitizeCsvCell("=SUM(A1:A5)")).toBe("'=SUM(A1:A5)");
    expect(sanitizeCsvCell("+cmd|' /C calc'!A0")).toBe("'+cmd|' /C calc'!A0");
    expect(sanitizeCsvCell("Normal, \"quoted\" text")).toBe(
      "\"Normal, \"\"quoted\"\" text\"",
    );
    expect(sanitizeCsvCell(null)).toBe("");

    const csv = buildGovernanceCsvDocument(
      {
        reportTitle: "GOVLAB Executive Summary",
        moduleScope: "executive_summary",
        generatedAtUtc: "2026-12-03T00:00:00.000Z",
        generatedByEmail: "govmgr@govlab.local",
        generatedByRoles: ["GOVERNANCE_MANAGER"],
        organizationName: "Lab Komputer UPI",
        orgUnitFilter: "ALL_AUTHORIZED_UNITS",
        periodFilter: "2026-12-01 .. 2026-12-31",
        dataClassification: "SYNTHETIC_DEMO",
        containsSimulatedData: true,
        frameworkNote: "Non-ISACA internal review",
      },
      ["Metric", "Value"],
      [["Open Incidents", 2], ["Formula Injection", "=1+1"]],
    );
    expect(csv).toContain("# Data Classification,SYNTHETIC_DEMO");
    expect(csv).toContain("# Contains Simulated Data,true (SYNTHETIC_DEMO)");
    expect(csv).toContain("Formula Injection,'=1+1");
  });

  it("S10-UNIT-05: aggregates monthly incident open/resolve trend deterministically", () => {
    const trend = aggregateMonthlyTrend([
      { openedAt: new Date("2026-10-05T08:00:00Z"), resolvedAt: new Date("2026-10-06T08:00:00Z") },
      { openedAt: new Date("2026-10-12T08:00:00Z"), resolvedAt: null },
      { openedAt: new Date("2026-11-01T08:00:00Z"), resolvedAt: new Date("2026-11-02T08:00:00Z") },
    ]);
    expect(trend).toEqual([
      { bucket: "2026-10", openedCount: 2, resolvedCount: 1 },
      { bucket: "2026-11", openedCount: 1, resolvedCount: 1 },
    ]);
  });
});
