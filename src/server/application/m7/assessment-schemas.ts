import * as z from "zod";
import { ALLOWED_GAP_CATEGORIES } from "@/server/domain/m7/assessment-rules";

export const createFrameworkObjectiveBodySchema = z
  .object({
    frameworkVersionId: z.string().uuid(),
    domainCode: z.enum(["EDM", "APO", "BAI", "DSS", "MEA"]),
    objectiveCode: z.string().trim().min(3).max(20),
    objectiveName: z.string().trim().min(3).max(200),
    historicalComparatorCode: z.string().trim().max(80).nullable().optional(),
    verificationStatus: z
      .enum([
        "VERIFIED",
        "PARTIALLY_VERIFIED",
        "PROPOSED_MAPPING",
        "UNVERIFIED",
        "NOT_APPLICABLE",
      ])
      .optional(),
    sourceSection: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

export const createFrameworkPracticeBodySchema = z
  .object({
    frameworkObjectiveId: z.string().uuid(),
    practiceCode: z.string().trim().min(3).max(30),
    practiceName: z.string().trim().min(3).max(250),
    verificationStatus: z
      .enum([
        "VERIFIED",
        "PARTIALLY_VERIFIED",
        "PROPOSED_MAPPING",
        "UNVERIFIED",
        "NOT_APPLICABLE",
      ])
      .optional(),
    sourceSection: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

export const createOrganizationalGoalBodySchema = z
  .object({
    orgUnitId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().max(2000).nullable().optional(),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
  })
  .strict();

export const createGovernanceMappingBodySchema = z
  .object({
    orgGoalId: z.string().uuid(),
    frameworkReferenceId: z.string().uuid(),
    moduleCode: z.string().trim().min(2).max(20),
    requirementCodes: z.string().trim().min(2).max(200),
    controlMechanism: z.string().trim().min(5).max(3000),
    mappingStatus: z
      .enum([
        "VERIFIED",
        "PARTIALLY_VERIFIED",
        "PROPOSED_MAPPING",
        "UNVERIFIED",
        "NOT_APPLICABLE",
      ])
      .optional(),
  })
  .strict();

export const updateGovernanceMappingBodySchema = z
  .object({
    moduleCode: z.string().trim().min(2).max(20).optional(),
    requirementCodes: z.string().trim().min(2).max(200).optional(),
    controlMechanism: z.string().trim().min(5).max(3000).optional(),
    mappingStatus: z
      .enum([
        "VERIFIED",
        "PARTIALLY_VERIFIED",
        "PROPOSED_MAPPING",
        "UNVERIFIED",
        "NOT_APPLICABLE",
      ])
      .optional(),
  })
  .strict();

export const createAssessmentCriterionBodySchema = z
  .object({
    orgUnitId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(3).max(200),
    description: z.string().trim().min(10).max(4000),
    sourceType: z.enum([
      "OFFICIAL_FRAMEWORK_REFERENCE",
      "OFFICIAL_FRAMEWORK_PRACTICE",
      "LOCAL_CONTROL_CRITERIA",
      "ORGANIZATION_DEFINED",
      "SYNTHETIC_DEMO_CRITERIA",
    ]),
    frameworkVersionId: z.string().uuid().nullable().optional(),
    frameworkObjectiveId: z.string().uuid().nullable().optional(),
    frameworkReferenceId: z.string().uuid().nullable().optional(),
    sourceVersion: z.string().trim().max(60).nullable().optional(),
    referenceLocation: z.string().trim().max(200).nullable().optional(),
    verificationStatus: z
      .enum([
        "VERIFIED",
        "PARTIALLY_VERIFIED",
        "PROPOSED_MAPPING",
        "UNVERIFIED",
        "NOT_APPLICABLE",
      ])
      .optional(),
    applicablePeriod: z.string().trim().max(60).nullable().optional(),
    ownerId: z.string().uuid().optional(),
  })
  .strict();

export const updateAssessmentCriterionBodySchema = z
  .object({
    title: z.string().trim().min(3).max(200).optional(),
    description: z.string().trim().min(10).max(4000).optional(),
    applicablePeriod: z.string().trim().max(60).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const createAssessmentBodySchema = z
  .object({
    orgUnitId: z.string().uuid().optional(),
    frameworkVersionId: z.string().uuid(),
    title: z.string().trim().min(5).max(200),
    purpose: z.string().trim().min(10).max(3000),
    reviewType: z.string().trim().min(3).max(60).optional(),
    assessmentTierMetadata: z
      .enum(["BOARD_LEVEL", "HIGH_LEVEL", "DETAILED", "CONTROL_READINESS"])
      .optional(),
    methodVersion: z.string().trim().min(3).max(40).optional(),
    isOfficialIsacaAssessment: z.boolean().optional(),
    scopeDescription: z.string().trim().min(10).max(4000),
    includedModules: z
      .array(z.enum(["F0", "M2", "M3", "M4", "M5", "M6"]))
      .optional(),
    periodStart: z.string().trim().min(10),
    periodEnd: z.string().trim().min(10),
    assessorId: z.string().uuid().optional(),
    limitationsNote: z.string().trim().max(3000).nullable().optional(),
    criterionIds: z.array(z.string().uuid()).optional(),
  })
  .strict();

export const updateAssessmentBodySchema = z
  .object({
    version: z.number().int().min(1),
    title: z.string().trim().min(5).max(200).optional(),
    purpose: z.string().trim().min(10).max(3000).optional(),
    scopeDescription: z.string().trim().min(10).max(4000).optional(),
    includedModules: z
      .array(z.enum(["F0", "M2", "M3", "M4", "M5", "M6"]))
      .optional(),
    periodStart: z.string().trim().min(10).optional(),
    periodEnd: z.string().trim().min(10).optional(),
    assessorId: z.string().uuid().optional(),
    limitationsNote: z.string().trim().max(3000).nullable().optional(),
  })
  .strict();

export const addScopeCriterionBodySchema = z
  .object({
    criterionId: z.string().uuid(),
    frameworkReferenceId: z.string().uuid().nullable().optional(),
    governanceMappingId: z.string().uuid().nullable().optional(),
    isMandatory: z.boolean().optional(),
  })
  .strict();

export const attachEvidenceBodySchema = z
  .object({
    sourceModule: z.enum(["F0", "M2", "M3", "M4", "M5", "M6", "M8"]),
    sourceEntityType: z.enum([
      "evidence_record",
      "asset",
      "service",
      "maintenance_record",
      "incident",
      "service_request",
      "risk",
      "risk_assessment",
      "risk_treatment",
      "change_request",
      "policy",
      "document_version",
      "kpi_calculation",
      "service_metric",
    ]),
    sourceEntityId: z.string().uuid(),
    relationNotes: z.string().trim().max(250).nullable().optional(),
  })
  .strict();

export const verifyEvidenceBodySchema = z
  .object({
    relevanceStatus: z.enum([
      "VERIFIED_RELEVANT",
      "INTEGRITY_ONLY_NOT_RELEVANT",
      "REJECTED",
    ]),
    verificationNotes: z.string().trim().min(10).max(2000),
  })
  .strict();

export const evaluateControlReviewBodySchema = z
  .object({
    version: z.number().int().min(1),
    readinessStatus: z.enum([
      "NOT_EVALUATED",
      "EVIDENCED",
      "PARTIALLY_EVIDENCED",
      "NOT_EVIDENCED",
      "NOT_APPLICABLE",
    ]),
    evidenceSufficiency: z.enum([
      "PENDING",
      "SUFFICIENT",
      "PARTIAL",
      "INSUFFICIENT",
    ]),
    assessorNotes: z.string().trim().max(4000).optional(),
    rationale: z.string().trim().max(4000),
    limitations: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export const createGapBodySchema = z
  .object({
    controlReviewId: z.string().uuid(),
    gapCategory: z.enum(ALLOWED_GAP_CATEGORIES),
    expectedCondition: z.string().trim().min(5).max(3000),
    observedCondition: z.string().trim().min(5).max(3000),
    explanation: z.string().trim().min(10).max(4000),
    potentialImpact: z.string().trim().min(5).max(3000),
    assessorNotes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export const updateGapStatusBodySchema = z
  .object({
    status: z.enum(["OPEN", "ACKNOWLEDGED", "ADDRESSED_IN_PLAN"]),
    assessorNotes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export const createRecommendationBodySchema = z
  .object({
    gapId: z.string().uuid(),
    title: z.string().trim().min(5).max(200),
    description: z.string().trim().min(10).max(4000),
    rationale: z.string().trim().min(10).max(3000),
    expectedImprovement: z.string().trim().max(2000).nullable().optional(),
    suggestedPriority: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
    ownerId: z.string().uuid().nullable().optional(),
  })
  .strict();

export const submitAssessmentBodySchema = z
  .object({
    comment: z.string().trim().max(2000).optional(),
  })
  .strict();

export const reviewAssessmentBodySchema = z
  .object({
    decision: z.enum(["REVIEWED", "REVISION_REQUIRED"]),
    comment: z.string().trim().min(10).max(2000),
  })
  .strict();

export const finalizeAssessmentBodySchema = z
  .object({
    limitationsNote: z.string().trim().min(10).max(3000),
    comment: z.string().trim().max(2000).optional(),
  })
  .strict();
