-- CreateEnum
CREATE TYPE "criteria_source_type_enum" AS ENUM ('OFFICIAL_FRAMEWORK_REFERENCE', 'OFFICIAL_FRAMEWORK_PRACTICE', 'LOCAL_CONTROL_CRITERIA', 'ORGANIZATION_DEFINED', 'SYNTHETIC_DEMO_CRITERIA');

-- CreateEnum
CREATE TYPE "assessment_tier_metadata_enum" AS ENUM ('BOARD_LEVEL', 'HIGH_LEVEL', 'DETAILED', 'CONTROL_READINESS');

-- CreateEnum
CREATE TYPE "assessment_status_enum" AS ENUM ('PLANNED', 'IN_PROGRESS', 'SUBMITTED', 'REVIEWED', 'REVISION_REQUIRED', 'FINALIZED');

-- CreateEnum
CREATE TYPE "control_readiness_status_enum" AS ENUM ('NOT_EVALUATED', 'EVIDENCED', 'PARTIALLY_EVIDENCED', 'NOT_EVIDENCED', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "evidence_sufficiency_status_enum" AS ENUM ('PENDING', 'SUFFICIENT', 'PARTIAL', 'INSUFFICIENT');

-- CreateEnum
CREATE TYPE "evidence_verification_outcome_enum" AS ENUM ('PENDING', 'VERIFIED_RELEVANT', 'INTEGRITY_ONLY_NOT_RELEVANT', 'REJECTED');

-- CreateEnum
CREATE TYPE "assessment_gap_status_enum" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'ADDRESSED_IN_PLAN');

-- AlterTable
ALTER TABLE "framework_references" ADD COLUMN     "framework_objective_id" UUID,
ADD COLUMN     "framework_practice_id" UUID;

-- CreateTable
CREATE TABLE "organizational_goals" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID,
    "goal_code" VARCHAR(32) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "priority" "priority_enum" NOT NULL DEFAULT 'MEDIUM',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "organizational_goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "framework_objectives" (
    "id" UUID NOT NULL,
    "framework_version_id" UUID NOT NULL,
    "domain_code" VARCHAR(10) NOT NULL,
    "objective_code" VARCHAR(20) NOT NULL,
    "objective_name" VARCHAR(200) NOT NULL,
    "historical_comparator_code" VARCHAR(80),
    "verification_status" "verification_status_enum" NOT NULL DEFAULT 'UNVERIFIED',
    "source_section" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "framework_objectives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "framework_practices" (
    "id" UUID NOT NULL,
    "framework_objective_id" UUID NOT NULL,
    "practice_code" VARCHAR(30) NOT NULL,
    "practice_name" VARCHAR(250) NOT NULL,
    "verification_status" "verification_status_enum" NOT NULL DEFAULT 'UNVERIFIED',
    "source_section" VARCHAR(200),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "framework_practices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "governance_mappings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "trace_code" VARCHAR(32) NOT NULL,
    "org_goal_id" UUID NOT NULL,
    "framework_reference_id" UUID NOT NULL,
    "module_code" VARCHAR(20) NOT NULL,
    "requirement_codes" VARCHAR(200) NOT NULL,
    "control_mechanism" TEXT NOT NULL,
    "mapping_status" "verification_status_enum" NOT NULL DEFAULT 'PROPOSED_MAPPING',
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "governance_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_criteria" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID,
    "criteria_code" VARCHAR(32) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "source_type" "criteria_source_type_enum" NOT NULL,
    "framework_version_id" UUID,
    "framework_objective_id" UUID,
    "framework_reference_id" UUID,
    "source_version" VARCHAR(60),
    "reference_location" VARCHAR(200),
    "verification_status" "verification_status_enum" NOT NULL DEFAULT 'UNVERIFIED',
    "applicable_period" VARCHAR(60),
    "owner_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "assessment_criteria_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_records" (
    "id" UUID NOT NULL,
    "assessment_code" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "framework_version_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "purpose" TEXT NOT NULL,
    "review_type" VARCHAR(60) NOT NULL DEFAULT 'STRUCTURED_CONTROL_EVIDENCE_REVIEW',
    "assessment_tier_metadata" "assessment_tier_metadata_enum" NOT NULL DEFAULT 'CONTROL_READINESS',
    "method_version" VARCHAR(40) NOT NULL DEFAULT 'GOVLAB-LOCAL-1.0',
    "is_official_isaca_assessment" BOOLEAN NOT NULL DEFAULT false,
    "scope_description" TEXT NOT NULL,
    "included_modules" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "coordinator_id" UUID NOT NULL,
    "assessor_id" UUID NOT NULL,
    "reviewer_id" UUID,
    "status" "assessment_status_enum" NOT NULL DEFAULT 'PLANNED',
    "limitations_note" TEXT,
    "submitted_at" TIMESTAMPTZ(6),
    "reviewed_at" TIMESTAMPTZ(6),
    "finalized_at" TIMESTAMPTZ(6),
    "finalized_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "assessment_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "control_reviews" (
    "id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "criterion_id" UUID NOT NULL,
    "framework_reference_id" UUID,
    "governance_mapping_id" UUID,
    "readiness_status" "control_readiness_status_enum" NOT NULL DEFAULT 'NOT_EVALUATED',
    "evidence_sufficiency" "evidence_sufficiency_status_enum" NOT NULL DEFAULT 'PENDING',
    "assessor_notes" TEXT NOT NULL DEFAULT '',
    "rationale" TEXT NOT NULL DEFAULT '',
    "limitations" TEXT,
    "is_mandatory" BOOLEAN NOT NULL DEFAULT true,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "control_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_evidence" (
    "id" UUID NOT NULL,
    "control_review_id" UUID NOT NULL,
    "evidence_record_id" UUID,
    "source_module" VARCHAR(10) NOT NULL,
    "source_entity_type" VARCHAR(40) NOT NULL,
    "source_entity_id" UUID NOT NULL,
    "source_reference_code" VARCHAR(64) NOT NULL,
    "checksum_snapshot" CHAR(64),
    "integrity_verified" BOOLEAN NOT NULL DEFAULT false,
    "integrity_checked_at" TIMESTAMPTZ(6),
    "relevance_status" "evidence_verification_outcome_enum" NOT NULL DEFAULT 'PENDING',
    "verification_notes" TEXT,
    "relation_notes" VARCHAR(250),
    "linked_by" UUID NOT NULL,
    "verified_by" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "linked_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_gaps" (
    "id" UUID NOT NULL,
    "gap_code" VARCHAR(32) NOT NULL,
    "assessment_id" UUID NOT NULL,
    "control_review_id" UUID NOT NULL,
    "criterion_id" UUID NOT NULL,
    "gap_category" VARCHAR(60) NOT NULL,
    "expected_condition" TEXT NOT NULL,
    "observed_condition" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "potential_impact" TEXT NOT NULL,
    "assessor_notes" TEXT,
    "status" "assessment_gap_status_enum" NOT NULL DEFAULT 'OPEN',
    "identified_by" UUID NOT NULL,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "assessment_gaps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_recommendations" (
    "id" UUID NOT NULL,
    "recommendation_code" VARCHAR(32) NOT NULL,
    "assessment_id" UUID NOT NULL,
    "gap_id" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "expected_improvement" TEXT,
    "suggested_priority" "priority_enum" NOT NULL DEFAULT 'MEDIUM',
    "owner_id" UUID,
    "created_by" UUID NOT NULL,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "assessment_recommendations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_history" (
    "id" UUID NOT NULL,
    "assessment_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "event_type" VARCHAR(60) NOT NULL,
    "from_status" "assessment_status_enum",
    "to_status" "assessment_status_enum",
    "comment" TEXT,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assessment_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "organizational_goals_organization_id_is_active_idx" ON "organizational_goals"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "organizational_goals_organization_id_goal_code_key" ON "organizational_goals"("organization_id", "goal_code");

-- CreateIndex
CREATE INDEX "framework_objectives_framework_version_id_domain_code_verif_idx" ON "framework_objectives"("framework_version_id", "domain_code", "verification_status");

-- CreateIndex
CREATE UNIQUE INDEX "framework_objectives_framework_version_id_objective_code_key" ON "framework_objectives"("framework_version_id", "objective_code");

-- CreateIndex
CREATE INDEX "framework_practices_framework_objective_id_verification_sta_idx" ON "framework_practices"("framework_objective_id", "verification_status");

-- CreateIndex
CREATE UNIQUE INDEX "framework_practices_framework_objective_id_practice_code_key" ON "framework_practices"("framework_objective_id", "practice_code");

-- CreateIndex
CREATE UNIQUE INDEX "governance_mappings_trace_code_key" ON "governance_mappings"("trace_code");

-- CreateIndex
CREATE INDEX "governance_mappings_org_goal_id_framework_reference_id_mapp_idx" ON "governance_mappings"("org_goal_id", "framework_reference_id", "mapping_status");

-- CreateIndex
CREATE INDEX "governance_mappings_organization_id_data_classification_idx" ON "governance_mappings"("organization_id", "data_classification");

-- CreateIndex
CREATE INDEX "assessment_criteria_organization_id_source_type_verificatio_idx" ON "assessment_criteria"("organization_id", "source_type", "verification_status", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_criteria_organization_id_criteria_code_key" ON "assessment_criteria"("organization_id", "criteria_code");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_records_assessment_code_key" ON "assessment_records"("assessment_code");

-- CreateIndex
CREATE INDEX "assessment_records_org_unit_id_framework_version_id_status__idx" ON "assessment_records"("org_unit_id", "framework_version_id", "status", "data_classification");

-- CreateIndex
CREATE INDEX "assessment_records_assessor_id_status_idx" ON "assessment_records"("assessor_id", "status");

-- CreateIndex
CREATE INDEX "control_reviews_assessment_id_readiness_status_idx" ON "control_reviews"("assessment_id", "readiness_status");

-- CreateIndex
CREATE UNIQUE INDEX "control_reviews_assessment_id_criterion_id_key" ON "control_reviews"("assessment_id", "criterion_id");

-- CreateIndex
CREATE INDEX "assessment_evidence_control_review_id_relevance_status_idx" ON "assessment_evidence"("control_review_id", "relevance_status");

-- CreateIndex
CREATE INDEX "assessment_evidence_evidence_record_id_idx" ON "assessment_evidence"("evidence_record_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_evidence_control_review_id_source_entity_type_so_key" ON "assessment_evidence"("control_review_id", "source_entity_type", "source_entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_gaps_gap_code_key" ON "assessment_gaps"("gap_code");

-- CreateIndex
CREATE INDEX "assessment_gaps_assessment_id_status_idx" ON "assessment_gaps"("assessment_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_recommendations_recommendation_code_key" ON "assessment_recommendations"("recommendation_code");

-- CreateIndex
CREATE INDEX "assessment_recommendations_assessment_id_gap_id_idx" ON "assessment_recommendations"("assessment_id", "gap_id");

-- CreateIndex
CREATE INDEX "assessment_history_assessment_id_created_at_idx" ON "assessment_history"("assessment_id", "created_at" ASC);

-- AddForeignKey
ALTER TABLE "framework_references" ADD CONSTRAINT "framework_references_framework_objective_id_fkey" FOREIGN KEY ("framework_objective_id") REFERENCES "framework_objectives"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "framework_references" ADD CONSTRAINT "framework_references_framework_practice_id_fkey" FOREIGN KEY ("framework_practice_id") REFERENCES "framework_practices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizational_goals" ADD CONSTRAINT "organizational_goals_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizational_goals" ADD CONSTRAINT "organizational_goals_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "organizational_goals" ADD CONSTRAINT "organizational_goals_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "framework_objectives" ADD CONSTRAINT "framework_objectives_framework_version_id_fkey" FOREIGN KEY ("framework_version_id") REFERENCES "framework_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "framework_practices" ADD CONSTRAINT "framework_practices_framework_objective_id_fkey" FOREIGN KEY ("framework_objective_id") REFERENCES "framework_objectives"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_mappings" ADD CONSTRAINT "governance_mappings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_mappings" ADD CONSTRAINT "governance_mappings_org_goal_id_fkey" FOREIGN KEY ("org_goal_id") REFERENCES "organizational_goals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_mappings" ADD CONSTRAINT "governance_mappings_framework_reference_id_fkey" FOREIGN KEY ("framework_reference_id") REFERENCES "framework_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_mappings" ADD CONSTRAINT "governance_mappings_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_mappings" ADD CONSTRAINT "governance_mappings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_criteria" ADD CONSTRAINT "assessment_criteria_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_criteria" ADD CONSTRAINT "assessment_criteria_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_criteria" ADD CONSTRAINT "assessment_criteria_framework_version_id_fkey" FOREIGN KEY ("framework_version_id") REFERENCES "framework_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_criteria" ADD CONSTRAINT "assessment_criteria_framework_objective_id_fkey" FOREIGN KEY ("framework_objective_id") REFERENCES "framework_objectives"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_criteria" ADD CONSTRAINT "assessment_criteria_framework_reference_id_fkey" FOREIGN KEY ("framework_reference_id") REFERENCES "framework_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_criteria" ADD CONSTRAINT "assessment_criteria_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_criteria" ADD CONSTRAINT "assessment_criteria_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_records" ADD CONSTRAINT "assessment_records_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_records" ADD CONSTRAINT "assessment_records_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_records" ADD CONSTRAINT "assessment_records_framework_version_id_fkey" FOREIGN KEY ("framework_version_id") REFERENCES "framework_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_records" ADD CONSTRAINT "assessment_records_coordinator_id_fkey" FOREIGN KEY ("coordinator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_records" ADD CONSTRAINT "assessment_records_assessor_id_fkey" FOREIGN KEY ("assessor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_records" ADD CONSTRAINT "assessment_records_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_records" ADD CONSTRAINT "assessment_records_finalized_by_fkey" FOREIGN KEY ("finalized_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_records" ADD CONSTRAINT "assessment_records_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control_reviews" ADD CONSTRAINT "control_reviews_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessment_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control_reviews" ADD CONSTRAINT "control_reviews_criterion_id_fkey" FOREIGN KEY ("criterion_id") REFERENCES "assessment_criteria"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control_reviews" ADD CONSTRAINT "control_reviews_framework_reference_id_fkey" FOREIGN KEY ("framework_reference_id") REFERENCES "framework_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control_reviews" ADD CONSTRAINT "control_reviews_governance_mapping_id_fkey" FOREIGN KEY ("governance_mapping_id") REFERENCES "governance_mappings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "control_reviews" ADD CONSTRAINT "control_reviews_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_control_review_id_fkey" FOREIGN KEY ("control_review_id") REFERENCES "control_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_evidence_record_id_fkey" FOREIGN KEY ("evidence_record_id") REFERENCES "evidence_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_linked_by_fkey" FOREIGN KEY ("linked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_evidence" ADD CONSTRAINT "assessment_evidence_verified_by_fkey" FOREIGN KEY ("verified_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_gaps" ADD CONSTRAINT "assessment_gaps_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessment_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_gaps" ADD CONSTRAINT "assessment_gaps_control_review_id_fkey" FOREIGN KEY ("control_review_id") REFERENCES "control_reviews"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_gaps" ADD CONSTRAINT "assessment_gaps_criterion_id_fkey" FOREIGN KEY ("criterion_id") REFERENCES "assessment_criteria"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_gaps" ADD CONSTRAINT "assessment_gaps_identified_by_fkey" FOREIGN KEY ("identified_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_recommendations" ADD CONSTRAINT "assessment_recommendations_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessment_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_recommendations" ADD CONSTRAINT "assessment_recommendations_gap_id_fkey" FOREIGN KEY ("gap_id") REFERENCES "assessment_gaps"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_recommendations" ADD CONSTRAINT "assessment_recommendations_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_recommendations" ADD CONSTRAINT "assessment_recommendations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_history" ADD CONSTRAINT "assessment_history_assessment_id_fkey" FOREIGN KEY ("assessment_id") REFERENCES "assessment_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assessment_history" ADD CONSTRAINT "assessment_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- M7 DB-level Invariants (BR-RULE-21, Period validity, SHA-256 format, Append-only assessment_history)
ALTER TABLE "assessment_records"
  ADD CONSTRAINT "chk_assessment_records_period"
  CHECK ("period_end" >= "period_start");

ALTER TABLE "assessment_records"
  ADD CONSTRAINT "chk_assessment_records_non_official_mvp"
  CHECK ("is_official_isaca_assessment" = FALSE);

ALTER TABLE "assessment_evidence"
  ADD CONSTRAINT "chk_assessment_evidence_checksum_sha256"
  CHECK ("checksum_snapshot" IS NULL OR "checksum_snapshot" ~ '^[0-9a-f]{64}$');

CREATE TRIGGER "trg_assessment_history_append_only"
  BEFORE UPDATE OR DELETE ON "assessment_history"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
