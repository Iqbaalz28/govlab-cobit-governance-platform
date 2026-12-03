import { describe, expect, it } from "vitest";
import {
  CANONICAL_ROLES,
  PERMISSION_CATALOG,
  ROLE_PERMISSION_MATRIX,
} from "@/server/domain/rbac/catalog";
import {
  assertM9AuditorTeamIndependence,
  assertM9OperationalOwnerNotAuditor,
  assertM9VerificationSoD,
} from "@/server/domain/m9/sod-guard";
import { AppError } from "@/lib/errors/app-error";

const UNIT_1 = "11111111-1111-4111-8111-111111111111";
const UNIT_2 = "22222222-2222-4222-8222-222222222222";

describe("Sprint 9 Fase 1 — M9 RBAC Catalog (PF-M9-02 / DEC-M9-02)", () => {
  it("defines exactly 13 granular m9.* permissions (115 total across 6 canonical roles)", () => {
    expect(CANONICAL_ROLES).toHaveLength(6);
    expect(PERMISSION_CATALOG).toHaveLength(115);

    const m9Perms = PERMISSION_CATALOG.filter((p) => p.module === "M9").map((p) => p.code);
    expect(m9Perms).toEqual([
      "m9.audit_sessions.read",
      "m9.audit_sessions.manage",
      "m9.findings.read",
      "m9.finding.create",
      "m9.finding.update",
      "m9.finding.assign",
      "m9.finding.close",
      "m9.evidence.link",
      "m9.actions.read",
      "m9.action.manage",
      "m9.action.update",
      "m9.action.assign_verifier",
      "m9.action.verify",
    ]);
  });

  it("enforces least privilege and SOD-02/SOD-03/SOD-04 across all 6 roles for M9", () => {
    // SUPER_ADMIN: read-only on M9, ZERO write/approval/verification permissions (SOD-04)
    expect(ROLE_PERMISSION_MATRIX.SUPER_ADMIN).toContain("m9.audit_sessions.read");
    expect(ROLE_PERMISSION_MATRIX.SUPER_ADMIN).toContain("m9.findings.read");
    expect(ROLE_PERMISSION_MATRIX.SUPER_ADMIN).toContain("m9.actions.read");
    for (const forbidden of [
      "m9.audit_sessions.manage",
      "m9.finding.create",
      "m9.finding.update",
      "m9.finding.assign",
      "m9.finding.close",
      "m9.action.manage",
      "m9.action.update",
      "m9.action.assign_verifier",
      "m9.action.verify",
    ]) {
      expect(ROLE_PERMISSION_MATRIX.SUPER_ADMIN).not.toContain(forbidden);
    }

    // REQUESTER: zero M9 access (deny by default)
    expect(ROLE_PERMISSION_MATRIX.REQUESTER.filter((p) => p.startsWith("m9."))).toEqual([]);

    // INTERNAL_AUDITOR: exclusive session/finding/verification authority; NO action execution & NO evidence upload (SOD-02/03)
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m9.audit_sessions.manage");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m9.finding.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m9.finding.close");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m9.action.verify");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m9.action.manage");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m9.action.update");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("f0.evidence.create");

    // GOVERNANCE_MANAGER & LAB_HEAD: manage & update corrective actions, NEVER create/close findings or verify actions
    for (const role of ["GOVERNANCE_MANAGER", "LAB_HEAD"] as const) {
      expect(ROLE_PERMISSION_MATRIX[role]).toContain("m9.action.manage");
      expect(ROLE_PERMISSION_MATRIX[role]).toContain("m9.action.update");
      expect(ROLE_PERMISSION_MATRIX[role]).not.toContain("m9.audit_sessions.manage");
      expect(ROLE_PERMISSION_MATRIX[role]).not.toContain("m9.finding.create");
      expect(ROLE_PERMISSION_MATRIX[role]).not.toContain("m9.finding.close");
      expect(ROLE_PERMISSION_MATRIX[role]).not.toContain("m9.action.verify");
    }

    // TECHNICIAN: read assigned findings/actions & update own corrective actions only
    expect(ROLE_PERMISSION_MATRIX.TECHNICIAN).toContain("m9.findings.read");
    expect(ROLE_PERMISSION_MATRIX.TECHNICIAN).toContain("m9.actions.read");
    expect(ROLE_PERMISSION_MATRIX.TECHNICIAN).toContain("m9.action.update");
    expect(ROLE_PERMISSION_MATRIX.TECHNICIAN).not.toContain("m9.action.manage");
    expect(ROLE_PERMISSION_MATRIX.TECHNICIAN).not.toContain("m9.action.verify");
  });
});

describe("Sprint 9 Fase 1 — M9 Enhanced SoD Guard (PF-M9-01 / DEC-M9-03)", () => {
  const baseValid = {
    actionOwnerId: "tech-1",
    findingOwnerId: "labhead-1",
    submittedById: "tech-1",
    actionCreatedById: "govmgr-1",
    actionApprovedById: "labhead-1",
    auditedOrgUnitId: UNIT_1,
    verifierId: "auditor-1",
    verifierStatus: "ACTIVE" as const,
    verifierRoles: ["INTERNAL_AUDITOR" as const],
    verifierActiveAssignments: [{ roleCode: "INTERNAL_AUDITOR" as const, unitId: null }],
  };

  it("allows an independent ACTIVE INTERNAL_AUDITOR with zero operational conflicts", () => {
    expect(() => assertM9VerificationSoD(baseValid)).not.toThrow();
  });

  it("blocks direct conflicts: actionOwner, findingOwner, submittedBy, createdBy, approvedBy", () => {
    // Self-verification by action owner
    expect(() =>
      assertM9VerificationSoD({ ...baseValid, verifierId: "tech-1" }),
    ).toThrow(AppError);

    // Verification by finding owner
    expect(() =>
      assertM9VerificationSoD({ ...baseValid, verifierId: "labhead-1" }),
    ).toThrow(AppError);

    // Verification by submitter (different from actionOwnerId!)
    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        submittedById: "auditor-1",
        verifierId: "auditor-1",
      }),
    ).toThrow(/submitted_by/);

    // Verification by action plan creator
    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        actionCreatedById: "auditor-1",
        verifierId: "auditor-1",
      }),
    ).toThrow(/created_by/);

    // Verification by action plan approver
    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        actionApprovedById: "auditor-1",
        verifierId: "auditor-1",
      }),
    ).toThrow(/approved_by/);
  });

  it("blocks SUPER_ADMIN (SOD-04), non-auditor roles, and INACTIVE verifier accounts", () => {
    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        verifierRoles: ["SUPER_ADMIN"],
        verifierActiveAssignments: [{ roleCode: "SUPER_ADMIN", unitId: null }],
      }),
    ).toThrow(/Super Admin/);

    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        verifierRoles: ["GOVERNANCE_MANAGER"],
        verifierActiveAssignments: [{ roleCode: "GOVERNANCE_MANAGER", unitId: null }],
      }),
    ).toThrow(AppError);

    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        verifierStatus: "INACTIVE",
      }),
    ).toThrow(/ACTIVE/);
  });

  it("blocks cross-unit indirect operational role conflict on audited unit, allows unrelated unit", () => {
    // Auditor holds INTERNAL_AUDITOR on UNIT_2 + TECHNICIAN on UNIT_1 -> BLOCKED when verifying UNIT_1!
    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        auditedOrgUnitId: UNIT_1,
        verifierRoles: ["INTERNAL_AUDITOR", "TECHNICIAN"],
        verifierActiveAssignments: [
          { roleCode: "INTERNAL_AUDITOR", unitId: UNIT_2 },
          { roleCode: "TECHNICIAN", unitId: UNIT_1 },
        ],
      }),
    ).toThrow(/Konflik kepentingan tidak langsung/);

    // Auditor holds org-wide GOVERNANCE_MANAGER (unitId=null) -> BLOCKED on any unit!
    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        auditedOrgUnitId: UNIT_1,
        verifierRoles: ["INTERNAL_AUDITOR", "GOVERNANCE_MANAGER"],
        verifierActiveAssignments: [
          { roleCode: "INTERNAL_AUDITOR", unitId: UNIT_1 },
          { roleCode: "GOVERNANCE_MANAGER", unitId: null },
        ],
      }),
    ).toThrow(/Konflik kepentingan tidak langsung/);

    // Auditor holds TECHNICIAN on UNIT_2 (different unit) while auditing UNIT_1 -> ALLOWED
    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        auditedOrgUnitId: UNIT_1,
        verifierRoles: ["INTERNAL_AUDITOR", "TECHNICIAN"],
        verifierActiveAssignments: [
          { roleCode: "INTERNAL_AUDITOR", unitId: UNIT_1 },
          { roleCode: "TECHNICIAN", unitId: UNIT_2 },
        ],
      }),
    ).not.toThrow();
  });

  it("enforces designated assignedVerifierId unless caller is session lead auditor", () => {
    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        assignedVerifierId: "auditor-2",
        verifierId: "auditor-1",
        isSessionLeadAuditor: false,
      }),
    ).toThrow(/verifikator independen tertentu/);

    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        assignedVerifierId: "auditor-2",
        verifierId: "auditor-1",
        isSessionLeadAuditor: true,
      }),
    ).not.toThrow();
  });

  it("enforces auditor team independence & prevents assigning INTERNAL_AUDITOR as operational owner", () => {
    expect(() =>
      assertM9AuditorTeamIndependence({
        candidateStatus: "ACTIVE",
        candidateRoles: ["INTERNAL_AUDITOR"],
        candidateActiveAssignments: [{ roleCode: "INTERNAL_AUDITOR", unitId: null }],
        auditedOrgUnitId: UNIT_1,
      }),
    ).not.toThrow();

    expect(() =>
      assertM9AuditorTeamIndependence({
        candidateStatus: "ACTIVE",
        candidateRoles: ["LAB_HEAD"],
        candidateActiveAssignments: [{ roleCode: "LAB_HEAD", unitId: UNIT_1 }],
        auditedOrgUnitId: UNIT_1,
      }),
    ).toThrow(/INTERNAL_AUDITOR/);

    expect(() =>
      assertM9AuditorTeamIndependence({
        candidateStatus: "ACTIVE",
        candidateRoles: ["INTERNAL_AUDITOR", "TECHNICIAN"],
        candidateActiveAssignments: [
          { roleCode: "INTERNAL_AUDITOR", unitId: UNIT_2 },
          { roleCode: "TECHNICIAN", unitId: UNIT_1 },
        ],
        auditedOrgUnitId: UNIT_1,
      }),
    ).toThrow(/peran operasional aktif/);

    expect(() =>
      assertM9OperationalOwnerNotAuditor({
        candidateStatus: "ACTIVE",
        candidateRoles: ["INTERNAL_AUDITOR"],
        targetLabel: "pemilik tindakan korektif",
      }),
    ).toThrow(/INTERNAL_AUDITOR/);

    expect(() =>
      assertM9OperationalOwnerNotAuditor({
        candidateStatus: "ACTIVE",
        candidateRoles: ["TECHNICIAN"],
        targetLabel: "pemilik tindakan korektif",
      }),
    ).not.toThrow();

    // AUD-M9P1-04: cover INACTIVE branches in both helpers + cross-org check in assertM9VerificationSoD
    expect(() =>
      assertM9AuditorTeamIndependence({
        candidateStatus: "INACTIVE",
        candidateRoles: ["INTERNAL_AUDITOR"],
        candidateActiveAssignments: [{ roleCode: "INTERNAL_AUDITOR", unitId: null }],
        auditedOrgUnitId: UNIT_1,
      }),
    ).toThrow(/ACTIVE/);

    expect(() =>
      assertM9OperationalOwnerNotAuditor({
        candidateStatus: "INACTIVE",
        candidateRoles: ["TECHNICIAN"],
        targetLabel: "pemilik temuan",
      }),
    ).toThrow(/ACTIVE/);

    expect(() =>
      assertM9VerificationSoD({
        ...baseValid,
        auditedOrganizationId: "org-1",
        verifierOrganizationId: "org-2",
      }),
    ).toThrow(/organisasi yang sama/);
  });
});
