import * as z from "zod";

export const createSlaCalendarOverrideSchema = z
  .object({
    slaDefinitionId: z.string().uuid(),
    serviceCalendarId: z.string().uuid(),
    effectiveFrom: z.string().date(),
    effectiveUntil: z.string().date().nullable().optional(),
    reason: z.string().trim().min(5).max(250),
  })
  .strict();

export const computeServiceMetricSchema = z
  .object({
    serviceId: z.string().uuid(),
    periodStart: z.string().datetime(),
    periodEnd: z.string().datetime(),
    referenceTimestamp: z.string().datetime().optional(),
    dataClassification: z.enum(["REAL", "TEST", "SYNTHETIC_DEMO"]).optional(),
    supersedesMetricId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const createKpiSchema = z
  .object({
    orgUnitId: z.string().uuid(),
    kpiCode: z.string().trim().min(2).max(32),
    version: z.number().int().min(1).optional(),
    name: z.string().trim().min(3).max(150),
    description: z.string().trim().min(5).max(3000),
    category: z.enum([
      "SLA_COMPLIANCE",
      "RESPONSE_TIME",
      "RESOLUTION_TIME",
      "VOLUME_BACKLOG",
      "RELIABILITY",
      "SERVICE_FULFILLMENT",
    ]),
    formulaKey: z.enum([
      "INCIDENT_FIRST_RESPONSE_TIME_AVG",
      "INCIDENT_RESOLUTION_TIME_AVG",
      "INCIDENT_RESOLUTION_TIME_MEDIAN",
      "INCIDENT_SLA_COMPLIANCE_RATE",
      "INCIDENT_SLA_BREACH_RATE",
      "INCIDENT_VOLUME",
      "SERVICE_REQUEST_FULFILLMENT_TIME_AVG",
      "SERVICE_REQUEST_SLA_COMPLIANCE_RATE",
      "OPEN_INCIDENT_BACKLOG",
      "OVERDUE_INCIDENT_COUNT",
      "INCIDENT_REOPEN_RATE",
    ]),
    formulaText: z.string().trim().max(2000).optional(),
    formulaVersion: z.string().trim().min(2).max(32).optional(),
    numeratorSource: z.string().trim().max(200).optional(),
    denominatorSource: z.string().trim().max(200).nullable().optional(),
    aggregationMethod: z.enum(["RATIO_PCT", "AVERAGE", "MEDIAN", "COUNT"]).optional(),
    unit: z.string().trim().min(1).max(30).optional(),
    periodType: z.enum([
      "DAILY",
      "WEEKLY",
      "MONTHLY",
      "QUARTERLY",
      "SEMESTER",
      "ANNUAL",
      "CUSTOM",
    ]),
    targetValue: z.number().finite().nullable().optional(),
    targetDirection: z.enum(["HIGHER_IS_BETTER", "LOWER_IS_BETTER"]).optional(),
    warningThreshold: z.number().finite().nullable().optional(),
    criticalThreshold: z.number().finite().nullable().optional(),
    effectiveFrom: z.string().date().nullable().optional(),
    effectiveUntil: z.string().date().nullable().optional(),
    ownerId: z.string().uuid(),
    frameworkReferenceId: z.string().uuid().nullable().optional(),
    isActive: z.boolean().optional(),
    dataClassification: z.enum(["REAL", "TEST", "SYNTHETIC_DEMO"]).optional(),
  })
  .strict();

export const updateKpiSchema = z
  .object({
    name: z.string().trim().min(3).max(150).optional(),
    description: z.string().trim().min(5).max(3000).optional(),
    formulaText: z.string().trim().max(2000).optional(),
    formulaVersion: z.string().trim().min(2).max(32).optional(),
    numeratorSource: z.string().trim().max(200).optional(),
    denominatorSource: z.string().trim().max(200).nullable().optional(),
    unit: z.string().trim().min(1).max(30).optional(),
    periodType: z
      .enum(["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "SEMESTER", "ANNUAL", "CUSTOM"])
      .optional(),
    targetValue: z.number().finite().nullable().optional(),
    targetDirection: z.enum(["HIGHER_IS_BETTER", "LOWER_IS_BETTER"]).optional(),
    warningThreshold: z.number().finite().nullable().optional(),
    criticalThreshold: z.number().finite().nullable().optional(),
    effectiveFrom: z.string().date().nullable().optional(),
    effectiveUntil: z.string().date().nullable().optional(),
    ownerId: z.string().uuid().optional(),
    frameworkReferenceId: z.string().uuid().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const calculateKpiSchema = z
  .object({
    kpiId: z.string().uuid(),
    periodStart: z.string().datetime(),
    periodEnd: z.string().datetime(),
    referenceTimestamp: z.string().datetime().optional(),
    dataClassification: z.enum(["REAL", "TEST", "SYNTHETIC_DEMO"]).optional(),
    supersedesCalculationId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const linkKpiGovernanceMappingSchema = z
  .object({
    governanceMappingId: z.string().uuid(),
    notes: z.string().trim().max(250).nullable().optional(),
  })
  .strict();
