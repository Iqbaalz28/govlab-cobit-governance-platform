-- CreateEnum
CREATE TYPE "kpi_category_enum" AS ENUM ('SLA_COMPLIANCE', 'RESPONSE_TIME', 'RESOLUTION_TIME', 'VOLUME_BACKLOG', 'RELIABILITY', 'SERVICE_FULFILLMENT');

-- CreateEnum
CREATE TYPE "kpi_formula_key_enum" AS ENUM ('INCIDENT_FIRST_RESPONSE_TIME_AVG', 'INCIDENT_RESOLUTION_TIME_AVG', 'INCIDENT_RESOLUTION_TIME_MEDIAN', 'INCIDENT_SLA_COMPLIANCE_RATE', 'INCIDENT_SLA_BREACH_RATE', 'INCIDENT_VOLUME', 'SERVICE_REQUEST_FULFILLMENT_TIME_AVG', 'SERVICE_REQUEST_SLA_COMPLIANCE_RATE', 'OPEN_INCIDENT_BACKLOG', 'OVERDUE_INCIDENT_COUNT', 'INCIDENT_REOPEN_RATE');

-- CreateEnum
CREATE TYPE "kpi_aggregation_method_enum" AS ENUM ('RATIO_PCT', 'AVERAGE', 'MEDIAN', 'COUNT');

-- CreateEnum
CREATE TYPE "kpi_period_type_enum" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'SEMESTER', 'ANNUAL', 'CUSTOM');

-- CreateEnum
CREATE TYPE "kpi_target_direction_enum" AS ENUM ('HIGHER_IS_BETTER', 'LOWER_IS_BETTER');

-- CreateEnum
CREATE TYPE "kpi_achievement_status_enum" AS ENUM ('MET', 'BELOW_TARGET', 'AT_WARNING', 'CRITICAL', 'NO_TARGET', 'NOT_CALCULABLE');

-- CreateEnum
CREATE TYPE "metric_data_quality_status_enum" AS ENUM ('VALID', 'INSUFFICIENT_DATA', 'SIMULATED');

-- CreateEnum
CREATE TYPE "kpi_calculation_status_enum" AS ENUM ('CALCULATED', 'NOT_CALCULABLE');

-- AlterTable
ALTER TABLE "sla_definitions" ADD COLUMN     "at_risk_threshold_pct" INTEGER,
ADD COLUMN     "description" TEXT;

-- CreateTable
CREATE TABLE "sla_calendars" (
    "id" UUID NOT NULL,
    "sla_definition_id" UUID NOT NULL,
    "service_calendar_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "effective_until" DATE,
    "reason" VARCHAR(250) NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sla_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_metrics" (
    "id" UUID NOT NULL,
    "metric_code" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "reference_timestamp" TIMESTAMPTZ(6) NOT NULL,
    "formula_version" VARCHAR(32) NOT NULL DEFAULT 'M8-SLA-v1.0',
    "total_incidents" INTEGER NOT NULL DEFAULT 0,
    "resolved_incidents" INTEGER NOT NULL DEFAULT 0,
    "incident_sla_eligible" INTEGER NOT NULL DEFAULT 0,
    "incident_sla_met" INTEGER NOT NULL DEFAULT 0,
    "incident_sla_breached" INTEGER NOT NULL DEFAULT 0,
    "incident_sla_compliance_pct" DECIMAL(7,2),
    "total_requests" INTEGER NOT NULL DEFAULT 0,
    "resolved_requests" INTEGER NOT NULL DEFAULT 0,
    "request_sla_eligible" INTEGER NOT NULL DEFAULT 0,
    "request_sla_met" INTEGER NOT NULL DEFAULT 0,
    "request_sla_breached" INTEGER NOT NULL DEFAULT 0,
    "request_sla_compliance_pct" DECIMAL(7,2),
    "avg_first_response_minutes" DECIMAL(12,2),
    "avg_resolution_minutes" DECIMAL(12,2),
    "median_resolution_minutes" DECIMAL(12,2),
    "open_incident_backlog" INTEGER NOT NULL DEFAULT 0,
    "overdue_incident_count" INTEGER NOT NULL DEFAULT 0,
    "reopen_count" INTEGER NOT NULL DEFAULT 0,
    "reopen_rate_pct" DECIMAL(7,2),
    "excluded_record_count" INTEGER NOT NULL DEFAULT 0,
    "data_quality_status" "metric_data_quality_status_enum" NOT NULL,
    "supersedes_metric_id" UUID,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "computed_by" UUID,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "performance_indicators" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "kpi_code" VARCHAR(32) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "name" VARCHAR(150) NOT NULL,
    "description" TEXT NOT NULL,
    "category" "kpi_category_enum" NOT NULL,
    "formula_key" "kpi_formula_key_enum" NOT NULL,
    "formula_text" TEXT NOT NULL,
    "formula_version" VARCHAR(32) NOT NULL DEFAULT 'M8-KPI-v1.0',
    "numerator_source" VARCHAR(200) NOT NULL,
    "denominator_source" VARCHAR(200),
    "aggregation_method" "kpi_aggregation_method_enum" NOT NULL,
    "unit" VARCHAR(30) NOT NULL,
    "period_type" "kpi_period_type_enum" NOT NULL,
    "target_value" DECIMAL(12,2),
    "target_direction" "kpi_target_direction_enum" NOT NULL DEFAULT 'HIGHER_IS_BETTER',
    "warning_threshold" DECIMAL(12,2),
    "critical_threshold" DECIMAL(12,2),
    "effective_from" DATE,
    "effective_until" DATE,
    "owner_id" UUID NOT NULL,
    "framework_reference_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "performance_indicators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_calculations" (
    "id" UUID NOT NULL,
    "calculation_code" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "kpi_id" UUID NOT NULL,
    "formula_key" "kpi_formula_key_enum" NOT NULL,
    "formula_version" VARCHAR(32) NOT NULL,
    "period_start" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6) NOT NULL,
    "reference_timestamp" TIMESTAMPTZ(6) NOT NULL,
    "source_record_count" INTEGER NOT NULL DEFAULT 0,
    "eligible_record_count" INTEGER NOT NULL DEFAULT 0,
    "excluded_record_count" INTEGER NOT NULL DEFAULT 0,
    "numerator_value" DECIMAL(14,4),
    "denominator_value" DECIMAL(14,4),
    "computed_value" DECIMAL(14,4),
    "unit" VARCHAR(30) NOT NULL,
    "target_snapshot" DECIMAL(12,2),
    "warning_threshold_snapshot" DECIMAL(12,2),
    "critical_threshold_snapshot" DECIMAL(12,2),
    "achievement_status" "kpi_achievement_status_enum" NOT NULL,
    "data_quality_status" "metric_data_quality_status_enum" NOT NULL,
    "calculation_status" "kpi_calculation_status_enum" NOT NULL,
    "supersedes_calculation_id" UUID,
    "metadata_json" JSONB NOT NULL DEFAULT '{}',
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "computed_by" UUID,
    "computed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kpi_calculations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "governance_mapping_kpis" (
    "id" UUID NOT NULL,
    "governance_mapping_id" UUID NOT NULL,
    "kpi_id" UUID NOT NULL,
    "notes" VARCHAR(250),
    "linked_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "governance_mapping_kpis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID,
    "user_id" UUID NOT NULL,
    "type" VARCHAR(50) NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "message" TEXT NOT NULL,
    "entity_type" VARCHAR(40),
    "entity_id" UUID,
    "dedup_key" VARCHAR(160),
    "read_at" TIMESTAMPTZ(6),
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sla_calendars_sla_definition_id_effective_from_idx" ON "sla_calendars"("sla_definition_id", "effective_from");

-- CreateIndex
CREATE INDEX "sla_calendars_service_calendar_id_idx" ON "sla_calendars"("service_calendar_id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_calendars_sla_definition_id_effective_from_key" ON "sla_calendars"("sla_definition_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "service_metrics_metric_code_key" ON "service_metrics"("metric_code");

-- CreateIndex
CREATE INDEX "service_metrics_service_id_period_start_data_classification_idx" ON "service_metrics"("service_id", "period_start" DESC, "data_classification");

-- CreateIndex
CREATE INDEX "service_metrics_org_unit_id_computed_at_data_classification_idx" ON "service_metrics"("org_unit_id", "computed_at" DESC, "data_classification");

-- CreateIndex
CREATE INDEX "performance_indicators_org_unit_id_is_active_idx" ON "performance_indicators"("org_unit_id", "is_active");

-- CreateIndex
CREATE INDEX "performance_indicators_organization_id_category_is_active_idx" ON "performance_indicators"("organization_id", "category", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "performance_indicators_org_unit_id_kpi_code_version_key" ON "performance_indicators"("org_unit_id", "kpi_code", "version");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_calculations_calculation_code_key" ON "kpi_calculations"("calculation_code");

-- CreateIndex
CREATE INDEX "kpi_calculations_kpi_id_period_end_data_classification_idx" ON "kpi_calculations"("kpi_id", "period_end" DESC, "data_classification");

-- CreateIndex
CREATE INDEX "kpi_calculations_org_unit_id_computed_at_data_classificatio_idx" ON "kpi_calculations"("org_unit_id", "computed_at" DESC, "data_classification");

-- CreateIndex
CREATE INDEX "governance_mapping_kpis_kpi_id_idx" ON "governance_mapping_kpis"("kpi_id");

-- CreateIndex
CREATE UNIQUE INDEX "governance_mapping_kpis_governance_mapping_id_kpi_id_key" ON "governance_mapping_kpis"("governance_mapping_id", "kpi_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_user_id_dedup_key_key" ON "notifications"("user_id", "dedup_key");

-- CreateIndex
CREATE INDEX "incidents_service_id_opened_at_data_classification_idx" ON "incidents"("service_id", "opened_at", "data_classification");

-- CreateIndex
CREATE INDEX "service_requests_service_id_opened_at_data_classification_idx" ON "service_requests"("service_id", "opened_at", "data_classification");

-- AddForeignKey
ALTER TABLE "sla_calendars" ADD CONSTRAINT "sla_calendars_sla_definition_id_fkey" FOREIGN KEY ("sla_definition_id") REFERENCES "sla_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_calendars" ADD CONSTRAINT "sla_calendars_service_calendar_id_fkey" FOREIGN KEY ("service_calendar_id") REFERENCES "service_calendars"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_calendars" ADD CONSTRAINT "sla_calendars_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_metrics" ADD CONSTRAINT "service_metrics_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_metrics" ADD CONSTRAINT "service_metrics_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_metrics" ADD CONSTRAINT "service_metrics_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_metrics" ADD CONSTRAINT "service_metrics_computed_by_fkey" FOREIGN KEY ("computed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_metrics" ADD CONSTRAINT "service_metrics_supersedes_metric_id_fkey" FOREIGN KEY ("supersedes_metric_id") REFERENCES "service_metrics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_indicators" ADD CONSTRAINT "performance_indicators_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_indicators" ADD CONSTRAINT "performance_indicators_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_indicators" ADD CONSTRAINT "performance_indicators_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_indicators" ADD CONSTRAINT "performance_indicators_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "performance_indicators" ADD CONSTRAINT "performance_indicators_framework_reference_id_fkey" FOREIGN KEY ("framework_reference_id") REFERENCES "framework_references"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_calculations" ADD CONSTRAINT "kpi_calculations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_calculations" ADD CONSTRAINT "kpi_calculations_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_calculations" ADD CONSTRAINT "kpi_calculations_kpi_id_fkey" FOREIGN KEY ("kpi_id") REFERENCES "performance_indicators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_calculations" ADD CONSTRAINT "kpi_calculations_computed_by_fkey" FOREIGN KEY ("computed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_calculations" ADD CONSTRAINT "kpi_calculations_supersedes_calculation_id_fkey" FOREIGN KEY ("supersedes_calculation_id") REFERENCES "kpi_calculations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_mapping_kpis" ADD CONSTRAINT "governance_mapping_kpis_governance_mapping_id_fkey" FOREIGN KEY ("governance_mapping_id") REFERENCES "governance_mappings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_mapping_kpis" ADD CONSTRAINT "governance_mapping_kpis_kpi_id_fkey" FOREIGN KEY ("kpi_id") REFERENCES "performance_indicators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_mapping_kpis" ADD CONSTRAINT "governance_mapping_kpis_linked_by_fkey" FOREIGN KEY ("linked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- M8 Database Constraints (BR-RULE-22, BR-RULE-23, Period & Threshold Guards)
-- ============================================================================

ALTER TABLE "sla_definitions"
  ADD CONSTRAINT "chk_sla_definitions_at_risk_threshold"
  CHECK ("at_risk_threshold_pct" IS NULL OR ("at_risk_threshold_pct" >= 1 AND "at_risk_threshold_pct" <= 99));

ALTER TABLE "sla_calendars"
  ADD CONSTRAINT "chk_sla_calendars_period"
  CHECK ("effective_until" IS NULL OR "effective_until" >= "effective_from");

ALTER TABLE "service_metrics"
  ADD CONSTRAINT "chk_service_metrics_period"
  CHECK ("period_end" > "period_start");

ALTER TABLE "kpi_calculations"
  ADD CONSTRAINT "chk_kpi_calculations_period"
  CHECK ("period_end" > "period_start");

-- BR-RULE-22: Active KPI must have formula_text, numerator_source, denominator_source (for RATIO_PCT), unit, target_value
ALTER TABLE "performance_indicators"
  ADD CONSTRAINT "chk_performance_indicators_br_rule_22"
  CHECK (
    "is_active" = false
    OR (
      length(trim("formula_text")) > 0
      AND length(trim("numerator_source")) > 0
      AND length(trim("unit")) > 0
      AND "target_value" IS NOT NULL
      AND (
        "aggregation_method" <> 'RATIO_PCT'::"kpi_aggregation_method_enum"
        OR ("denominator_source" IS NOT NULL AND length(trim("denominator_source")) > 0)
      )
    )
  );

-- BR-RULE-23: Zero/insufficient data must store NULL computed_value and NOT_CALCULABLE status
ALTER TABLE "kpi_calculations"
  ADD CONSTRAINT "chk_kpi_calculations_br_rule_23"
  CHECK (
    "data_quality_status" <> 'INSUFFICIENT_DATA'::"metric_data_quality_status_enum"
    OR ("computed_value" IS NULL AND "calculation_status" = 'NOT_CALCULABLE'::"kpi_calculation_status_enum")
  );

-- Append-Only Snapshot Protection (reuses F0 prevent_append_only_mutation())
CREATE TRIGGER "trg_service_metrics_append_only"
  BEFORE UPDATE OR DELETE ON "service_metrics"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();

CREATE TRIGGER "trg_kpi_calculations_append_only"
  BEFORE UPDATE OR DELETE ON "kpi_calculations"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
