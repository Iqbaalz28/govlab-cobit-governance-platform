import { AppError } from "@/lib/errors/app-error";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";

/**
 * Segregation of Duties (SoD) Policy Engine — GOVLAB
 * Implements all six approved rules (SOD-01 through SOD-06) from design/05_RBAC_AND_SOD_DESIGN.md.
 * No administrator may bypass an explicit SoD restriction simply by possessing a broad role.
 */

export const SOD_RULES = {
  "SOD-01": "Pengaju perubahan tidak boleh menjadi approver atas perubahannya sendiri",
  "SOD-02": "Pemilik tindakan korektif/temuan tidak boleh memverifikasi penyelesaiannya sendiri",
  "SOD-03": "Internal Auditor bersifat read-only pada data operasional dan tidak boleh mengubah/menghapus bukti",
  "SOD-04": "Super Admin teknis tidak boleh menyetujui perubahan, kebijakan, atau memverifikasi temuan audit",
  "SOD-05": "Konflik peran statis: Internal Auditor tidak boleh merangkap peran operasional pada unit yang sama",
  "SOD-06": "Penutupan tiket wajib menyertakan ringkasan penyelesaian yang valid (>= 10 karakter)",
} as const;

export type SodRuleId = keyof typeof SOD_RULES;

const OPERATIONAL_CONFLICT_ROLES_WITH_AUDITOR: ReadonlySet<CanonicalRoleCode> =
  new Set(["TECHNICIAN", "LAB_HEAD", "GOVERNANCE_MANAGER"]);

const OPERATIONAL_MODULES: ReadonlySet<string> = new Set([
  "M2",
  "M3",
  "M4",
  "M5",
  "M6",
]);

function throwSodViolation(
  ruleId: SodRuleId,
  message: string,
  field?: string,
  statusCode = 403,
): never {
  throw new AppError({
    statusCode,
    code: ruleId === "SOD-05" ? "STATIC_SOD_CONFLICT" : "SOD_VIOLATION",
    message,
    details: [{ ...(field ? { field } : {}), issue: `${ruleId}: ${SOD_RULES[ruleId]}` }],
  });
}

/**
 * SOD-01 & SOD-04: Change approval must not be performed by proposer or technical Super Admin.
 */
export function assertChangeApprovalSoD(params: {
  readonly proposerId: string;
  readonly approverId: string;
  readonly approverRoles: ReadonlyArray<CanonicalRoleCode>;
}): void {
  if (params.approverId === params.proposerId) {
    throwSodViolation(
      "SOD-01",
      "Pengaju perubahan tidak diizinkan menyetujui permintaannya sendiri.",
      "approver_id",
    );
  }
  const hasGovernanceAuthority =
    params.approverRoles.includes("LAB_HEAD") ||
    params.approverRoles.includes("GOVERNANCE_MANAGER");
  if (!hasGovernanceAuthority && params.approverRoles.includes("SUPER_ADMIN")) {
    throwSodViolation(
      "SOD-04",
      "Super Admin teknis tidak berwenang menyetujui permintaan perubahan tata kelola.",
      "approver_roles",
    );
  }
}

/**
 * SOD-02 & SOD-04: Corrective action verification must be performed by an independent Internal Auditor.
 */
export function assertCorrectiveActionVerificationSoD(params: {
  readonly actionOwnerId: string;
  readonly findingOwnerId?: string | null;
  readonly verifierId: string;
  readonly verifierRoles: ReadonlyArray<CanonicalRoleCode>;
}): void {
  if (
    params.verifierId === params.actionOwnerId ||
    (params.findingOwnerId && params.verifierId === params.findingOwnerId)
  ) {
    throwSodViolation(
      "SOD-02",
      "Pemilik tindakan korektif atau temuan tidak boleh memverifikasi penyelesaiannya sendiri.",
      "verifier_id",
    );
  }
  if (!params.verifierRoles.includes("INTERNAL_AUDITOR")) {
    if (params.verifierRoles.includes("SUPER_ADMIN")) {
      throwSodViolation(
        "SOD-04",
        "Super Admin teknis tidak berwenang memverifikasi penutupan tindakan korektif.",
        "verifier_roles",
      );
    }
    throwSodViolation(
      "SOD-02",
      "Verifikasi penutupan tindakan korektif hanya boleh dilakukan oleh Internal Auditor independen.",
      "verifier_roles",
    );
  }
}

/**
 * SOD-03: Internal Auditor cannot mutate operational data (M2-M6) or modify/delete evidence files.
 */
export function assertAuditorIndependence(params: {
  readonly actorRoles: ReadonlyArray<CanonicalRoleCode>;
  readonly targetModule: string;
  readonly targetResource: string;
  readonly action: "create" | "read" | "update" | "delete" | "verify";
}): void {
  if (!params.actorRoles.includes("INTERNAL_AUDITOR")) {
    return;
  }
  const isMutation =
    params.action === "create" ||
    params.action === "update" ||
    params.action === "delete";

  if (
    isMutation &&
    (OPERATIONAL_MODULES.has(params.targetModule.toUpperCase()) ||
      params.targetResource === "evidence")
  ) {
    throwSodViolation(
      "SOD-03",
      "Internal Auditor bersifat read-only pada data operasional dan tidak diperbolehkan mengubah atau menghapus bukti.",
      "action",
    );
  }
}

/**
 * SOD-04: Super Admin cannot approve governance workflows (change, policy, risk acceptance, finding verification).
 */
export function assertAdminGovernanceSeparation(params: {
  readonly actorRoles: ReadonlyArray<CanonicalRoleCode>;
  readonly action:
    | "change.approve"
    | "policy.approve"
    | "risk.accept"
    | "action.verify";
}): void {
  const isOnlySuperAdmin =
    params.actorRoles.includes("SUPER_ADMIN") &&
    !params.actorRoles.includes("GOVERNANCE_MANAGER") &&
    !params.actorRoles.includes("LAB_HEAD") &&
    !params.actorRoles.includes("INTERNAL_AUDITOR");

  if (isOnlySuperAdmin) {
    throwSodViolation(
      "SOD-04",
      "Super Admin teknis tidak secara otomatis memiliki wewenang persetujuan atau verifikasi tata kelola.",
      "role",
    );
  }
}

/**
 * SOD-05: Static role assignment conflict — Internal Auditor cannot hold operational executor roles in the same unit.
 */
export function assertStaticRoleAssignmentSoD(params: {
  readonly existingActiveRolesInScope: ReadonlyArray<CanonicalRoleCode>;
  readonly proposedRole: CanonicalRoleCode;
}): void {
  const existing = new Set(params.existingActiveRolesInScope);

  if (params.proposedRole === "INTERNAL_AUDITOR") {
    for (const conflictRole of OPERATIONAL_CONFLICT_ROLES_WITH_AUDITOR) {
      if (existing.has(conflictRole)) {
        throwSodViolation(
          "SOD-05",
          `Pengguna tidak dapat diberi peran INTERNAL_AUDITOR karena sudah memegang peran operasional (${conflictRole}) pada cakupan yang sama.`,
          "roleCode",
          422,
        );
      }
    }
  }

  if (
    OPERATIONAL_CONFLICT_ROLES_WITH_AUDITOR.has(params.proposedRole) &&
    existing.has("INTERNAL_AUDITOR")
  ) {
    throwSodViolation(
      "SOD-05",
      `Pengguna yang memegang peran INTERNAL_AUDITOR tidak dapat diberi peran operasional (${params.proposedRole}) pada cakupan yang sama.`,
      "roleCode",
      422,
    );
  }
}

/**
 * SOD-06: Ticket closure requires a valid resolution summary (>= 10 characters).
 */
export function assertTicketClosureResolution(
  resolutionSummary: string | null | undefined,
): void {
  if (!resolutionSummary || resolutionSummary.trim().length < 10) {
    throwSodViolation(
      "SOD-06",
      "Penutupan tiket wajib menyertakan ringkasan penyelesaian minimal 10 karakter.",
      "resolution_summary",
      422,
    );
  }
}
