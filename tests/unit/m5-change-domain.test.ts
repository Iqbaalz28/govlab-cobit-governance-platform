import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors/app-error";
import {
  assertChangeSubmissionReadiness,
  assertClosureReadiness,
  assertImplementationReadiness,
  assertImplementationResultValid,
  assertValidChangeClassification,
  assertValidChangeTransition,
  assertValidScheduleWindow,
  formatChangeNumber,
} from "@/server/domain/m5/change-rules";

const VALID_SUBMISSION_INPUT = {
  changeType: "NORMAL" as const,
  riskLevel: "MEDIUM" as const,
  reason: "Pembaruan firmware switch inti untuk stabilitas VLAN praktikum.",
  scopeDescription: "Switch Distribusi Lab 01",
  impactAnalysis: "Gangguan singkat sekitar 5 menit di luar jam praktikum.",
  implementationPlan: "Backup konfigurasi, terapkan firmware, uji konektivitas.",
  testPlan: "Ping antar VLAN dan verifikasi port trunk aktif penuh.",
  rollbackPlan: "Kembalikan firmware versi sebelumnya dan pulihkan konfigurasi backup.",
  relatedRiskId: null,
  impactedCount: 1,
};

describe("M5 Change Domain — Numbering, Schedule Window & Classification", () => {
  it("formats CHG-YYYY-NNNN numbers deterministically and rejects non-positive sequences", () => {
    expect(formatChangeNumber(2026, 1)).toBe("CHG-2026-0001");
    expect(formatChangeNumber(2026, 42)).toBe("CHG-2026-0042");
    expect(() => formatChangeNumber(2026, 0)).toThrow(AppError);
    expect(() => formatChangeNumber(2026, -1)).toThrow(AppError);
  });

  it("validates paired schedule windows and rejects inverted or single-sided timestamps", () => {
    const start = new Date("2026-12-10T01:00:00Z");
    const end = new Date("2026-12-10T03:00:00Z");
    expect(() => assertValidScheduleWindow(null, null)).not.toThrow();
    expect(() => assertValidScheduleWindow(start, end)).not.toThrow();
    expect(() => assertValidScheduleWindow(start, null)).toThrow(AppError);
    expect(() => assertValidScheduleWindow(null, end)).toThrow(AppError);
    expect(() => assertValidScheduleWindow(end, start)).toThrow(AppError);
    expect(() => assertValidScheduleWindow(start, start)).toThrow(AppError);
  });

  it("forbids HIGH or CRITICAL risk levels on STANDARD changes", () => {
    expect(() => assertValidChangeClassification("STANDARD", "LOW")).not.toThrow();
    expect(() => assertValidChangeClassification("STANDARD", "MEDIUM")).not.toThrow();
    expect(() => assertValidChangeClassification("STANDARD", "HIGH")).toThrow(AppError);
    expect(() => assertValidChangeClassification("STANDARD", "CRITICAL")).toThrow(AppError);
    expect(() => assertValidChangeClassification("NORMAL", "CRITICAL")).not.toThrow();
    expect(() => assertValidChangeClassification("EMERGENCY", "CRITICAL")).not.toThrow();
  });
});

describe("M5 Change Domain — Submission Completeness Gate (BR-RULE-15)", () => {
  it("accepts complete NORMAL change submission and STANDARD LOW change", () => {
    expect(() => assertChangeSubmissionReadiness(VALID_SUBMISSION_INPUT)).not.toThrow();
    expect(() =>
      assertChangeSubmissionReadiness({
        ...VALID_SUBMISSION_INPUT,
        changeType: "STANDARD",
        riskLevel: "LOW",
        testPlan: null,
        rollbackPlan: null,
      }),
    ).not.toThrow();
  });

  it("rejects incomplete submissions (impacted count, reason, impactAnalysis, implPlan, test/rollback plans, HIGH risk link, emergency reason)", () => {
    expect(() =>
      assertChangeSubmissionReadiness({ ...VALID_SUBMISSION_INPUT, impactedCount: 0 }),
    ).toThrow(AppError);
    expect(() =>
      assertChangeSubmissionReadiness({ ...VALID_SUBMISSION_INPUT, reason: "pendek" }),
    ).toThrow(AppError);
    expect(() =>
      assertChangeSubmissionReadiness({ ...VALID_SUBMISSION_INPUT, impactAnalysis: "kurang" }),
    ).toThrow(AppError);
    expect(() =>
      assertChangeSubmissionReadiness({ ...VALID_SUBMISSION_INPUT, implementationPlan: "" }),
    ).toThrow(AppError);
    expect(() =>
      assertChangeSubmissionReadiness({ ...VALID_SUBMISSION_INPUT, testPlan: "" }),
    ).toThrow(AppError);
    expect(() =>
      assertChangeSubmissionReadiness({ ...VALID_SUBMISSION_INPUT, rollbackPlan: "" }),
    ).toThrow(AppError);
    expect(() =>
      assertChangeSubmissionReadiness({
        ...VALID_SUBMISSION_INPUT,
        changeType: "NORMAL",
        riskLevel: "HIGH",
        relatedRiskId: null,
      }),
    ).toThrow(AppError);
    expect(() =>
      assertChangeSubmissionReadiness({
        ...VALID_SUBMISSION_INPUT,
        changeType: "NORMAL",
        riskLevel: "HIGH",
        relatedRiskId: "11111111-1111-4111-8111-111111111111",
      }),
    ).not.toThrow();
    expect(() =>
      assertChangeSubmissionReadiness({
        ...VALID_SUBMISSION_INPUT,
        changeType: "EMERGENCY",
        reason: "Darurat pendek",
      }),
    ).toThrow(AppError);
  });
});

describe("M5 Change Domain — State Machine, Implementation Readiness (BR-RULE-17), Rollback & Closure Gate", () => {
  it("enforces valid transitions and rejects terminal REJECTED/CLOSED reopening or bypassing approval", () => {
    expect(() => assertValidChangeTransition("DRAFT", "DRAFT")).not.toThrow();
    expect(() => assertValidChangeTransition("DRAFT", "SUBMITTED")).not.toThrow();
    expect(() => assertValidChangeTransition("SUBMITTED", "UNDER_REVIEW")).not.toThrow();
    expect(() => assertValidChangeTransition("UNDER_REVIEW", "APPROVED")).not.toThrow();
    expect(() => assertValidChangeTransition("APPROVED", "SCHEDULED")).not.toThrow();
    expect(() => assertValidChangeTransition("SCHEDULED", "IMPLEMENTING")).not.toThrow();
    expect(() => assertValidChangeTransition("IMPLEMENTING", "ROLLED_BACK")).not.toThrow();
    expect(() => assertValidChangeTransition("ROLLED_BACK", "CLOSED")).not.toThrow();

    expect(() => assertValidChangeTransition("DRAFT", "IMPLEMENTING")).toThrow(AppError);
    expect(() => assertValidChangeTransition("REJECTED", "SUBMITTED")).toThrow(AppError);
    expect(() => assertValidChangeTransition("CLOSED", "IMPLEMENTING")).toThrow(AppError);
  });

  it("enforces BR-RULE-17 execution readiness only when APPROVED/SCHEDULED with valid approval and schedule window", () => {
    const start = new Date("2026-12-10T01:00:00Z");
    const end = new Date("2026-12-10T02:00:00Z");

    expect(() =>
      assertImplementationReadiness({
        status: "SCHEDULED",
        currentVersion: 5,
        scheduledStart: start,
        scheduledEnd: end,
        latestApproval: { decision: "APPROVED", changeVersion: 3 },
        requireScheduleWindow: true,
      }),
    ).not.toThrow();

    expect(() =>
      assertImplementationReadiness({
        status: "DRAFT",
        currentVersion: 1,
        scheduledStart: start,
        scheduledEnd: end,
        latestApproval: { decision: "APPROVED", changeVersion: 1 },
        requireScheduleWindow: true,
      }),
    ).toThrow(AppError);

    expect(() =>
      assertImplementationReadiness({
        status: "APPROVED",
        currentVersion: 2,
        scheduledStart: start,
        scheduledEnd: end,
        latestApproval: { decision: "REVISION_REQUIRED", changeVersion: 2 },
        requireScheduleWindow: false,
      }),
    ).toThrow(AppError);

    expect(() =>
      assertImplementationReadiness({
        status: "APPROVED",
        currentVersion: 2,
        scheduledStart: start,
        scheduledEnd: end,
        latestApproval: { decision: "APPROVED", changeVersion: 3 },
        requireScheduleWindow: false,
      }),
    ).toThrow(AppError);

    expect(() =>
      assertImplementationReadiness({
        status: "APPROVED",
        currentVersion: 2,
        scheduledStart: null,
        scheduledEnd: null,
        latestApproval: { decision: "APPROVED", changeVersion: 2 },
        requireScheduleWindow: true,
      }),
    ).toThrow(AppError);
  });

  it("enforces test result notes and rollback documentation requirements", () => {
    expect(() =>
      assertImplementationResultValid({
        outcome: "IMPLEMENTED",
        testResultNotes: "Semua port trunk berfungsi normal pasca upgrade.",
      }),
    ).not.toThrow();
    expect(() =>
      assertImplementationResultValid({
        outcome: "IMPLEMENTED",
        testResultNotes: "pendek",
      }),
    ).toThrow(AppError);
    expect(() =>
      assertImplementationResultValid({
        outcome: "ROLLED_BACK",
        testResultNotes: "Uji konektivitas VLAN 20 gagal setelah upgrade.",
        rollbackNotes: "",
      }),
    ).toThrow(AppError);
    expect(() =>
      assertImplementationResultValid({
        outcome: "ROLLED_BACK",
        testResultNotes: "Uji konektivitas VLAN 20 gagal setelah upgrade.",
        rollbackNotes: "Kembalikan image firmware lama dan pulihkan startup-config.",
      }),
    ).not.toThrow();
  });

  it("blocks CLOSED unless implementation verification AND PIR are recorded", () => {
    expect(() =>
      assertClosureReadiness({
        status: "IMPLEMENTING",
        latestImplementation: null,
      }),
    ).toThrow(AppError);

    expect(() =>
      assertClosureReadiness({
        status: "IMPLEMENTED",
        latestImplementation: {
          verifiedById: null,
          pirReviewerId: "11111111-1111-4111-8111-111111111111",
          pirNotes: "Evaluasi pasca-implementasi selesai.",
        },
      }),
    ).toThrow(AppError);

    expect(() =>
      assertClosureReadiness({
        status: "IMPLEMENTED",
        latestImplementation: {
          verifiedById: "11111111-1111-4111-8111-111111111111",
          pirReviewerId: null,
          pirNotes: null,
        },
      }),
    ).toThrow(AppError);

    expect(() =>
      assertClosureReadiness({
        status: "ROLLED_BACK",
        latestImplementation: {
          verifiedById: "11111111-1111-4111-8111-111111111111",
          pirReviewerId: "22222222-2222-4222-8222-222222222222",
          pirNotes: "Rollback berhasil memulihkan layanan; tindak lanjut dijadwalkan.",
        },
      }),
    ).not.toThrow();
  });
});
