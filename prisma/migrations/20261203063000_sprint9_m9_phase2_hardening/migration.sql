-- ============================================================================
-- Sprint 9 Fase 2 — Database Hardening Migration (Closes AUD-M9P1-01 & AUD-M9P1-03)
-- Additive & idempotent: replaces trigger function and adds CHECK constraints
-- without modifying any F0-M8 tables or destructive operations.
-- ============================================================================

-- 1. Close AUD-M9P1-03: require revocation_reason when audit_session_auditors row is revoked
ALTER TABLE "audit_session_auditors"
  ADD CONSTRAINT "chk_audit_session_auditors_revocation_reason"
  CHECK (
    "revoked_at" IS NULL
    OR ("revocation_reason" IS NOT NULL AND length(trim("revocation_reason")) >= 5)
  );

-- 2. Close AUD-M9P1-03: enforce source_entity_id for internal classes & external_url_or_citation for EXTERNAL_REFERENCE
ALTER TABLE "audit_evidence_links"
  ADD CONSTRAINT "chk_audit_evidence_links_source_requirements"
  CHECK (
    (
      "source_class" = 'EXTERNAL_REFERENCE'::"audit_evidence_source_class_enum"
      AND "external_url_or_citation" IS NOT NULL
      AND length(trim("external_url_or_citation")) >= 5
    )
    OR (
      "source_class" <> 'EXTERNAL_REFERENCE'::"audit_evidence_source_class_enum"
      AND "source_entity_id" IS NOT NULL
    )
  );

-- 3. Close AUD-M9P1-01: harden enforce_corrective_action_verification_sod() with
--    (a) cross-organization verifier check (u.organization_id = ca.organization_id),
--    (b) denormalized tenant/unit/classification parity (NEW.* = ca.*), and
--    (c) status gate (ca.status = 'SUBMITTED_FOR_VERIFICATION').
CREATE OR REPLACE FUNCTION enforce_corrective_action_verification_sod()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_action_org_id UUID;
  v_action_unit_id UUID;
  v_action_classification "data_classification_enum";
  v_action_status "corrective_action_status_enum";
  v_action_owner_id UUID;
  v_submitted_by UUID;
  v_created_by UUID;
  v_approved_by UUID;
  v_finding_owner_id UUID;
  v_verifier_status "user_status_enum";
  v_verifier_org_id UUID;
  v_is_auditor BOOLEAN;
  v_is_super_admin BOOLEAN;
  v_has_operational_conflict BOOLEAN;
BEGIN
  SELECT
    ca.organization_id,
    ca.org_unit_id,
    ca.data_classification,
    ca.status,
    ca.owner_id,
    ca.submitted_by,
    ca.created_by,
    ca.approved_by,
    af.owner_id
  INTO
    v_action_org_id,
    v_action_unit_id,
    v_action_classification,
    v_action_status,
    v_action_owner_id,
    v_submitted_by,
    v_created_by,
    v_approved_by,
    v_finding_owner_id
  FROM "corrective_actions" ca
  INNER JOIN "audit_findings" af ON af.id = ca.finding_id
  WHERE ca.id = NEW.corrective_action_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SOD_GUARD_ERROR: Corrective action % not found.', NEW.corrective_action_id;
  END IF;

  -- Tenant, unit, and classification consistency guard (AUD-M9P1-01)
  IF NEW.organization_id <> v_action_org_id
     OR NEW.org_unit_id <> v_action_unit_id
     OR NEW.data_classification <> v_action_classification THEN
    RAISE EXCEPTION 'TENANT_CLASSIFICATION_MISMATCH: Verification organization, unit, and data_classification must match corrective action.';
  END IF;

  -- Status gate: verification only permitted while corrective action is SUBMITTED_FOR_VERIFICATION (AUD-M9P1-01)
  IF v_action_status <> 'SUBMITTED_FOR_VERIFICATION'::"corrective_action_status_enum" THEN
    RAISE EXCEPTION 'ACTION_STATUS_ERROR: Corrective action must be SUBMITTED_FOR_VERIFICATION before recording verification (current: %).', v_action_status;
  END IF;

  -- Direct participant conflict checks (SOD-02)
  IF NEW.verifier_id = v_action_owner_id
     OR (v_submitted_by IS NOT NULL AND NEW.verifier_id = v_submitted_by)
     OR NEW.verifier_id = v_created_by
     OR (v_approved_by IS NOT NULL AND NEW.verifier_id = v_approved_by)
     OR (v_finding_owner_id IS NOT NULL AND NEW.verifier_id = v_finding_owner_id) THEN
    RAISE EXCEPTION 'SOD-02 violation: verifier_id cannot match action owner, submitter, creator, approver, or finding owner.';
  END IF;

  SELECT u.status, u.organization_id
  INTO v_verifier_status, v_verifier_org_id
  FROM "users" u
  WHERE u.id = NEW.verifier_id;

  IF v_verifier_status IS DISTINCT FROM 'ACTIVE'::"user_status_enum" THEN
    RAISE EXCEPTION 'SOD-02 violation: verifier account must be ACTIVE.';
  END IF;

  -- Cross-organization verifier guard (AUD-M9P1-01)
  IF v_verifier_org_id IS DISTINCT FROM v_action_org_id THEN
    RAISE EXCEPTION 'TENANT_ISOLATION_VIOLATION: verifier must belong to the same organization as the corrective action.';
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
