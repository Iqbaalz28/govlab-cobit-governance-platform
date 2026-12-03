-- CreateEnum
CREATE TYPE "audit_type_enum" AS ENUM ('INTERNAL_COMPLIANCE_REVIEW', 'OPERATIONAL_AUDIT', 'FOLLOW_UP_AUDIT', 'THEMATIC_IT_AUDIT');

-- CreateEnum
CREATE TYPE "audit_session_status_enum" AS ENUM ('DRAFT', 'PLANNED', 'IN_PROGRESS', 'ON_HOLD', 'REVIEW', 'COMPLETED', 'REOPENED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "audit_team_role_enum" AS ENUM ('LEAD_AUDITOR', 'TEAM_AUDITOR', 'OBSERVER');

-- CreateEnum
CREATE TYPE "finding_classification_enum" AS ENUM ('NON_CONFORMITY', 'OBSERVATION', 'OPPORTUNITY_FOR_IMPROVEMENT', 'POSITIVE_PRACTICE');

-- CreateEnum
CREATE TYPE "finding_status_enum" AS ENUM ('DRAFT', 'OPEN', 'ASSIGNED', 'IN_PROGRESS', 'PENDING_VERIFICATION', 'CLOSED', 'REOPENED');

-- CreateEnum
CREATE TYPE "corrective_action_status_enum" AS ENUM ('PROPOSED', 'APPROVED', 'IN_PROGRESS', 'SUBMITTED_FOR_VERIFICATION', 'VERIFIED_EFFECTIVE', 'REVISION_REQUIRED', 'REOPENED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "verification_effectiveness_enum" AS ENUM ('EFFECTIVE', 'PARTIALLY_EFFECTIVE', 'INEFFECTIVE');

-- CreateEnum
CREATE TYPE "audit_evidence_source_class_enum" AS ENUM ('FILE_EVIDENCE', 'OPERATIONAL_RECORD', 'ASSESSMENT_EVIDENCE', 'KPI_METRIC_SNAPSHOT', 'EXTERNAL_REFERENCE');

-- CreateTable
CREATE TABLE "audit_sessions" (
    "id" UUID NOT NULL,
    "session_code" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "framework_version_id" UUID NOT NULL,
    "related_assessment_id" UUID,
    "lead_auditor_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "audit_type" "audit_type_enum" NOT NULL DEFAULT 'INTERNAL_COMPLIANCE_REVIEW',
    "scope_notes" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "criteria_notes" TEXT NOT NULL,
    "methodology" TEXT NOT NULL,
    "planned_start_date" DATE NOT NULL,
    "planned_end_date" DATE NOT NULL,
    "actual_start_date" DATE,
    "actual_end_date" DATE,
    "status" "audit_session_status_enum" NOT NULL DEFAULT 'DRAFT',
    "closure_summary" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "completed_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "audit_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_session_auditors" (
    "id" UUID NOT NULL,
    "audit_session_id" UUID NOT NULL,
    "auditor_id" UUID NOT NULL,
    "team_role" "audit_team_role_enum" NOT NULL DEFAULT 'TEAM_AUDITOR',
    "assigned_by" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "revoked_by" UUID,
    "revocation_reason" VARCHAR(300),

    CONSTRAINT "audit_session_auditors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_findings" (
    "id" UUID NOT NULL,
    "finding_code" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "audit_session_id" UUID NOT NULL,
    "assessment_id" UUID,
    "assessment_gap_id" UUID,
    "assessment_recommendation_id" UUID,
    "framework_reference_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "criteria_reference" TEXT NOT NULL,
    "classification" "finding_classification_enum" NOT NULL DEFAULT 'NON_CONFORMITY',
    "severity" "priority_enum" NOT NULL DEFAULT 'MEDIUM',
    "root_cause" TEXT NOT NULL,
    "impact" TEXT NOT NULL,
    "recommendation" TEXT NOT NULL,
    "owner_id" UUID,
    "due_date" DATE NOT NULL,
    "status" "finding_status_enum" NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID NOT NULL,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "closed_by" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "reopen_count" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "audit_findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corrective_actions" (
    "id" UUID NOT NULL,
    "action_code" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "finding_id" UUID NOT NULL,
    "action_description" TEXT NOT NULL,
    "root_cause_reference" TEXT NOT NULL,
    "action_plan" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "planned_start_date" DATE,
    "due_date" DATE NOT NULL,
    "actual_completion_date" DATE,
    "progress_pct" INTEGER NOT NULL DEFAULT 0,
    "status" "corrective_action_status_enum" NOT NULL DEFAULT 'PROPOSED',
    "completion_notes" TEXT,
    "completion_evidence_id" UUID,
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),
    "submitted_by" UUID,
    "submitted_at" TIMESTAMPTZ(6),
    "assigned_verifier_id" UUID,
    "closed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "corrective_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corrective_action_verifications" (
    "id" UUID NOT NULL,
    "verification_code" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "corrective_action_id" UUID NOT NULL,
    "verifier_id" UUID NOT NULL,
    "verification_method" VARCHAR(60) NOT NULL,
    "verification_criteria" TEXT NOT NULL,
    "evidence_reviewed_json" JSONB NOT NULL DEFAULT '[]',
    "effectiveness_result" "verification_effectiveness_enum" NOT NULL,
    "verification_notes" TEXT NOT NULL,
    "rejection_reason" TEXT,
    "follow_up_recommendation" TEXT,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "verified_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "corrective_action_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_evidence_links" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "audit_session_id" UUID,
    "audit_finding_id" UUID,
    "corrective_action_id" UUID,
    "source_class" "audit_evidence_source_class_enum" NOT NULL,
    "source_module" VARCHAR(16) NOT NULL,
    "source_entity_type" VARCHAR(50) NOT NULL,
    "source_entity_id" UUID,
    "source_reference_code" VARCHAR(80) NOT NULL,
    "evidence_record_id" UUID,
    "file_sha256_snapshot" CHAR(64),
    "source_snapshot_signature" VARCHAR(128),
    "external_url_or_citation" VARCHAR(500),
    "relation_notes" VARCHAR(300),
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "captured_by" UUID NOT NULL,
    "captured_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_evidence_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_entity_history" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "entity_type" VARCHAR(32) NOT NULL,
    "entity_id" UUID NOT NULL,
    "audit_session_id" UUID,
    "audit_finding_id" UUID,
    "corrective_action_id" UUID,
    "event_type" VARCHAR(60) NOT NULL,
    "from_status" VARCHAR(40),
    "to_status" VARCHAR(40),
    "reason" TEXT,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "actor_id" UUID NOT NULL,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_entity_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "audit_sessions_session_code_key" ON "audit_sessions"("session_code");

-- CreateIndex
CREATE INDEX "audit_sessions_organization_id_org_unit_id_status_data_clas_idx" ON "audit_sessions"("organization_id", "org_unit_id", "status", "data_classification");

-- CreateIndex
CREATE INDEX "audit_sessions_lead_auditor_id_status_idx" ON "audit_sessions"("lead_auditor_id", "status");

-- CreateIndex
CREATE INDEX "audit_sessions_related_assessment_id_idx" ON "audit_sessions"("related_assessment_id");

-- CreateIndex
CREATE INDEX "audit_session_auditors_audit_session_id_revoked_at_idx" ON "audit_session_auditors"("audit_session_id", "revoked_at");

-- CreateIndex
CREATE INDEX "audit_session_auditors_auditor_id_revoked_at_idx" ON "audit_session_auditors"("auditor_id", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "audit_findings_finding_code_key" ON "audit_findings"("finding_code");

-- CreateIndex
CREATE INDEX "audit_findings_audit_session_id_status_severity_idx" ON "audit_findings"("audit_session_id", "status", "severity");

-- CreateIndex
CREATE INDEX "audit_findings_org_unit_id_status_due_date_data_classificat_idx" ON "audit_findings"("org_unit_id", "status", "due_date", "data_classification");

-- CreateIndex
CREATE INDEX "audit_findings_owner_id_status_idx" ON "audit_findings"("owner_id", "status");

-- CreateIndex
CREATE INDEX "audit_findings_assessment_gap_id_idx" ON "audit_findings"("assessment_gap_id");

-- CreateIndex
CREATE UNIQUE INDEX "corrective_actions_action_code_key" ON "corrective_actions"("action_code");

-- CreateIndex
CREATE INDEX "corrective_actions_finding_id_status_idx" ON "corrective_actions"("finding_id", "status");

-- CreateIndex
CREATE INDEX "corrective_actions_owner_id_status_due_date_idx" ON "corrective_actions"("owner_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "corrective_actions_org_unit_id_status_due_date_data_classif_idx" ON "corrective_actions"("org_unit_id", "status", "due_date", "data_classification");

-- CreateIndex
CREATE INDEX "corrective_actions_assigned_verifier_id_status_idx" ON "corrective_actions"("assigned_verifier_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "corrective_action_verifications_verification_code_key" ON "corrective_action_verifications"("verification_code");

-- CreateIndex
CREATE INDEX "corrective_action_verifications_corrective_action_id_verifi_idx" ON "corrective_action_verifications"("corrective_action_id", "verified_at" DESC);

-- CreateIndex
CREATE INDEX "corrective_action_verifications_verifier_id_verified_at_idx" ON "corrective_action_verifications"("verifier_id", "verified_at" DESC);

-- CreateIndex
CREATE INDEX "audit_evidence_links_audit_session_id_idx" ON "audit_evidence_links"("audit_session_id");

-- CreateIndex
CREATE INDEX "audit_evidence_links_audit_finding_id_idx" ON "audit_evidence_links"("audit_finding_id");

-- CreateIndex
CREATE INDEX "audit_evidence_links_corrective_action_id_idx" ON "audit_evidence_links"("corrective_action_id");

-- CreateIndex
CREATE INDEX "audit_evidence_links_evidence_record_id_idx" ON "audit_evidence_links"("evidence_record_id");

-- CreateIndex
CREATE INDEX "audit_evidence_links_source_class_source_module_source_enti_idx" ON "audit_evidence_links"("source_class", "source_module", "source_entity_id");

-- CreateIndex
CREATE INDEX "audit_entity_history_entity_type_entity_id_created_at_idx" ON "audit_entity_history"("entity_type", "entity_id", "created_at" ASC);

-- CreateIndex
CREATE INDEX "audit_entity_history_audit_session_id_created_at_idx" ON "audit_entity_history"("audit_session_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_entity_history_audit_finding_id_created_at_idx" ON "audit_entity_history"("audit_finding_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "audit_entity_history_corrective_action_id_created_at_idx" ON "audit_entity_history"("corrective_action_id", "created_at" DESC);

-- AddForeignKey
ALTER TABLE "audit_sessions" ADD CONSTRAINT "audit_sessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_sessions" ADD CONSTRAINT "audit_sessions_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_sessions" ADD CONSTRAINT "audit_sessions_framework_version_id_fkey" FOREIGN KEY ("framework_version_id") REFERENCES "framework_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_sessions" ADD CONSTRAINT "audit_sessions_related_assessment_id_fkey" FOREIGN KEY ("related_assessment_id") REFERENCES "assessment_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_sessions" ADD CONSTRAINT "audit_sessions_lead_auditor_id_fkey" FOREIGN KEY ("lead_auditor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_sessions" ADD CONSTRAINT "audit_sessions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_sessions" ADD CONSTRAINT "audit_sessions_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_sessions" ADD CONSTRAINT "audit_sessions_completed_by_fkey" FOREIGN KEY ("completed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_session_auditors" ADD CONSTRAINT "audit_session_auditors_audit_session_id_fkey" FOREIGN KEY ("audit_session_id") REFERENCES "audit_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_session_auditors" ADD CONSTRAINT "audit_session_auditors_auditor_id_fkey" FOREIGN KEY ("auditor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_session_auditors" ADD CONSTRAINT "audit_session_auditors_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_session_auditors" ADD CONSTRAINT "audit_session_auditors_revoked_by_fkey" FOREIGN KEY ("revoked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_audit_session_id_fkey" FOREIGN KEY ("audit_session_id") REFERENCES "audit_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessment_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_assessment_gap_id_fkey" FOREIGN KEY ("assessment_gap_id") REFERENCES "assessment_gaps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_assessment_recommendation_id_fkey" FOREIGN KEY ("assessment_recommendation_id") REFERENCES "assessment_recommendations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_framework_reference_id_fkey" FOREIGN KEY ("framework_reference_id") REFERENCES "framework_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_findings" ADD CONSTRAINT "audit_findings_closed_by_fkey" FOREIGN KEY ("closed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_finding_id_fkey" FOREIGN KEY ("finding_id") REFERENCES "audit_findings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_completion_evidence_id_fkey" FOREIGN KEY ("completion_evidence_id") REFERENCES "evidence_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_assigned_verifier_id_fkey" FOREIGN KEY ("assigned_verifier_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_action_verifications" ADD CONSTRAINT "corrective_action_verifications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_action_verifications" ADD CONSTRAINT "corrective_action_verifications_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_action_verifications" ADD CONSTRAINT "corrective_action_verifications_corrective_action_id_fkey" FOREIGN KEY ("corrective_action_id") REFERENCES "corrective_actions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corrective_action_verifications" ADD CONSTRAINT "corrective_action_verifications_verifier_id_fkey" FOREIGN KEY ("verifier_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence_links" ADD CONSTRAINT "audit_evidence_links_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence_links" ADD CONSTRAINT "audit_evidence_links_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence_links" ADD CONSTRAINT "audit_evidence_links_audit_session_id_fkey" FOREIGN KEY ("audit_session_id") REFERENCES "audit_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence_links" ADD CONSTRAINT "audit_evidence_links_audit_finding_id_fkey" FOREIGN KEY ("audit_finding_id") REFERENCES "audit_findings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence_links" ADD CONSTRAINT "audit_evidence_links_corrective_action_id_fkey" FOREIGN KEY ("corrective_action_id") REFERENCES "corrective_actions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence_links" ADD CONSTRAINT "audit_evidence_links_evidence_record_id_fkey" FOREIGN KEY ("evidence_record_id") REFERENCES "evidence_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence_links" ADD CONSTRAINT "audit_evidence_links_captured_by_fkey" FOREIGN KEY ("captured_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_entity_history" ADD CONSTRAINT "audit_entity_history_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_entity_history" ADD CONSTRAINT "audit_entity_history_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_entity_history" ADD CONSTRAINT "audit_entity_history_audit_session_id_fkey" FOREIGN KEY ("audit_session_id") REFERENCES "audit_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_entity_history" ADD CONSTRAINT "audit_entity_history_audit_finding_id_fkey" FOREIGN KEY ("audit_finding_id") REFERENCES "audit_findings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_entity_history" ADD CONSTRAINT "audit_entity_history_corrective_action_id_fkey" FOREIGN KEY ("corrective_action_id") REFERENCES "corrective_actions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_entity_history" ADD CONSTRAINT "audit_entity_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ============================================================================
-- M9 Database Constraints, Partial Unique Indexes & Security Triggers (Sprint 9)
-- ============================================================================

-- 1. Partial Unique Index: prevent duplicate active auditor assignment per session while preserving revocation history
CREATE UNIQUE INDEX "uq_audit_session_auditors_active"
  ON "audit_session_auditors" ("audit_session_id", "auditor_id")
  WHERE "revoked_at" IS NULL;

-- 2. Audit Session Date & Lifecycle Integrity Constraints
ALTER TABLE "audit_sessions"
  ADD CONSTRAINT "chk_audit_sessions_planned_dates"
  CHECK ("planned_end_date" >= "planned_start_date");

ALTER TABLE "audit_sessions"
  ADD CONSTRAINT "chk_audit_sessions_actual_dates"
  CHECK ("actual_end_date" IS NULL OR "actual_start_date" IS NULL OR "actual_end_date" >= "actual_start_date");

ALTER TABLE "audit_sessions"
  ADD CONSTRAINT "chk_audit_sessions_completed_summary"
  CHECK (
    "status" <> 'COMPLETED'::"audit_session_status_enum"
    OR ("closure_summary" IS NOT NULL AND length(trim("closure_summary")) >= 20 AND "completed_by" IS NOT NULL)
  );

-- 3. Audit Finding Closure Integrity Constraint
ALTER TABLE "audit_findings"
  ADD CONSTRAINT "chk_audit_findings_closed_at"
  CHECK (
    "status" <> 'CLOSED'::"finding_status_enum"
    OR ("closed_at" IS NOT NULL AND "closed_by" IS NOT NULL)
  );

-- 4. Corrective Action Progress, Date & Verifier-Not-Owner Constraints
ALTER TABLE "corrective_actions"
  ADD CONSTRAINT "chk_corrective_actions_progress"
  CHECK ("progress_pct" >= 0 AND "progress_pct" <= 100);

ALTER TABLE "corrective_actions"
  ADD CONSTRAINT "chk_corrective_actions_dates"
  CHECK ("planned_start_date" IS NULL OR "due_date" >= "planned_start_date");

ALTER TABLE "corrective_actions"
  ADD CONSTRAINT "chk_corrective_actions_verifier_not_owner"
  CHECK ("assigned_verifier_id" IS NULL OR "assigned_verifier_id" <> "owner_id");

-- 5. Verification Effectiveness Reason & Follow-Up Constraints
ALTER TABLE "corrective_action_verifications"
  ADD CONSTRAINT "chk_verifications_rejection_reason"
  CHECK (
    "effectiveness_result" <> 'INEFFECTIVE'::"verification_effectiveness_enum"
    OR ("rejection_reason" IS NOT NULL AND length(trim("rejection_reason")) >= 10)
  );

ALTER TABLE "corrective_action_verifications"
  ADD CONSTRAINT "chk_verifications_followup"
  CHECK (
    "effectiveness_result" = 'EFFECTIVE'::"verification_effectiveness_enum"
    OR ("follow_up_recommendation" IS NOT NULL AND length(trim("follow_up_recommendation")) >= 10)
  );

-- 6. 5-Class Evidence Integrity Constraints (NO fake SHA-256 on non-file evidence!)
ALTER TABLE "audit_evidence_links"
  ADD CONSTRAINT "chk_audit_evidence_links_target"
  CHECK (
    "audit_session_id" IS NOT NULL
    OR "audit_finding_id" IS NOT NULL
    OR "corrective_action_id" IS NOT NULL
  );

ALTER TABLE "audit_evidence_links"
  ADD CONSTRAINT "chk_audit_evidence_links_file_checksum"
  CHECK (
    (
      "source_class" = 'FILE_EVIDENCE'::"audit_evidence_source_class_enum"
      AND "evidence_record_id" IS NOT NULL
      AND "file_sha256_snapshot" IS NOT NULL
    )
    OR (
      "source_class" <> 'FILE_EVIDENCE'::"audit_evidence_source_class_enum"
      AND "evidence_record_id" IS NULL
      AND "file_sha256_snapshot" IS NULL
    )
  );

-- 7. Append-Only Immutability Triggers (reuses F0 prevent_append_only_mutation())
CREATE TRIGGER "trg_corrective_action_verifications_append_only"
  BEFORE UPDATE OR DELETE ON "corrective_action_verifications"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

CREATE TRIGGER "trg_audit_entity_history_append_only"
  BEFORE UPDATE OR DELETE ON "audit_entity_history"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

-- 8. Hard Database-Level SoD Guard on Corrective Action Verifications (DEC-M9-03 / SOD-02 / SOD-04)
CREATE OR REPLACE FUNCTION enforce_corrective_action_verification_sod()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_action_owner_id UUID;
  v_submitted_by UUID;
  v_created_by UUID;
  v_approved_by UUID;
  v_action_unit_id UUID;
  v_finding_owner_id UUID;
  v_verifier_status "user_status_enum";
  v_is_auditor BOOLEAN;
  v_is_super_admin BOOLEAN;
  v_has_operational_conflict BOOLEAN;
BEGIN
  SELECT
    ca.owner_id,
    ca.submitted_by,
    ca.created_by,
    ca.approved_by,
    ca.org_unit_id,
    af.owner_id
  INTO
    v_action_owner_id,
    v_submitted_by,
    v_created_by,
    v_approved_by,
    v_action_unit_id,
    v_finding_owner_id
  FROM "corrective_actions" ca
  INNER JOIN "audit_findings" af ON af.id = ca.finding_id
  WHERE ca.id = NEW.corrective_action_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SOD_GUARD_ERROR: Corrective action % not found.', NEW.corrective_action_id;
  END IF;

  IF NEW.verifier_id = v_action_owner_id
     OR (v_submitted_by IS NOT NULL AND NEW.verifier_id = v_submitted_by)
     OR NEW.verifier_id = v_created_by
     OR (v_approved_by IS NOT NULL AND NEW.verifier_id = v_approved_by)
     OR (v_finding_owner_id IS NOT NULL AND NEW.verifier_id = v_finding_owner_id) THEN
    RAISE EXCEPTION 'SOD-02 violation: verifier_id cannot match action owner, submitter, creator, approver, or finding owner.';
  END IF;

  SELECT u.status INTO v_verifier_status
  FROM "users" u
  WHERE u.id = NEW.verifier_id;

  IF v_verifier_status IS DISTINCT FROM 'ACTIVE'::"user_status_enum" THEN
    RAISE EXCEPTION 'SOD-02 violation: verifier account must be ACTIVE.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM "user_roles" ur
    INNER JOIN "roles" r ON r.id = ur.role_id
    WHERE ur.user_id = NEW.verifier_id
      AND ur.revoked_at IS NULL
      AND r.code = 'INTERNAL_AUDITOR'
  ) INTO v_is_auditor;

  IF NOT v_is_auditor THEN
    SELECT EXISTS (
      SELECT 1
      FROM "user_roles" ur
      INNER JOIN "roles" r ON r.id = ur.role_id
      WHERE ur.user_id = NEW.verifier_id
        AND ur.revoked_at IS NULL
        AND r.code = 'SUPER_ADMIN'
    ) INTO v_is_super_admin;

    IF v_is_super_admin THEN
      RAISE EXCEPTION 'SOD-04 violation: technical SUPER_ADMIN cannot verify corrective actions.';
    END IF;

    RAISE EXCEPTION 'SOD-02 violation: verifier must hold active INTERNAL_AUDITOR role.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM "user_roles" ur
    INNER JOIN "roles" r ON r.id = ur.role_id
    WHERE ur.user_id = NEW.verifier_id
      AND ur.revoked_at IS NULL
      AND r.code IN ('TECHNICIAN', 'LAB_HEAD', 'GOVERNANCE_MANAGER')
      AND (ur.unit_id IS NULL OR ur.unit_id = v_action_unit_id)
  ) INTO v_has_operational_conflict;

  IF v_has_operational_conflict THEN
    RAISE EXCEPTION 'SOD-02 indirect conflict violation: verifier holds an active operational role on the audited unit.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "trg_corrective_action_verifications_sod_guard"
  BEFORE INSERT ON "corrective_action_verifications"
  FOR EACH ROW
  EXECUTE FUNCTION enforce_corrective_action_verification_sod();
