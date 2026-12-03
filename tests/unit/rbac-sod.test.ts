import { describe, expect, it } from "vitest";
import {
  CANONICAL_ROLES,
  CROSS_UNIT_ROLES,
  PERMISSION_CATALOG,
  ROLE_PERMISSION_MATRIX,
} from "@/server/domain/rbac/catalog";
import {
  assertAdminGovernanceSeparation,
  assertAuditorIndependence,
  assertChangeApprovalSoD,
  assertCorrectiveActionVerificationSoD,
  assertStaticRoleAssignmentSoD,
  assertTicketClosureResolution,
  SOD_RULES,
} from "@/server/domain/rbac/sod-policy";
import { AppError } from "@/lib/errors/app-error";

describe("F0 Canonical RBAC Catalog (6 Roles & 28 Permissions)", () => {
  it("defines exactly 6 canonical roles matching design/05_RBAC_AND_SOD_DESIGN.md", () => {
    expect(CANONICAL_ROLES).toHaveLength(6);
    const codes = CANONICAL_ROLES.map((r) => r.code);
    expect(codes).toEqual([
      "SUPER_ADMIN",
      "GOVERNANCE_MANAGER",
      "LAB_HEAD",
      "TECHNICIAN",
      "REQUESTER",
      "INTERNAL_AUDITOR",
    ]);
  });

  it("ensures every permission referenced in ROLE_PERMISSION_MATRIX exists in PERMISSION_CATALOG", () => {
    const knownPermissions = new Set(PERMISSION_CATALOG.map((p) => p.code));
    expect(knownPermissions.size).toBe(PERMISSION_CATALOG.length);
    expect(PERMISSION_CATALOG).toHaveLength(115);

    for (const [role, perms] of Object.entries(ROLE_PERMISSION_MATRIX)) {
      for (const perm of perms) {
        expect(
          knownPermissions.has(perm),
          `Unknown permission ${perm} on role ${role}`,
        ).toBe(true);
      }
    }
  });

  it("enforces least privilege for SUPER_ADMIN, INTERNAL_AUDITOR, and REQUESTER", () => {
    // SUPER_ADMIN must NOT hold governance approval/verification permissions (SOD-04)
    expect(ROLE_PERMISSION_MATRIX.SUPER_ADMIN).not.toContain("m4.risks.accept");
    expect(ROLE_PERMISSION_MATRIX.SUPER_ADMIN).not.toContain("m5.change.approve");
    expect(ROLE_PERMISSION_MATRIX.SUPER_ADMIN).not.toContain("m6.policy.approve");
    expect(ROLE_PERMISSION_MATRIX.SUPER_ADMIN).not.toContain("m9.action.verify");

    // INTERNAL_AUDITOR must be read-only on operational/evidence/M2 mutations (SOD-03)
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("f0.audit_logs.read");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("f0.audit_logs.verify");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("f0.evidence.read");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m2.assets.read");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m2.services.read");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("f0.evidence.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("f0.evidence.update");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("f0.evidence.delete");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("f0.users.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m2.assets.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m2.assets.update");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m2.maintenance.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m2.services.manage");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m3.ticket.read");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m3.ticket.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m3.ticket.assign");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m3.ticket.resolve");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m4.risks.read");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m4.risks.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m4.assessments.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m4.treatments.manage");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m5.change.read");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).toContain("m5.configuration.read");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m5.change.create");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m5.change.approve");
    expect(ROLE_PERMISSION_MATRIX.INTERNAL_AUDITOR).not.toContain("m5.change.implement");

    // REQUESTER must NOT access admin/audit/roles/dispatcher/internal notes/M4 risks/M5 changes
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("f0.users.read");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("f0.audit_logs.read");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("f0.roles.assign");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("f0.framework.manage");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("m3.ticket.assign");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("m3.ticket.internal_note");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("m4.risks.read");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("m4.treatments.read");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("m5.change.read");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("m5.change.create");
    expect(ROLE_PERMISSION_MATRIX.REQUESTER).not.toContain("m5.configuration.read");

    // Cross-unit read authority strictly limited to SUPER_ADMIN, GOVERNANCE_MANAGER, INTERNAL_AUDITOR
    expect(Array.from(CROSS_UNIT_ROLES).sort()).toEqual([
      "GOVERNANCE_MANAGER",
      "INTERNAL_AUDITOR",
      "SUPER_ADMIN",
    ]);
  });
});

describe("F0 Segregation of Duties (SoD) Policy Engine (SOD-01..SOD-06)", () => {
  it("exposes all 6 canonical SoD rules", () => {
    expect(Object.keys(SOD_RULES)).toEqual([
      "SOD-01",
      "SOD-02",
      "SOD-03",
      "SOD-04",
      "SOD-05",
      "SOD-06",
    ]);
  });

  it("SOD-01: blocks change self-approval and allows independent LAB_HEAD/GOVERNANCE_MANAGER", () => {
    expect(() =>
      assertChangeApprovalSoD({
        proposerId: "user-1",
        approverId: "user-1",
        approverRoles: ["LAB_HEAD"],
      }),
    ).toThrow(AppError);

    expect(() =>
      assertChangeApprovalSoD({
        proposerId: "user-1",
        approverId: "user-2",
        approverRoles: ["LAB_HEAD"],
      }),
    ).not.toThrow();
  });

  it("SOD-02: blocks corrective action self-verification and non-auditor verifiers", () => {
    expect(() =>
      assertCorrectiveActionVerificationSoD({
        actionOwnerId: "user-1",
        verifierId: "user-1",
        verifierRoles: ["INTERNAL_AUDITOR"],
      }),
    ).toThrow(AppError);

    expect(() =>
      assertCorrectiveActionVerificationSoD({
        actionOwnerId: "user-1",
        findingOwnerId: "user-2",
        verifierId: "user-2",
        verifierRoles: ["INTERNAL_AUDITOR"],
      }),
    ).toThrow(AppError);

    expect(() =>
      assertCorrectiveActionVerificationSoD({
        actionOwnerId: "user-1",
        verifierId: "user-3",
        verifierRoles: ["GOVERNANCE_MANAGER"],
      }),
    ).toThrow(AppError);

    expect(() =>
      assertCorrectiveActionVerificationSoD({
        actionOwnerId: "user-1",
        verifierId: "auditor-1",
        verifierRoles: ["INTERNAL_AUDITOR"],
      }),
    ).not.toThrow();
  });

  it("SOD-03: blocks Internal Auditor from mutating M2-M6 operational data or evidence", () => {
    expect(() =>
      assertAuditorIndependence({
        actorRoles: ["INTERNAL_AUDITOR"],
        targetModule: "F0",
        targetResource: "evidence",
        action: "create",
      }),
    ).toThrow(AppError);

    expect(() =>
      assertAuditorIndependence({
        actorRoles: ["INTERNAL_AUDITOR"],
        targetModule: "M3",
        targetResource: "ticket",
        action: "update",
      }),
    ).toThrow(AppError);

    // Read and verify remain allowed for Internal Auditor
    expect(() =>
      assertAuditorIndependence({
        actorRoles: ["INTERNAL_AUDITOR"],
        targetModule: "F0",
        targetResource: "evidence",
        action: "read",
      }),
    ).not.toThrow();
  });

  it("SOD-04: blocks pure technical SUPER_ADMIN from governance approvals and verifications", () => {
    expect(() =>
      assertAdminGovernanceSeparation({
        actorRoles: ["SUPER_ADMIN"],
        action: "change.approve",
      }),
    ).toThrow(AppError);

    expect(() =>
      assertChangeApprovalSoD({
        proposerId: "tech-1",
        approverId: "admin-1",
        approverRoles: ["SUPER_ADMIN"],
      }),
    ).toThrow(AppError);

    expect(() =>
      assertCorrectiveActionVerificationSoD({
        actionOwnerId: "tech-1",
        verifierId: "admin-1",
        verifierRoles: ["SUPER_ADMIN"],
      }),
    ).toThrow(AppError);
  });

  it("SOD-05: blocks static role conflict between INTERNAL_AUDITOR and operational roles", () => {
    for (const conflictRole of [
      "TECHNICIAN",
      "LAB_HEAD",
      "GOVERNANCE_MANAGER",
    ] as const) {
      expect(() =>
        assertStaticRoleAssignmentSoD({
          existingActiveRolesInScope: [conflictRole],
          proposedRole: "INTERNAL_AUDITOR",
        }),
      ).toThrow(AppError);

      expect(() =>
        assertStaticRoleAssignmentSoD({
          existingActiveRolesInScope: ["INTERNAL_AUDITOR"],
          proposedRole: conflictRole,
        }),
      ).toThrow(AppError);
    }

    // Non-conflicting assignment succeeds
    expect(() =>
      assertStaticRoleAssignmentSoD({
        existingActiveRolesInScope: ["REQUESTER"],
        proposedRole: "TECHNICIAN",
      }),
    ).not.toThrow();
  });

  it("SOD-06: blocks ticket closure without resolution summary >= 10 characters", () => {
    expect(() => assertTicketClosureResolution("")).toThrow(AppError);
    expect(() => assertTicketClosureResolution("   short ")).toThrow(AppError);
    expect(() => assertTicketClosureResolution(null)).toThrow(AppError);
    expect(() =>
      assertTicketClosureResolution("Switch port diganti dan koneksi normal kembali."),
    ).not.toThrow();
  });
});
