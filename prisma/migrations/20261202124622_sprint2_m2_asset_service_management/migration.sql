-- CreateEnum
CREATE TYPE "asset_status_enum" AS ENUM ('DRAFT', 'ACTIVE', 'IN_REPAIR', 'RETIRED');

-- CreateEnum
CREATE TYPE "priority_enum" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "service_status_enum" AS ENUM ('DRAFT', 'ACTIVE', 'INACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "maintenance_status_enum" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "asset_categories" (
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

    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "asset_tag" VARCHAR(64) NOT NULL,
    "serial_no" VARCHAR(100),
    "name" VARCHAR(150) NOT NULL,
    "manufacturer" VARCHAR(100),
    "model" VARCHAR(120),
    "location_detail" VARCHAR(150),
    "owner_id" UUID NOT NULL,
    "acquisition_date" DATE,
    "warranty_end_date" DATE,
    "condition" VARCHAR(30) NOT NULL DEFAULT 'GOOD',
    "notes" TEXT,
    "status" "asset_status_enum" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_events" (
    "id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "event_type" VARCHAR(40) NOT NULL,
    "actor_id" UUID NOT NULL,
    "related_change_id" UUID,
    "old_status" VARCHAR(30),
    "new_status" VARCHAR(30),
    "notes" TEXT NOT NULL,
    "event_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',

    CONSTRAINT "asset_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_records" (
    "id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "technician_id" UUID NOT NULL,
    "maintenance_type" VARCHAR(30) NOT NULL,
    "status" "maintenance_status_enum" NOT NULL DEFAULT 'SCHEDULED',
    "scheduled_for" TIMESTAMPTZ(6),
    "performed_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "summary" TEXT NOT NULL,
    "result_notes" TEXT,
    "result_status" VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    "next_due_date" DATE,
    "evidence_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "maintenance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_calendars" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta',
    "working_hours_json" JSONB NOT NULL,
    "holidays_json" JSONB NOT NULL DEFAULT '[]',
    "exceptions_json" JSONB NOT NULL DEFAULT '[]',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "service_calendars_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "services" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "description" TEXT NOT NULL,
    "owner_id" UUID NOT NULL,
    "default_calendar_id" UUID NOT NULL,
    "availability_target" VARCHAR(60),
    "status" "service_status_enum" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "services_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sla_definitions" (
    "id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "calendar_id" UUID NOT NULL,
    "sla_code" VARCHAR(40) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "priority" "priority_enum" NOT NULL,
    "response_target_minutes" INTEGER NOT NULL,
    "resolution_target_minutes" INTEGER NOT NULL,
    "valid_from" DATE,
    "valid_until" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sla_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "asset_categories_organization_id_is_active_idx" ON "asset_categories"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "asset_categories_organization_id_code_key" ON "asset_categories"("organization_id", "code");

-- CreateIndex
CREATE INDEX "assets_org_unit_id_status_category_id_data_classification_idx" ON "assets"("org_unit_id", "status", "category_id", "data_classification");

-- CreateIndex
CREATE INDEX "assets_organization_id_status_idx" ON "assets"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "assets_organization_id_asset_tag_key" ON "assets"("organization_id", "asset_tag");

-- CreateIndex
CREATE INDEX "asset_events_asset_id_event_at_idx" ON "asset_events"("asset_id", "event_at" DESC);

-- CreateIndex
CREATE INDEX "maintenance_records_asset_id_created_at_idx" ON "maintenance_records"("asset_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "maintenance_records_org_unit_id_status_idx" ON "maintenance_records"("org_unit_id", "status");

-- CreateIndex
CREATE INDEX "maintenance_records_technician_id_status_idx" ON "maintenance_records"("technician_id", "status");

-- CreateIndex
CREATE INDEX "service_calendars_organization_id_is_active_idx" ON "service_calendars"("organization_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "service_calendars_organization_id_name_key" ON "service_calendars"("organization_id", "name");

-- CreateIndex
CREATE INDEX "services_org_unit_id_status_idx" ON "services"("org_unit_id", "status");

-- CreateIndex
CREATE INDEX "services_organization_id_status_idx" ON "services"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "services_org_unit_id_code_key" ON "services"("org_unit_id", "code");

-- CreateIndex
CREATE INDEX "sla_definitions_service_id_calendar_id_idx" ON "sla_definitions"("service_id", "calendar_id");

-- CreateIndex
CREATE UNIQUE INDEX "sla_definitions_service_id_priority_key" ON "sla_definitions"("service_id", "priority");

-- AddForeignKey
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "asset_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_events" ADD CONSTRAINT "asset_events_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_events" ADD CONSTRAINT "asset_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_technician_id_fkey" FOREIGN KEY ("technician_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_evidence_id_fkey" FOREIGN KEY ("evidence_id") REFERENCES "evidence_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_calendars" ADD CONSTRAINT "service_calendars_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "services" ADD CONSTRAINT "services_default_calendar_id_fkey" FOREIGN KEY ("default_calendar_id") REFERENCES "service_calendars"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_definitions" ADD CONSTRAINT "sla_definitions_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sla_definitions" ADD CONSTRAINT "sla_definitions_calendar_id_fkey" FOREIGN KEY ("calendar_id") REFERENCES "service_calendars"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Sprint 2 Custom Integrity Controls (design/02_FINAL_SRS.md BR-RULE-07 & design/04_DATABASE_DESIGN.md)
-- 1. Partial unique index on assets.serial_no within organization when non-null
CREATE UNIQUE INDEX "assets_organization_id_serial_no_partial_key"
  ON "assets" ("organization_id", "serial_no")
  WHERE "serial_no" IS NOT NULL;

-- 2. SLA target positive & logical bounds
ALTER TABLE "sla_definitions"
  ADD CONSTRAINT "sla_definitions_target_minutes_check"
  CHECK ("response_target_minutes" > 0 AND "resolution_target_minutes" > 0 AND "resolution_target_minutes" >= "response_target_minutes");

ALTER TABLE "sla_definitions"
  ADD CONSTRAINT "sla_definitions_validity_period_check"
  CHECK ("valid_until" IS NULL OR "valid_from" IS NULL OR "valid_until" >= "valid_from");

-- 3. Append-only trigger on asset_events reusing F0 prevent_append_only_mutation()
CREATE TRIGGER "trg_asset_events_append_only"
  BEFORE UPDATE OR DELETE ON "asset_events"
  FOR EACH ROW
  EXECUTE FUNCTION "prevent_append_only_mutation"();
