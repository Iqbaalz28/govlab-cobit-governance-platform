import type {
  ChangeApprovalDecision,
  ChangeStatus,
  ChangeType,
  PriorityLevel,
} from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";

export function formatChangeNumber(
  yearUtc: number,
  sequenceNumber: number,
): string {
  if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
    throw new AppError({
      statusCode: 500,
      code: "INVALID_CHANGE_SEQUENCE",
      message: "Nomor urut permintaan perubahan tidak valid.",
    });
  }
  return `CHG-${yearUtc}-${String(sequenceNumber).padStart(4, "0")}`;
}

export function assertValidScheduleWindow(
  scheduledStart: Date | null | undefined,
  scheduledEnd: Date | null | undefined,
): void {
  if (!scheduledStart && !scheduledEnd) {
    return;
  }
  if (!scheduledStart || !scheduledEnd) {
    throw new AppError({
      statusCode: 422,
      code: "INCOMPLETE_SCHEDULE_WINDOW",
      message:
        "Waktu mulai dan waktu selesai jadwal perubahan wajib diisi berpasangan.",
      details: [{ field: "scheduledStart", issue: "Jadwal mulai/selesai harus berpasangan" }],
    });
  }
  if (scheduledEnd.getTime() <= scheduledStart.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SCHEDULE_WINDOW",
      message: "Waktu selesai jadwal perubahan harus lebih akhir daripada waktu mulai.",
      details: [{ field: "scheduledEnd", issue: "Harus setelah scheduledStart" }],
    });
  }
}

export function assertValidChangeClassification(
  changeType: ChangeType,
  riskLevel: PriorityLevel,
): void {
  if (
    changeType === "STANDARD" &&
    (riskLevel === "HIGH" || riskLevel === "CRITICAL")
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_STANDARD_CHANGE_RISK",
      message:
        "Perubahan berisiko HIGH atau CRITICAL tidak dapat diklasifikasikan sebagai STANDARD change; gunakan NORMAL atau EMERGENCY.",
      details: [{ field: "changeType", issue: "STANDARD hanya untuk risiko LOW atau MEDIUM" }],
    });
  }
}

/**
 * BR-RULE-15 & M5.2 Classification Completeness Gate before submission.
 */
export function assertChangeSubmissionReadiness(params: {
  readonly changeType: ChangeType;
  readonly riskLevel: PriorityLevel;
  readonly reason: string;
  readonly scopeDescription: string;
  readonly impactAnalysis: string;
  readonly implementationPlan: string | null | undefined;
  readonly testPlan: string | null | undefined;
  readonly rollbackPlan: string | null | undefined;
  readonly relatedRiskId: string | null | undefined;
  readonly impactedCount: number;
}): void {
  assertValidChangeClassification(params.changeType, params.riskLevel);

  if (params.impactedCount <= 0) {
    throw new AppError({
      statusCode: 422,
      code: "IMPACTED_RESOURCE_REQUIRED",
      message:
        "Permintaan perubahan wajib menautkan minimal 1 aset atau layanan terdampak sebelum diajukan.",
      details: [{ field: "impactedAssets", issue: "Minimal 1 aset atau layanan terdampak" }],
    });
  }

  if (params.reason.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "CHANGE_REASON_REQUIRED",
      message: "Justifikasi alasan perubahan wajib diisi minimal 10 karakter.",
      details: [{ field: "reason", issue: "Minimal 10 karakter" }],
    });
  }

  if (params.impactAnalysis.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "IMPACT_ANALYSIS_REQUIRED",
      message: "Analisis dampak perubahan wajib diisi minimal 10 karakter.",
      details: [{ field: "impactAnalysis", issue: "Minimal 10 karakter" }],
    });
  }

  if (!params.implementationPlan || params.implementationPlan.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "IMPLEMENTATION_PLAN_REQUIRED",
      message: "Rencana implementasi perubahan wajib diisi minimal 10 karakter.",
      details: [{ field: "implementationPlan", issue: "Minimal 10 karakter" }],
    });
  }

  const requiresPlans =
    params.riskLevel === "MEDIUM" ||
    params.riskLevel === "HIGH" ||
    params.riskLevel === "CRITICAL" ||
    params.changeType === "NORMAL" ||
    params.changeType === "EMERGENCY";

  if (requiresPlans) {
    if (!params.testPlan || params.testPlan.trim().length < 10) {
      throw new AppError({
        statusCode: 422,
        code: "TEST_PLAN_REQUIRED",
        message:
          "BR-RULE-15: Perubahan dengan klasifikasi ini atau risiko MEDIUM/HIGH/CRITICAL wajib memiliki test plan minimal 10 karakter.",
        details: [{ field: "testPlan", issue: "Test plan wajib minimal 10 karakter" }],
      });
    }
    if (!params.rollbackPlan || params.rollbackPlan.trim().length < 10) {
      throw new AppError({
        statusCode: 422,
        code: "ROLLBACK_PLAN_REQUIRED",
        message:
          "BR-RULE-15: Perubahan dengan klasifikasi ini atau risiko MEDIUM/HIGH/CRITICAL wajib memiliki rollback plan minimal 10 karakter.",
        details: [{ field: "rollbackPlan", issue: "Rollback plan wajib minimal 10 karakter" }],
      });
    }
  }

  if (
    params.changeType === "NORMAL" &&
    (params.riskLevel === "HIGH" || params.riskLevel === "CRITICAL") &&
    !params.relatedRiskId
  ) {
    throw new AppError({
      statusCode: 422,
      code: "RELATED_RISK_REQUIRED",
      message:
        "Perubahan NORMAL berisiko HIGH atau CRITICAL wajib ditautkan ke catatan risiko terkait pada register M4.",
      details: [{ field: "relatedRiskId", issue: "Wajib merujuk risiko M4" }],
    });
  }

  if (params.changeType === "EMERGENCY" && params.reason.trim().length < 20) {
    throw new AppError({
      statusCode: 422,
      code: "EMERGENCY_JUSTIFICATION_REQUIRED",
      message:
        "Perubahan EMERGENCY wajib menyertakan justifikasi urgensi darurat minimal 20 karakter.",
      details: [{ field: "reason", issue: "Minimal 20 karakter untuk EMERGENCY" }],
    });
  }
}

export const ALLOWED_CHANGE_TRANSITIONS: Readonly<
  Record<ChangeStatus, ReadonlyArray<ChangeStatus>>
> = {
  DRAFT: ["SUBMITTED"],
  REVISION_REQUIRED: ["SUBMITTED"],
  SUBMITTED: ["UNDER_REVIEW", "APPROVED", "REJECTED", "REVISION_REQUIRED"],
  UNDER_REVIEW: ["APPROVED", "REJECTED", "REVISION_REQUIRED"],
  APPROVED: ["SCHEDULED", "IMPLEMENTING"],
  SCHEDULED: ["IMPLEMENTING", "SCHEDULED"],
  IMPLEMENTING: ["IMPLEMENTED", "FAILED", "ROLLED_BACK"],
  IMPLEMENTED: ["CLOSED"],
  FAILED: ["ROLLED_BACK", "CLOSED"],
  ROLLED_BACK: ["CLOSED"],
  REJECTED: [],
  CLOSED: [],
};

export function assertValidChangeTransition(
  from: ChangeStatus,
  to: ChangeStatus,
): void {
  if (from === to && to !== "SCHEDULED") {
    return;
  }
  const allowed = ALLOWED_CHANGE_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_CHANGE_STATUS_TRANSITION",
      message: `Transisi status perubahan dari ${from} ke ${to} tidak diizinkan.`,
      details: [
        {
          field: "status",
          issue:
            allowed.length > 0
              ? `Diizinkan dari ${from}: ${allowed.join(", ")}`
              : `Status ${from} bersifat terminal`,
        },
      ],
    });
  }
}

/**
 * BR-RULE-17: Execution/Scheduling requires latest approval record on current revision to be APPROVED.
 */
export function assertImplementationReadiness(params: {
  readonly status: ChangeStatus;
  readonly currentVersion: number;
  readonly scheduledStart: Date | null | undefined;
  readonly scheduledEnd: Date | null | undefined;
  readonly latestApproval:
    | {
        readonly decision: ChangeApprovalDecision;
        readonly changeVersion: number;
      }
    | null
    | undefined;
  readonly requireScheduleWindow: boolean;
}): void {
  if (
    params.status !== "APPROVED" &&
    params.status !== "SCHEDULED"
  ) {
    throw new AppError({
      statusCode: 422,
      code: "APPROVAL_GATE_NOT_MET",
      message: `BR-RULE-17: Perubahan berstatus ${params.status} belum memenuhi gerbang persetujuan untuk penjadwalan atau implementasi.`,
    });
  }

  if (!params.latestApproval || params.latestApproval.decision !== "APPROVED") {
    throw new AppError({
      statusCode: 422,
      code: "APPROVAL_RECORD_MISSING",
      message:
        "BR-RULE-17: Catatan keputusan APPROVED terbaru pada change_approvals tidak ditemukan.",
    });
  }

  if (params.latestApproval.changeVersion > params.currentVersion) {
    throw new AppError({
      statusCode: 422,
      code: "APPROVAL_VERSION_MISMATCH",
      message: "Versi persetujuan perubahan tidak konsisten dengan versi dokumen saat ini.",
    });
  }

  if (params.requireScheduleWindow) {
    if (!params.scheduledStart || !params.scheduledEnd) {
      throw new AppError({
        statusCode: 422,
        code: "SCHEDULE_REQUIRED_BEFORE_EXECUTION",
        message:
          "Perubahan wajib memiliki jendela waktu terjadwal sebelum masuk tahap IMPLEMENTING.",
      });
    }
    assertValidScheduleWindow(params.scheduledStart, params.scheduledEnd);
  }
}

export function assertImplementationResultValid(params: {
  readonly outcome: "IMPLEMENTED" | "FAILED" | "ROLLED_BACK";
  readonly testResultNotes: string;
  readonly rollbackNotes?: string | null;
}): void {
  if (params.testResultNotes.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "TEST_RESULT_NOTES_REQUIRED",
      message:
        "Catatan hasil pengujian dan pelaksanaan perubahan wajib diisi minimal 10 karakter.",
      details: [{ field: "testResultNotes", issue: "Minimal 10 karakter" }],
    });
  }

  if (
    params.outcome === "ROLLED_BACK" &&
    (!params.rollbackNotes || params.rollbackNotes.trim().length < 10)
  ) {
    throw new AppError({
      statusCode: 422,
      code: "ROLLBACK_NOTES_REQUIRED",
      message:
        "Status ROLLED_BACK wajib mendokumentasikan langkah rollback yang dijalankan minimal 10 karakter.",
      details: [{ field: "rollbackNotes", issue: "Minimal 10 karakter untuk rollback" }],
    });
  }
}

export function assertClosureReadiness(params: {
  readonly status: ChangeStatus;
  readonly latestImplementation:
    | {
        readonly verifiedById: string | null;
        readonly pirReviewerId: string | null;
        readonly pirNotes: string | null;
      }
    | null
    | undefined;
}): void {
  if (
    params.status !== "IMPLEMENTED" &&
    params.status !== "ROLLED_BACK" &&
    params.status !== "FAILED"
  ) {
    throw new AppError({
      statusCode: 422,
      code: "CHANGE_NOT_READY_FOR_CLOSURE",
      message: `Perubahan berstatus ${params.status} belum dapat ditutup.`,
    });
  }

  if (!params.latestImplementation?.verifiedById) {
    throw new AppError({
      statusCode: 422,
      code: "VERIFICATION_REQUIRED_BEFORE_CLOSURE",
      message:
        "Hasil implementasi perubahan wajib diverifikasi terlebih dahulu sebelum perubahan ditutup (CLOSED).",
    });
  }

  if (
    !params.latestImplementation.pirReviewerId ||
    !params.latestImplementation.pirNotes ||
    params.latestImplementation.pirNotes.trim().length < 10
  ) {
    throw new AppError({
      statusCode: 422,
      code: "PIR_REQUIRED_BEFORE_CLOSURE",
      message:
        "Post-Implementation Review (PIR) wajib dicatat minimal 10 karakter sebelum perubahan ditutup (CLOSED).",
    });
  }
}
