import crypto from "node:crypto";
import type {
  DataClassification,
  KpiAchievementStatus,
  KpiAggregationMethod,
  KpiCalculationStatus,
  KpiCategory,
  KpiFormulaKey,
  KpiPeriodType,
  KpiTargetDirection,
  MetricDataQualityStatus,
} from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";
import type { TicketSlaEvaluationResult } from "@/server/domain/m8/sla-monitoring-engine";

/**
 * M8 Deterministic Performance Metrics & KPI Domain Engine
 *
 * Enforces:
 * - BR-RULE-22 (KPI Validity Gate before activation)
 * - BR-RULE-23 (Zero/Insufficient Data Rule: NULL + INSUFFICIENT_DATA, never fake 0/0%)
 * - SOD-03 (Internal Auditor read-only on M8 mutations)
 * - SOD-04 (Super Admin technical role cannot bypass governance KPI/SLA mutations)
 * - Strict population separation (Incident vs ServiceRequest; REAL vs SYNTHETIC_DEMO vs TEST)
 * - CSV Formula Injection mitigation for authorized exports
 */

export const KPI_ENGINE_FORMULA_VERSION = "M8-KPI-v1.0" as const;

export const POINT_IN_TIME_STOCK_KPI_KEYS: ReadonlySet<KpiFormulaKey> = new Set([
  "OPEN_INCIDENT_BACKLOG",
  "OVERDUE_INCIDENT_COUNT",
]);

export function isPointInTimeStockKpi(formulaKey: KpiFormulaKey): boolean {
  return POINT_IN_TIME_STOCK_KPI_KEYS.has(formulaKey);
}

export interface KpiFormulaSpec {
  readonly formulaKey: KpiFormulaKey;
  readonly category: KpiCategory;
  readonly aggregationMethod: KpiAggregationMethod;
  readonly defaultUnit: string;
  readonly defaultDirection: KpiTargetDirection;
  readonly sourcePopulation: "INCIDENT" | "SERVICE_REQUEST";
  readonly defaultFormulaText: string;
  readonly defaultNumeratorSource: string;
  readonly defaultDenominatorSource: string | null;
}

export const KPI_FORMULA_SPECS: Readonly<Record<KpiFormulaKey, KpiFormulaSpec>> = {
  INCIDENT_FIRST_RESPONSE_TIME_AVG: {
    formulaKey: "INCIDENT_FIRST_RESPONSE_TIME_AVG",
    category: "RESPONSE_TIME",
    aggregationMethod: "AVERAGE",
    defaultUnit: "menit",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText:
      "Total durasi bisnis respons pertama insiden eligible (menit) / Jumlah insiden eligible yang memiliki first_responded_at",
    defaultNumeratorSource: "incidents.first_responded_at - incidents.opened_at (business minutes)",
    defaultDenominatorSource: "count(incidents eligible dengan first_responded_at IS NOT NULL)",
  },
  INCIDENT_RESOLUTION_TIME_AVG: {
    formulaKey: "INCIDENT_RESOLUTION_TIME_AVG",
    category: "RESOLUTION_TIME",
    aggregationMethod: "AVERAGE",
    defaultUnit: "menit",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText:
      "Total durasi bisnis resolusi efektif insiden selesai (dikurangi jeda PENDING) / Jumlah insiden RESOLVED atau CLOSED",
    defaultNumeratorSource: "sum(effective_business_resolution_minutes pada incidents RESOLVED/CLOSED)",
    defaultDenominatorSource: "count(incidents status IN (RESOLVED, CLOSED))",
  },
  INCIDENT_RESOLUTION_TIME_MEDIAN: {
    formulaKey: "INCIDENT_RESOLUTION_TIME_MEDIAN",
    category: "RESOLUTION_TIME",
    aggregationMethod: "MEDIAN",
    defaultUnit: "menit",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText:
      "Median durasi bisnis resolusi efektif (dikurangi jeda PENDING) dari seluruh insiden RESOLVED atau CLOSED pada periode",
    defaultNumeratorSource: "median(effective_business_resolution_minutes pada incidents RESOLVED/CLOSED)",
    defaultDenominatorSource: "count(incidents status IN (RESOLVED, CLOSED))",
  },
  INCIDENT_SLA_COMPLIANCE_RATE: {
    formulaKey: "INCIDENT_SLA_COMPLIANCE_RATE",
    category: "SLA_COMPLIANCE",
    aggregationMethod: "RATIO_PCT",
    defaultUnit: "%",
    defaultDirection: "HIGHER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText:
      "(Jumlah insiden eligible yang memenuhi SLA resolusi / Jumlah insiden eligible) x 100%",
    defaultNumeratorSource: "count(incidents eligible dengan resolutionBreached = false)",
    defaultDenominatorSource: "count(incidents eligible: status != CANCELLED & (RESOLVED/CLOSED atau melewati tenggat))",
  },
  INCIDENT_SLA_BREACH_RATE: {
    formulaKey: "INCIDENT_SLA_BREACH_RATE",
    category: "SLA_COMPLIANCE",
    aggregationMethod: "RATIO_PCT",
    defaultUnit: "%",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText:
      "(Jumlah insiden eligible yang melanggar SLA resolusi / Jumlah insiden eligible) x 100%",
    defaultNumeratorSource: "count(incidents eligible dengan resolutionBreached = true)",
    defaultDenominatorSource: "count(incidents eligible: status != CANCELLED & (RESOLVED/CLOSED atau melewati tenggat))",
  },
  INCIDENT_VOLUME: {
    formulaKey: "INCIDENT_VOLUME",
    category: "VOLUME_BACKLOG",
    aggregationMethod: "COUNT",
    defaultUnit: "tiket",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText: "Jumlah total insiden non-CANCELLED yang dibuka dalam periode pengukuran",
    defaultNumeratorSource: "count(incidents non-CANCELLED pada periode)",
    defaultDenominatorSource: null,
  },
  SERVICE_REQUEST_FULFILLMENT_TIME_AVG: {
    formulaKey: "SERVICE_REQUEST_FULFILLMENT_TIME_AVG",
    category: "SERVICE_FULFILLMENT",
    aggregationMethod: "AVERAGE",
    defaultUnit: "menit",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "SERVICE_REQUEST",
    defaultFormulaText:
      "Total durasi bisnis pemenuhan efektif permintaan layanan selesai / Jumlah permintaan layanan RESOLVED atau CLOSED",
    defaultNumeratorSource: "sum(effective_business_resolution_minutes pada service_requests RESOLVED/CLOSED)",
    defaultDenominatorSource: "count(service_requests status IN (RESOLVED, CLOSED))",
  },
  SERVICE_REQUEST_SLA_COMPLIANCE_RATE: {
    formulaKey: "SERVICE_REQUEST_SLA_COMPLIANCE_RATE",
    category: "SERVICE_FULFILLMENT",
    aggregationMethod: "RATIO_PCT",
    defaultUnit: "%",
    defaultDirection: "HIGHER_IS_BETTER",
    sourcePopulation: "SERVICE_REQUEST",
    defaultFormulaText:
      "(Jumlah permintaan layanan eligible memenuhi SLA / Jumlah permintaan layanan eligible) x 100%",
    defaultNumeratorSource: "count(service_requests eligible dengan resolutionBreached = false)",
    defaultDenominatorSource: "count(service_requests eligible non-CANCELLED)",
  },
  OPEN_INCIDENT_BACKLOG: {
    formulaKey: "OPEN_INCIDENT_BACKLOG",
    category: "VOLUME_BACKLOG",
    aggregationMethod: "COUNT",
    defaultUnit: "tiket",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText:
      "Jumlah insiden yang masih berstatus terbuka (NEW, TRIAGED, ASSIGNED, IN_PROGRESS, PENDING, REOPENED) pada reference_timestamp",
    defaultNumeratorSource: "count(incidents terbuka pada reference_timestamp)",
    defaultDenominatorSource: null,
  },
  OVERDUE_INCIDENT_COUNT: {
    formulaKey: "OVERDUE_INCIDENT_COUNT",
    category: "VOLUME_BACKLOG",
    aggregationMethod: "COUNT",
    defaultUnit: "tiket",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText:
      "Jumlah insiden terbuka non-PAUSED yang telah melewati sla_resolution_due pada reference_timestamp",
    defaultNumeratorSource: "count(incidents terbuka non-PAUSED dengan resolutionBreached = true)",
    defaultDenominatorSource: null,
  },
  INCIDENT_REOPEN_RATE: {
    formulaKey: "INCIDENT_REOPEN_RATE",
    category: "RELIABILITY",
    aggregationMethod: "RATIO_PCT",
    defaultUnit: "%",
    defaultDirection: "LOWER_IS_BETTER",
    sourcePopulation: "INCIDENT",
    defaultFormulaText:
      "(Jumlah insiden yang pernah dibuka kembali (REOPENED) / Jumlah insiden yang pernah mencapai RESOLVED atau CLOSED) x 100%",
    defaultNumeratorSource: "count(incidents dengan reopenCount > 0)",
    defaultDenominatorSource: "count(incidents yang pernah RESOLVED/CLOSED atau REOPENED)",
  },
};

export function roundHalfUp(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function assertM8AuditorReadOnly(
  actorRoles: ReadonlyArray<CanonicalRoleCode>,
): void {
  const hasOperationalAuthority =
    actorRoles.includes("GOVERNANCE_MANAGER") || actorRoles.includes("LAB_HEAD");
  if (!hasOperationalAuthority && actorRoles.includes("INTERNAL_AUDITOR")) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message:
        "Internal Auditor bersifat read-only pada modul M8 dan tidak diizinkan mengubah konfigurasi KPI/SLA atau memicu kalkulasi (SOD-03).",
      details: [{ field: "actor_roles", issue: "SOD-03: Internal Auditor read-only" }],
    });
  }
}

export function assertM8GovernanceAuthority(
  actorRoles: ReadonlyArray<CanonicalRoleCode>,
  actionLabel: string,
): void {
  const hasGovernanceOrLabAuthority =
    actorRoles.includes("GOVERNANCE_MANAGER") || actorRoles.includes("LAB_HEAD");
  if (!hasGovernanceOrLabAuthority && actorRoles.includes("SUPER_ADMIN")) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message: `Super Admin teknis tidak berwenang ${actionLabel} pada modul performa dan tata kelola M8 (SOD-04).`,
      details: [{ field: "actor_roles", issue: "SOD-04: Super Admin SoD boundary" }],
    });
  }
}

/**
 * BR-RULE-22 (KPI Validity Gate — design/02_FINAL_SRS.md §4.9):
 * performance_indicators cannot be activated (isActive = true) unless formulaText,
 * numeratorSource, denominatorSource (when RATIO_PCT), unit, periodType, targetValue,
 * and ownerId are all present and valid.
 */
export function assertKpiValidityGate(input: {
  readonly isActive: boolean;
  readonly formulaKey: KpiFormulaKey;
  readonly formulaText: string;
  readonly numeratorSource: string;
  readonly denominatorSource: string | null;
  readonly aggregationMethod: KpiAggregationMethod;
  readonly unit: string;
  readonly periodType: KpiPeriodType;
  readonly targetValue: number | null;
  readonly targetDirection: KpiTargetDirection;
  readonly warningThreshold: number | null;
  readonly criticalThreshold: number | null;
  readonly effectiveFrom: Date | null;
  readonly effectiveUntil: Date | null;
  readonly ownerId: string;
}): void {
  const spec = KPI_FORMULA_SPECS[input.formulaKey];
  if (input.aggregationMethod !== spec.aggregationMethod) {
    throw new AppError({
      statusCode: 422,
      code: "KPI_AGGREGATION_MISMATCH",
      message: `Formula ${input.formulaKey} memerlukan metode agregasi ${spec.aggregationMethod}, bukan ${input.aggregationMethod}.`,
    });
  }

  if (
    input.effectiveFrom &&
    input.effectiveUntil &&
    input.effectiveUntil.getTime() < input.effectiveFrom.getTime()
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_KPI_EFFECTIVE_PERIOD",
      message: "Tanggal akhir berlaku KPI tidak boleh lebih awal dari tanggal mulai.",
    });
  }

  if (
    input.warningThreshold !== null &&
    input.criticalThreshold !== null
  ) {
    if (
      input.targetDirection === "HIGHER_IS_BETTER" &&
      input.criticalThreshold > input.warningThreshold
    ) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_KPI_THRESHOLDS",
        message:
          "Untuk arah HIGHER_IS_BETTER, ambang kritis (criticalThreshold) tidak boleh lebih besar dari ambang peringatan (warningThreshold).",
      });
    }
    if (
      input.targetDirection === "LOWER_IS_BETTER" &&
      input.criticalThreshold < input.warningThreshold
    ) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_KPI_THRESHOLDS",
        message:
          "Untuk arah LOWER_IS_BETTER, ambang kritis (criticalThreshold) tidak boleh lebih kecil dari ambang peringatan (warningThreshold).",
      });
    }
  }

  if (!input.isActive) {
    return;
  }

  const missing: string[] = [];
  if (!input.formulaText.trim()) missing.push("formulaText");
  if (!input.numeratorSource.trim()) missing.push("numeratorSource");
  if (
    input.aggregationMethod === "RATIO_PCT" &&
    (!input.denominatorSource || !input.denominatorSource.trim())
  ) {
    missing.push("denominatorSource");
  }
  if (!input.unit.trim()) missing.push("unit");
  if (!input.periodType) missing.push("periodType");
  if (input.targetValue === null || !Number.isFinite(input.targetValue)) {
    missing.push("targetValue");
  }
  if (!input.ownerId.trim()) missing.push("ownerId");

  if (missing.length > 0) {
    throw new AppError({
      statusCode: 422,
      code: "BR_RULE_22_KPI_INCOMPLETE",
      message: `BR-RULE-22: KPI tidak dapat diaktifkan sebelum atribut wajib terisi lengkap (${missing.join(", ")}).`,
      details: missing.map((field) => ({
        field,
        issue: "Wajib diisi untuk mengaktifkan KPI (BR-RULE-22).",
      })),
    });
  }
}

export function evaluateKpiAchievement(params: {
  readonly computedValue: number | null;
  readonly targetValue: number | null;
  readonly warningThreshold: number | null;
  readonly criticalThreshold: number | null;
  readonly targetDirection: KpiTargetDirection;
}): KpiAchievementStatus {
  if (params.computedValue === null) {
    return "NOT_CALCULABLE";
  }
  if (params.targetValue === null) {
    return "NO_TARGET";
  }
  const v = params.computedValue;
  if (params.targetDirection === "HIGHER_IS_BETTER") {
    if (v >= params.targetValue) return "MET";
    if (params.criticalThreshold !== null && v <= params.criticalThreshold) {
      return "CRITICAL";
    }
    if (params.warningThreshold !== null && v <= params.warningThreshold) {
      return "AT_WARNING";
    }
    return "BELOW_TARGET";
  }

  // LOWER_IS_BETTER
  if (v <= params.targetValue) return "MET";
  if (params.criticalThreshold !== null && v >= params.criticalThreshold) {
    return "CRITICAL";
  }
  if (params.warningThreshold !== null && v >= params.warningThreshold) {
    return "AT_WARNING";
  }
  return "BELOW_TARGET";
}

function computeMedian(values: ReadonlyArray<number>): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return roundHalfUp(sorted[mid]!);
  }
  return roundHalfUp((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export interface DeterministicKpiComputeInput {
  readonly formulaKey: KpiFormulaKey;
  readonly formulaVersion: string;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  readonly referenceTimestamp: Date;
  readonly dataClassification: DataClassification;
  readonly targetValue: number | null;
  readonly warningThreshold: number | null;
  readonly criticalThreshold: number | null;
  readonly targetDirection: KpiTargetDirection;
  readonly evaluatedTickets: ReadonlyArray<TicketSlaEvaluationResult>;
}

export interface DeterministicKpiComputeOutput {
  readonly formulaKey: KpiFormulaKey;
  readonly formulaVersion: string;
  readonly sourceRecordCount: number;
  readonly eligibleRecordCount: number;
  readonly excludedRecordCount: number;
  readonly numeratorValue: number | null;
  readonly denominatorValue: number | null;
  readonly computedValue: number | null;
  readonly achievementStatus: KpiAchievementStatus;
  readonly dataQualityStatus: MetricDataQualityStatus;
  readonly calculationStatus: KpiCalculationStatus;
  readonly inputSignature: string;
  readonly excludedSummary: Readonly<Record<string, number>>;
  readonly roundingRule: string;
  readonly sourcePopulation: "INCIDENT" | "SERVICE_REQUEST";
}

/**
 * Pure, deterministic, reproducible KPI calculation engine.
 * Enforces deduplication by ticketId, strict Incident vs ServiceRequest separation,
 * and BR-RULE-23 (zero-denominator / zero-sample => NULL + INSUFFICIENT_DATA).
 */
export function computeDeterministicKpi(
  input: DeterministicKpiComputeInput,
): DeterministicKpiComputeOutput {
  const spec = KPI_FORMULA_SPECS[input.formulaKey];

  // Deduplicate strictly by ticketId and filter to formula's own population
  const dedupMap = new Map<string, TicketSlaEvaluationResult>();
  let wrongPopulationExcluded = 0;
  for (const t of input.evaluatedTickets) {
    if (t.ticketKind !== spec.sourcePopulation) {
      wrongPopulationExcluded += 1;
      continue;
    }
    if (!dedupMap.has(t.ticketId)) {
      dedupMap.set(t.ticketId, t);
    }
  }

  const population = [...dedupMap.values()].sort((a, b) =>
    a.ticketId.localeCompare(b.ticketId),
  );
  const sourceRecordCount = population.length;
  const excludedSummary: Record<string, number> = {};
  if (wrongPopulationExcluded > 0) {
    excludedSummary.wrongPopulation = wrongPopulationExcluded;
  }

  const applicable: TicketSlaEvaluationResult[] = [];
  let notApplicableCount = 0;
  for (const t of population) {
    if (t.slaStatus === "NOT_APPLICABLE") {
      notApplicableCount += 1;
    } else {
      applicable.push(t);
    }
  }
  if (notApplicableCount > 0) excludedSummary.notApplicable = notApplicableCount;

  const signaturePayload = JSON.stringify({
    formulaKey: input.formulaKey,
    formulaVersion: input.formulaVersion,
    periodStart: input.periodStart.toISOString(),
    periodEnd: input.periodEnd.toISOString(),
    referenceTimestamp: input.referenceTimestamp.toISOString(),
    dataClassification: input.dataClassification,
    ticketIds: population.map((p) => p.ticketId),
  });
  const inputSignature = crypto
    .createHash("sha256")
    .update(signaturePayload)
    .digest("hex");

  let eligibleRecordCount = 0;
  let excludedRecordCount = notApplicableCount;
  let numeratorValue: number | null = null;
  let denominatorValue: number | null = null;
  let computedValue: number | null = null;

  const isResolvedOrClosed = (t: TicketSlaEvaluationResult) =>
    t.ticketStatus === "RESOLVED" || t.ticketStatus === "CLOSED";

  switch (input.formulaKey) {
    case "INCIDENT_FIRST_RESPONSE_TIME_AVG": {
      const eligible = applicable.filter((t) => t.responseBusinessMinutes !== null);
      const missingResp = applicable.length - eligible.length;
      if (missingResp > 0) excludedSummary.missingFirstResponse = missingResp;
      eligibleRecordCount = eligible.length;
      excludedRecordCount = sourceRecordCount - eligibleRecordCount;
      if (eligible.length > 0) {
        const sum = eligible.reduce((acc, t) => acc + (t.responseBusinessMinutes ?? 0), 0);
        numeratorValue = roundHalfUp(sum);
        denominatorValue = eligible.length;
        computedValue = roundHalfUp(sum / eligible.length);
      } else {
        numeratorValue = 0;
        denominatorValue = 0;
        computedValue = null;
      }
      break;
    }

    case "INCIDENT_RESOLUTION_TIME_AVG":
    case "SERVICE_REQUEST_FULFILLMENT_TIME_AVG": {
      const eligible = applicable.filter(isResolvedOrClosed);
      const unresolved = applicable.length - eligible.length;
      if (unresolved > 0) excludedSummary.unresolved = unresolved;
      eligibleRecordCount = eligible.length;
      excludedRecordCount = sourceRecordCount - eligibleRecordCount;
      if (eligible.length > 0) {
        const sum = eligible.reduce((acc, t) => acc + t.elapsedBusinessMinutes, 0);
        numeratorValue = roundHalfUp(sum);
        denominatorValue = eligible.length;
        computedValue = roundHalfUp(sum / eligible.length);
      } else {
        numeratorValue = 0;
        denominatorValue = 0;
        computedValue = null;
      }
      break;
    }

    case "INCIDENT_RESOLUTION_TIME_MEDIAN": {
      const eligible = applicable.filter(isResolvedOrClosed);
      const unresolved = applicable.length - eligible.length;
      if (unresolved > 0) excludedSummary.unresolved = unresolved;
      eligibleRecordCount = eligible.length;
      excludedRecordCount = sourceRecordCount - eligibleRecordCount;
      if (eligible.length > 0) {
        const durations = eligible.map((t) => t.elapsedBusinessMinutes);
        const median = computeMedian(durations);
        numeratorValue = median;
        denominatorValue = eligible.length;
        computedValue = median;
      } else {
        numeratorValue = null;
        denominatorValue = 0;
        computedValue = null;
      }
      break;
    }

    case "INCIDENT_SLA_COMPLIANCE_RATE":
    case "SERVICE_REQUEST_SLA_COMPLIANCE_RATE": {
      // Eligible: resolved/closed tickets OR open tickets already past due (breached)
      const eligible = applicable.filter(
        (t) => isResolvedOrClosed(t) || t.resolutionBreached,
      );
      const inFlightOnTrack = applicable.length - eligible.length;
      if (inFlightOnTrack > 0) excludedSummary.inFlightNotYetDue = inFlightOnTrack;
      eligibleRecordCount = eligible.length;
      excludedRecordCount = sourceRecordCount - eligibleRecordCount;
      if (eligible.length > 0) {
        const met = eligible.filter((t) => !t.resolutionBreached).length;
        numeratorValue = met;
        denominatorValue = eligible.length;
        computedValue = roundHalfUp((met / eligible.length) * 100);
      } else {
        numeratorValue = 0;
        denominatorValue = 0;
        computedValue = null;
      }
      break;
    }

    case "INCIDENT_SLA_BREACH_RATE": {
      const eligible = applicable.filter(
        (t) => isResolvedOrClosed(t) || t.resolutionBreached,
      );
      const inFlightOnTrack = applicable.length - eligible.length;
      if (inFlightOnTrack > 0) excludedSummary.inFlightNotYetDue = inFlightOnTrack;
      eligibleRecordCount = eligible.length;
      excludedRecordCount = sourceRecordCount - eligibleRecordCount;
      if (eligible.length > 0) {
        const breached = eligible.filter((t) => t.resolutionBreached).length;
        numeratorValue = breached;
        denominatorValue = eligible.length;
        computedValue = roundHalfUp((breached / eligible.length) * 100);
      } else {
        numeratorValue = 0;
        denominatorValue = 0;
        computedValue = null;
      }
      break;
    }

    case "INCIDENT_REOPEN_RATE": {
      const eligible = applicable.filter(
        (t) => isResolvedOrClosed(t) || t.reopenCount > 0,
      );
      const neverResolved = applicable.length - eligible.length;
      if (neverResolved > 0) excludedSummary.neverResolved = neverResolved;
      eligibleRecordCount = eligible.length;
      excludedRecordCount = sourceRecordCount - eligibleRecordCount;
      if (eligible.length > 0) {
        const reopened = eligible.filter((t) => t.reopenCount > 0).length;
        numeratorValue = reopened;
        denominatorValue = eligible.length;
        computedValue = roundHalfUp((reopened / eligible.length) * 100);
      } else {
        numeratorValue = 0;
        denominatorValue = 0;
        computedValue = null;
      }
      break;
    }

    case "INCIDENT_VOLUME": {
      eligibleRecordCount = applicable.length;
      excludedRecordCount = notApplicableCount;
      numeratorValue = applicable.length;
      denominatorValue = null;
      computedValue = applicable.length;
      break;
    }

    case "OPEN_INCIDENT_BACKLOG": {
      const refMs = input.referenceTimestamp.getTime();
      const existingAsOfRef = applicable.filter(
        (t) => new Date(t.openedAt).getTime() <= refMs,
      );
      const openedAfterRef = applicable.length - existingAsOfRef.length;
      if (openedAfterRef > 0) excludedSummary.openedAfterReference = openedAfterRef;

      const openTickets = existingAsOfRef.filter((t) => {
        if (!isResolvedOrClosed(t)) return true;
        return Boolean(t.resolvedAt && new Date(t.resolvedAt).getTime() > refMs);
      });
      eligibleRecordCount = existingAsOfRef.length;
      excludedRecordCount = sourceRecordCount - eligibleRecordCount;
      numeratorValue = openTickets.length;
      denominatorValue = null;
      computedValue = openTickets.length;
      break;
    }

    case "OVERDUE_INCIDENT_COUNT": {
      const refMs = input.referenceTimestamp.getTime();
      const existingAsOfRef = applicable.filter(
        (t) => new Date(t.openedAt).getTime() <= refMs,
      );
      const openedAfterRef = applicable.length - existingAsOfRef.length;
      if (openedAfterRef > 0) excludedSummary.openedAfterReference = openedAfterRef;

      const overdue = existingAsOfRef.filter((t) => {
        const isOpenAsOfRef =
          !isResolvedOrClosed(t) ||
          Boolean(t.resolvedAt && new Date(t.resolvedAt).getTime() > refMs);
        return isOpenAsOfRef && !t.isPaused && t.resolutionBreached;
      });
      eligibleRecordCount = existingAsOfRef.length;
      excludedRecordCount = sourceRecordCount - eligibleRecordCount;
      numeratorValue = overdue.length;
      denominatorValue = null;
      computedValue = overdue.length;
      break;
    }
  }

  // BR-RULE-23: Zero denominator / zero eligible sample for non-count formulas => INSUFFICIENT_DATA & NULL!
  const isNotCalculable = computedValue === null;
  const calculationStatus: KpiCalculationStatus = isNotCalculable
    ? "NOT_CALCULABLE"
    : "CALCULATED";
  const dataQualityStatus: MetricDataQualityStatus = isNotCalculable
    ? "INSUFFICIENT_DATA"
    : input.dataClassification === "SYNTHETIC_DEMO"
      ? "SIMULATED"
      : "VALID";

  const achievementStatus = evaluateKpiAchievement({
    computedValue,
    targetValue: input.targetValue,
    warningThreshold: input.warningThreshold,
    criticalThreshold: input.criticalThreshold,
    targetDirection: input.targetDirection,
  });

  return {
    formulaKey: input.formulaKey,
    formulaVersion: input.formulaVersion,
    sourceRecordCount,
    eligibleRecordCount,
    excludedRecordCount,
    numeratorValue,
    denominatorValue,
    computedValue,
    achievementStatus,
    dataQualityStatus,
    calculationStatus,
    inputSignature,
    excludedSummary,
    roundingRule: "ROUND_HALF_UP_2DP",
    sourcePopulation: spec.sourcePopulation,
  };
}

export interface ServiceMetricComputationOutput {
  readonly totalIncidents: number;
  readonly resolvedIncidents: number;
  readonly incidentSlaEligible: number;
  readonly incidentSlaMet: number;
  readonly incidentSlaBreached: number;
  readonly incidentSlaCompliancePct: number | null;
  readonly totalRequests: number;
  readonly resolvedRequests: number;
  readonly requestSlaEligible: number;
  readonly requestSlaMet: number;
  readonly requestSlaBreached: number;
  readonly requestSlaCompliancePct: number | null;
  readonly avgFirstResponseMinutes: number | null;
  readonly avgResolutionMinutes: number | null;
  readonly medianResolutionMinutes: number | null;
  readonly openIncidentBacklog: number;
  readonly overdueIncidentCount: number;
  readonly reopenCount: number;
  readonly reopenRatePct: number | null;
  readonly excludedRecordCount: number;
  readonly dataQualityStatus: MetricDataQualityStatus;
}

export function computeServiceMetricAggregate(params: {
  readonly evaluatedTickets: ReadonlyArray<TicketSlaEvaluationResult>;
  readonly dataClassification: DataClassification;
}): ServiceMetricComputationOutput {
  const dedup = new Map<string, TicketSlaEvaluationResult>();
  for (const t of params.evaluatedTickets) {
    if (!dedup.has(t.ticketId)) dedup.set(t.ticketId, t);
  }
  const all = [...dedup.values()];
  const notApplicable = all.filter((t) => t.slaStatus === "NOT_APPLICABLE").length;
  const active = all.filter((t) => t.slaStatus !== "NOT_APPLICABLE");

  const incidents = active.filter((t) => t.ticketKind === "INCIDENT");
  const requests = active.filter((t) => t.ticketKind === "SERVICE_REQUEST");

  const isDone = (t: TicketSlaEvaluationResult) =>
    t.ticketStatus === "RESOLVED" || t.ticketStatus === "CLOSED";

  const resolvedInc = incidents.filter(isDone);
  const incEligible = incidents.filter((t) => isDone(t) || t.resolutionBreached);
  const incBreached = incEligible.filter((t) => t.resolutionBreached).length;
  const incMet = incEligible.length - incBreached;
  const incidentSlaCompliancePct =
    incEligible.length > 0 ? roundHalfUp((incMet / incEligible.length) * 100) : null;

  const resolvedReq = requests.filter(isDone);
  const reqEligible = requests.filter((t) => isDone(t) || t.resolutionBreached);
  const reqBreached = reqEligible.filter((t) => t.resolutionBreached).length;
  const reqMet = reqEligible.length - reqBreached;
  const requestSlaCompliancePct =
    reqEligible.length > 0 ? roundHalfUp((reqMet / reqEligible.length) * 100) : null;

  const respList = incidents
    .map((t) => t.responseBusinessMinutes)
    .filter((v): v is number => v !== null);
  const avgFirstResponseMinutes =
    respList.length > 0
      ? roundHalfUp(respList.reduce((a, b) => a + b, 0) / respList.length)
      : null;

  const resList = resolvedInc.map((t) => t.elapsedBusinessMinutes);
  const avgResolutionMinutes =
    resList.length > 0
      ? roundHalfUp(resList.reduce((a, b) => a + b, 0) / resList.length)
      : null;
  const medianResolutionMinutes = computeMedian(resList);

  const openIncidentBacklog = incidents.filter((t) => !isDone(t)).length;
  const overdueIncidentCount = incidents.filter(
    (t) => !isDone(t) && !t.isPaused && t.resolutionBreached,
  ).length;

  const reopenEligible = incidents.filter((t) => isDone(t) || t.reopenCount > 0);
  const reopenCount = reopenEligible.filter((t) => t.reopenCount > 0).length;
  const reopenRatePct =
    reopenEligible.length > 0
      ? roundHalfUp((reopenCount / reopenEligible.length) * 100)
      : null;

  const hasAnySample = active.length > 0;
  const dataQualityStatus: MetricDataQualityStatus = !hasAnySample
    ? "INSUFFICIENT_DATA"
    : params.dataClassification === "SYNTHETIC_DEMO"
      ? "SIMULATED"
      : "VALID";

  return {
    totalIncidents: incidents.length,
    resolvedIncidents: resolvedInc.length,
    incidentSlaEligible: incEligible.length,
    incidentSlaMet: incMet,
    incidentSlaBreached: incBreached,
    incidentSlaCompliancePct,
    totalRequests: requests.length,
    resolvedRequests: resolvedReq.length,
    requestSlaEligible: reqEligible.length,
    requestSlaMet: reqMet,
    requestSlaBreached: reqBreached,
    requestSlaCompliancePct,
    avgFirstResponseMinutes,
    avgResolutionMinutes,
    medianResolutionMinutes,
    openIncidentBacklog,
    overdueIncidentCount,
    reopenCount,
    reopenRatePct,
    excludedRecordCount: notApplicable,
    dataQualityStatus,
  };
}

/**
 * Mitigates CSV Formula Injection (OWASP) by prefixing cells beginning with
 * =, +, -, @, tab, or CR with a single quote before RFC-4180 escaping.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatM8Code(
  prefix: "MET" | "KCL",
  yearUtc: number,
  sequenceNumber: number,
): string {
  return `${prefix}-${yearUtc}-${String(sequenceNumber).padStart(4, "0")}`;
}
