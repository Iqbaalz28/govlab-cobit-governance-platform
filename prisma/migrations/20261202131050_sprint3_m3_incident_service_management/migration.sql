-- CreateEnum
CREATE TYPE "ticket_status_enum" AS ENUM ('NEW', 'TRIAGED', 'ASSIGNED', 'IN_PROGRESS', 'PENDING', 'RESOLVED', 'CLOSED', 'REOPENED');

-- CreateTable
CREATE TABLE "ticket_sequences" (
    "prefix" VARCHAR(16) NOT NULL,
    "last_number" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ticket_sequences_pkey" PRIMARY KEY ("prefix")
);

-- CreateTable
CREATE TABLE "incidents" (
    "id" UUID NOT NULL,
    "incident_no" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "asset_id" UUID,
    "requester_id" UUID NOT NULL,
    "assigned_to" UUID,
    "sla_definition_id" UUID NOT NULL,
    "sla_response_minutes_snapshot" INTEGER NOT NULL,
    "sla_resolution_minutes_snapshot" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "impact" "priority_enum" NOT NULL,
    "urgency" "priority_enum" NOT NULL,
    "priority" "priority_enum" NOT NULL,
    "status" "ticket_status_enum" NOT NULL DEFAULT 'NEW',
    "sla_response_due" TIMESTAMPTZ(6) NOT NULL,
    "sla_resolution_due" TIMESTAMPTZ(6) NOT NULL,
    "sla_paused_seconds" INTEGER NOT NULL DEFAULT 0,
    "sla_paused_at" TIMESTAMPTZ(6),
    "first_responded_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "resolution_category" VARCHAR(60),
    "resolution_summary" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "service_requests" (
    "id" UUID NOT NULL,
    "request_no" VARCHAR(32) NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "service_id" UUID NOT NULL,
    "asset_id" UUID,
    "requester_id" UUID NOT NULL,
    "assigned_to" UUID,
    "sla_definition_id" UUID NOT NULL,
    "sla_response_minutes_snapshot" INTEGER NOT NULL,
    "sla_resolution_minutes_snapshot" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "impact" "priority_enum" NOT NULL,
    "urgency" "priority_enum" NOT NULL,
    "priority" "priority_enum" NOT NULL,
    "status" "ticket_status_enum" NOT NULL DEFAULT 'NEW',
    "sla_response_due" TIMESTAMPTZ(6) NOT NULL,
    "sla_resolution_due" TIMESTAMPTZ(6) NOT NULL,
    "sla_paused_seconds" INTEGER NOT NULL DEFAULT 0,
    "sla_paused_at" TIMESTAMPTZ(6),
    "first_responded_at" TIMESTAMPTZ(6),
    "resolved_at" TIMESTAMPTZ(6),
    "closed_at" TIMESTAMPTZ(6),
    "resolution_category" VARCHAR(60),
    "resolution_summary" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "opened_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "service_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_assignments" (
    "id" UUID NOT NULL,
    "incident_id" UUID,
    "service_request_id" UUID,
    "assigned_to" UUID NOT NULL,
    "assigned_by" UUID NOT NULL,
    "notes" TEXT,
    "assigned_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_comments" (
    "id" UUID NOT NULL,
    "incident_id" UUID,
    "service_request_id" UUID,
    "author_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "is_internal" BOOLEAN NOT NULL DEFAULT false,
    "is_worklog" BOOLEAN NOT NULL DEFAULT false,
    "duration_minutes" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incident_status_history" (
    "id" UUID NOT NULL,
    "incident_id" UUID,
    "service_request_id" UUID,
    "actor_id" UUID NOT NULL,
    "from_status" "ticket_status_enum",
    "to_status" "ticket_status_enum" NOT NULL,
    "reason" TEXT,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "incidents_incident_no_key" ON "incidents"("incident_no");

-- CreateIndex
CREATE INDEX "incidents_org_unit_id_status_priority_opened_at_idx" ON "incidents"("org_unit_id", "status", "priority", "opened_at" DESC);

-- CreateIndex
CREATE INDEX "incidents_requester_id_status_idx" ON "incidents"("requester_id", "status");

-- CreateIndex
CREATE INDEX "incidents_assigned_to_status_idx" ON "incidents"("assigned_to", "status");

-- CreateIndex
CREATE INDEX "incidents_organization_id_data_classification_idx" ON "incidents"("organization_id", "data_classification");

-- CreateIndex
CREATE UNIQUE INDEX "service_requests_request_no_key" ON "service_requests"("request_no");

-- CreateIndex
CREATE INDEX "service_requests_org_unit_id_status_priority_opened_at_idx" ON "service_requests"("org_unit_id", "status", "priority", "opened_at" DESC);

-- CreateIndex
CREATE INDEX "service_requests_requester_id_status_idx" ON "service_requests"("requester_id", "status");

-- CreateIndex
CREATE INDEX "service_requests_assigned_to_status_idx" ON "service_requests"("assigned_to", "status");

-- CreateIndex
CREATE INDEX "service_requests_organization_id_data_classification_idx" ON "service_requests"("organization_id", "data_classification");

-- CreateIndex
CREATE INDEX "incident_assignments_incident_id_assigned_at_idx" ON "incident_assignments"("incident_id", "assigned_at" DESC);

-- CreateIndex
CREATE INDEX "incident_assignments_service_request_id_assigned_at_idx" ON "incident_assignments"("service_request_id", "assigned_at" DESC);

-- CreateIndex
CREATE INDEX "incident_comments_incident_id_created_at_idx" ON "incident_comments"("incident_id", "created_at" ASC);

-- CreateIndex
CREATE INDEX "incident_comments_service_request_id_created_at_idx" ON "incident_comments"("service_request_id", "created_at" ASC);

-- CreateIndex
CREATE INDEX "incident_status_history_incident_id_changed_at_idx" ON "incident_status_history"("incident_id", "changed_at" ASC);

-- CreateIndex
CREATE INDEX "incident_status_history_service_request_id_changed_at_idx" ON "incident_status_history"("service_request_id", "changed_at" ASC);

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_sla_definition_id_fkey" FOREIGN KEY ("sla_definition_id") REFERENCES "sla_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "service_requests" ADD CONSTRAINT "service_requests_sla_definition_id_fkey" FOREIGN KEY ("sla_definition_id") REFERENCES "sla_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_assignments" ADD CONSTRAINT "incident_assignments_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_assignments" ADD CONSTRAINT "incident_assignments_service_request_id_fkey" FOREIGN KEY ("service_request_id") REFERENCES "service_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_assignments" ADD CONSTRAINT "incident_assignments_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_assignments" ADD CONSTRAINT "incident_assignments_assigned_by_fkey" FOREIGN KEY ("assigned_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_comments" ADD CONSTRAINT "incident_comments_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_comments" ADD CONSTRAINT "incident_comments_service_request_id_fkey" FOREIGN KEY ("service_request_id") REFERENCES "service_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_comments" ADD CONSTRAINT "incident_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_status_history" ADD CONSTRAINT "incident_status_history_incident_id_fkey" FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_status_history" ADD CONSTRAINT "incident_status_history_service_request_id_fkey" FOREIGN KEY ("service_request_id") REFERENCES "service_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incident_status_history" ADD CONSTRAINT "incident_status_history_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Sprint 3 Custom Integrity Controls (design/04_DATABASE_DESIGN.md & design/15_DATA_DICTIONARY_FINAL.md)
ALTER TABLE "incidents"
  ADD CONSTRAINT "incidents_sla_paused_seconds_check"
  CHECK ("sla_paused_seconds" >= 0 AND "sla_response_minutes_snapshot" > 0 AND "sla_resolution_minutes_snapshot" > 0);

ALTER TABLE "service_requests"
  ADD CONSTRAINT "service_requests_sla_paused_seconds_check"
  CHECK ("sla_paused_seconds" >= 0 AND "sla_response_minutes_snapshot" > 0 AND "sla_resolution_minutes_snapshot" > 0);

ALTER TABLE "incident_assignments"
  ADD CONSTRAINT "incident_assignments_single_ticket_xor_check"
  CHECK (("incident_id" IS NOT NULL AND "service_request_id" IS NULL) OR ("incident_id" IS NULL AND "service_request_id" IS NOT NULL));

ALTER TABLE "incident_comments"
  ADD CONSTRAINT "incident_comments_single_ticket_xor_check"
  CHECK (("incident_id" IS NOT NULL AND "service_request_id" IS NULL) OR ("incident_id" IS NULL AND "service_request_id" IS NOT NULL));

ALTER TABLE "incident_comments"
  ADD CONSTRAINT "incident_comments_duration_minutes_check"
  CHECK ("duration_minutes" IS NULL OR "duration_minutes" >= 0);

ALTER TABLE "incident_status_history"
  ADD CONSTRAINT "incident_status_history_single_ticket_xor_check"
  CHECK (("incident_id" IS NOT NULL AND "service_request_id" IS NULL) OR ("incident_id" IS NULL AND "service_request_id" IS NOT NULL));

-- Append-only PostgreSQL triggers on M3 history tables reusing F0 prevent_append_only_mutation()
CREATE TRIGGER "trg_incident_assignments_append_only"
  BEFORE UPDATE OR DELETE ON "incident_assignments"
  FOR EACH ROW
  EXECUTE FUNCTION "prevent_append_only_mutation"();

CREATE TRIGGER "trg_incident_comments_append_only"
  BEFORE UPDATE OR DELETE ON "incident_comments"
  FOR EACH ROW
  EXECUTE FUNCTION "prevent_append_only_mutation"();

CREATE TRIGGER "trg_incident_status_history_append_only"
  BEFORE UPDATE OR DELETE ON "incident_status_history"
  FOR EACH ROW
  EXECUTE FUNCTION "prevent_append_only_mutation"();
