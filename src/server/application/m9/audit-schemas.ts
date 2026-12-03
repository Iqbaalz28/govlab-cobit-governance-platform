import { z } from "zod";

const uuidSchema = z.string().uuid("Harus berupa UUID yang valid.");
const dataClassificationSchema = z.enum(["REAL", "SYNTHETIC_DEMO", "TEST"]);
const prioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);

export const auditTypeSchema = z.enum([
  "INTERNAL_COMPLIANCE_REVIEW",
  "OPERATIONAL_AUDIT",
  "FOLLOW_UP_AUDIT",
  "THEMATIC_IT_AUDIT",
]);

export const auditSessionStatusSchema = z.enum([
  "DRAFT",
  "PLANNED",
  "IN_PROGRESS",
  "ON_HOLD",
  "REVIEW",
  "COMPLETED",
  "REOPENED",
  "CANCELLED",
]);

export const auditTeamRoleSchema = z.enum([
  "LEAD_AUDITOR",
  "TEAM_AUDITOR",
  "OBSERVER",
]);

export const findingClassificationSchema = z.enum([
  "NON_CONFORMITY",
  "OBSERVATION",
  "OPPORTUNITY_FOR_IMPROVEMENT",
  "POSITIVE_PRACTICE",
]);

export const findingStatusSchema = z.enum([
  "DRAFT",
  "OPEN",
  "ASSIGNED",
  "IN_PROGRESS",
  "PENDING_VERIFICATION",
  "CLOSED",
  "REOPENED",
]);

export const correctiveActionStatusSchema = z.enum([
  "PROPOSED",
  "APPROVED",
  "IN_PROGRESS",
  "SUBMITTED_FOR_VERIFICATION",
  "VERIFIED_EFFECTIVE",
  "REVISION_REQUIRED",
  "REOPENED",
  "CANCELLED",
]);

export const verificationEffectivenessSchema = z.enum([
  "EFFECTIVE",
  "PARTIALLY_EFFECTIVE",
  "INEFFECTIVE",
]);

export const auditEvidenceSourceClassSchema = z.enum([
  "FILE_EVIDENCE",
  "OPERATIONAL_RECORD",
  "ASSESSMENT_EVIDENCE",
  "KPI_METRIC_SNAPSHOT",
  "EXTERNAL_REFERENCE",
]);

// --- Audit Sessions ---

export const createAuditSessionSchema = z
  .object({
    orgUnitId: uuidSchema,
    frameworkVersionId: uuidSchema,
    relatedAssessmentId: uuidSchema.nullable().optional(),
    leadAuditorId: uuidSchema.optional(),
    title: z.string().trim().min(5).max(200),
    description: z.string().trim().min(10).max(5000),
    auditType: auditTypeSchema.optional(),
    scopeNotes: z.string().trim().min(10).max(5000),
    objective: z.string().trim().min(10).max(5000),
    criteriaNotes: z.string().trim().min(5).max(5000),
    methodology: z.string().trim().min(5).max(5000),
    plannedStartDate: z.string().trim().min(1),
    plannedEndDate: z.string().trim().min(1),
    dataClassification: dataClassificationSchema.optional(),
  })
  .strict();

export const updateAuditSessionSchema = z
  .object({
    version: z.number().int().positive(),
    title: z.string().trim().min(5).max(200).optional(),
    description: z.string().trim().min(10).max(5000).optional(),
    auditType: auditTypeSchema.optional(),
    scopeNotes: z.string().trim().min(10).max(5000).optional(),
    objective: z.string().trim().min(10).max(5000).optional(),
    criteriaNotes: z.string().trim().min(5).max(5000).optional(),
    methodology: z.string().trim().min(5).max(5000).optional(),
    plannedStartDate: z.string().trim().min(1).optional(),
    plannedEndDate: z.string().trim().min(1).optional(),
    relatedAssessmentId: uuidSchema.nullable().optional(),
  })
  .strict();

export const manageSessionAuditorSchema = z
  .object({
    action: z.enum(["ASSIGN", "REVOKE"]),
    auditorId: uuidSchema,
    teamRole: auditTeamRoleSchema.optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const transitionAuditSessionSchema = z
  .object({
    targetStatus: auditSessionStatusSchema,
    version: z.number().int().positive(),
    reason: z.string().trim().max(2000).optional(),
    closureSummary: z.string().trim().max(5000).optional(),
  })
  .strict();

// --- Evidence Links (5-Class) ---

export const linkAuditEvidenceSchema = z
  .object({
    sourceClass: auditEvidenceSourceClassSchema,
    sourceModule: z.string().trim().min(2).max(16),
    sourceEntityType: z.string().trim().min(2).max(50),
    sourceEntityId: uuidSchema.nullable().optional(),
    evidenceRecordId: uuidSchema.nullable().optional(),
    sourceReferenceCode: z.string().trim().min(2).max(80).optional(),
    externalUrlOrCitation: z.string().trim().max(500).nullable().optional(),
    relationNotes: z.string().trim().max(300).nullable().optional(),
  })
  .strict();

// --- Audit Findings ---

export const createAuditFindingSchema = z
  .object({
    auditSessionId: uuidSchema,
    assessmentId: uuidSchema.nullable().optional(),
    assessmentGapId: uuidSchema.nullable().optional(),
    assessmentRecommendationId: uuidSchema.nullable().optional(),
    frameworkReferenceId: uuidSchema.nullable().optional(),
    title: z.string().trim().min(5).max(200),
    description: z.string().trim().min(10).max(5000),
    criteriaReference: z.string().trim().min(5).max(2000),
    classification: findingClassificationSchema.optional(),
    severity: prioritySchema.optional(),
    rootCause: z.string().trim().min(10).max(5000),
    impact: z.string().trim().min(10).max(5000),
    recommendation: z.string().trim().min(10).max(5000),
    dueDate: z.string().trim().min(1),
  })
  .strict();

export const updateAuditFindingSchema = z
  .object({
    version: z.number().int().positive(),
    title: z.string().trim().min(5).max(200).optional(),
    description: z.string().trim().min(10).max(5000).optional(),
    criteriaReference: z.string().trim().min(5).max(2000).optional(),
    classification: findingClassificationSchema.optional(),
    severity: prioritySchema.optional(),
    rootCause: z.string().trim().min(10).max(5000).optional(),
    impact: z.string().trim().min(10).max(5000).optional(),
    recommendation: z.string().trim().min(10).max(5000).optional(),
    dueDate: z.string().trim().min(1).optional(),
    frameworkReferenceId: uuidSchema.nullable().optional(),
  })
  .strict();

export const reviewAuditFindingSchema = z
  .object({
    decision: z.literal("APPROVE_PUBLISH"),
    version: z.number().int().positive(),
    reviewNotes: z.string().trim().max(2000).optional(),
  })
  .strict();

export const assignAuditFindingOwnerSchema = z
  .object({
    ownerId: uuidSchema,
    version: z.number().int().positive(),
    assignmentNotes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const transitionAuditFindingSchema = z
  .object({
    action: z.enum(["CLOSE", "REOPEN"]),
    version: z.number().int().positive(),
    reason: z.string().trim().min(10).max(2000),
  })
  .strict();

// --- Corrective Actions & Verifications ---

export const proposeCorrectiveActionSchema = z
  .object({
    actionDescription: z.string().trim().min(10).max(5000),
    rootCauseReference: z.string().trim().min(5).max(3000),
    actionPlan: z.string().trim().min(10).max(5000),
    ownerId: uuidSchema,
    plannedStartDate: z.string().trim().min(1).nullable().optional(),
    dueDate: z.string().trim().min(1),
  })
  .strict();

export const updateCorrectiveActionSchema = z
  .object({
    version: z.number().int().positive(),
    action: z
      .enum(["APPROVE", "CANCEL", "REASSIGN_OWNER", "START", "UPDATE_PROGRESS"])
      .optional(),
    ownerId: uuidSchema.optional(),
    actionDescription: z.string().trim().min(10).max(5000).optional(),
    actionPlan: z.string().trim().min(10).max(5000).optional(),
    dueDate: z.string().trim().min(1).optional(),
    progressPct: z.number().int().min(0).max(100).optional(),
    completionNotes: z.string().trim().max(5000).nullable().optional(),
    completionEvidenceId: uuidSchema.nullable().optional(),
    reason: z.string().trim().max(1000).optional(),
    // Explicitly capture forbidden targetStatus attempts so service rejects with 403 SOD_VIOLATION!
    status: z.string().optional(),
  })
  .strict();

export const submitCorrectiveActionSchema = z
  .object({
    version: z.number().int().positive(),
    completionNotes: z.string().trim().min(15).max(5000),
    completionEvidenceId: uuidSchema.nullable().optional(),
    actualCompletionDate: z.string().trim().min(1).nullable().optional(),
  })
  .strict();

export const assignVerifierSchema = z
  .object({
    verifierId: uuidSchema,
    version: z.number().int().positive(),
  })
  .strict();

export const verifyCorrectiveActionSchema = z
  .object({
    version: z.number().int().positive(),
    verificationMethod: z.string().trim().min(3).max(60),
    verificationCriteria: z.string().trim().min(10).max(3000),
    effectivenessResult: verificationEffectivenessSchema,
    verificationNotes: z.string().trim().min(15).max(5000),
    rejectionReason: z.string().trim().max(3000).nullable().optional(),
    followUpRecommendation: z.string().trim().max(3000).nullable().optional(),
    // DEC-M9-05: Finding closure is strictly opt-in & explicit (default false!)
    closeFindingIfAllEffective: z.boolean().optional(),
  })
  .strict();
