import { AppError } from "@/lib/errors/app-error";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";
import { assertCorrectiveActionVerificationSoD } from "@/server/domain/rbac/sod-policy";

/**
 * M9 Segregation of Duties (SoD) Foundation Guard (PF-M9-01 / DEC-M9-03)
 *
 * Wraps and extends F0 `assertCorrectiveActionVerificationSoD` to cover:
 * 1. Direct identity conflicts: actionOwnerId, findingOwnerId, submittedById,
 *    actionCreatedById, actionApprovedById.
 * 2. Account status & canonical role authority (INTERNAL_AUDITOR only; SUPER_ADMIN blocked by SOD-04).
 * 3. Cross-unit indirect operational role conflict on the audited orgUnitId (or org-wide unitId=null).
 * 4. Auditor team independence & non-auditor operational owner validation.
 */

export const OPERATIONAL_CONFLICT_ROLES: ReadonlySet<CanonicalRoleCode> = new Set([
  "TECHNICIAN",
  "LAB_HEAD",
  "GOVERNANCE_MANAGER",
]);

export interface ActiveRoleAssignment {
  readonly roleCode: CanonicalRoleCode;
  readonly unitId: string | null;
}

export interface M9VerificationSoDInput {
  readonly actionOwnerId: string;
  readonly findingOwnerId?: string | null;
  readonly submittedById?: string | null;
  readonly actionCreatedById?: string | null;
  readonly actionApprovedById?: string | null;
  readonly auditedOrganizationId?: string;
  readonly auditedOrgUnitId: string;
  readonly verifierId: string;
  readonly verifierOrganizationId?: string;
  readonly verifierStatus: "ACTIVE" | "INACTIVE" | "LOCKED";
  readonly verifierRoles: ReadonlyArray<CanonicalRoleCode>;
  readonly verifierActiveAssignments: ReadonlyArray<ActiveRoleAssignment>;
  readonly assignedVerifierId?: string | null;
  readonly isSessionLeadAuditor?: boolean;
}

function throwM9SodViolation(
  ruleId: "SOD-02" | "SOD-03" | "SOD-04",
  message: string,
  field: string,
): never {
  throw new AppError({
    statusCode: 403,
    code: "SOD_VIOLATION",
    message,
    details: [{ field, issue: `${ruleId}: ${message}` }],
  });
}

export function assertM9VerificationSoD(params: M9VerificationSoDInput): void {
  // 1. Account must be ACTIVE
  if (params.verifierStatus !== "ACTIVE") {
    throwM9SodViolation(
      "SOD-02",
      "Akun verifikator harus berstatus ACTIVE untuk menjalankan verifikasi tindakan korektif.",
      "verifier_id",
    );
  }

  // 1b. Cross-organization verifier isolation (AUD-M9P1-02)
  if (
    params.auditedOrganizationId &&
    params.verifierOrganizationId &&
    params.verifierOrganizationId !== params.auditedOrganizationId
  ) {
    throwM9SodViolation(
      "SOD-02",
      "Verifikator harus berasal dari organisasi yang sama dengan objek audit.",
      "verifier_id",
    );
  }

  // 2. Delegate baseline SOD-02 & SOD-04 checks to canonical F0 SoD policy engine
  assertCorrectiveActionVerificationSoD({
    actionOwnerId: params.actionOwnerId,
    findingOwnerId: params.findingOwnerId,
    verifierId: params.verifierId,
    verifierRoles: params.verifierRoles,
  });

  // 3. Extended direct participant conflict checks (submitter, creator, approver)
  if (params.submittedById && params.verifierId === params.submittedById) {
    throwM9SodViolation(
      "SOD-02",
      "Pihak yang mengajukan bukti penyelesaian tindakan korektif (submitted_by) tidak boleh memverifikasinya sendiri.",
      "verifier_id",
    );
  }

  if (params.actionCreatedById && params.verifierId === params.actionCreatedById) {
    throwM9SodViolation(
      "SOD-02",
      "Pembuat rencana tindakan korektif (created_by) tidak boleh memverifikasi efektivitasnya sendiri.",
      "verifier_id",
    );
  }

  if (params.actionApprovedById && params.verifierId === params.actionApprovedById) {
    throwM9SodViolation(
      "SOD-02",
      "Penyetuju rencana tindakan korektif (approved_by) tidak boleh memverifikasi efektivitasnya sendiri.",
      "verifier_id",
    );
  }

  // 4. Cross-unit indirect operational role conflict on the audited orgUnitId (or org-wide)
  const conflictingAssignment = params.verifierActiveAssignments.find(
    (assignment) =>
      OPERATIONAL_CONFLICT_ROLES.has(assignment.roleCode) &&
      (assignment.unitId === null || assignment.unitId === params.auditedOrgUnitId),
  );
  if (conflictingAssignment) {
    throwM9SodViolation(
      "SOD-02",
      `Konflik kepentingan tidak langsung: verifikator memegang peran operasional aktif (${conflictingAssignment.roleCode}) pada unit yang diaudit.`,
      "verifier_roles",
    );
  }

  // 5. Designated verifier check (if assignedVerifierId is set, only that verifier or independent session lead may verify)
  if (
    params.assignedVerifierId &&
    params.verifierId !== params.assignedVerifierId &&
    !params.isSessionLeadAuditor
  ) {
    throwM9SodViolation(
      "SOD-02",
      "Tindakan korektif ini telah ditugaskan ke verifikator independen tertentu.",
      "verifier_id",
    );
  }
}

/**
 * Ensures an auditor assigned to an audit session is ACTIVE, holds INTERNAL_AUDITOR,
 * and holds no conflicting active operational role on the audited unit.
 */
export function assertM9AuditorTeamIndependence(params: {
  readonly candidateStatus: "ACTIVE" | "INACTIVE" | "LOCKED";
  readonly candidateRoles: ReadonlyArray<CanonicalRoleCode>;
  readonly candidateActiveAssignments: ReadonlyArray<ActiveRoleAssignment>;
  readonly auditedOrgUnitId: string;
}): void {
  if (params.candidateStatus !== "ACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_AUDITOR_ASSIGNMENT",
      message: "Auditor yang ditugaskan harus berstatus ACTIVE.",
      details: [{ field: "auditorId", issue: "Auditor account is not ACTIVE" }],
    });
  }

  if (!params.candidateRoles.includes("INTERNAL_AUDITOR")) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_AUDITOR_ASSIGNMENT",
      message: "Anggota tim audit wajib memegang peran kanonik INTERNAL_AUDITOR.",
      details: [{ field: "auditorId", issue: "Missing INTERNAL_AUDITOR role" }],
    });
  }

  const operationalConflict = params.candidateActiveAssignments.find(
    (a) =>
      OPERATIONAL_CONFLICT_ROLES.has(a.roleCode) &&
      (a.unitId === null || a.unitId === params.auditedOrgUnitId),
  );
  if (operationalConflict) {
    throwM9SodViolation(
      "SOD-02",
      `Auditor tidak dapat ditugaskan pada unit ini karena memegang peran operasional aktif (${operationalConflict.roleCode}).`,
      "auditorId",
    );
  }
}

/**
 * Ensures an assigned Finding Owner or Corrective Action Owner is NOT an INTERNAL_AUDITOR (SOD-03 / SOD-02).
 */
export function assertM9OperationalOwnerNotAuditor(params: {
  readonly candidateStatus: "ACTIVE" | "INACTIVE" | "LOCKED";
  readonly candidateRoles: ReadonlyArray<CanonicalRoleCode>;
  readonly targetLabel: "pemilik temuan" | "pemilik tindakan korektif";
}): void {
  if (params.candidateStatus !== "ACTIVE") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_OWNER_ASSIGNMENT",
      message: `Kandidat ${params.targetLabel} harus berstatus ACTIVE.`,
    });
  }
  if (params.candidateRoles.includes("INTERNAL_AUDITOR")) {
    throwM9SodViolation(
      "SOD-03",
      `Pengguna dengan peran INTERNAL_AUDITOR tidak diperbolehkan ditugaskan sebagai ${params.targetLabel}.`,
      "ownerId",
    );
  }
}
