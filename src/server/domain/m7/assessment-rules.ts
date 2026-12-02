import type {
  AssessmentStatus,
  ControlReadinessStatus,
  CriteriaSourceType,
  EvidenceSufficiencyStatus,
  EvidenceVerificationOutcome,
  VerificationStatus,
} from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";

export const ALLOWED_ASSESSMENT_TRANSITIONS: Record<
  AssessmentStatus,
  readonly AssessmentStatus[]
> = {
  PLANNED: ["IN_PROGRESS"],
  IN_PROGRESS: ["SUBMITTED"],
  SUBMITTED: ["REVIEWED", "REVISION_REQUIRED"],
  REVISION_REQUIRED: ["IN_PROGRESS", "SUBMITTED"],
  REVIEWED: ["FINALIZED", "REVISION_REQUIRED"],
  FINALIZED: [],
};

export const ALLOWED_GAP_CATEGORIES = [
  "MISSING_EVIDENCE",
  "INSUFFICIENT_EVIDENCE",
  "CONTROL_NOT_DOCUMENTED",
  "CONTROL_PARTIALLY_DOCUMENTED",
  "PROCESS_NOT_EVIDENCED",
  "APPROVAL_MISSING",
  "CRITERIA_MISALIGNMENT",
  "INCOMPLETE_TRACEABILITY",
] as const;

export type GapCategory = (typeof ALLOWED_GAP_CATEGORIES)[number];

const FORBIDDEN_OVERCLAIM_PATTERNS = [
  /OFFICIAL_COBIT_CAPABILITY/i,
  /ISACA_CERTIFIED/i,
  /OFFICIAL_MATURITY_LEVEL/i,
];

function formatYearSeqCode(
  prefix: string,
  yearUtc: number,
  sequenceNumber: number,
  errorCode: string,
): string {
  if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
    throw new AppError({
      statusCode: 500,
      code: errorCode,
      message: `Nomor urut ${prefix} tidak valid.`,
    });
  }
  return `${prefix}-${yearUtc}-${String(sequenceNumber).padStart(4, "0")}`;
}

export function formatAssessmentCode(yearUtc: number, seq: number): string {
  return formatYearSeqCode("ASM", yearUtc, seq, "INVALID_ASSESSMENT_SEQUENCE");
}

export function formatCriteriaCode(yearUtc: number, seq: number): string {
  return formatYearSeqCode("CRT", yearUtc, seq, "INVALID_CRITERIA_SEQUENCE");
}

export function formatGapCode(yearUtc: number, seq: number): string {
  return formatYearSeqCode("GAP", yearUtc, seq, "INVALID_GAP_SEQUENCE");
}

export function formatRecommendationCode(yearUtc: number, seq: number): string {
  return formatYearSeqCode("REC", yearUtc, seq, "INVALID_RECOMMENDATION_SEQUENCE");
}

export function formatGoalCode(yearUtc: number, seq: number): string {
  return formatYearSeqCode("OG", yearUtc, seq, "INVALID_GOAL_SEQUENCE");
}

export function formatTraceCode(yearUtc: number, seq: number): string {
  return formatYearSeqCode("TRC", yearUtc, seq, "INVALID_TRACE_SEQUENCE");
}

export function assertAssessmentMutable(status: AssessmentStatus): void {
  if (status === "FINALIZED") {
    throw new AppError({
      statusCode: 409,
      code: "ASSESSMENT_FINALIZED",
      message:
        "Asesmen yang telah difinalisasi (FINALIZED) bersifat read-only historis dan tidak dapat diubah.",
    });
  }
}

export function assertValidAssessmentTransition(
  fromStatus: AssessmentStatus,
  toStatus: AssessmentStatus,
): void {
  if (fromStatus === "FINALIZED") {
    assertAssessmentMutable(fromStatus);
  }
  if (fromStatus === toStatus) {
    throw new AppError({
      statusCode: 422,
      code: "NOOP_ASSESSMENT_TRANSITION",
      message: `Asesmen sudah berada pada status ${fromStatus}.`,
    });
  }
  const allowed = ALLOWED_ASSESSMENT_TRANSITIONS[fromStatus] ?? [];
  if (!allowed.includes(toStatus)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_ASSESSMENT_STATE_TRANSITION",
      message: `Transisi status asesmen dari ${fromStatus} ke ${toStatus} tidak diizinkan.`,
      details: [
        {
          field: "status",
          issue: `Transisi diizinkan dari ${fromStatus}: ${allowed.join(", ") || "tidak ada (terminal)"}`,
        },
      ],
    });
  }
}

export function assertValidAssessmentPeriod(
  periodStart: Date,
  periodEnd: Date,
): void {
  if (
    Number.isNaN(periodStart.getTime()) ||
    Number.isNaN(periodEnd.getTime())
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_ASSESSMENT_PERIOD",
      message: "Tanggal mulai dan selesai periode asesmen tidak valid.",
    });
  }
  if (periodEnd.getTime() < periodStart.getTime()) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_ASSESSMENT_PERIOD",
      message:
        "Tanggal selesai periode asesmen tidak boleh mendahului tanggal mulai.",
      details: [{ field: "periodEnd", issue: "Minimal sama dengan periodStart" }],
    });
  }
}

/**
 * BR-RULE-21 & DEC-008 Non-Overclaim Guard
 */
export function assertNonOfficialIsacaGuard(params: {
  readonly isOfficialIsacaAssessment?: boolean;
  readonly reviewType?: string;
}): void {
  if (params.isOfficialIsacaAssessment === true) {
    throw new AppError({
      statusCode: 422,
      code: "OFFICIAL_ISACA_ASSESSMENT_UNAVAILABLE",
      message:
        "Asesmen resmi ISACA tidak tersedia pada baseline MVP (DEC-008 terbuka / tanpa lisensi instrumen Premium). Gunakan STRUCTURED_CONTROL_EVIDENCE_REVIEW.",
      details: [
        {
          field: "isOfficialIsacaAssessment",
          issue: "Wajib bernilai false sesuai BR-RULE-21",
        },
      ],
    });
  }
  const rt = params.reviewType ?? "STRUCTURED_CONTROL_EVIDENCE_REVIEW";
  if (FORBIDDEN_OVERCLAIM_PATTERNS.some((re) => re.test(rt))) {
    throw new AppError({
      statusCode: 422,
      code: "OVERCLAIM_REVIEW_TYPE_BLOCKED",
      message:
        "Label jenis evaluasi tidak boleh mengklaim skor kapabilitas/maturitas atau sertifikasi resmi ISACA.",
      details: [{ field: "reviewType", issue: "Overclaim tidak diizinkan" }],
    });
  }
}

/**
 * DEC-008 Criteria Provenance Guard
 */
export function assertValidCriteriaProvenance(params: {
  readonly sourceType: CriteriaSourceType;
  readonly verificationStatus: VerificationStatus;
  readonly frameworkVersionId?: string | null;
  readonly frameworkReferenceId?: string | null;
  readonly referenceLocation?: string | null;
}): void {
  const isOfficialType =
    params.sourceType === "OFFICIAL_FRAMEWORK_REFERENCE" ||
    params.sourceType === "OFFICIAL_FRAMEWORK_PRACTICE";

  if (isOfficialType) {
    if (!params.frameworkVersionId) {
      throw new AppError({
        statusCode: 422,
        code: "OFFICIAL_CRITERION_MISSING_FRAMEWORK_VERSION",
        message:
          "Kriteria bersumber referensi resmi wajib terikat pada framework_version_id.",
        details: [{ field: "frameworkVersionId", issue: "Wajib diisi" }],
      });
    }
    if (!params.frameworkReferenceId && !params.referenceLocation?.trim()) {
      throw new AppError({
        statusCode: 422,
        code: "OFFICIAL_CRITERION_MISSING_PROVENANCE",
        message:
          "Kriteria referensi resmi wajib memiliki frameworkReferenceId atau lokasi referensi resmi.",
      });
    }
    if (params.verificationStatus !== "VERIFIED") {
      throw new AppError({
        statusCode: 422,
        code: "UNVERIFIED_OFFICIAL_CRITERION",
        message:
          "Kriteria berstatus UNVERIFIED/PROPOSED tidak boleh diperlakukan sebagai kriteria resmi aktif sebelum verifikasi DEC-008 selesai.",
        details: [
          {
            field: "verificationStatus",
            issue: `Status saat ini ${params.verificationStatus}; wajib VERIFIED untuk tipe resmi`,
          },
        ],
      });
    }
  }
}

export function assertFrameworkVersionConsistency(
  assessmentFrameworkVersionId: string,
  itemFrameworkVersionId: string | null | undefined,
  entityLabel = "referensi/kriteria",
): void {
  if (
    itemFrameworkVersionId &&
    itemFrameworkVersionId !== assessmentFrameworkVersionId
  ) {
    throw new AppError({
      statusCode: 422,
      code: "FRAMEWORK_VERSION_MISMATCH",
      message: `Versi framework pada ${entityLabel} tidak konsisten dengan versi framework asesmen. Dilarang mencampur COBIT 7 dan COBIT 2019 dalam satu asesmen.`,
      details: [{ field: "frameworkVersionId", issue: "Harus sama dengan asesmen" }],
    });
  }
}

export function assertReferenceVerificationForOfficialUse(params: {
  readonly sourceType: CriteriaSourceType;
  readonly referenceVerificationStatus: VerificationStatus;
}): void {
  const isOfficialType =
    params.sourceType === "OFFICIAL_FRAMEWORK_REFERENCE" ||
    params.sourceType === "OFFICIAL_FRAMEWORK_PRACTICE";
  if (isOfficialType && params.referenceVerificationStatus !== "VERIFIED") {
    throw new AppError({
      statusCode: 422,
      code: "UNVERIFIED_FRAMEWORK_REFERENCE",
      message:
        "Referensi framework berstatus belum terverifikasi tidak dapat digunakan sebagai kriteria resmi aktif (DEC-008).",
    });
  }
}

/**
 * Part 8.5: Separate File Integrity from Content Relevance
 */
export function assertEvidenceVerificationDecision(params: {
  readonly hasFileEvidence: boolean;
  readonly integrityVerified: boolean;
  readonly relevanceStatus: EvidenceVerificationOutcome;
  readonly verificationNotes: string;
}): void {
  if (params.relevanceStatus === "PENDING") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_EVIDENCE_VERIFICATION_DECISION",
      message: "Keputusan verifikasi bukti tidak boleh kembali ke status PENDING.",
    });
  }
  if (params.verificationNotes.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "VERIFICATION_NOTES_REQUIRED",
      message:
        "Catatan verifikasi relevansi bukti wajib diisi minimal 10 karakter.",
      details: [{ field: "verificationNotes", issue: "Minimal 10 karakter" }],
    });
  }
  if (
    params.relevanceStatus === "VERIFIED_RELEVANT" &&
    params.hasFileEvidence &&
    !params.integrityVerified
  ) {
    throw new AppError({
      statusCode: 422,
      code: "EVIDENCE_INTEGRITY_NOT_VERIFIED",
      message:
        "Bukti berbasis berkas wajib lulus verifikasi integritas SHA-256 sebelum dinyatakan VERIFIED_RELEVANT.",
    });
  }
}

export function assertValidControlReviewOutcome(params: {
  readonly readinessStatus: ControlReadinessStatus;
  readonly evidenceSufficiency: EvidenceSufficiencyStatus;
  readonly rationale: string;
  readonly verifiedRelevantEvidenceCount: number;
}): void {
  if (params.readinessStatus !== "NOT_EVALUATED") {
    if (params.rationale.trim().length < 10) {
      throw new AppError({
        statusCode: 422,
        code: "REVIEW_RATIONALE_REQUIRED",
        message:
          "Hasil evaluasi kontrol wajib disertai rasional minimal 10 karakter.",
        details: [{ field: "rationale", issue: "Minimal 10 karakter" }],
      });
    }
  }
  if (
    (params.readinessStatus === "EVIDENCED" ||
      params.evidenceSufficiency === "SUFFICIENT") &&
    params.verifiedRelevantEvidenceCount < 1
  ) {
    throw new AppError({
      statusCode: 422,
      code: "EVIDENCE_REQUIRED_FOR_EVIDENCED_CONTROL",
      message:
        "Kontrol tidak dapat dinyatakan EVIDENCED atau SUFFICIENT tanpa minimal 1 bukti yang berstatus VERIFIED_RELEVANT.",
    });
  }
}

export function assertAssessmentReadyForSubmission(
  reviews: ReadonlyArray<{
    readonly isMandatory: boolean;
    readonly readinessStatus: ControlReadinessStatus;
  }>,
): void {
  const mandatory = reviews.filter((r) => r.isMandatory);
  if (mandatory.length === 0) {
    throw new AppError({
      statusCode: 422,
      code: "NO_ASSESSMENT_CRITERIA",
      message:
        "Asesmen tidak dapat diajukan tanpa minimal 1 kriteria kontrol wajib pada ruang lingkup.",
    });
  }
  const unevaluated = mandatory.filter(
    (r) => r.readinessStatus === "NOT_EVALUATED",
  );
  if (unevaluated.length > 0) {
    throw new AppError({
      statusCode: 422,
      code: "INCOMPLETE_MANDATORY_REVIEWS",
      message: `Masih terdapat ${unevaluated.length} kriteria wajib yang belum dievaluasi.`,
    });
  }
}

export function assertAssessmentReadyForFinalization(params: {
  readonly status: AssessmentStatus;
  readonly reviews: ReadonlyArray<{
    readonly isMandatory: boolean;
    readonly readinessStatus: ControlReadinessStatus;
  }>;
  readonly limitationsNote?: string | null;
}): void {
  assertValidAssessmentTransition(params.status, "FINALIZED");
  assertAssessmentReadyForSubmission(params.reviews);
  if (!params.limitationsNote || params.limitationsNote.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "ASSESSMENT_LIMITATIONS_REQUIRED",
      message:
        "Finalisasi asesmen wajib menyertakan catatan keterbatasan evaluasi (limitationsNote) minimal 10 karakter.",
      details: [{ field: "limitationsNote", issue: "Minimal 10 karakter" }],
    });
  }
}

export function assertValidGapInput(params: {
  readonly gapCategory: string;
  readonly expectedCondition: string;
  readonly observedCondition: string;
  readonly explanation: string;
  readonly potentialImpact: string;
}): void {
  if (
    !ALLOWED_GAP_CATEGORIES.includes(params.gapCategory as GapCategory)
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_GAP_CATEGORY",
      message: `Kategori kesenjangan '${params.gapCategory}' tidak valid.`,
      details: [
        {
          field: "gapCategory",
          issue: `Pilihan sah: ${ALLOWED_GAP_CATEGORIES.join(", ")}`,
        },
      ],
    });
  }
  if (
    params.expectedCondition.trim().length < 5 ||
    params.observedCondition.trim().length < 5 ||
    params.explanation.trim().length < 10 ||
    params.potentialImpact.trim().length < 5
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INCOMPLETE_GAP_RECORD",
      message:
        "Catatan kesenjangan wajib memuat kondisi yang diharapkan, kondisi teramati, penjelasan (min. 10 karakter), dan dampak potensial.",
    });
  }
}

export function assertValidRecommendationInput(params: {
  readonly title: string;
  readonly description: string;
  readonly rationale: string;
}): void {
  if (
    params.title.trim().length < 5 ||
    params.description.trim().length < 10 ||
    params.rationale.trim().length < 10
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INCOMPLETE_RECOMMENDATION",
      message:
        "Rekomendasi perbaikan berbasis bukti wajib memuat judul, deskripsi, dan rasional yang memadai.",
    });
  }
}

export function assertAuditorReadOnlyOnM7(
  actorRoles: readonly CanonicalRoleCode[],
): void {
  if (actorRoles.includes("INTERNAL_AUDITOR")) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message:
        "Internal Auditor bersifat read-only pada modul M7 Governance Assessment (SOD-03).",
      details: [{ field: "role", issue: "SOD-03 Auditor independence" }],
    });
  }
}

export function assertGovernanceAuthorityOnM7(
  actorRoles: readonly CanonicalRoleCode[],
): void {
  const isOnlySuperAdmin =
    actorRoles.includes("SUPER_ADMIN") &&
    !actorRoles.includes("GOVERNANCE_MANAGER") &&
    !actorRoles.includes("LAB_HEAD");
  if (isOnlySuperAdmin) {
    throw new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message:
        "Super Admin teknis tidak berwenang mengeksekusi, meninjau, atau memfinalisasi asesmen tata kelola (SOD-04).",
      details: [{ field: "role", issue: "SOD-04 Technical admin separation" }],
    });
  }
}

export function assertValidAssessorEligibility(
  assessorPermissionCodes: readonly string[],
): void {
  if (!assessorPermissionCodes.includes("m7.assessment.execute")) {
    throw new AppError({
      statusCode: 422,
      code: "ASSESSOR_LACKS_EXECUTION_CAPABILITY",
      message:
        "Pengguna yang ditugaskan sebagai assessor wajib memiliki kapabilitas permission m7.assessment.execute.",
      details: [
        {
          field: "assessorId",
          issue: "Tidak memiliki permission m7.assessment.execute",
        },
      ],
    });
  }
}
