import type {
  AuditEvidenceSourceClass,
  AuditSessionStatus,
  CorrectiveActionStatus,
  FindingClassification,
  FindingStatus,
  VerificationEffectiveness,
} from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";

/**
 * M9 — Audit & Continuous Improvement Domain Rules & State Machines
 *
 * Implements 4 separate state machines and business rules BR-M9-AUD, BR-M9-FND,
 * BR-M9-CA, BR-M9-VER, and BR-M9-EVD (M9_WORKFLOW_AND_BUSINESS_RULES.md).
 */

// ---------------------------------------------------------------------------
// 1. Strict ISO-8601 Date Validation (consistent with AUD-S8-05)
// ---------------------------------------------------------------------------

const ISO_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

export function parseM9StrictIsoDate(raw: string, fieldName: string): Date {
  const trimmed = raw.trim();
  const dateOnlyMatch = ISO_DATE_ONLY_REGEX.exec(trimmed);
  const dateTimeMatch = dateOnlyMatch ? null : ISO_DATETIME_REGEX.exec(trimmed);
  const match = dateOnlyMatch ?? dateTimeMatch;

  if (!match) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE_PARAMETER",
      message: `Parameter tanggal '${fieldName}' harus berformat ISO 8601 yang valid (YYYY-MM-DD atau ISO datetime).`,
      details: [{ field: fieldName, issue: "Invalid ISO 8601 date format" }],
    });
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = dateOnlyMatch
    ? new Date(Date.UTC(year, month - 1, day))
    : new Date(trimmed);

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() + 1 !== month ||
    parsed.getUTCDate() !== day
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE_PARAMETER",
      message: `Parameter tanggal '${fieldName}' bukan tanggal kalender yang valid.`,
      details: [{ field: fieldName, issue: "Non-existent calendar date" }],
    });
  }

  return parsed;
}

export function parseM9OptionalStrictIsoDate(
  raw: string | null | undefined,
  fieldName: string,
): Date | undefined {
  if (raw === undefined || raw === null) return undefined;
  return parseM9StrictIsoDate(raw, fieldName);
}

export function assertValidDateOrder(
  start: Date,
  end: Date,
  startField: string,
  endField: string,
): void {
  if (end.getTime() < start.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_DATE_RANGE",
      message: `Tanggal '${endField}' tidak boleh lebih awal dari '${startField}'.`,
      details: [{ field: endField, issue: `Must be >= ${startField}` }],
    });
  }
}

// ---------------------------------------------------------------------------
// 2. Audit Session State Machine (BR-M9-AUD-01..04)
// ---------------------------------------------------------------------------

export const AUDIT_SESSION_TRANSITIONS: Readonly<
  Record<AuditSessionStatus, ReadonlyArray<AuditSessionStatus>>
> = {
  DRAFT: ["PLANNED", "CANCELLED"],
  PLANNED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["ON_HOLD", "REVIEW"],
  ON_HOLD: ["IN_PROGRESS"],
  REVIEW: ["IN_PROGRESS", "COMPLETED"],
  COMPLETED: ["REOPENED"],
  REOPENED: ["IN_PROGRESS"],
  CANCELLED: [],
};

export const FINDING_ACCEPTING_SESSION_STATUSES: ReadonlySet<AuditSessionStatus> = new Set([
  "IN_PROGRESS",
  "REVIEW",
  "REOPENED",
]);

export const EDITABLE_SESSION_STATUSES: ReadonlySet<AuditSessionStatus> = new Set([
  "DRAFT",
  "PLANNED",
  "REOPENED",
]);

export function assertSessionEditable(status: AuditSessionStatus): void {
  if (!EDITABLE_SESSION_STATUSES.has(status)) {
    throw new AppError({
      statusCode: 422,
      code: "SESSION_LOCKED",
      message: `Sesi audit berstatus ${status} tidak dapat diubah metadatanya.`,
      details: [{ field: "status", issue: `Metadata locked in status ${status}` }],
    });
  }
}

export function assertSessionAcceptsFindings(status: AuditSessionStatus): void {
  if (!FINDING_ACCEPTING_SESSION_STATUSES.has(status)) {
    throw new AppError({
      statusCode: 422,
      code: "SESSION_NOT_ACCEPTING_FINDINGS",
      message: `Temuan baru hanya dapat dicatat pada sesi audit berstatus IN_PROGRESS, REVIEW, atau REOPENED (saat ini: ${status}).`,
      details: [{ field: "auditSessionId", issue: `Session status ${status} does not accept findings` }],
    });
  }
}

export function assertValidSessionTransition(params: {
  readonly fromStatus: AuditSessionStatus;
  readonly toStatus: AuditSessionStatus;
  readonly activeAuditorCount: number;
  readonly blockingFindingCount: number;
  readonly reason?: string | null;
  readonly closureSummary?: string | null;
}): void {
  const allowed = AUDIT_SESSION_TRANSITIONS[params.fromStatus];
  if (!allowed.includes(params.toStatus)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TRANSITION",
      message: `Transisi sesi audit dari ${params.fromStatus} ke ${params.toStatus} tidak diizinkan.`,
      details: [{ field: "targetStatus", issue: `Illegal transition ${params.fromStatus} -> ${params.toStatus}` }],
    });
  }

  if (
    (params.toStatus === "PLANNED" || params.toStatus === "IN_PROGRESS") &&
    params.activeAuditorCount < 1
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_AUDITOR_ASSIGNMENT",
      message: "Sesi audit wajib memiliki minimal 1 auditor independen aktif sebelum direncanakan atau dimulai.",
      details: [{ field: "auditors", issue: "At least 1 active auditor required" }],
    });
  }

  if (
    params.toStatus === "CANCELLED" ||
    params.toStatus === "ON_HOLD" ||
    (params.fromStatus === "REVIEW" && params.toStatus === "IN_PROGRESS")
  ) {
    if (!params.reason || params.reason.trim().length < 10) {
      throw new AppError({
        statusCode: 422,
        code: "TRANSITION_REASON_REQUIRED",
        message: `Alasan tertulis minimal 10 karakter wajib diisi untuk transisi ke ${params.toStatus}.`,
        details: [{ field: "reason", issue: "Minimum 10 characters required" }],
      });
    }
  }

  if (params.toStatus === "REOPENED") {
    if (!params.reason || params.reason.trim().length < 15) {
      throw new AppError({
        statusCode: 422,
        code: "REOPEN_REASON_REQUIRED",
        message: "Pembukaan kembali sesi audit wajib menyertakan alasan tertulis minimal 15 karakter.",
        details: [{ field: "reason", issue: "Minimum 15 characters required for reopening" }],
      });
    }
  }

  if (params.toStatus === "COMPLETED") {
    if (!params.closureSummary || params.closureSummary.trim().length < 20) {
      throw new AppError({
        statusCode: 422,
        code: "SESSION_CLOSURE_BLOCKED",
        message: "Penutupan sesi audit wajib menyertakan ringkasan penutupan minimal 20 karakter.",
        details: [{ field: "closureSummary", issue: "Minimum 20 characters required" }],
      });
    }
    if (params.blockingFindingCount > 0) {
      throw new AppError({
        statusCode: 422,
        code: "SESSION_CLOSURE_BLOCKED",
        message: `Sesi audit tidak dapat ditutup karena masih terdapat ${params.blockingFindingCount} temuan berstatus DRAFT atau PENDING_VERIFICATION.`,
        details: [{ field: "findings", issue: "Unresolved DRAFT or PENDING_VERIFICATION findings remain" }],
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Audit Finding State Machine & Rules (BR-M9-FND-01..04, BR-RULE-25, DEC-M9-05)
// ---------------------------------------------------------------------------

export const AUDIT_FINDING_TRANSITIONS: Readonly<
  Record<FindingStatus, ReadonlyArray<FindingStatus>>
> = {
  DRAFT: ["OPEN"],
  OPEN: ["ASSIGNED", "CLOSED"],
  ASSIGNED: ["IN_PROGRESS"],
  IN_PROGRESS: ["PENDING_VERIFICATION"],
  PENDING_VERIFICATION: ["CLOSED", "IN_PROGRESS", "REOPENED"],
  CLOSED: ["REOPENED"],
  REOPENED: ["IN_PROGRESS", "PENDING_VERIFICATION"],
};

export const CLASSIFICATIONS_REQUIRING_VERIFIED_CA: ReadonlySet<FindingClassification> =
  new Set(["NON_CONFORMITY", "OBSERVATION"]);

export function assertFindingCoreEditable(status: FindingStatus): void {
  if (status !== "DRAFT") {
    throw new AppError({
      statusCode: 422,
      code: "FINDING_LOCKED",
      message: `Konten inti temuan berstatus ${status} telah dikunci dan tidak dapat diubah langsung.`,
      details: [{ field: "status", issue: `Finding core content locked when status is ${status}` }],
    });
  }
}

export function assertFindingCanAcceptActions(status: FindingStatus): void {
  if (!["ASSIGNED", "IN_PROGRESS", "REOPENED"].includes(status)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_FINDING_STATUS",
      message: `Tindakan korektif hanya dapat dibuat pada temuan berstatus ASSIGNED, IN_PROGRESS, atau REOPENED (saat ini: ${status}).`,
      details: [{ field: "findingId", issue: `Status ${status} cannot accept corrective actions` }],
    });
  }
}

export function assertFindingClosurePreconditions(params: {
  readonly status: FindingStatus;
  readonly classification: FindingClassification;
  readonly activeCorrectiveActionStatuses: ReadonlyArray<CorrectiveActionStatus>;
  readonly reason: string;
}): void {
  if (!params.reason || params.reason.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "CLOSURE_REASON_REQUIRED",
      message: "Penutupan temuan wajib menyertakan catatan penutupan minimal 10 karakter.",
      details: [{ field: "reason", issue: "Minimum 10 characters required" }],
    });
  }

  if (params.status === "DRAFT" || params.status === "CLOSED") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TRANSITION",
      message: `Temuan berstatus ${params.status} tidak dapat ditutup.`,
      details: [{ field: "status", issue: `Cannot close finding in status ${params.status}` }],
    });
  }

  const requiresVerifiedCa = CLASSIFICATIONS_REQUIRING_VERIFIED_CA.has(params.classification);
  if (requiresVerifiedCa) {
    if (params.status !== "PENDING_VERIFICATION") {
      throw new AppError({
        statusCode: 422,
        code: "FINDING_CLOSURE_PRECONDITIONS_UNMET",
        message: `BR-RULE-25: Temuan ${params.classification} hanya dapat ditutup dari status PENDING_VERIFICATION (saat ini: ${params.status}).`,
        details: [{ field: "status", issue: "Must be PENDING_VERIFICATION before closing" }],
      });
    }
    const nonCancelled = params.activeCorrectiveActionStatuses.filter(
      (s) => s !== "CANCELLED",
    );
    if (nonCancelled.length === 0) {
      throw new AppError({
        statusCode: 422,
        code: "FINDING_CLOSURE_PRECONDITIONS_UNMET",
        message: `BR-RULE-25: Temuan ${params.classification} wajib memiliki minimal 1 tindakan korektif terverifikasi EFFECTIVE sebelum ditutup.`,
        details: [{ field: "correctiveActions", issue: "At least 1 verified corrective action required" }],
      });
    }
    const unverifiedCount = nonCancelled.filter((s) => s !== "VERIFIED_EFFECTIVE").length;
    if (unverifiedCount > 0) {
      throw new AppError({
        statusCode: 422,
        code: "FINDING_CLOSURE_PRECONDITIONS_UNMET",
        message: `BR-RULE-25: Masih terdapat ${unverifiedCount} tindakan korektif yang belum berstatus VERIFIED_EFFECTIVE.`,
        details: [{ field: "correctiveActions", issue: "All active corrective actions must be VERIFIED_EFFECTIVE" }],
      });
    }
  } else {
    // POSITIVE_PRACTICE or OPPORTUNITY_FOR_IMPROVEMENT: may close from OPEN or PENDING_VERIFICATION
    if (params.status !== "OPEN" && params.status !== "PENDING_VERIFICATION") {
      throw new AppError({
        statusCode: 422,
        code: "FINDING_CLOSURE_PRECONDITIONS_UNMET",
        message: `Temuan ${params.classification} hanya dapat ditutup dari status OPEN atau PENDING_VERIFICATION (saat ini: ${params.status}).`,
      });
    }
  }
}

export function assertFindingReopenPreconditions(params: {
  readonly status: FindingStatus;
  readonly reason: string;
}): void {
  if (params.status !== "CLOSED") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TRANSITION",
      message: `Hanya temuan berstatus CLOSED yang dapat dibuka kembali (saat ini: ${params.status}).`,
    });
  }
  if (!params.reason || params.reason.trim().length < 15) {
    throw new AppError({
      statusCode: 422,
      code: "REOPEN_REASON_REQUIRED",
      message: "Pembukaan kembali temuan audit wajib menyertakan alasan tertulis minimal 15 karakter.",
      details: [{ field: "reason", issue: "Minimum 15 characters required" }],
    });
  }
}

// ---------------------------------------------------------------------------
// 4. Corrective Action State Machine & Verification Decisions (BR-M9-CA, BR-M9-VER)
// ---------------------------------------------------------------------------

export const CORRECTIVE_ACTION_TRANSITIONS: Readonly<
  Record<CorrectiveActionStatus, ReadonlyArray<CorrectiveActionStatus>>
> = {
  PROPOSED: ["APPROVED", "CANCELLED"],
  APPROVED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["SUBMITTED_FOR_VERIFICATION"],
  SUBMITTED_FOR_VERIFICATION: ["VERIFIED_EFFECTIVE", "REVISION_REQUIRED", "REOPENED"],
  REVISION_REQUIRED: ["IN_PROGRESS"],
  REOPENED: ["IN_PROGRESS"],
  VERIFIED_EFFECTIVE: [],
  CANCELLED: [],
};

export function assertValidActionTransition(
  fromStatus: CorrectiveActionStatus,
  toStatus: CorrectiveActionStatus,
): void {
  if (!CORRECTIVE_ACTION_TRANSITIONS[fromStatus].includes(toStatus)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TRANSITION",
      message: `Transisi tindakan korektif dari ${fromStatus} ke ${toStatus} tidak diizinkan.`,
      details: [{ field: "status", issue: `Illegal transition ${fromStatus} -> ${toStatus}` }],
    });
  }
}

export function assertActionSubmissionGate(params: {
  readonly status: CorrectiveActionStatus;
  readonly completionNotes: string;
  readonly hasCompletionEvidence: boolean;
}): void {
  if (params.status !== "IN_PROGRESS") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TRANSITION",
      message: `Pengajuan verifikasi hanya diizinkan dari status IN_PROGRESS (saat ini: ${params.status}).`,
    });
  }
  if (!params.completionNotes || params.completionNotes.trim().length < 15) {
    throw new AppError({
      statusCode: 422,
      code: "COMPLETION_NOTES_REQUIRED",
      message: "Catatan penyelesaian wajib diisi minimal 15 karakter sebelum mengajukan verifikasi.",
      details: [{ field: "completionNotes", issue: "Minimum 15 characters required" }],
    });
  }
  if (!params.hasCompletionEvidence) {
    throw new AppError({
      statusCode: 422,
      code: "COMPLETION_EVIDENCE_REQUIRED",
      message: "BR-RULE-25: Pengajuan verifikasi wajib melampirkan minimal 1 bukti penyelesaian yang sah.",
      details: [{ field: "completionEvidenceId", issue: "At least 1 valid evidence record or link is required" }],
    });
  }
}

export interface VerificationOutcomeResolution {
  readonly nextActionStatus: CorrectiveActionStatus;
  readonly nextFindingStatus: FindingStatus | null;
  readonly incrementFindingReopenCount: boolean;
  readonly setActionClosedAt: boolean;
}

export function resolveVerificationOutcome(params: {
  readonly actionStatus: CorrectiveActionStatus;
  readonly findingStatus: FindingStatus;
  readonly effectivenessResult: VerificationEffectiveness;
  readonly verificationNotes: string;
  readonly rejectionReason?: string | null;
  readonly followUpRecommendation?: string | null;
  readonly allOtherActiveActionsEffective: boolean;
  readonly closeFindingIfAllEffective: boolean;
}): VerificationOutcomeResolution {
  if (params.actionStatus !== "SUBMITTED_FOR_VERIFICATION") {
    throw new AppError({
      statusCode: 422,
      code: "ACTION_NOT_SUBMITTED_FOR_VERIFICATION",
      message: `Verifikasi hanya dapat dijalankan pada tindakan korektif berstatus SUBMITTED_FOR_VERIFICATION (saat ini: ${params.actionStatus}).`,
    });
  }

  if (!params.verificationNotes || params.verificationNotes.trim().length < 15) {
    throw new AppError({
      statusCode: 422,
      code: "VERIFICATION_DETAILS_REQUIRED",
      message: "Catatan analisis verifikasi wajib diisi minimal 15 karakter.",
      details: [{ field: "verificationNotes", issue: "Minimum 15 characters required" }],
    });
  }

  if (params.effectivenessResult === "EFFECTIVE") {
    // DEC-M9-05: Finding closure is strictly opt-in & explicit!
    const shouldCloseFinding =
      params.closeFindingIfAllEffective &&
      params.allOtherActiveActionsEffective &&
      params.findingStatus === "PENDING_VERIFICATION";

    return {
      nextActionStatus: "VERIFIED_EFFECTIVE",
      nextFindingStatus: shouldCloseFinding ? "CLOSED" : null,
      incrementFindingReopenCount: false,
      setActionClosedAt: true,
    };
  }

  if (!params.followUpRecommendation || params.followUpRecommendation.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "VERIFICATION_DETAILS_REQUIRED",
      message: `Rekomendasi tindak lanjut minimal 10 karakter wajib diisi untuk hasil ${params.effectivenessResult}.`,
      details: [{ field: "followUpRecommendation", issue: "Minimum 10 characters required" }],
    });
  }

  if (params.effectivenessResult === "PARTIALLY_EFFECTIVE") {
    return {
      nextActionStatus: "REVISION_REQUIRED",
      nextFindingStatus:
        params.findingStatus === "PENDING_VERIFICATION" ? "IN_PROGRESS" : null,
      incrementFindingReopenCount: false,
      setActionClosedAt: false,
    };
  }

  // INEFFECTIVE
  if (!params.rejectionReason || params.rejectionReason.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "VERIFICATION_DETAILS_REQUIRED",
      message: "Alasan penolakan minimal 10 karakter wajib diisi untuk hasil INEFFECTIVE.",
      details: [{ field: "rejectionReason", issue: "Minimum 10 characters required" }],
    });
  }

  return {
    nextActionStatus: "REOPENED",
    nextFindingStatus: "REOPENED",
    incrementFindingReopenCount: true,
    setActionClosedAt: false,
  };
}

// ---------------------------------------------------------------------------
// 5. 5-Class Evidence Integrity Rules (BR-M9-EVD-01)
// ---------------------------------------------------------------------------

export function assertEvidenceLinkClassRules(params: {
  readonly sourceClass: AuditEvidenceSourceClass;
  readonly evidenceRecordId?: string | null;
  readonly fileSha256Snapshot?: string | null;
  readonly sourceEntityId?: string | null;
  readonly externalUrlOrCitation?: string | null;
}): void {
  if (params.sourceClass === "FILE_EVIDENCE") {
    if (!params.evidenceRecordId || !params.fileSha256Snapshot) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_EVIDENCE_SOURCE",
        message: "Bukti kelas FILE_EVIDENCE wajib memiliki evidenceRecordId dan checksum SHA-256 berkas aktual.",
        details: [{ field: "evidenceRecordId", issue: "FILE_EVIDENCE requires valid evidenceRecordId and SHA-256" }],
      });
    }
    return;
  }

  if (params.evidenceRecordId || params.fileSha256Snapshot) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_EVIDENCE_SOURCE",
      message: `Bukti kelas ${params.sourceClass} tidak diperbolehkan menyertakan evidenceRecordId atau checksum SHA-256 berkas palsu.`,
      details: [{ field: "fileSha256Snapshot", issue: "Non-file evidence must not claim a file SHA-256 checksum" }],
    });
  }

  if (params.sourceClass === "EXTERNAL_REFERENCE") {
    if (!params.externalUrlOrCitation || params.externalUrlOrCitation.trim().length < 5) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_EVIDENCE_SOURCE",
        message: "Bukti kelas EXTERNAL_REFERENCE wajib menyertakan URL atau sitasi eksternal minimal 5 karakter.",
        details: [{ field: "externalUrlOrCitation", issue: "Required for EXTERNAL_REFERENCE" }],
      });
    }
    return;
  }

  // OPERATIONAL_RECORD, ASSESSMENT_EVIDENCE, KPI_METRIC_SNAPSHOT
  if (!params.sourceEntityId) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_EVIDENCE_SOURCE",
      message: `Bukti kelas ${params.sourceClass} wajib menyertakan sourceEntityId yang valid.`,
      details: [{ field: "sourceEntityId", issue: `Required for ${params.sourceClass}` }],
    });
  }
}
