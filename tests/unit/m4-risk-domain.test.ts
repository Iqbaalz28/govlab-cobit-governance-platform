import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors/app-error";
import {
  assertRiskAcceptanceAuthority,
  assertTreatmentCompletionGate,
  assertValidRiskStatusTransition,
  assertValidTreatmentTransition,
  computeGovernanceGapFlag,
  evaluateRiskMatrix,
  normalizeRiskCategoryCode,
  normalizeRiskCode,
  validateRatingMethodDefinition,
} from "@/server/domain/m4/risk-rules";

const VALID_5X5_METHOD = {
  likelihoodScaleJson: [
    { score: 1, label: "Sangat Jarang" },
    { score: 2, label: "Jarang" },
    { score: 3, label: "Mungkin" },
    { score: 4, label: "Sering" },
    { score: 5, label: "Hampir Pasti", description: "Berulang mingguan" },
  ],
  impactScaleJson: [
    { score: 1, label: "Sangat Rendah" },
    { score: 2, label: "Rendah" },
    { score: 3, label: "Sedang" },
    { score: 4, label: "Tinggi" },
    { score: 5, label: "Sangat Tinggi" },
  ],
  matrixFormula: {
    operation: "MULTIPLY" as const,
    minLikelihood: 1,
    maxLikelihood: 5,
    minImpact: 1,
    maxImpact: 5,
    thresholds: [
      { level: "LOW", minScore: 1, maxScore: 4 },
      { level: "MEDIUM", minScore: 5, maxScore: 9 },
      { level: "HIGH", minScore: 10, maxScore: 15 },
      { level: "CRITICAL", minScore: 16, maxScore: 25 },
    ],
  },
};

describe("M4 Risk Domain — Code Normalization", () => {
  it("normalizes valid category and risk codes to uppercase", () => {
    expect(normalizeRiskCategoryCode(" sec_01 ")).toBe("SEC_01");
    expect(normalizeRiskCode(" rsk-lab01-001 ")).toBe("RSK-LAB01-001");
  });

  it("rejects malformed category and risk codes with 422", () => {
    expect(() => normalizeRiskCategoryCode("a")).toThrow(AppError);
    expect(() => normalizeRiskCategoryCode("-BAD")).toThrow(AppError);
    expect(() => normalizeRiskCode("ab")).toThrow(AppError);
    expect(() => normalizeRiskCode("RSK BAD!")).toThrow(AppError);
  });
});

describe("M4 Risk Domain — Rating Method Validation & Scoring (BR-RULE-13)", () => {
  it("validates a well-formed 5x5 documented matrix and computes all 4 bands deterministically", () => {
    const validated = validateRatingMethodDefinition(VALID_5X5_METHOD);
    expect(validated.formula.thresholds).toHaveLength(4);

    expect(evaluateRiskMatrix(VALID_5X5_METHOD, 1, 4)).toEqual({
      score: 4,
      level: "LOW",
    });
    expect(evaluateRiskMatrix(VALID_5X5_METHOD, 2, 3)).toEqual({
      score: 6,
      level: "MEDIUM",
    });
    expect(evaluateRiskMatrix(VALID_5X5_METHOD, 3, 5)).toEqual({
      score: 15,
      level: "HIGH",
    });
    expect(evaluateRiskMatrix(VALID_5X5_METHOD, 4, 4)).toEqual({
      score: 16,
      level: "CRITICAL",
    });
    expect(evaluateRiskMatrix(VALID_5X5_METHOD, 5, 5)).toEqual({
      score: 25,
      level: "CRITICAL",
    });
  });

  it("rejects out-of-range or non-integer likelihood/impact inputs", () => {
    expect(() => evaluateRiskMatrix(VALID_5X5_METHOD, 0, 3)).toThrow(AppError);
    expect(() => evaluateRiskMatrix(VALID_5X5_METHOD, 6, 3)).toThrow(AppError);
    expect(() => evaluateRiskMatrix(VALID_5X5_METHOD, 2.5, 3)).toThrow(AppError);
    expect(() => evaluateRiskMatrix(VALID_5X5_METHOD, 3, 0)).toThrow(AppError);
    expect(() => evaluateRiskMatrix(VALID_5X5_METHOD, 3, 9)).toThrow(AppError);
  });

  it("rejects invalid rating method definitions (scales, bounds, gaps, overlaps)", () => {
    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        likelihoodScaleJson: [{ score: 1, label: "Only One" }],
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        likelihoodScaleJson: ["bad", "entry"],
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        likelihoodScaleJson: [
          { score: 0, label: "Zero" },
          { score: 1, label: "One" },
        ],
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        likelihoodScaleJson: [
          { score: 1, label: "Dup1" },
          { score: 1, label: "Dup2" },
        ],
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        likelihoodScaleJson: [
          { score: 1, label: "X" },
          { score: 2, label: "Valid" },
        ],
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: null,
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: { ...VALID_5X5_METHOD.matrixFormula, operation: "ADD" },
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: { ...VALID_5X5_METHOD.matrixFormula, maxImpact: 4 },
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: { ...VALID_5X5_METHOD.matrixFormula, thresholds: [] },
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: { ...VALID_5X5_METHOD.matrixFormula, thresholds: ["bad"] },
      }),
    ).toThrow(AppError);

    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: {
          ...VALID_5X5_METHOD.matrixFormula,
          thresholds: [{ level: "UNKNOWN", minScore: 1, maxScore: 25 }],
        },
      }),
    ).toThrow(AppError);

    // Incomplete upper coverage
    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: {
          ...VALID_5X5_METHOD.matrixFormula,
          thresholds: [{ level: "LOW", minScore: 1, maxScore: 20 }],
        },
      }),
    ).toThrow(AppError);

    // Overlapping thresholds
    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: {
          ...VALID_5X5_METHOD.matrixFormula,
          thresholds: [
            { level: "LOW", minScore: 1, maxScore: 10 },
            { level: "HIGH", minScore: 10, maxScore: 25 },
          ],
        },
      }),
    ).toThrow(AppError);

    // Gap between thresholds
    expect(() =>
      validateRatingMethodDefinition({
        ...VALID_5X5_METHOD,
        matrixFormula: {
          ...VALID_5X5_METHOD.matrixFormula,
          thresholds: [
            { level: "LOW", minScore: 1, maxScore: 5 },
            { level: "HIGH", minScore: 7, maxScore: 25 },
          ],
        },
      }),
    ).toThrow(AppError);
  });
});

describe("M4 Risk Domain — Governance Gap Flag (BR-RULE-14)", () => {
  it("flags active risks with no owner or HIGH/CRITICAL risks with zero treatments", () => {
    expect(
      computeGovernanceGapFlag({
        status: "ASSESSED",
        currentLevel: "LOW",
        activeOwnerCount: 0,
        treatmentCount: 0,
      }),
    ).toBe(true);

    expect(
      computeGovernanceGapFlag({
        status: "ASSESSED",
        currentLevel: "HIGH",
        activeOwnerCount: 1,
        treatmentCount: 0,
      }),
    ).toBe(true);

    expect(
      computeGovernanceGapFlag({
        status: "TREATING",
        currentLevel: "CRITICAL",
        activeOwnerCount: 1,
        treatmentCount: 0,
      }),
    ).toBe(true);

    expect(
      computeGovernanceGapFlag({
        status: "ASSESSED",
        currentLevel: "MEDIUM",
        activeOwnerCount: 1,
        treatmentCount: 0,
      }),
    ).toBe(false);

    expect(
      computeGovernanceGapFlag({
        status: "TREATING",
        currentLevel: "CRITICAL",
        activeOwnerCount: 1,
        treatmentCount: 1,
      }),
    ).toBe(false);

    expect(
      computeGovernanceGapFlag({
        status: "CLOSED",
        currentLevel: "CRITICAL",
        activeOwnerCount: 0,
        treatmentCount: 0,
      }),
    ).toBe(false);

    expect(
      computeGovernanceGapFlag({
        status: "ACCEPTED",
        currentLevel: "HIGH",
        activeOwnerCount: 0,
        treatmentCount: 0,
      }),
    ).toBe(false);
  });
});

describe("M4 Risk Domain — State Machines, Acceptance SoD & Treatment Evidence Gate", () => {
  it("enforces valid and invalid risk lifecycle transitions", () => {
    expect(() => assertValidRiskStatusTransition("IDENTIFIED", "IDENTIFIED")).not.toThrow();
    expect(() => assertValidRiskStatusTransition("IDENTIFIED", "ASSESSED")).not.toThrow();
    expect(() => assertValidRiskStatusTransition("ASSESSED", "TREATING")).not.toThrow();
    expect(() => assertValidRiskStatusTransition("TREATING", "MONITORING")).not.toThrow();
    expect(() => assertValidRiskStatusTransition("MONITORING", "CLOSED")).not.toThrow();
    expect(() => assertValidRiskStatusTransition("IDENTIFIED", "CLOSED")).toThrow(AppError);
    expect(() => assertValidRiskStatusTransition("CLOSED", "TREATING")).toThrow(AppError);
  });

  it("enforces SOD-04 and rationale gate on risk acceptance and closure", () => {
    // Non-acceptance transition is a no-op
    expect(() =>
      assertRiskAcceptanceAuthority({
        targetStatus: "TREATING",
        actorRoles: ["LAB_HEAD"],
        actorPermissions: new Set(["m4.risks.update"]),
      }),
    ).not.toThrow();

    // Pure SUPER_ADMIN blocked by SOD-04
    expect(() =>
      assertRiskAcceptanceAuthority({
        targetStatus: "ACCEPTED",
        actorRoles: ["SUPER_ADMIN"],
        actorPermissions: new Set(["m4.risks.read"]),
        rationale: "Penerimaan risiko yang mencoba melewati pemisahan tugas.",
      }),
    ).toThrow(AppError);

    // Technician without m4.risks.accept blocked
    expect(() =>
      assertRiskAcceptanceAuthority({
        targetStatus: "CLOSED",
        actorRoles: ["TECHNICIAN"],
        actorPermissions: new Set(["m4.risks.read"]),
        rationale: "Penutupan risiko oleh teknisi tanpa kewenangan.",
      }),
    ).toThrow(AppError);

    // Short rationale rejected
    expect(() =>
      assertRiskAcceptanceAuthority({
        targetStatus: "ACCEPTED",
        actorRoles: ["GOVERNANCE_MANAGER"],
        actorPermissions: new Set(["m4.risks.accept"]),
        rationale: "pendek",
      }),
    ).toThrow(AppError);

    // Valid GOVERNANCE_MANAGER acceptance passes
    expect(() =>
      assertRiskAcceptanceAuthority({
        targetStatus: "ACCEPTED",
        actorRoles: ["GOVERNANCE_MANAGER"],
        actorPermissions: new Set(["m4.risks.accept"]),
        rationale: "Risiko residual level rendah diterima sesuai toleransi unit lab.",
      }),
    ).not.toThrow();
  });

  it("enforces risk treatment state machine and mandatory evidence gate on COMPLETED", () => {
    expect(() => assertValidTreatmentTransition("PLANNED", "PLANNED")).not.toThrow();
    expect(() => assertValidTreatmentTransition("PLANNED", "IN_PROGRESS")).not.toThrow();
    expect(() => assertValidTreatmentTransition("IN_PROGRESS", "IMPLEMENTED")).not.toThrow();
    expect(() => assertValidTreatmentTransition("IMPLEMENTED", "COMPLETED")).not.toThrow();
    expect(() => assertValidTreatmentTransition("PLANNED", "COMPLETED")).toThrow(AppError);
    expect(() => assertValidTreatmentTransition("COMPLETED", "IN_PROGRESS")).toThrow(AppError);

    expect(() =>
      assertTreatmentCompletionGate({
        nextStatus: "COMPLETED",
        evidenceId: null,
      }),
    ).toThrow(AppError);

    expect(() =>
      assertTreatmentCompletionGate({
        nextStatus: "COMPLETED",
        evidenceId: "11111111-1111-4111-8111-111111111111",
      }),
    ).not.toThrow();

    expect(() =>
      assertTreatmentCompletionGate({
        nextStatus: "IMPLEMENTED",
        evidenceId: null,
      }),
    ).not.toThrow();
  });
});
