import { describe, expect, it } from "vitest";
import {
  assertActionSubmissionGate,
  assertEvidenceLinkClassRules,
  assertFindingCanAcceptActions,
  assertFindingClosurePreconditions,
  assertFindingCoreEditable,
  assertFindingReopenPreconditions,
  assertSessionAcceptsFindings,
  assertSessionEditable,
  assertValidActionTransition,
  assertValidDateOrder,
  assertValidSessionTransition,
  parseM9OptionalStrictIsoDate,
  parseM9StrictIsoDate,
  resolveVerificationOutcome,
} from "@/server/domain/m9/audit-rules";
import { AppError } from "@/lib/errors/app-error";

describe("M9 Domain Rules — State Machines, Business Rules & Evidence Integrity", () => {
  it("M9-UNIT-01: enforces Audit Session state machine & closure/reopen gates (BR-M9-AUD-01..04)", () => {
    expect(() => assertSessionEditable("DRAFT")).not.toThrow();
    expect(() => assertSessionEditable("COMPLETED")).toThrow(/SESSION_LOCKED|tidak dapat diubah/);

    expect(() => assertSessionAcceptsFindings("IN_PROGRESS")).not.toThrow();
    expect(() => assertSessionAcceptsFindings("DRAFT")).toThrow(/IN_PROGRESS/);

    // Valid DRAFT -> PLANNED
    expect(() =>
      assertValidSessionTransition({
        fromStatus: "DRAFT",
        toStatus: "PLANNED",
        activeAuditorCount: 1,
        blockingFindingCount: 0,
      }),
    ).not.toThrow();

    // Illegal DRAFT -> COMPLETED
    expect(() =>
      assertValidSessionTransition({
        fromStatus: "DRAFT",
        toStatus: "COMPLETED",
        activeAuditorCount: 1,
        blockingFindingCount: 0,
        closureSummary: "Ringkasan penutupan yang valid dan lengkap.",
      }),
    ).toThrow(/tidak diizinkan/);

    // PLANNED with 0 active auditors blocked
    expect(() =>
      assertValidSessionTransition({
        fromStatus: "DRAFT",
        toStatus: "PLANNED",
        activeAuditorCount: 0,
        blockingFindingCount: 0,
      }),
    ).toThrow(/minimal 1 auditor/);

    // ON_HOLD / CANCELLED requires reason >= 10 chars
    expect(() =>
      assertValidSessionTransition({
        fromStatus: "IN_PROGRESS",
        toStatus: "ON_HOLD",
        activeAuditorCount: 1,
        blockingFindingCount: 0,
        reason: "pendek",
      }),
    ).toThrow(/minimal 10 karakter/);

    // COMPLETED requires closureSummary >= 20 chars & 0 blocking findings
    expect(() =>
      assertValidSessionTransition({
        fromStatus: "REVIEW",
        toStatus: "COMPLETED",
        activeAuditorCount: 1,
        blockingFindingCount: 1,
        closureSummary: "Ringkasan penutupan sesi audit laboratorium komputer.",
      }),
    ).toThrow(/DRAFT atau PENDING_VERIFICATION/);

    expect(() =>
      assertValidSessionTransition({
        fromStatus: "REVIEW",
        toStatus: "COMPLETED",
        activeAuditorCount: 1,
        blockingFindingCount: 0,
        closureSummary: "pendek",
      }),
    ).toThrow(/minimal 20 karakter/);

    expect(() =>
      assertValidSessionTransition({
        fromStatus: "REVIEW",
        toStatus: "COMPLETED",
        activeAuditorCount: 1,
        blockingFindingCount: 0,
        closureSummary: "Seluruh prosedur audit dan temuan telah selesai ditinjau secara objektif.",
      }),
    ).not.toThrow();

    // COMPLETED -> REOPENED requires reason >= 15 chars
    expect(() =>
      assertValidSessionTransition({
        fromStatus: "COMPLETED",
        toStatus: "REOPENED",
        activeAuditorCount: 1,
        blockingFindingCount: 0,
        reason: "kurang",
      }),
    ).toThrow(/minimal 15 karakter/);
  });

  it("M9-UNIT-02: enforces Audit Finding classification, immutability, closure (BR-RULE-25) & reopening", () => {
    expect(() => assertFindingCoreEditable("DRAFT")).not.toThrow();
    expect(() => assertFindingCoreEditable("OPEN")).toThrow(/dikunci/);
    expect(() => assertFindingCoreEditable("CLOSED")).toThrow(/dikunci/);

    expect(() => assertFindingCanAcceptActions("ASSIGNED")).not.toThrow();
    expect(() => assertFindingCanAcceptActions("DRAFT")).toThrow();

    // NON_CONFORMITY cannot close without verified CA
    expect(() =>
      assertFindingClosurePreconditions({
        status: "OPEN",
        classification: "NON_CONFORMITY",
        activeCorrectiveActionStatuses: [],
        reason: "Penutupan temuan setelah verifikasi lengkap.",
      }),
    ).toThrow(/PENDING_VERIFICATION/);

    expect(() =>
      assertFindingClosurePreconditions({
        status: "PENDING_VERIFICATION",
        classification: "NON_CONFORMITY",
        activeCorrectiveActionStatuses: [],
        reason: "Penutupan temuan setelah verifikasi lengkap.",
      }),
    ).toThrow(/minimal 1 tindakan korektif/);

    expect(() =>
      assertFindingClosurePreconditions({
        status: "PENDING_VERIFICATION",
        classification: "NON_CONFORMITY",
        activeCorrectiveActionStatuses: ["VERIFIED_EFFECTIVE", "IN_PROGRESS"],
        reason: "Penutupan temuan setelah verifikasi lengkap.",
      }),
    ).toThrow(/belum berstatus VERIFIED_EFFECTIVE/);

    expect(() =>
      assertFindingClosurePreconditions({
        status: "PENDING_VERIFICATION",
        classification: "NON_CONFORMITY",
        activeCorrectiveActionStatuses: ["VERIFIED_EFFECTIVE", "CANCELLED"],
        reason: "Seluruh tindakan korektif telah diverifikasi efektif oleh auditor independen.",
      }),
    ).not.toThrow();

    // POSITIVE_PRACTICE may close from OPEN with valid reason
    expect(() =>
      assertFindingClosurePreconditions({
        status: "OPEN",
        classification: "POSITIVE_PRACTICE",
        activeCorrectiveActionStatuses: [],
        reason: "Praktik baik telah didokumentasikan dan disetujui auditor.",
      }),
    ).not.toThrow();

    expect(() =>
      assertFindingClosurePreconditions({
        status: "OPEN",
        classification: "POSITIVE_PRACTICE",
        activeCorrectiveActionStatuses: [],
        reason: "ok",
      }),
    ).toThrow(/minimal 10 karakter/);

    expect(() =>
      assertFindingClosurePreconditions({
        status: "DRAFT",
        classification: "POSITIVE_PRACTICE",
        activeCorrectiveActionStatuses: [],
        reason: "Catatan penutupan minimal sepuluh karakter.",
      }),
    ).toThrow(/tidak dapat ditutup/);

    expect(() =>
      assertFindingClosurePreconditions({
        status: "ASSIGNED",
        classification: "OPPORTUNITY_FOR_IMPROVEMENT",
        activeCorrectiveActionStatuses: [],
        reason: "Catatan penutupan minimal sepuluh karakter.",
      }),
    ).toThrow(/OPEN atau PENDING_VERIFICATION/);

    // Reopen only from CLOSED with reason >= 15 chars
    expect(() => assertFindingReopenPreconditions({ status: "OPEN", reason: "Alasan pembukaan kembali yang cukup panjang." })).toThrow();
    expect(() => assertFindingReopenPreconditions({ status: "CLOSED", reason: "pendek" })).toThrow(/minimal 15 karakter/);
    expect(() => assertFindingReopenPreconditions({ status: "CLOSED", reason: "Ditemukan pengulangan insiden serupa pada evaluasi berkala." })).not.toThrow();
  });

  it("M9-UNIT-03: enforces Corrective Action transitions, submission gate & opt-in verification outcomes (DEC-M9-05)", () => {
    expect(() => assertValidActionTransition("PROPOSED", "APPROVED")).not.toThrow();
    expect(() => assertValidActionTransition("IN_PROGRESS", "VERIFIED_EFFECTIVE")).toThrow(/tidak diizinkan/);

    expect(() =>
      assertActionSubmissionGate({
        status: "APPROVED",
        completionNotes: "Catatan penyelesaian lengkap melebihi 15 karakter.",
        hasCompletionEvidence: true,
      }),
    ).toThrow(/IN_PROGRESS/);

    expect(() =>
      assertActionSubmissionGate({
        status: "IN_PROGRESS",
        completionNotes: "pendek",
        hasCompletionEvidence: true,
      }),
    ).toThrow(/minimal 15 karakter/);

    expect(() =>
      assertActionSubmissionGate({
        status: "IN_PROGRESS",
        completionNotes: "Catatan penyelesaian lengkap melebihi 15 karakter.",
        hasCompletionEvidence: false,
      }),
    ).toThrow(/BR-RULE-25/);

    expect(() =>
      assertActionSubmissionGate({
        status: "IN_PROGRESS",
        completionNotes: "Catatan penyelesaian lengkap melebihi 15 karakter.",
        hasCompletionEvidence: true,
      }),
    ).not.toThrow();

    // EFFECTIVE without opt-in keeps finding open (DEC-M9-05!)
    const effNoAutoClose = resolveVerificationOutcome({
      actionStatus: "SUBMITTED_FOR_VERIFICATION",
      findingStatus: "PENDING_VERIFICATION",
      effectivenessResult: "EFFECTIVE",
      verificationNotes: "Bukti dan pengujian sistem menunjukkan akar masalah teratasi.",
      allOtherActiveActionsEffective: true,
      closeFindingIfAllEffective: false,
    });
    expect(effNoAutoClose.nextActionStatus).toBe("VERIFIED_EFFECTIVE");
    expect(effNoAutoClose.nextFindingStatus).toBeNull();
    expect(effNoAutoClose.setActionClosedAt).toBe(true);

    // EFFECTIVE with explicit opt-in closes finding when all other CAs are effective
    const effOptInClose = resolveVerificationOutcome({
      actionStatus: "SUBMITTED_FOR_VERIFICATION",
      findingStatus: "PENDING_VERIFICATION",
      effectivenessResult: "EFFECTIVE",
      verificationNotes: "Bukti dan pengujian sistem menunjukkan akar masalah teratasi.",
      allOtherActiveActionsEffective: true,
      closeFindingIfAllEffective: true,
    });
    expect(effOptInClose.nextFindingStatus).toBe("CLOSED");

    // PARTIALLY_EFFECTIVE -> REVISION_REQUIRED + IN_PROGRESS
    const partial = resolveVerificationOutcome({
      actionStatus: "SUBMITTED_FOR_VERIFICATION",
      findingStatus: "PENDING_VERIFICATION",
      effectivenessResult: "PARTIALLY_EFFECTIVE",
      verificationNotes: "Checklist sudah dibuat namun bukti eksekusi rutin belum lengkap.",
      followUpRecommendation: "Lampirkan log eksekusi minimal 2 minggu berturut-turut.",
      allOtherActiveActionsEffective: true,
      closeFindingIfAllEffective: false,
    });
    expect(partial.nextActionStatus).toBe("REVISION_REQUIRED");
    expect(partial.nextFindingStatus).toBe("IN_PROGRESS");

    // INEFFECTIVE -> REOPENED + incrementFindingReopenCount
    const ineff = resolveVerificationOutcome({
      actionStatus: "SUBMITTED_FOR_VERIFICATION",
      findingStatus: "PENDING_VERIFICATION",
      effectivenessResult: "INEFFECTIVE",
      verificationNotes: "Konfigurasi switch masih mengalami drift saat pengujian ulang.",
      rejectionReason: "Backup otomatis tidak berjalan pada switch inti Lab 01.",
      followUpRecommendation: "Perbaiki cron backup dan lakukan verifikasi ulang menyeluruh.",
      allOtherActiveActionsEffective: true,
      closeFindingIfAllEffective: false,
    });
    expect(ineff.nextActionStatus).toBe("REOPENED");
    expect(ineff.nextFindingStatus).toBe("REOPENED");
    expect(ineff.incrementFindingReopenCount).toBe(true);

    // Missing notes/reasons rejected
    expect(() =>
      resolveVerificationOutcome({
        actionStatus: "IN_PROGRESS",
        findingStatus: "IN_PROGRESS",
        effectivenessResult: "EFFECTIVE",
        verificationNotes: "Catatan lengkap verifikasi.",
        allOtherActiveActionsEffective: true,
        closeFindingIfAllEffective: false,
      }),
    ).toThrow(/SUBMITTED_FOR_VERIFICATION/);

    expect(() =>
      resolveVerificationOutcome({
        actionStatus: "SUBMITTED_FOR_VERIFICATION",
        findingStatus: "PENDING_VERIFICATION",
        effectivenessResult: "INEFFECTIVE",
        verificationNotes: "Catatan lengkap verifikasi tindakan.",
        followUpRecommendation: "Tindak lanjut perbaikan menyeluruh.",
        rejectionReason: "pendek",
        allOtherActiveActionsEffective: true,
        closeFindingIfAllEffective: false,
      }),
    ).toThrow(/Alasan penolakan/);

    expect(() =>
      resolveVerificationOutcome({
        actionStatus: "SUBMITTED_FOR_VERIFICATION",
        findingStatus: "PENDING_VERIFICATION",
        effectivenessResult: "PARTIALLY_EFFECTIVE",
        verificationNotes: "Catatan lengkap verifikasi tindakan.",
        followUpRecommendation: "",
        allOtherActiveActionsEffective: true,
        closeFindingIfAllEffective: false,
      }),
    ).toThrow(/Rekomendasi tindak lanjut/);
  });

  it("M9-UNIT-05 & M9-UNIT-06: validates 5-class evidence integrity & strict ISO dates", () => {
    expect(() =>
      assertEvidenceLinkClassRules({
        sourceClass: "FILE_EVIDENCE",
        evidenceRecordId: "ev-1",
        fileSha256Snapshot: "a".repeat(64),
      }),
    ).not.toThrow();

    expect(() =>
      assertEvidenceLinkClassRules({
        sourceClass: "FILE_EVIDENCE",
        evidenceRecordId: "ev-1",
        fileSha256Snapshot: null,
      }),
    ).toThrow(/SHA-256/);

    expect(() =>
      assertEvidenceLinkClassRules({
        sourceClass: "KPI_METRIC_SNAPSHOT",
        sourceEntityId: "kpi-1",
        fileSha256Snapshot: "b".repeat(64),
      }),
    ).toThrow(/palsu/);

    expect(() =>
      assertEvidenceLinkClassRules({
        sourceClass: "KPI_METRIC_SNAPSHOT",
        sourceEntityId: null,
      }),
    ).toThrow(/sourceEntityId/);

    expect(() =>
      assertEvidenceLinkClassRules({
        sourceClass: "EXTERNAL_REFERENCE",
        externalUrlOrCitation: "https://example.org/policy-audit",
      }),
    ).not.toThrow();

    expect(() =>
      assertEvidenceLinkClassRules({
        sourceClass: "EXTERNAL_REFERENCE",
        externalUrlOrCitation: "no",
      }),
    ).toThrow(/EXTERNAL_REFERENCE/);

    const d1 = parseM9StrictIsoDate("2026-12-01", "plannedStartDate");
    const d2 = parseM9StrictIsoDate("2026-12-15T10:00:00.000Z", "plannedEndDate");
    expect(() => assertValidDateOrder(d1, d2, "plannedStartDate", "plannedEndDate")).not.toThrow();
    expect(() => assertValidDateOrder(d2, d1, "plannedStartDate", "plannedEndDate")).toThrow(AppError);
    expect(parseM9OptionalStrictIsoDate(undefined, "periodStart")).toBeUndefined();
    expect(() => parseM9StrictIsoDate("2026-02-31", "periodStart")).toThrow(/kalender/);
    expect(() => parseM9StrictIsoDate("not-a-date", "periodStart")).toThrow(/ISO 8601/);
  });
});
