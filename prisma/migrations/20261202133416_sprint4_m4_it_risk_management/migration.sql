-- CreateEnum
CREATE TYPE "risk_status_enum" AS ENUM ('IDENTIFIED', 'ASSESSED', 'TREATING', 'MONITORING', 'CLOSED', 'ACCEPTED');

-- CreateEnum
CREATE TYPE "risk_assessment_stage_enum" AS ENUM ('INHERENT', 'RESIDUAL');

-- CreateEnum
CREATE TYPE "risk_treatment_option_enum" AS ENUM ('MITIGATE', 'AVOID', 'TRANSFER', 'ACCEPT');

-- CreateEnum
CREATE TYPE "risk_treatment_status_enum" AS ENUM ('PLANNED', 'IN_PROGRESS', 'IMPLEMENTED', 'MONITORING', 'COMPLETED', 'DEFERRED', 'ACCEPTED');

-- CreateTable
CREATE TABLE "risk_categories" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "risk_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_rating_methods" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "version" VARCHAR(20) NOT NULL,
    "description" TEXT,
    "likelihood_scale_json" JSONB NOT NULL,
    "impact_scale_json" JSONB NOT NULL,
    "matrix_formula" JSONB NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "approved_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "risk_rating_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "risk_code" VARCHAR(32) NOT NULL,
    "category_id" UUID NOT NULL,
    "rating_method_id" UUID NOT NULL,
    "related_asset_id" UUID,
    "related_service_id" UUID,
    "related_incident_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "cause" TEXT NOT NULL,
    "risk_event" TEXT NOT NULL,
    "impact_description" TEXT NOT NULL,
    "inherent_likelihood" INTEGER NOT NULL,
    "inherent_impact" INTEGER NOT NULL,
    "inherent_score" INTEGER NOT NULL,
    "inherent_level" "priority_enum" NOT NULL,
    "residual_likelihood" INTEGER,
    "residual_impact" INTEGER,
    "residual_score" INTEGER,
    "residual_level" "priority_enum",
    "current_level" "priority_enum" NOT NULL,
    "due_date" DATE,
    "status" "risk_status_enum" NOT NULL DEFAULT 'IDENTIFIED',
    "is_governance_gap" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "risks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_owners" (
    "id" UUID NOT NULL,
    "risk_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT true,
    "assigned_by" UUID NOT NULL,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unassigned_at" TIMESTAMPTZ(6),

    CONSTRAINT "risk_owners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_assessments" (
    "id" UUID NOT NULL,
    "risk_id" UUID NOT NULL,
    "rating_method_id" UUID NOT NULL,
    "method_version_snapshot" VARCHAR(60) NOT NULL,
    "assessment_stage" "risk_assessment_stage_enum" NOT NULL,
    "likelihood" INTEGER NOT NULL,
    "impact" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "rating_level" "priority_enum" NOT NULL,
    "rationale" TEXT NOT NULL,
    "assessor_id" UUID NOT NULL,
    "assessed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',

    CONSTRAINT "risk_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_treatments" (
    "id" UUID NOT NULL,
    "risk_id" UUID NOT NULL,
    "treatment_option" "risk_treatment_option_enum" NOT NULL,
    "action_plan" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "status" "risk_treatment_status_enum" NOT NULL DEFAULT 'PLANNED',
    "implementation_notes" TEXT,
    "evidence_id" UUID,
    "completed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "risk_treatments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "risk_categories_organization_id_is_active_idx" ON "risk_categories"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "risk_categories_organization_id_code_key" ON "risk_categories"("organization_id", "code");

-- CreateIndex
CREATE INDEX "risk_rating_methods_organization_id_is_active_idx" ON "risk_rating_methods"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "risk_rating_methods_organization_id_name_version_key" ON "risk_rating_methods"("organization_id", "name", "version");

-- CreateIndex
CREATE INDEX "risks_org_unit_id_status_current_level_idx" ON "risks"("org_unit_id", "status", "current_level");

-- CreateIndex
CREATE INDEX "risks_organization_id_is_governance_gap_data_classification_idx" ON "risks"("organization_id", "is_governance_gap", "data_classification");

-- CreateIndex
CREATE INDEX "risks_related_asset_id_idx" ON "risks"("related_asset_id");

-- CreateIndex
CREATE INDEX "risks_related_service_id_idx" ON "risks"("related_service_id");

-- CreateIndex
CREATE INDEX "risks_related_incident_id_idx" ON "risks"("related_incident_id");

-- CreateIndex
CREATE UNIQUE INDEX "risks_org_unit_id_risk_code_key" ON "risks"("org_unit_id", "risk_code");

-- CreateIndex
CREATE INDEX "risk_owners_risk_id_unassigned_at_idx" ON "risk_owners"("risk_id", "unassigned_at");

-- CreateIndex
CREATE INDEX "risk_owners_user_id_unassigned_at_idx" ON "risk_owners"("user_id", "unassigned_at");

-- CreateIndex
CREATE INDEX "risk_assessments_risk_id_assessed_at_idx" ON "risk_assessments"("risk_id", "assessed_at" DESC);

-- CreateIndex
CREATE INDEX "risk_assessments_rating_method_id_idx" ON "risk_assessments"("rating_method_id");

-- CreateIndex
CREATE INDEX "risk_treatments_risk_id_status_idx" ON "risk_treatments"("risk_id", "status");

-- CreateIndex
CREATE INDEX "risk_treatments_owner_id_status_idx" ON "risk_treatments"("owner_id", "status");

-- AddForeignKey
ALTER TABLE "risk_categories" ADD CONSTRAINT "risk_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_rating_methods" ADD CONSTRAINT "risk_rating_methods_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_rating_methods" ADD CONSTRAINT "risk_rating_methods_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "risk_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_rating_method_id_fkey" FOREIGN KEY ("rating_method_id") REFERENCES "risk_rating_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_related_asset_id_fkey" FOREIGN KEY ("related_asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_related_service_id_fkey" FOREIGN KEY ("related_service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_related_incident_id_fkey" FOREIGN KEY ("related_incident_id") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risks" ADD CONSTRAINT "risks_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_owners" ADD CONSTRAINT "risk_owners_risk_id_fkey" FOREIGN KEY ("risk_id") REFERENCES "risks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_owners" ADD CONSTRAINT "risk_owners_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_owners" ADD CONSTRAINT "risk_owners_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_risk_id_fkey" FOREIGN KEY ("risk_id") REFERENCES "risks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_rating_method_id_fkey" FOREIGN KEY ("rating_method_id") REFERENCES "risk_rating_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_assessments" ADD CONSTRAINT "risk_assessments_assessor_id_fkey" FOREIGN KEY ("assessor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_treatments" ADD CONSTRAINT "risk_treatments_risk_id_fkey" FOREIGN KEY ("risk_id") REFERENCES "risks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_treatments" ADD CONSTRAINT "risk_treatments_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_treatments" ADD CONSTRAINT "risk_treatments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_treatments" ADD CONSTRAINT "risk_treatments_evidence_id_fkey" FOREIGN KEY ("evidence_id") REFERENCES "evidence_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Custom PostgreSQL Integrity Controls (Sprint 4 M4)

-- Only one active primary risk owner per risk at a time
CREATE UNIQUE INDEX "uq_risk_owners_active_primary"
ON "risk_owners" ("risk_id")
WHERE "is_primary" = true AND "unassigned_at" IS NULL;

-- Positive rating score and scale bounds checks
ALTER TABLE "risks"
ADD CONSTRAINT "chk_risks_inherent_positive"
CHECK ("inherent_likelihood" >= 1 AND "inherent_impact" >= 1 AND "inherent_score" >= 1);

ALTER TABLE "risks"
ADD CONSTRAINT "chk_risks_residual_consistency"
CHECK (
  ("residual_likelihood" IS NULL AND "residual_impact" IS NULL AND "residual_score" IS NULL AND "residual_level" IS NULL)
  OR
  ("residual_likelihood" >= 1 AND "residual_impact" >= 1 AND "residual_score" >= 1 AND "residual_level" IS NOT NULL)
);

ALTER TABLE "risk_assessments"
ADD CONSTRAINT "chk_risk_assessments_positive"
CHECK ("likelihood" >= 1 AND "impact" >= 1 AND "score" >= 1);

-- Append-Only Immutability Trigger on risk_assessments (preserves inherent & residual history)
CREATE TRIGGER trg_risk_assessments_append_only
BEFORE UPDATE OR DELETE ON "risk_assessments"
FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
