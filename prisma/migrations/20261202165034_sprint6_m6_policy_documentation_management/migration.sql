-- CreateEnum
CREATE TYPE "policy_status_enum" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "document_type_enum" AS ENUM ('POLICY', 'SOP', 'GUIDELINE', 'WORK_INSTRUCTION', 'MANUAL', 'SUPPORTING');

-- CreateEnum
CREATE TYPE "policy_version_status_enum" AS ENUM ('DRAFT', 'IN_REVIEW', 'REVISION_REQUIRED', 'APPROVED', 'REJECTED', 'PUBLISHED', 'SUPERSEDED', 'RETIRED');

-- CreateEnum
CREATE TYPE "document_review_entry_kind_enum" AS ENUM ('REVIEW', 'APPROVAL');

-- CreateTable
CREATE TABLE "policies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "policy_code" VARCHAR(32) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "category" VARCHAR(60) NOT NULL,
    "description" TEXT,
    "owner_id" UUID NOT NULL,
    "related_risk_id" UUID,
    "related_change_id" UUID,
    "current_published_version_id" UUID,
    "status" "policy_status_enum" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "org_unit_id" UUID NOT NULL,
    "policy_id" UUID NOT NULL,
    "doc_code" VARCHAR(32) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "doc_type" "document_type_enum" NOT NULL DEFAULT 'SOP',
    "description" TEXT,
    "sensitivity_level" "sensitivity_enum" NOT NULL DEFAULT 'PUBLIC_INTERNAL',
    "owner_id" UUID NOT NULL,
    "status" "policy_status_enum" NOT NULL DEFAULT 'ACTIVE',
    "version" INTEGER NOT NULL DEFAULT 1,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_by" UUID NOT NULL,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_versions" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "version_number" VARCHAR(20) NOT NULL,
    "previous_version_id" UUID,
    "evidence_record_id" UUID NOT NULL,
    "content_checksum_snapshot" CHAR(64) NOT NULL,
    "change_summary" TEXT NOT NULL,
    "review_notes" TEXT,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ(6),
    "status" "policy_version_status_enum" NOT NULL DEFAULT 'DRAFT',
    "effective_at" TIMESTAMPTZ(6),
    "review_due_at" TIMESTAMPTZ(6),
    "expires_at" TIMESTAMPTZ(6),
    "published_at" TIMESTAMPTZ(6),
    "retired_at" TIMESTAMPTZ(6),
    "superseded_by_version_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "data_classification" "data_classification_enum" NOT NULL DEFAULT 'SYNTHETIC_DEMO',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_approvals" (
    "id" UUID NOT NULL,
    "document_version_id" UUID NOT NULL,
    "approver_id" UUID NOT NULL,
    "entry_kind" "document_review_entry_kind_enum" NOT NULL DEFAULT 'APPROVAL',
    "decision" VARCHAR(30) NOT NULL,
    "version_number_snapshot" VARCHAR(20) NOT NULL,
    "content_checksum_snapshot" CHAR(64) NOT NULL,
    "comment" TEXT NOT NULL,
    "decided_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "policies_current_published_version_id_key" ON "policies"("current_published_version_id");

-- CreateIndex
CREATE INDEX "policies_org_unit_id_category_status_idx" ON "policies"("org_unit_id", "category", "status");

-- CreateIndex
CREATE INDEX "policies_organization_id_data_classification_idx" ON "policies"("organization_id", "data_classification");

-- CreateIndex
CREATE UNIQUE INDEX "policies_org_unit_id_policy_code_key" ON "policies"("org_unit_id", "policy_code");

-- CreateIndex
CREATE UNIQUE INDEX "documents_doc_code_key" ON "documents"("doc_code");

-- CreateIndex
CREATE INDEX "documents_policy_id_status_idx" ON "documents"("policy_id", "status");

-- CreateIndex
CREATE INDEX "documents_org_unit_id_doc_type_sensitivity_level_idx" ON "documents"("org_unit_id", "doc_type", "sensitivity_level");

-- CreateIndex
CREATE INDEX "documents_organization_id_data_classification_idx" ON "documents"("organization_id", "data_classification");

-- CreateIndex
CREATE UNIQUE INDEX "documents_policy_id_doc_code_key" ON "documents"("policy_id", "doc_code");

-- CreateIndex
CREATE INDEX "document_versions_document_id_status_idx" ON "document_versions"("document_id", "status");

-- CreateIndex
CREATE INDEX "document_versions_review_due_at_expires_at_idx" ON "document_versions"("review_due_at", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_document_id_version_number_key" ON "document_versions"("document_id", "version_number");

-- CreateIndex
CREATE INDEX "document_approvals_document_version_id_decided_at_idx" ON "document_approvals"("document_version_id", "decided_at" DESC);

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_related_risk_id_fkey" FOREIGN KEY ("related_risk_id") REFERENCES "risks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_related_change_id_fkey" FOREIGN KEY ("related_change_id") REFERENCES "change_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "policies" ADD CONSTRAINT "policies_current_published_version_id_fkey" FOREIGN KEY ("current_published_version_id") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_org_unit_id_fkey" FOREIGN KEY ("org_unit_id") REFERENCES "organizational_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_previous_version_id_fkey" FOREIGN KEY ("previous_version_id") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_superseded_by_version_id_fkey" FOREIGN KEY ("superseded_by_version_id") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_evidence_record_id_fkey" FOREIGN KEY ("evidence_record_id") REFERENCES "evidence_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_approvals" ADD CONSTRAINT "document_approvals_document_version_id_fkey" FOREIGN KEY ("document_version_id") REFERENCES "document_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_approvals" ADD CONSTRAINT "document_approvals_approver_id_fkey" FOREIGN KEY ("approver_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- M6 DB-level Invariants (BR-RULE-19, Date consistency, Append-only approvals)
CREATE UNIQUE INDEX "uq_document_versions_one_published"
  ON "document_versions" ("document_id")
  WHERE "status" = 'PUBLISHED';

ALTER TABLE "document_versions"
  ADD CONSTRAINT "chk_document_versions_effective_expires"
  CHECK ("expires_at" IS NULL OR "effective_at" IS NULL OR "expires_at" > "effective_at");

ALTER TABLE "document_versions"
  ADD CONSTRAINT "chk_document_versions_effective_review_due"
  CHECK ("review_due_at" IS NULL OR "effective_at" IS NULL OR "review_due_at" >= "effective_at");

ALTER TABLE "document_versions"
  ADD CONSTRAINT "chk_document_versions_checksum_sha256"
  CHECK ("content_checksum_snapshot" ~ '^[0-9a-f]{64}$');

ALTER TABLE "document_approvals"
  ADD CONSTRAINT "chk_document_approvals_checksum_sha256"
  CHECK ("content_checksum_snapshot" ~ '^[0-9a-f]{64}$');

CREATE TRIGGER "trg_document_approvals_append_only"
  BEFORE UPDATE OR DELETE ON "document_approvals"
  FOR EACH ROW EXECUTE FUNCTION prevent_append_only_mutation();
