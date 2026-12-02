import { describe, expect, it } from "vitest";
import {
  calculateBusinessMinutesBetween,
  calculatePausedBusinessMinutes,
  mergeUtcIntervals,
  type OperationalCalendarInput,
} from "@/server/domain/m3/sla-calendar-engine";
import {
  evaluateTicketSla,
  extractPauseIntervalsFromHistory,
  resolveEffectiveSlaCalendar,
  SLA_MONITORING_FORMULA_VERSION,
  type TicketSlaEvaluationResult,
} from "@/server/domain/m8/sla-monitoring-engine";
import {
  assertKpiValidityGate,
  assertM8AuditorReadOnly,
  assertM8GovernanceAuthority,
  computeDeterministicKpi,
  computeServiceMetricAggregate,
  isPointInTimeStockKpi,
  KPI_ENGINE_FORMULA_VERSION,
  sanitizeCsvCell,
} from "@/server/domain/m8/kpi-engine";
import { parseStrictIsoDate } from "@/server/application/m8/performance-service";

// Asia/Jakarta (UTC+7): Mon-Fri 08:00-17:00 local (01:00-10:00 UTC)
const JAKARTA_CAL: OperationalCalendarInput = {
  timezone: "Asia/Jakarta",
  workingHours: [
    { dayOfWeek: 1, startTime: "08:00", endTime: "17:00" },
    { dayOfWeek: 2, startTime: "08:00", endTime: "17:00" },
    { dayOfWeek: 3, startTime: "08:00", endTime: "17:00" },
    { dayOfWeek: 4, startTime: "08:00", endTime: "17:00" },
    { dayOfWeek: 5, startTime: "08:00", endTime: "17:00" },
  ],
  holidays: [{ date: "2026-12-25", name: "Hari Raya Natal" }],
  exceptions: [
    { date: "2026-12-24", closed: false, startTime: "08:00", endTime: "12:00", reason: "Jam kerja setengah hari" },
  ],
};

describe("M8.1 & M8.2 Calendar Engine & Deterministic SLA Monitoring", () => {
  it("calculates active business minutes honoring timezone, cross-day, weekends, holidays, and exceptions", () => {
    // Mon 2026-12-21 09:00 WIB (02:00Z) -> Mon 2026-12-21 11:30 WIB (04:30Z) = 150 min
    expect(
      calculateBusinessMinutesBetween(
        new Date("2026-12-21T02:00:00.000Z"),
        new Date("2026-12-21T04:30:00.000Z"),
        JAKARTA_CAL,
      ),
    ).toBe(150);

    // Cross-day + exception + holiday + weekend:
    // Thu 2026-12-24 (exception 08:00-12:00 WIB = 240 min) + Fri 2026-12-25 (holiday = 0)
    // + Sat/Sun (weekend = 0) + Mon 2026-12-28 08:00-10:00 WIB (120 min) = 360 min
    expect(
      calculateBusinessMinutesBetween(
        new Date("2026-12-24T01:00:00.000Z"),
        new Date("2026-12-28T03:00:00.000Z"),
        JAKARTA_CAL,
      ),
    ).toBe(360);

    // Empty working hours rejected
    expect(() =>
      calculateBusinessMinutesBetween(
        new Date("2026-12-21T02:00:00.000Z"),
        new Date("2026-12-21T04:00:00.000Z"),
        { timezone: "Asia/Jakarta", workingHours: [], holidays: [], exceptions: [] },
      ),
    ).toThrow(/jam operasional aktif/i);
  });

  it("merges overlapping pause intervals and prevents double counting across multiple pause/resume cycles", () => {
    const merged = mergeUtcIntervals([
      { start: new Date("2026-12-21T02:00:00Z"), end: new Date("2026-12-21T03:00:00Z") },
      { start: new Date("2026-12-21T02:30:00Z"), end: new Date("2026-12-21T03:30:00Z") },
      { start: new Date("2026-12-21T04:00:00Z"), end: new Date("2026-12-21T04:30:00Z") },
    ]);
    expect(merged).toHaveLength(2);

    const pausedMins = calculatePausedBusinessMinutes({
      pauseIntervals: [
        { start: new Date("2026-12-21T02:00:00Z"), end: new Date("2026-12-21T03:00:00Z") },
        { start: new Date("2026-12-21T02:30:00Z"), end: new Date("2026-12-21T03:30:00Z") },
        { start: new Date("2026-12-21T04:00:00Z"), end: new Date("2026-12-21T04:30:00Z") },
      ],
      boundStart: new Date("2026-12-21T01:00:00Z"),
      boundEnd: new Date("2026-12-21T06:00:00Z"),
      calendar: JAKARTA_CAL,
    });
    // 90 min (02:00-03:30) + 30 min (04:00-04:30) = 120 min (NOT 150 min!)
    expect(pausedMins).toBe(120);
  });

  it("resolves date-bounded SLA calendar overrides cleanly", () => {
    const examCal: OperationalCalendarInput = {
      timezone: "Asia/Jakarta",
      workingHours: [{ dayOfWeek: 1, startTime: "07:00", endTime: "20:00" }],
      holidays: [],
      exceptions: [],
    };
    const resolvedInside = resolveEffectiveSlaCalendar(
      JAKARTA_CAL,
      [
        {
          effectiveFrom: new Date("2026-12-20T00:00:00Z"),
          effectiveUntil: new Date("2026-12-25T00:00:00Z"),
          isActive: true,
          calendar: examCal,
        },
      ],
      new Date("2026-12-21T02:00:00Z"),
    );
    expect(resolvedInside.workingHours[0]!.startTime).toBe("07:00");

    const resolvedOutside = resolveEffectiveSlaCalendar(
      JAKARTA_CAL,
      [
        {
          effectiveFrom: new Date("2026-12-20T00:00:00Z"),
          effectiveUntil: new Date("2026-12-25T00:00:00Z"),
          isActive: true,
          calendar: examCal,
        },
      ],
      new Date("2026-12-28T02:00:00Z"),
    );
    expect(resolvedOutside.workingHours[0]!.startTime).toBe("08:00");
  });

  it("evaluates SLA response, resolution, pause/resume, reopen, breach, and configurable AT_RISK deterministically", () => {
    const refTs = new Date("2026-12-21T05:00:00.000Z"); // 12:00 WIB

    // 1. Reconstructed pause intervals + resolved within SLA => COMPLETED
    const history = [
      { fromStatus: "NEW" as const, toStatus: "IN_PROGRESS" as const, changedAt: new Date("2026-12-21T01:30:00Z") },
      { fromStatus: "IN_PROGRESS" as const, toStatus: "PENDING" as const, changedAt: new Date("2026-12-21T02:00:00Z") },
      { fromStatus: "PENDING" as const, toStatus: "IN_PROGRESS" as const, changedAt: new Date("2026-12-21T03:00:00Z") },
      { fromStatus: "IN_PROGRESS" as const, toStatus: "RESOLVED" as const, changedAt: new Date("2026-12-21T04:00:00Z") },
    ];
    expect(
      extractPauseIntervalsFromHistory({
        statusHistory: history,
        currentStatus: "RESOLVED",
        slaPausedAt: null,
        referenceTimestamp: refTs,
      }),
    ).toHaveLength(1);

    const completed = evaluateTicketSla({
      ticketId: "t-1",
      ticketNo: "INC-2026-0001",
      ticketKind: "INCIDENT",
      orgUnitId: "u-1",
      serviceId: "s-1",
      priority: "HIGH",
      status: "RESOLVED",
      openedAt: new Date("2026-12-21T01:00:00Z"),
      firstRespondedAt: new Date("2026-12-21T01:20:00Z"),
      resolvedAt: new Date("2026-12-21T04:00:00Z"),
      closedAt: null,
      slaResponseMinutesSnapshot: 30,
      slaResolutionMinutesSnapshot: 240,
      slaResponseDue: new Date("2026-12-21T01:30:00Z"),
      slaResolutionDue: new Date("2026-12-21T06:00:00Z"),
      slaPausedSeconds: 3600,
      slaPausedAt: null,
      atRiskThresholdPct: null,
      calendar: JAKARTA_CAL,
      statusHistory: history,
      referenceTimestamp: refTs,
    });
    expect(completed.formulaVersion).toBe(SLA_MONITORING_FORMULA_VERSION);
    expect(completed.slaStatus).toBe("COMPLETED");
    expect(completed.responseBusinessMinutes).toBe(20);
    expect(completed.pausedBusinessMinutes).toBe(60);
    // 180 raw - 60 paused = 120 effective business minutes
    expect(completed.elapsedBusinessMinutes).toBe(120);
    expect(completed.isBreached).toBe(false);

    // 2. AT_RISK only when atRiskThresholdPct is explicitly configured (NOT arbitrary!)
    const onTrackWithoutThreshold = evaluateTicketSla({
      ticketId: "t-2",
      ticketNo: "INC-2026-0002",
      ticketKind: "INCIDENT",
      orgUnitId: "u-1",
      serviceId: "s-1",
      priority: "HIGH",
      status: "IN_PROGRESS",
      openedAt: new Date("2026-12-21T01:00:00Z"),
      firstRespondedAt: new Date("2026-12-21T01:15:00Z"),
      resolvedAt: null,
      closedAt: null,
      slaResponseMinutesSnapshot: 30,
      slaResolutionMinutesSnapshot: 240,
      slaResponseDue: new Date("2026-12-21T01:30:00Z"),
      slaResolutionDue: new Date("2026-12-21T05:00:00Z"),
      slaPausedSeconds: 0,
      slaPausedAt: null,
      atRiskThresholdPct: null,
      calendar: JAKARTA_CAL,
      statusHistory: [],
      referenceTimestamp: new Date("2026-12-21T04:30:00Z"), // 210/240 = 87.5%
    });
    expect(onTrackWithoutThreshold.slaStatus).toBe("ON_TRACK");

    const atRiskWithThreshold = evaluateTicketSla({
      ...onTrackWithoutThreshold,
      ticketId: "t-2",
      status: "IN_PROGRESS",
      openedAt: new Date("2026-12-21T01:00:00Z"),
      firstRespondedAt: new Date("2026-12-21T01:15:00Z"),
      resolvedAt: null,
      closedAt: null,
      slaResponseMinutesSnapshot: 30,
      slaResolutionMinutesSnapshot: 240,
      slaResponseDue: new Date("2026-12-21T01:30:00Z"),
      slaResolutionDue: new Date("2026-12-21T05:00:00Z"),
      slaPausedSeconds: 0,
      slaPausedAt: null,
      atRiskThresholdPct: 80,
      calendar: JAKARTA_CAL,
      statusHistory: [],
      referenceTimestamp: new Date("2026-12-21T04:30:00Z"),
    });
    expect(atRiskWithThreshold.slaStatus).toBe("AT_RISK");

    // 3. Reopened & Breached + Cancelled (NOT_APPLICABLE) + Paused (PAUSED)
    const reopenedBreached = evaluateTicketSla({
      ticketId: "t-3",
      ticketNo: "INC-2026-0003",
      ticketKind: "INCIDENT",
      orgUnitId: "u-1",
      serviceId: "s-1",
      priority: "CRITICAL",
      status: "REOPENED",
      openedAt: new Date("2026-12-21T01:00:00Z"),
      firstRespondedAt: new Date("2026-12-21T01:10:00Z"),
      resolvedAt: null,
      closedAt: null,
      slaResponseMinutesSnapshot: 15,
      slaResolutionMinutesSnapshot: 60,
      slaResponseDue: new Date("2026-12-21T01:15:00Z"),
      slaResolutionDue: new Date("2026-12-21T02:00:00Z"),
      slaPausedSeconds: 0,
      slaPausedAt: null,
      atRiskThresholdPct: 80,
      calendar: JAKARTA_CAL,
      statusHistory: [
        { fromStatus: "RESOLVED", toStatus: "REOPENED", changedAt: new Date("2026-12-21T02:30:00Z") },
      ],
      referenceTimestamp: new Date("2026-12-21T03:00:00Z"),
    });
    expect(reopenedBreached.slaStatus).toBe("BREACHED");
    expect(reopenedBreached.reopenCount).toBe(1);
    expect(reopenedBreached.remainingBusinessMinutes).toBe(-60);

    const notApplicable = evaluateTicketSla({
      ticketId: "t-4",
      ticketNo: "INC-2026-0004",
      ticketKind: "INCIDENT",
      orgUnitId: "u-1",
      serviceId: "s-1",
      priority: "LOW",
      status: "NEW",
      openedAt: new Date("2026-12-21T01:00:00Z"),
      firstRespondedAt: null,
      resolvedAt: null,
      closedAt: null,
      slaResponseMinutesSnapshot: 0,
      slaResolutionMinutesSnapshot: 0,
      slaResponseDue: new Date("2026-12-21T02:00:00Z"),
      slaResolutionDue: new Date("2026-12-21T09:00:00Z"),
      slaPausedSeconds: 0,
      slaPausedAt: null,
      atRiskThresholdPct: null,
      calendar: JAKARTA_CAL,
      statusHistory: [],
      referenceTimestamp: refTs,
    });
    expect(notApplicable.slaStatus).toBe("NOT_APPLICABLE");
  });
});

describe("M8.3 KPI Engine (BR-RULE-22, BR-RULE-23, Reproducibility, SoD, CSV Security)", () => {
  const sampleTicket = (
    overrides: Partial<TicketSlaEvaluationResult>,
  ): TicketSlaEvaluationResult => ({
    ticketId: "inc-1",
    ticketNo: "INC-2026-0001",
    ticketKind: "INCIDENT",
    orgUnitId: "u-1",
    serviceId: "s-1",
    priority: "HIGH",
    ticketStatus: "RESOLVED",
    slaStatus: "COMPLETED",
    formulaVersion: SLA_MONITORING_FORMULA_VERSION,
    referenceTimestamp: "2026-12-21T09:00:00.000Z",
    openedAt: "2026-12-21T01:00:00.000Z",
    firstRespondedAt: "2026-12-21T01:20:00.000Z",
    resolvedAt: "2026-12-21T03:00:00.000Z",
    slaResponseDue: "2026-12-21T01:30:00.000Z",
    slaResolutionDue: "2026-12-21T05:00:00.000Z",
    responseTargetMinutes: 30,
    resolutionTargetMinutes: 240,
    responseBusinessMinutes: 20,
    elapsedBusinessMinutes: 120,
    pausedBusinessMinutes: 0,
    remainingBusinessMinutes: 120,
    responseBreached: false,
    resolutionBreached: false,
    isBreached: false,
    isPaused: false,
    reopenCount: 0,
    pauseIntervalCount: 0,
    atRiskThresholdPct: null,
    responseBasisNote: "test",
    ...overrides,
  });

  it("enforces BR-RULE-22 KPI Validity Gate before activation and allows draft without target", () => {
    expect(() =>
      assertKpiValidityGate({
        isActive: true,
        formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
        formulaText: "met / eligible * 100",
        numeratorSource: "met",
        denominatorSource: null, // missing for RATIO_PCT!
        aggregationMethod: "RATIO_PCT",
        unit: "%",
        periodType: "MONTHLY",
        targetValue: null, // missing!
        targetDirection: "HIGHER_IS_BETTER",
        warningThreshold: null,
        criticalThreshold: null,
        effectiveFrom: null,
        effectiveUntil: null,
        ownerId: "owner-1",
      }),
    ).toThrow(/BR-RULE-22/);

    // Draft (isActive = false) without target is allowed
    expect(() =>
      assertKpiValidityGate({
        isActive: false,
        formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
        formulaText: "met / eligible * 100",
        numeratorSource: "met",
        denominatorSource: "eligible",
        aggregationMethod: "RATIO_PCT",
        unit: "%",
        periodType: "MONTHLY",
        targetValue: null,
        targetDirection: "HIGHER_IS_BETTER",
        warningThreshold: null,
        criticalThreshold: null,
        effectiveFrom: null,
        effectiveUntil: null,
        ownerId: "owner-1",
      }),
    ).not.toThrow();
  });

  it("enforces BR-RULE-23 zero-denominator NULL + INSUFFICIENT_DATA and deduplication/population separation", () => {
    const start = new Date("2026-12-01T00:00:00Z");
    const end = new Date("2026-12-31T23:59:59Z");

    // Zero eligible records => computedValue = NULL, dataQualityStatus = INSUFFICIENT_DATA!
    const emptyRes = computeDeterministicKpi({
      formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
      formulaVersion: KPI_ENGINE_FORMULA_VERSION,
      periodStart: start,
      periodEnd: end,
      referenceTimestamp: end,
      dataClassification: "REAL",
      targetValue: 90,
      warningThreshold: 80,
      criticalThreshold: 70,
      targetDirection: "HIGHER_IS_BETTER",
      evaluatedTickets: [],
    });
    expect(emptyRes.computedValue).toBeNull();
    expect(emptyRes.dataQualityStatus).toBe("INSUFFICIENT_DATA");
    expect(emptyRes.calculationStatus).toBe("NOT_CALCULABLE");
    expect(emptyRes.achievementStatus).toBe("NOT_CALCULABLE");

    // Deduplication + population separation (SRQ excluded from Incident KPI!) + rounding
    const t1 = sampleTicket({ ticketId: "inc-1", elapsedBusinessMinutes: 100, resolutionBreached: false });
    const t1Dup = sampleTicket({ ticketId: "inc-1", elapsedBusinessMinutes: 100, resolutionBreached: false });
    const t2 = sampleTicket({ ticketId: "inc-2", elapsedBusinessMinutes: 200, resolutionBreached: false });
    const t3 = sampleTicket({ ticketId: "inc-3", elapsedBusinessMinutes: 300, resolutionBreached: true, slaStatus: "BREACHED" });
    const srq = sampleTicket({ ticketId: "srq-1", ticketKind: "SERVICE_REQUEST", elapsedBusinessMinutes: 50 });

    const run1 = computeDeterministicKpi({
      formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
      formulaVersion: KPI_ENGINE_FORMULA_VERSION,
      periodStart: start,
      periodEnd: end,
      referenceTimestamp: end,
      dataClassification: "REAL",
      targetValue: 90,
      warningThreshold: 80,
      criticalThreshold: 60,
      targetDirection: "HIGHER_IS_BETTER",
      evaluatedTickets: [t1, t1Dup, t2, t3, srq],
    });
    const run2 = computeDeterministicKpi({
      formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
      formulaVersion: KPI_ENGINE_FORMULA_VERSION,
      periodStart: start,
      periodEnd: end,
      referenceTimestamp: end,
      dataClassification: "REAL",
      targetValue: 90,
      warningThreshold: 80,
      criticalThreshold: 60,
      targetDirection: "HIGHER_IS_BETTER",
      evaluatedTickets: [t3, t1, srq, t2],
    });

    expect(run1.sourceRecordCount).toBe(3); // deduplicated & SRQ excluded!
    expect(run1.eligibleRecordCount).toBe(3);
    expect(run1.computedValue).toBe(66.67); // 2/3 * 100 rounded 2dp
    expect(run1.achievementStatus).toBe("AT_WARNING");
    expect(run1.inputSignature).toBe(run2.inputSignature); // Reproducible regardless of array order!

    // Median resolution time = 200
    const med = computeDeterministicKpi({
      formulaKey: "INCIDENT_RESOLUTION_TIME_MEDIAN",
      formulaVersion: KPI_ENGINE_FORMULA_VERSION,
      periodStart: start,
      periodEnd: end,
      referenceTimestamp: end,
      dataClassification: "REAL",
      targetValue: null, // No org target => NO_TARGET
      warningThreshold: null,
      criticalThreshold: null,
      targetDirection: "LOWER_IS_BETTER",
      evaluatedTickets: [t1, t2, t3],
    });
    expect(med.computedValue).toBe(200);
    expect(med.achievementStatus).toBe("NO_TARGET");

    // Service metric aggregate separates INC & SRQ cleanly
    const agg = computeServiceMetricAggregate({
      evaluatedTickets: [t1, t2, t3, srq],
      dataClassification: "REAL",
    });
    expect(agg.totalIncidents).toBe(3);
    expect(agg.totalRequests).toBe(1);
    expect(agg.incidentSlaCompliancePct).toBe(66.67);
    expect(agg.requestSlaCompliancePct).toBe(100);
    expect(agg.medianResolutionMinutes).toBe(200);
  });

  it("enforces M8 SoD (SOD-03 & SOD-04) and OWASP CSV Formula Injection neutralization", () => {
    expect(() => assertM8AuditorReadOnly(["INTERNAL_AUDITOR"])).toThrow(/SOD-03/);
    expect(() =>
      assertM8GovernanceAuthority(["SUPER_ADMIN"], "mendefinisikan KPI"),
    ).toThrow(/SOD-04/);
    expect(() => assertM8GovernanceAuthority(["GOVERNANCE_MANAGER"], "ok")).not.toThrow();

    expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvCell("+1+1")).toBe("'+1+1");
    expect(sanitizeCsvCell("-10")).toBe("'-10");
    expect(sanitizeCsvCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell('normal, "quoted"')).toBe('"normal, ""quoted"""');
  });

  it("evaluates all secondary KPI formulas (volume, breach rate, first response, resolution avg, SRQ, reopen, backlog, overdue) and point-in-time backlog semantics", () => {
    const periodStart = new Date("2026-12-10T00:00:00.000Z");
    const periodEnd = new Date("2026-12-25T23:59:59.000Z");
    const refTs = new Date("2026-12-25T12:00:00.000Z");

    expect(isPointInTimeStockKpi("OPEN_INCIDENT_BACKLOG")).toBe(true);
    expect(isPointInTimeStockKpi("OVERDUE_INCIDENT_COUNT")).toBe(true);
    expect(isPointInTimeStockKpi("INCIDENT_VOLUME")).toBe(false);

    // Pre-period open & overdue ticket (MUST be counted in backlog & overdue!)
    const preOpenOverdue = sampleTicket({
      ticketId: "inc-pre-open",
      ticketStatus: "IN_PROGRESS",
      slaStatus: "BREACHED",
      openedAt: "2026-12-01T02:00:00.000Z",
      resolvedAt: null,
      resolutionBreached: true,
      isPaused: false,
      responseBusinessMinutes: 15,
    });
    // Pre-period resolved ticket (MUST NOT be counted in backlog/overdue!)
    const preResolved = sampleTicket({
      ticketId: "inc-pre-res",
      ticketStatus: "RESOLVED",
      slaStatus: "COMPLETED",
      openedAt: "2026-12-02T02:00:00.000Z",
      resolvedAt: "2026-12-05T03:00:00.000Z",
      resolutionBreached: false,
      responseBusinessMinutes: 25,
      elapsedBusinessMinutes: 90,
      reopenCount: 1,
    });
    // In-period open paused ticket (counted in backlog, NOT in overdue because paused!)
    const inPeriodPaused = sampleTicket({
      ticketId: "inc-in-paused",
      ticketStatus: "PENDING",
      slaStatus: "PAUSED",
      openedAt: "2026-12-15T02:00:00.000Z",
      resolvedAt: null,
      resolutionBreached: true,
      isPaused: true,
      responseBusinessMinutes: null,
    });
    // Opened after referenceTimestamp (MUST be excluded from point-in-time stock!)
    const afterRef = sampleTicket({
      ticketId: "inc-after-ref",
      ticketStatus: "NEW",
      slaStatus: "ON_TRACK",
      openedAt: "2026-12-26T02:00:00.000Z",
      resolvedAt: null,
      resolutionBreached: false,
    });
    // Service requests (strictly separated!)
    const srq1 = sampleTicket({
      ticketId: "srq-1",
      ticketKind: "SERVICE_REQUEST",
      ticketStatus: "RESOLVED",
      elapsedBusinessMinutes: 60,
      resolutionBreached: false,
    });

    const baseArgs = {
      formulaVersion: KPI_ENGINE_FORMULA_VERSION,
      periodStart,
      periodEnd,
      referenceTimestamp: refTs,
      dataClassification: "REAL" as const,
      targetValue: 10,
      warningThreshold: null,
      criticalThreshold: null,
      targetDirection: "LOWER_IS_BETTER" as const,
      evaluatedTickets: [preOpenOverdue, preResolved, inPeriodPaused, afterRef, srq1],
    };

    const backlog = computeDeterministicKpi({ ...baseArgs, formulaKey: "OPEN_INCIDENT_BACKLOG" });
    expect(backlog.computedValue).toBe(2); // preOpenOverdue + inPeriodPaused
    expect(backlog.excludedSummary.openedAfterReference).toBe(1);

    const overdue = computeDeterministicKpi({ ...baseArgs, formulaKey: "OVERDUE_INCIDENT_COUNT" });
    expect(overdue.computedValue).toBe(1); // ONLY preOpenOverdue (inPeriodPaused is paused!)

    const vol = computeDeterministicKpi({ ...baseArgs, formulaKey: "INCIDENT_VOLUME" });
    expect(vol.computedValue).toBe(4); // 4 incidents (srq1 excluded!)

    const breachRate = computeDeterministicKpi({ ...baseArgs, formulaKey: "INCIDENT_SLA_BREACH_RATE" });
    expect(breachRate.computedValue).toBe(66.67); // 2 breached / 3 eligible

    const respAvg = computeDeterministicKpi({ ...baseArgs, formulaKey: "INCIDENT_FIRST_RESPONSE_TIME_AVG" });
    expect(respAvg.computedValue).toBe(20); // (15 + 25 + 20) / 3 = 20

    const resAvg = computeDeterministicKpi({ ...baseArgs, formulaKey: "INCIDENT_RESOLUTION_TIME_AVG" });
    expect(resAvg.computedValue).toBe(90); // ONLY preResolved

    const reopenRate = computeDeterministicKpi({ ...baseArgs, formulaKey: "INCIDENT_REOPEN_RATE" });
    expect(reopenRate.computedValue).toBe(100); // 1 reopened / 1 resolved

    const srqAvg = computeDeterministicKpi({
      ...baseArgs,
      formulaKey: "SERVICE_REQUEST_FULFILLMENT_TIME_AVG",
    });
    expect(srqAvg.computedValue).toBe(60);

    const srqComp = computeDeterministicKpi({
      ...baseArgs,
      formulaKey: "SERVICE_REQUEST_SLA_COMPLIANCE_RATE",
      targetDirection: "HIGHER_IS_BETTER",
      targetValue: 90,
    });
    expect(srqComp.computedValue).toBe(100);
    expect(srqComp.achievementStatus).toBe("MET");
  });

  it("validates strict ISO date parameters cleanly with 422 INVALID_DATE_PARAMETER (AUD-S8-05)", () => {
    expect(parseStrictIsoDate("2026-12-03", "periodStart").toISOString()).toBe(
      "2026-12-03T00:00:00.000Z",
    );
    expect(
      parseStrictIsoDate("2026-12-03T08:30:00.000Z", "referenceTimestamp").toISOString(),
    ).toBe("2026-12-03T08:30:00.000Z");

    expect(() => parseStrictIsoDate("not-a-date", "periodStart")).toThrow(/ISO 8601/);
    expect(() => parseStrictIsoDate("", "periodStart")).toThrow(/ISO 8601/);
    expect(() => parseStrictIsoDate("2026-02-31", "periodEnd")).toThrow(/kalender/i);
  });
});
