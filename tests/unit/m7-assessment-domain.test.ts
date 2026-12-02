import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors/app-error";
import {
  assertAssessmentMutable,
  assertAssessmentReadyForFinalization,
  assertAssessmentReadyForSubmission,
  assertAuditorReadOnlyOnM7,
  assertEvidenceVerificationDecision,
  assertFrameworkVersionConsistency,
  assertGovernanceAuthorityOnM7,
  assertNonOfficialIsacaGuard,
  assertReferenceVerificationForOfficialUse,
  assertValidAssessorEligibility,
  assertValidAssessmentPeriod,
  assertValidAssessmentTransition,
  assertValidControlReviewOutcome,
  assertValidCriteriaProvenance,
  assertValidGapInput,
  assertValidRecommendationInput,
  formatAssessmentCode,
  formatCriteriaCode,
  formatGapCode,
  formatGoalCode,
  formatRecommendationCode,
  formatTraceCode,
} from "@/server/domain/m7/assessment-rules";

describe("M7 Domain Rules — assessment-rules.ts (100% critical business logic)", () => {
  it("formats M7 codes cleanly and rejects invalid sequence numbers", () => {
    expect(formatAssessmentCode(2026, 1)).toBe("ASM-2026-0001");
    expect(formatCriteriaCode(2026, 2)).toBe("CRT-2026-0002");
    expect(formatGapCode(2026, 3)).toBe("GAP-2026-0003");
    expect(formatRecommendationCode(2026, 4)).toBe("REC-2026-0004");
    expect(formatGoalCode(2026, 5)).toBe("OG-2026-0005");
    expect(formatTraceCode(2026, 6)).toBe("TRC-2026-0006");
    expect(() => formatAssessmentCode(2026, 0)).toThrow(AppError);
    expect(() => formatGapCode(2026, -1)).toThrow(AppError);
  });

  it("enforces assessment state machine and FINALIZED immutability (409)", () => {
    expect(() => assertAssessmentMutable("PLANNED")).not.toThrow();
    expect(() => assertAssessmentMutable("FINALIZED")).toThrow(/FINALIZED/);

    expect(() =>
      assertValidAssessmentTransition("PLANNED", "IN_PROGRESS"),
    ).not.toThrow();
    expect(() =>
      assertValidAssessmentTransition("IN_PROGRESS", "SUBMITTED"),
    ).not.toThrow();
    expect(() =>
      assertValidAssessmentTransition("SUBMITTED", "REVISION_REQUIRED"),
    ).not.toThrow();
    expect(() =>
      assertValidAssessmentTransition("REVISION_REQUIRED", "SUBMITTED"),
    ).not.toThrow();
    expect(() =>
      assertValidAssessmentTransition("SUBMITTED", "REVIEWED"),
    ).not.toThrow();
    expect(() =>
      assertValidAssessmentTransition("REVIEWED", "FINALIZED"),
    ).not.toThrow();

    expect(() =>
      assertValidAssessmentTransition("PLANNED", "FINALIZED"),
    ).toThrow(AppError);
    expect(() =>
      assertValidAssessmentTransition("IN_PROGRESS", "IN_PROGRESS"),
    ).toThrow(AppError);
    expect(() =>
      assertValidAssessmentTransition("FINALIZED", "IN_PROGRESS"),
    ).toThrow(/FINALIZED/);
  });

  it("validates assessment periods and BR-RULE-21 non-overclaim guard", () => {
    const d1 = new Date("2026-01-01");
    const d2 = new Date("2026-06-30");
    expect(() => assertValidAssessmentPeriod(d1, d2)).not.toThrow();
    expect(() => assertValidAssessmentPeriod(d2, d1)).toThrow(/periode/i);
    expect(() =>
      assertValidAssessmentPeriod(new Date("bad"), d2),
    ).toThrow(AppError);

    expect(() =>
      assertNonOfficialIsacaGuard({
        isOfficialIsacaAssessment: false,
        reviewType: "STRUCTURED_CONTROL_EVIDENCE_REVIEW",
      }),
    ).not.toThrow();
    expect(() =>
      assertNonOfficialIsacaGuard({ isOfficialIsacaAssessment: true }),
    ).toThrow(/ISACA/i);
    expect(() =>
      assertNonOfficialIsacaGuard({
        isOfficialIsacaAssessment: false,
        reviewType: "OFFICIAL_COBIT_CAPABILITY_RATING",
      }),
    ).toThrow(/Overclaim|klaim/i);
  });

  it("enforces DEC-008 criteria provenance, official verification gate, and version separation", () => {
    expect(() =>
      assertValidCriteriaProvenance({
        sourceType: "LOCAL_CONTROL_CRITERIA",
        verificationStatus: "PROPOSED_MAPPING",
      }),
    ).not.toThrow();

    expect(() =>
      assertValidCriteriaProvenance({
        sourceType: "OFFICIAL_FRAMEWORK_REFERENCE",
        verificationStatus: "VERIFIED",
        frameworkVersionId: "fw-1",
        frameworkReferenceId: "ref-1",
      }),
    ).not.toThrow();

    expect(() =>
      assertValidCriteriaProvenance({
        sourceType: "OFFICIAL_FRAMEWORK_REFERENCE",
        verificationStatus: "UNVERIFIED",
        frameworkVersionId: "fw-1",
        frameworkReferenceId: "ref-1",
      }),
    ).toThrow(/DEC-008|UNVERIFIED/i);

    expect(() =>
      assertValidCriteriaProvenance({
        sourceType: "OFFICIAL_FRAMEWORK_PRACTICE",
        verificationStatus: "VERIFIED",
        frameworkVersionId: null,
      }),
    ).toThrow(/framework_version_id/i);

    expect(() =>
      assertValidCriteriaProvenance({
        sourceType: "OFFICIAL_FRAMEWORK_PRACTICE",
        verificationStatus: "VERIFIED",
        frameworkVersionId: "fw-1",
      }),
    ).toThrow(/provenance|referensi/i);

    expect(() =>
      assertFrameworkVersionConsistency("fw-cobit7", "fw-cobit7"),
    ).not.toThrow();
    expect(() =>
      assertFrameworkVersionConsistency("fw-cobit7", "fw-cobit2019"),
    ).toThrow(/COBIT 7 dan COBIT 2019/);

    expect(() =>
      assertReferenceVerificationForOfficialUse({
        sourceType: "OFFICIAL_FRAMEWORK_REFERENCE",
        referenceVerificationStatus: "PROPOSED_MAPPING",
      }),
    ).toThrow(/DEC-008/);
    expect(() =>
      assertReferenceVerificationForOfficialUse({
        sourceType: "LOCAL_CONTROL_CRITERIA",
        referenceVerificationStatus: "PROPOSED_MAPPING",
      }),
    ).not.toThrow();
  });

  it("separates file integrity from relevance and validates control review outcomes & submission/finalization", () => {
    expect(() =>
      assertEvidenceVerificationDecision({
        hasFileEvidence: true,
        integrityVerified: true,
        relevanceStatus: "INTEGRITY_ONLY_NOT_RELEVANT",
        verificationNotes: "Checksum valid tetapi bukti berasal dari prosedur berbeda.",
      }),
    ).not.toThrow();

    expect(() =>
      assertEvidenceVerificationDecision({
        hasFileEvidence: true,
        integrityVerified: false,
        relevanceStatus: "VERIFIED_RELEVANT",
        verificationNotes: "Mencoba memverifikasi file rusak.",
      }),
    ).toThrow(/SHA-256/);

    expect(() =>
      assertEvidenceVerificationDecision({
        hasFileEvidence: false,
        integrityVerified: true,
        relevanceStatus: "PENDING",
        verificationNotes: "Catatan verifikasi panjang.",
      }),
    ).toThrow(/PENDING/);

    expect(() =>
      assertEvidenceVerificationDecision({
        hasFileEvidence: false,
        integrityVerified: true,
        relevanceStatus: "VERIFIED_RELEVANT",
        verificationNotes: "pendek",
      }),
    ).toThrow(/10 karakter/);

    expect(() =>
      assertValidControlReviewOutcome({
        readinessStatus: "EVIDENCED",
        evidenceSufficiency: "SUFFICIENT",
        rationale: "Didukung penuh oleh bukti operasional terverifikasi.",
        verifiedRelevantEvidenceCount: 1,
      }),
    ).not.toThrow();

    expect(() =>
      assertValidControlReviewOutcome({
        readinessStatus: "EVIDENCED",
        evidenceSufficiency: "SUFFICIENT",
        rationale: "Mencoba menandai evidenced tanpa bukti relevan.",
        verifiedRelevantEvidenceCount: 0,
      }),
    ).toThrow(/VERIFIED_RELEVANT/);

    expect(() =>
      assertValidControlReviewOutcome({
        readinessStatus: "NOT_EVIDENCED",
        evidenceSufficiency: "INSUFFICIENT",
        rationale: "pendek",
        verifiedRelevantEvidenceCount: 0,
      }),
    ).toThrow(/10 karakter/);

    expect(() => assertAssessmentReadyForSubmission([])).toThrow(/minimal 1/);
    expect(() =>
      assertAssessmentReadyForSubmission([
        { isMandatory: true, readinessStatus: "NOT_EVALUATED" },
      ]),
    ).toThrow(/belum dievaluasi/);
    expect(() =>
      assertAssessmentReadyForFinalization({
        status: "REVIEWED",
        reviews: [{ isMandatory: true, readinessStatus: "EVIDENCED" }],
        limitationsNote: "terlalu",
      }),
    ).toThrow(/limitationsNote/);
  });

  it("validates gaps, recommendations, SOD-03, SOD-04, and assessor capability", () => {
    expect(() =>
      assertValidGapInput({
        gapCategory: "MISSING_EVIDENCE",
        expectedCondition: "SOP terdokumentasi dan disetujui",
        observedCondition: "Belum ada bukti tinjauan berkala",
        explanation: "Bukti tinjauan berkala semester ini belum tersedia di repositori.",
        potentialImpact: "Risiko ketidakpatuhan operasional laboratorium.",
      }),
    ).not.toThrow();
    expect(() =>
      assertValidGapInput({
        gapCategory: "FAKE_CAT",
        expectedCondition: "abcde",
        observedCondition: "abcde",
        explanation: "abcdefghijkl",
        potentialImpact: "abcde",
      }),
    ).toThrow(/tidak valid/);
    expect(() =>
      assertValidGapInput({
        gapCategory: "MISSING_EVIDENCE",
        expectedCondition: "ok",
        observedCondition: "ok",
        explanation: "ok",
        potentialImpact: "ok",
      }),
    ).toThrow(AppError);

    expect(() =>
      assertValidRecommendationInput({
        title: "Jadwalkan tinjauan SOP berkala",
        description: "Tetapkan jadwal peninjauan SOP per semester oleh kepala laboratorium.",
        rationale: "Menutup kesenjangan kurangnya bukti peninjauan tahunan.",
      }),
    ).not.toThrow();
    expect(() =>
      assertValidRecommendationInput({
        title: "ok",
        description: "ok",
        rationale: "ok",
      }),
    ).toThrow(AppError);

    expect(() => assertAuditorReadOnlyOnM7(["INTERNAL_AUDITOR"])).toThrow(/SOD-03/);
    expect(() => assertGovernanceAuthorityOnM7(["SUPER_ADMIN"])).toThrow(/SOD-04/);
    expect(() => assertGovernanceAuthorityOnM7(["GOVERNANCE_MANAGER"])).not.toThrow();
    expect(() => assertValidAssessorEligibility(["m7.assessment.execute"])).not.toThrow();
    expect(() => assertValidAssessorEligibility(["m7.assessments.read"])).toThrow(
      /m7\.assessment\.execute/,
    );
  });
});
