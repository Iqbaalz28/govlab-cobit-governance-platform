import type {
  PolicyStatus,
  PolicyVersionStatus,
  SensitivityLevel,
} from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import {
  assertAdminGovernanceSeparation,
  assertAuditorIndependence,
} from "@/server/domain/rbac/sod-policy";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";

export const ALLOWED_VERSION_TRANSITIONS: Record<
  PolicyVersionStatus,
  readonly PolicyVersionStatus[]
> = {
  DRAFT: ["IN_REVIEW", "RETIRED"],
  IN_REVIEW: ["APPROVED", "REJECTED", "REVISION_REQUIRED", "RETIRED"],
  REVISION_REQUIRED: ["DRAFT", "IN_REVIEW", "RETIRED"],
  APPROVED: ["PUBLISHED", "REJECTED", "RETIRED"],
  REJECTED: [],
  PUBLISHED: ["SUPERSEDED", "RETIRED"],
  SUPERSEDED: ["RETIRED"],
  RETIRED: [],
};

export type VersionMonitorBadge =
  | "ACTIVE_PUBLISHED"
  | "NOT_YET_EFFECTIVE"
  | "REVIEW_DUE"
  | "EXPIRED"
  | "SUPERSEDED"
  | "RETIRED"
  | "UNPUBLISHED";

const VERSION_NUMBER_RE = /^(\d+)\.(\d+)$/;

export function formatPolicyCode(
  yearUtc: number,
  sequenceNumber: number,
): string {
  if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
    throw new AppError({
      statusCode: 500,
      code: "INVALID_POLICY_SEQUENCE",
      message: "Nomor urut kebijakan tidak valid.",
    });
  }
  return `POL-${yearUtc}-${String(sequenceNumber).padStart(4, "0")}`;
}

export function formatDocumentCode(
  yearUtc: number,
  sequenceNumber: number,
): string {
  if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
    throw new AppError({
      statusCode: 500,
      code: "INVALID_DOCUMENT_SEQUENCE",
      message: "Nomor urut dokumen tidak valid.",
    });
  }
  return `DOC-${yearUtc}-${String(sequenceNumber).padStart(4, "0")}`;
}

export function parseVersionNumber(versionNumber: string): {
  major: number;
  minor: number;
} {
  const trimmed = versionNumber.trim();
  const match = VERSION_NUMBER_RE.exec(trimmed);
  if (!match) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_VERSION_NUMBER",
      message:
        "Nomor versi wajib mengikuti format major.minor (contoh: 1.0, 1.1, 2.0).",
      details: [{ field: "versionNumber", issue: "Format harus <angka>.<angka>" }],
    });
  }
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
  };
}

export function compareVersionNumbers(a: string, b: string): number {
  const pa = parseVersionNumber(a);
  const pb = parseVersionNumber(b);
  if (pa.major !== pb.major) {
    return pa.major - pb.major;
  }
  return pa.minor - pb.minor;
}

export function suggestNextMinorVersion(latestVersion: string): string {
  const { major, minor } = parseVersionNumber(latestVersion);
  return `${major}.${minor + 1}`;
}

export function suggestNextMajorVersion(latestVersion: string): string {
  const { major } = parseVersionNumber(latestVersion);
  return `${major + 1}.0`;
}

export function assertNewVersionStrictlyIncreases(
  newVersion: string,
  existingVersions: readonly string[],
): void {
  parseVersionNumber(newVersion);
  for (const existing of existingVersions) {
    if (existing === newVersion.trim()) {
      throw new AppError({
        statusCode: 409,
        code: "DUPLICATE_DOCUMENT_VERSION",
        message: `Versi dokumen ${newVersion} sudah terdaftar.`,
        details: [{ field: "versionNumber", issue: "Duplikat nomor versi" }],
      });
    }
    if (compareVersionNumbers(newVersion, existing) <= 0) {
      throw new AppError({
        statusCode: 422,
        code: "NON_MONOTONIC_VERSION_NUMBER",
        message: `Nomor versi baru (${newVersion}) harus lebih besar daripada versi yang sudah ada (${existing}).`,
        details: [
          {
            field: "versionNumber",
            issue: `Harus lebih besar daripada ${existing}`,
          },
        ],
      });
    }
  }
}

export function assertValidVersionTransition(
  fromStatus: PolicyVersionStatus,
  toStatus: PolicyVersionStatus,
): void {
  if (fromStatus === toStatus) {
    throw new AppError({
      statusCode: 422,
      code: "NOOP_VERSION_TRANSITION",
      message: `Versi dokumen sudah berada pada status ${fromStatus}.`,
    });
  }
  const allowed = ALLOWED_VERSION_TRANSITIONS[fromStatus] ?? [];
  if (!allowed.includes(toStatus)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_VERSION_STATE_TRANSITION",
      message: `Transisi status versi dokumen dari ${fromStatus} ke ${toStatus} tidak diizinkan.`,
      details: [
        {
          field: "status",
          issue: `Transisi diizinkan dari ${fromStatus}: ${allowed.join(", ") || "tidak ada (terminal)"}`,
        },
      ],
    });
  }
}

export function assertDraftEditableStatus(status: PolicyVersionStatus): void {
  if (status !== "DRAFT" && status !== "REVISION_REQUIRED") {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_VERSION_IMMUTABLE",
      message:
        "Metadata versi dokumen hanya dapat diubah ketika berstatus DRAFT atau REVISION_REQUIRED.",
      details: [{ field: "status", issue: `Status saat ini: ${status}` }],
    });
  }
}

export function assertValidLifecycleDates(params: {
  readonly effectiveAt?: Date | null;
  readonly reviewDueAt?: Date | null;
  readonly expiresAt?: Date | null;
}): void {
  const { effectiveAt, reviewDueAt, expiresAt } = params;
  if (effectiveAt && expiresAt && expiresAt.getTime() <= effectiveAt.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DOCUMENT_EXPIRY_DATE",
      message: "Tanggal kedaluwarsa dokumen harus lebih akhir daripada tanggal berlaku.",
      details: [{ field: "expiresAt", issue: "Harus setelah effectiveAt" }],
    });
  }
  if (
    effectiveAt &&
    reviewDueAt &&
    reviewDueAt.getTime() < effectiveAt.getTime()
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_REVIEW_DUE_DATE",
      message: "Tanggal jatuh tempo peninjauan tidak boleh mendahului tanggal berlaku.",
      details: [{ field: "reviewDueAt", issue: "Minimal sama dengan effectiveAt" }],
    });
  }
}

export function computeVersionMonitorStatus(params: {
  readonly status: PolicyVersionStatus;
  readonly effectiveAt?: Date | null;
  readonly reviewDueAt?: Date | null;
  readonly expiresAt?: Date | null;
  readonly now?: Date;
}): VersionMonitorBadge {
  const now = params.now ?? new Date();
  if (params.status === "RETIRED") return "RETIRED";
  if (params.status === "SUPERSEDED") return "SUPERSEDED";
  if (params.status !== "PUBLISHED") return "UNPUBLISHED";
  if (params.effectiveAt && params.effectiveAt.getTime() > now.getTime()) {
    return "NOT_YET_EFFECTIVE";
  }
  if (params.expiresAt && params.expiresAt.getTime() <= now.getTime()) {
    return "EXPIRED";
  }
  if (params.reviewDueAt && params.reviewDueAt.getTime() <= now.getTime()) {
    return "REVIEW_DUE";
  }
  return "ACTIVE_PUBLISHED";
}

export function assertPolicyReviewAuthority(params: {
  readonly actorRoles: readonly CanonicalRoleCode[];
  readonly comment: string;
}): void {
  assertAuditorIndependence({
    actorRoles: params.actorRoles,
    targetModule: "M6",
    targetResource: "document_version",
    action: "update",
  });
  assertAdminGovernanceSeparation({
    actorRoles: params.actorRoles,
    action: "policy.approve",
  });
  if (params.comment.trim().length < 5) {
    throw new AppError({
      statusCode: 422,
      code: "REVIEW_COMMENT_REQUIRED",
      message: "Catatan peninjauan minimal terdiri atas 5 karakter.",
      details: [{ field: "comment", issue: "Minimal 5 karakter" }],
    });
  }
}

export function assertPolicyApprovalAuthority(params: {
  readonly actorRoles: readonly CanonicalRoleCode[];
  readonly comment: string;
  readonly expectedChecksum: string;
  readonly actualChecksum: string;
}): void {
  assertAuditorIndependence({
    actorRoles: params.actorRoles,
    targetModule: "M6",
    targetResource: "document_version",
    action: "update",
  });
  assertAdminGovernanceSeparation({
    actorRoles: params.actorRoles,
    action: "policy.approve",
  });
  if (params.comment.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "APPROVAL_COMMENT_REQUIRED",
      message: "Keputusan persetujuan resmi kebijakan wajib disertai catatan minimal 10 karakter.",
      details: [{ field: "comment", issue: "Minimal 10 karakter" }],
    });
  }
  if (params.expectedChecksum !== params.actualChecksum) {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_CHECKSUM_MISMATCH",
      message:
        "Checksum berkas versi dokumen tidak cocok dengan snapshot bukti yang diajukan untuk persetujuan.",
    });
  }
}

export function assertPolicyPublicationAuthority(params: {
  readonly actorRoles: readonly CanonicalRoleCode[];
  readonly status: PolicyVersionStatus;
  readonly effectiveAt?: Date | null;
  readonly expiresAt?: Date | null;
  readonly expectedChecksum: string;
  readonly actualChecksum: string;
  readonly now?: Date;
}): void {
  const now = params.now ?? new Date();
  assertAuditorIndependence({
    actorRoles: params.actorRoles,
    targetModule: "M6",
    targetResource: "document_version",
    action: "update",
  });
  assertAdminGovernanceSeparation({
    actorRoles: params.actorRoles,
    action: "policy.approve",
  });
  assertValidVersionTransition(params.status, "PUBLISHED");
  assertValidLifecycleDates({
    effectiveAt: params.effectiveAt ?? now,
    expiresAt: params.expiresAt,
  });
  if (params.expiresAt && params.expiresAt.getTime() <= now.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "CANNOT_PUBLISH_EXPIRED_VERSION",
      message: "Versi dokumen yang sudah kedaluwarsa tidak dapat dipublikasikan.",
      details: [{ field: "expiresAt", issue: "Sudah melewati waktu sekarang" }],
    });
  }
  if (params.expectedChecksum !== params.actualChecksum) {
    throw new AppError({
      statusCode: 422,
      code: "DOCUMENT_CHECKSUM_MISMATCH",
      message:
        "Integritas SHA-256 berkas versi dokumen gagal diverifikasi sebelum publikasi.",
    });
  }
}

export function hasPrivilegedGovernanceOrAuditRead(
  actorRoles: readonly CanonicalRoleCode[],
): boolean {
  return actorRoles.some(
    (role) =>
      role === "GOVERNANCE_MANAGER" ||
      role === "LAB_HEAD" ||
      role === "INTERNAL_AUDITOR" ||
      role === "SUPER_ADMIN",
  );
}

export function isVersionVisibleToGeneralUser(params: {
  readonly policyStatus: PolicyStatus;
  readonly documentStatus: PolicyStatus;
  readonly versionStatus: PolicyVersionStatus;
  readonly sensitivityLevel: SensitivityLevel;
  readonly effectiveAt?: Date | null;
  readonly expiresAt?: Date | null;
  readonly actorRoles: readonly CanonicalRoleCode[];
  readonly now?: Date;
}): boolean {
  if (hasPrivilegedGovernanceOrAuditRead(params.actorRoles)) {
    return true;
  }

  const now = params.now ?? new Date();
  if (
    params.policyStatus !== "ACTIVE" ||
    params.documentStatus !== "ACTIVE" ||
    params.versionStatus !== "PUBLISHED"
  ) {
    return false;
  }
  if (params.effectiveAt && params.effectiveAt.getTime() > now.getTime()) {
    return false;
  }
  if (params.expiresAt && params.expiresAt.getTime() <= now.getTime()) {
    return false;
  }
  if (params.sensitivityLevel === "CONFIDENTIAL") {
    return false;
  }
  if (
    params.sensitivityLevel === "RESTRICTED" &&
    !params.actorRoles.includes("TECHNICIAN")
  ) {
    return false;
  }
  return true;
}

export function assertDocumentVersionAccess(params: {
  readonly policyStatus: PolicyStatus;
  readonly documentStatus: PolicyStatus;
  readonly versionStatus: PolicyVersionStatus;
  readonly sensitivityLevel: SensitivityLevel;
  readonly effectiveAt?: Date | null;
  readonly expiresAt?: Date | null;
  readonly actorRoles: readonly CanonicalRoleCode[];
  readonly now?: Date;
}): void {
  if (!isVersionVisibleToGeneralUser(params)) {
    throw new AppError({
      statusCode: 403,
      code: "DOCUMENT_ACCESS_DENIED",
      message:
        "Anda hanya dapat mengakses versi dokumen kebijakan/SOP yang berstatus PUBLISHED, aktif berlaku, dan sesuai klasifikasi sensitivitas peran Anda.",
    });
  }
}
