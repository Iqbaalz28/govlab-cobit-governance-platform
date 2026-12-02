-- CreateEnum
CREATE TYPE "change_type_enum" AS ENUM ('STANDARD', 'NORMAL', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "change_status_enum" AS ENUM ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'REVISION_REQUIRED', 'SCHEDULED', 'IMPLEMENTING', 'IMPLEMENTED', 'FAILED', 'ROLLED_BACK', 'CLOSED');

-- CreateEnum
CREATE TYPE "change_approval_decision_enum" AS ENUM ('APPROVED', 'REJECTED', 'REVISION_REQUIRED');

-- CreateTable
CREATE TABLE "change_requests" (
    "id" UUID NOT NULL,
    "change_no" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "proposer_id" UUID NOT NULL,
    "owner_id" UUID,
    "related_risk_id" UUID,
    "related_incident_id" UUID,
    "change_type" "change_type_enum" NOT NULL DEFAULT 'NORMAL',
    "title" VARCHAR(200) NOT NULL,
    "reason" TEXT NOT NULL,
    "scope_description" TEXT NOT NULL,
    "impact_analysis" TEXT NOT NULL,
    "implementation_plan" TEXT,
    "risk_level" "priority_enum" NOT NULL,
    "scheduled_start" TIMESTAMPTZ(6),
    "scheduled_end" TIMESTAMPTZ(6),
    "test_plan" TEXT,
    "rollback_plan" TEXT,
    "status" "change_status_enum" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "change_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_impacted_assets" (
    "id" UUID NOT NULL,
    "change_request_id" UUID NOT NULL,
    "asset_id" UUID,
    "service_id" UUID,
    "impact_notes" TEXT,

    CONSTRAINT "change_impacted_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_approvals" (
    "id" UUID NOT NULL,
    "change_request_id" UUID NOT NULL,
    "approver_id" UUID NOT NULL,
    "decision" "change_approval_decision_enum" NOT NULL,
    "comment" TEXT NOT NULL,
    "change_version" INTEGER NOT NULL,
    "decided_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "change_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_implementations" (
    "id" UUID NOT NULL,
    "change_request_id" UUID NOT NULL,
    "implementer_id" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(6),
    "outcome" VARCHAR(30) NOT NULL DEFAULT 'IN_PROGRESS',
    "pre_change_test_notes" TEXT,
    "test_result_notes" TEXT NOT NULL DEFAULT '',
    "post_change_verify_notes" TEXT,
    "verified_by" UUID,
    "verified_at" TIMESTAMPTZ(6),
    "rollback_executed" BOOLEAN NOT NULL DEFAULT false,
    "rollback_notes" TEXT,
    "test_evidence_id" UUID,
    "rollback_evidence_id" UUID,
    "pir_successful" BOOLEAN,
    "pir_incidents_caused" BOOLEAN,
    "pir_follow_up_required" BOOLEAN,
    "pir_notes" TEXT,
    "pir_reviewer_id" UUID,
    "pir_reviewed_at" TIMESTAMPTZ(6),
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',

    CONSTRAINT "change_implementations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_history" (
    "id" UUID NOT NULL,
    "change_request_id" UUID NOT NULL,
    "actor_id" UUID NOT NULL,
    "from_status" "change_status_enum",
    "to_status" "change_status_enum" NOT NULL,
    "comment" TEXT,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "change_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "change_requests_change_no_key" ON "change_requests"("change_no");

-- CreateIndex
CREATE INDEX "change_requests_org_unit_id_status_scheduled_start_idx" ON "change_requests"("org_unit_id", "status", "scheduled_start");

-- CreateIndex
CREATE INDEX "change_requests_proposer_id_status_idx" ON "change_requests"("proposer_id", "status");

-- CreateIndex
CREATE INDEX "change_requests_organization_id_data_classification_idx" ON "change_requests"("organization_id", "data_classification");

-- CreateIndex
CREATE INDEX "change_requests_related_risk_id_idx" ON "change_requests"("related_risk_id");

-- CreateIndex
CREATE INDEX "change_requests_related_incident_id_idx" ON "change_requests"("related_incident_id");

-- CreateIndex
CREATE INDEX "change_impacted_assets_change_request_id_asset_id_idx" ON "change_impacted_assets"("change_request_id", "asset_id");

-- CreateIndex
CREATE INDEX "change_impacted_assets_service_id_idx" ON "change_impacted_assets"("service_id");

-- CreateIndex
CREATE UNIQUE INDEX "change_impacted_assets_change_request_id_asset_id_service_i_key" ON "change_impacted_assets"("change_request_id", "asset_id", "service_id");

-- CreateIndex
CREATE INDEX "change_approvals_change_request_id_decided_at_idx" ON "change_approvals"("change_request_id", "decided_at" DESC);

-- CreateIndex
CREATE INDEX "change_implementations_change_request_id_started_at_idx" ON "change_implementations"("change_request_id", "started_at" DESC);

-- CreateIndex
CREATE INDEX "change_history_change_request_id_changed_at_idx" ON "change_history"("change_request_id", "changed_at" ASC);

-- CreateIndex
CREATE INDEX "asset_events_related_change_id_idx" ON "asset_events"("related_change_id");

-- AddForeignKey
ALTER TABLE "asset_events" ADD CONSTRAINT "asset_events_related_change_id_fkey" FOREIGN KEY ("related_change_id") REFERENCES "change_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_requests" ADD CONSTRAINT "change_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_requests" ADD CONSTRAINT "change_requests_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_requests" ADD CONSTRAINT "change_requests_proposer_id_fkey" FOREIGN KEY ("proposer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_requests" ADD CONSTRAINT "change_requests_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_requests" ADD CONSTRAINT "change_requests_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_requests" ADD CONSTRAINT "change_requests_related_risk_id_fkey" FOREIGN KEY ("related_risk_id") REFERENCES "risks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_requests" ADD CONSTRAINT "change_requests_related_incident_id_fkey" FOREIGN KEY ("related_incident_id") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_impacted_assets" ADD CONSTRAINT "change_impacted_assets_change_request_id_fkey" FOREIGN KEY ("change_request_id") REFERENCES "change_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_impacted_assets" ADD CONSTRAINT "change_impacted_assets_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_impacted_assets" ADD CONSTRAINT "change_impacted_assets_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_approvals" ADD CONSTRAINT "change_approvals_change_request_id_fkey" FOREIGN KEY ("change_request_id") REFERENCES "change_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_approvals" ADD CONSTRAINT "change_approvals_approver_id_fkey" FOREIGN KEY ("approver_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_implementations" ADD CONSTRAINT "change_implementations_change_request_id_fkey" FOREIGN KEY ("change_request_id") REFERENCES "change_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_implementations" ADD CONSTRAINT "change_implementations_implementer_id_fkey" FOREIGN KEY ("implementer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_implementations" ADD CONSTRAINT "change_implementations_verified_by_fkey" FOREIGN KEY ("verified_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_implementations" ADD CONSTRAINT "change_implementations_pir_reviewer_id_fkey" FOREIGN KEY ("pir_reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_implementations" ADD CONSTRAINT "change_implementations_test_evidence_id_fkey" FOREIGN KEY ("test_evidence_id") REFERENCES "evidence_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_implementations" ADD CONSTRAINT "change_implementations_rollback_evidence_id_fkey" FOREIGN KEY ("rollback_evidence_id") REFERENCES "evidence_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_history" ADD CONSTRAINT "change_history_change_request_id_fkey" FOREIGN KEY ("change_request_id") REFERENCES "change_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_history" ADD CONSTRAINT "change_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Custom PostgreSQL Integrity & SoD Controls (Sprint 5 M5)

-- Scheduled window consistency check
ALTER TABLE "change_requests"
ADD CONSTRAINT "chk_change_requests_schedule_window"
CHECK (
  ("scheduled_start" IS NULL AND "scheduled_end" IS NULL)
  OR
  ("scheduled_start" IS NOT NULL AND "scheduled_end" IS NOT NULL AND "scheduled_end" > "scheduled_start")
);

-- Each impacted row must link at least an asset or a service
ALTER TABLE "change_impacted_assets"
ADD CONSTRAINT "chk_change_impacted_assets_target"
CHECK ("asset_id" IS NOT NULL OR "service_id" IS NOT NULL);

-- Prevent duplicate asset or service links when the other FK is NULL
CREATE UNIQUE INDEX "uq_change_impacted_asset_non_null"
ON "change_impacted_assets" ("change_request_id", "asset_id")
WHERE "asset_id" IS NOT NULL;

CREATE UNIQUE INDEX "uq_change_impacted_service_non_null"
ON "change_impacted_assets" ("change_request_id", "service_id")
WHERE "service_id" IS NOT NULL;

-- Database-level SOD-01 Guard: Proposer cannot approve their own change request
CREATE OR REPLACE FUNCTION enforce_change_approval_sod()
RETURNS TRIGGER AS $$
DECLARE
  v_proposer_id UUID;
BEGIN
  SELECT proposer_id INTO v_proposer_id
  FROM change_requests
  WHERE id = NEW.change_request_id;

  IF v_proposer_id IS NULL THEN
    RAISE EXCEPTION 'Change request % not found for approval SoD check', NEW.change_request_id;
  END IF;

  IF NEW.approver_id = v_proposer_id THEN
    RAISE EXCEPTION 'SOD-01 violation: proposer cannot approve own change request %', NEW.change_request_id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_change_approvals_sod
BEFORE INSERT ON "change_approvals"
FOR EACH ROW EXECUTE FUNCTION enforce_change_approval_sod();

-- Append-Only Immutability Triggers on change_approvals and change_history
CREATE TRIGGER trg_change_approvals_append_only
BEFORE UPDATE OR DELETE ON "change_approvals"
FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();

CREATE TRIGGER trg_change_history_append_only
BEFORE UPDATE OR DELETE ON "change_history"
FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
