import type {
  PriorityLevel,
  RiskStatus,
  RiskTreatmentStatus,
} from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import type { CanonicalRoleCode } from "@/server/domain/rbac/catalog";
import { assertAdminGovernanceSeparation } from "@/server/domain/rbac/sod-policy";

export interface RiskScaleEntry {
  readonly score: number;
  readonly label: string;
  readonly description?: string;
}

export interface RiskMatrixThreshold {
  readonly level: PriorityLevel;
  readonly minScore: number;
  readonly maxScore: number;
}

export interface RiskMatrixFormula {
  readonly operation: "MULTIPLY";
  readonly minLikelihood: number;
  readonly maxLikelihood: number;
  readonly minImpact: number;
  readonly maxImpact: number;
  readonly thresholds: ReadonlyArray<RiskMatrixThreshold>;
}

const VALID_PRIORITY_LEVELS: ReadonlySet<string> = new Set([
  "LOW",
  "MEDIUM",
  "HIGH",
  "CRITICAL",
]);

const RISK_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
const CATEGORY_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;

export function normalizeRiskCategoryCode(raw: string): string {
  const normalized = raw.trim().toUpperCase();
  if (!CATEGORY_CODE_PATTERN.test(normalized)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RISK_CATEGORY_CODE",
      message:
        "Kode kategori risiko harus 2-32 karakter huruf besar, angka, tanda hubung, atau garis bawah.",
      details: [{ field: "code", issue: "Format kode kategori risiko tidak valid" }],
    });
  }
  return normalized;
}

export function normalizeRiskCode(raw: string): string {
  const normalized = raw.trim().toUpperCase();
  if (!RISK_CODE_PATTERN.test(normalized)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RISK_CODE",
      message:
        "Kode risiko harus 3-32 karakter huruf besar, angka, tanda hubung, atau garis bawah (mis. RSK-LAB01-001).",
      details: [{ field: "riskCode", issue: "Format kode risiko tidak valid" }],
    });
  }
  return normalized;
}

function parseScaleEntries(
  raw: unknown,
  fieldName: "likelihoodScaleJson" | "impactScaleJson",
): ReadonlyArray<RiskScaleEntry> {
  if (!Array.isArray(raw) || raw.length < 2) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RATING_METHOD",
      message: `Skala ${fieldName} wajib berupa array minimal 2 tingkat skor.`,
      details: [{ field: fieldName, issue: "Minimal 2 tingkat skala diperlukan" }],
    });
  }

  const seenScores = new Set<number>();
  const parsed: RiskScaleEntry[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RATING_METHOD",
        message: `Setiap entri skala ${fieldName} wajib berupa objek { score, label }.`,
      });
    }
    const rec = item as Record<string, unknown>;
    const score = rec.score;
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    const description =
      typeof rec.description === "string" ? rec.description.trim() : undefined;

    if (typeof score !== "number" || !Number.isInteger(score) || score < 1) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RATING_METHOD",
        message: `Skor pada ${fieldName} wajib bilangan bulat >= 1.`,
      });
    }
    if (seenScores.has(score)) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RATING_METHOD",
        message: `Terdapat duplikasi skor (${score}) pada ${fieldName}.`,
      });
    }
    if (label.length < 2) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RATING_METHOD",
        message: `Label pada ${fieldName} untuk skor ${score} wajib minimal 2 karakter.`,
      });
    }
    seenScores.add(score);
    parsed.push({
      score,
      label,
      ...(description ? { description } : {}),
    });
  }

  return parsed.sort((a, b) => a.score - b.score);
}

/**
 * Validates a RiskRatingMethod definition according to BR-RULE-13.
 * Ensures explicit documented scales and contiguous non-overlapping thresholds.
 */
export function validateRatingMethodDefinition(params: {
  readonly likelihoodScaleJson: unknown;
  readonly impactScaleJson: unknown;
  readonly matrixFormula: unknown;
}): {
  readonly likelihoodScale: ReadonlyArray<RiskScaleEntry>;
  readonly impactScale: ReadonlyArray<RiskScaleEntry>;
  readonly formula: RiskMatrixFormula;
} {
  const likelihoodScale = parseScaleEntries(
    params.likelihoodScaleJson,
    "likelihoodScaleJson",
  );
  const impactScale = parseScaleEntries(
    params.impactScaleJson,
    "impactScaleJson",
  );

  if (!params.matrixFormula || typeof params.matrixFormula !== "object") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RATING_METHOD",
      message: "matrixFormula wajib berupa objek formula terdokumentasi.",
    });
  }

  const rawFormula = params.matrixFormula as Record<string, unknown>;
  if (rawFormula.operation !== "MULTIPLY") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RATING_METHOD",
      message: "Operasi matrixFormula yang didukung adalah MULTIPLY (likelihood x impact).",
    });
  }

  const minLikelihood = likelihoodScale[0]!.score;
  const maxLikelihood = likelihoodScale[likelihoodScale.length - 1]!.score;
  const minImpact = impactScale[0]!.score;
  const maxImpact = impactScale[impactScale.length - 1]!.score;

  if (
    rawFormula.minLikelihood !== minLikelihood ||
    rawFormula.maxLikelihood !== maxLikelihood ||
    rawFormula.minImpact !== minImpact ||
    rawFormula.maxImpact !== maxImpact
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RATING_METHOD",
      message:
        "Batas min/max likelihood dan impact pada matrixFormula harus selaras dengan skala yang didokumentasikan.",
    });
  }

  if (!Array.isArray(rawFormula.thresholds) || rawFormula.thresholds.length === 0) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RATING_METHOD",
      message: "matrixFormula.thresholds wajib memuat minimal satu ambang batas level risiko.",
    });
  }

  const thresholds: RiskMatrixThreshold[] = [];
  for (const t of rawFormula.thresholds) {
    if (!t || typeof t !== "object") {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RATING_METHOD",
        message: "Setiap threshold wajib berupa objek { level, minScore, maxScore }.",
      });
    }
    const rec = t as Record<string, unknown>;
    if (
      typeof rec.level !== "string" ||
      !VALID_PRIORITY_LEVELS.has(rec.level) ||
      typeof rec.minScore !== "number" ||
      !Number.isInteger(rec.minScore) ||
      typeof rec.maxScore !== "number" ||
      !Number.isInteger(rec.maxScore) ||
      rec.minScore < 1 ||
      rec.maxScore < rec.minScore
    ) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RATING_METHOD",
        message: "Definisi threshold tidak valid (level atau rentang skor tidak konsisten).",
      });
    }
    thresholds.push({
      level: rec.level as PriorityLevel,
      minScore: rec.minScore,
      maxScore: rec.maxScore,
    });
  }

  const sortedThresholds = [...thresholds].sort((a, b) => a.minScore - b.minScore);
  const minPossible = minLikelihood * minImpact;
  const maxPossible = maxLikelihood * maxImpact;

  if (
    sortedThresholds[0]!.minScore > minPossible ||
    sortedThresholds[sortedThresholds.length - 1]!.maxScore < maxPossible
  ) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RATING_METHOD",
      message: `Ambang batas harus mencakup seluruh rentang skor ${minPossible}..${maxPossible}.`,
    });
  }

  for (let i = 1; i < sortedThresholds.length; i++) {
    const prev = sortedThresholds[i - 1]!;
    const curr = sortedThresholds[i]!;
    if (curr.minScore <= prev.maxScore) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RATING_METHOD",
        message: `Ambang batas skor tumpang tindih antara ${prev.level} (${prev.minScore}-${prev.maxScore}) dan ${curr.level} (${curr.minScore}-${curr.maxScore}).`,
      });
    }
    if (curr.minScore > prev.maxScore + 1) {
      throw new AppError({
        statusCode: 422,
        code: "INVALID_RATING_METHOD",
        message: `Terdapat celah ambang batas skor antara ${prev.maxScore} dan ${curr.minScore}.`,
      });
    }
  }

  return {
    likelihoodScale,
    impactScale,
    formula: {
      operation: "MULTIPLY",
      minLikelihood,
      maxLikelihood,
      minImpact,
      maxImpact,
      thresholds: sortedThresholds,
    },
  };
}

/**
 * BR-RULE-13: Deterministic server-side risk scoring using the active RiskRatingMethod.
 */
export function evaluateRiskMatrix(
  method: {
    readonly likelihoodScaleJson: unknown;
    readonly impactScaleJson: unknown;
    readonly matrixFormula: unknown;
  },
  likelihood: number,
  impact: number,
): { readonly score: number; readonly level: PriorityLevel } {
  const { likelihoodScale, impactScale, formula } =
    validateRatingMethodDefinition(method);

  if (!Number.isInteger(likelihood) || !likelihoodScale.some((s) => s.score === likelihood)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RISK_SCORE_INPUT",
      message: `Nilai likelihood (${likelihood}) di luar skala metode penilaian aktif (${formula.minLikelihood}-${formula.maxLikelihood}).`,
      details: [{ field: "likelihood", issue: "Di luar skala metode penilaian aktif" }],
    });
  }

  if (!Number.isInteger(impact) || !impactScale.some((s) => s.score === impact)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RISK_SCORE_INPUT",
      message: `Nilai impact (${impact}) di luar skala metode penilaian aktif (${formula.minImpact}-${formula.maxImpact}).`,
      details: [{ field: "impact", issue: "Di luar skala metode penilaian aktif" }],
    });
  }

  const score = likelihood * impact;
  const matched = formula.thresholds.find(
    (t) => score >= t.minScore && score <= t.maxScore,
  );
  if (!matched) {
    throw new AppError({
      statusCode: 422,
      code: "RATING_THRESHOLD_NOT_FOUND",
      message: `Skor risiko ${score} tidak cocok dengan ambang batas metode penilaian.`,
    });
  }

  return { score, level: matched.level };
}

/**
 * BR-RULE-14: Incomplete Risk Gap Flagging.
 * Active risks without an active risk owner OR HIGH/CRITICAL risks with 0 treatments
 * must be flagged is_governance_gap = true.
 */
export function computeGovernanceGapFlag(params: {
  readonly status: RiskStatus;
  readonly currentLevel: PriorityLevel;
  readonly activeOwnerCount: number;
  readonly treatmentCount: number;
}): boolean {
  if (params.status === "CLOSED" || params.status === "ACCEPTED") {
    return false;
  }
  if (params.activeOwnerCount <= 0) {
    return true;
  }
  if (
    (params.currentLevel === "HIGH" || params.currentLevel === "CRITICAL") &&
    params.treatmentCount <= 0
  ) {
    return true;
  }
  return false;
}

const ALLOWED_RISK_TRANSITIONS: Readonly<
  Record<RiskStatus, ReadonlyArray<RiskStatus>>
> = {
  IDENTIFIED: ["ASSESSED", "TREATING"],
  ASSESSED: ["TREATING", "MONITORING", "ACCEPTED", "CLOSED"],
  TREATING: ["MONITORING", "ACCEPTED", "CLOSED"],
  MONITORING: ["TREATING", "CLOSED", "ACCEPTED"],
  CLOSED: ["MONITORING"],
  ACCEPTED: ["MONITORING", "TREATING"],
};

export function assertValidRiskStatusTransition(
  from: RiskStatus,
  to: RiskStatus,
): void {
  if (from === to) {
    return;
  }
  const allowed = ALLOWED_RISK_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_RISK_STATUS_TRANSITION",
      message: `Transisi status risiko dari ${from} ke ${to} tidak diizinkan.`,
      details: [{ field: "status", issue: `Diizinkan dari ${from}: ${allowed.join(", ")}` }],
    });
  }
}

/**
 * Governance approval gate for ACCEPTED / CLOSED risk decisions (SOD-04 compliant).
 */
export function assertRiskAcceptanceAuthority(params: {
  readonly targetStatus: RiskStatus;
  readonly actorRoles: ReadonlyArray<CanonicalRoleCode>;
  readonly actorPermissions: ReadonlySet<string>;
  readonly rationale?: string | null;
}): void {
  if (params.targetStatus !== "ACCEPTED" && params.targetStatus !== "CLOSED") {
    return;
  }

  assertAdminGovernanceSeparation({
    actorRoles: params.actorRoles,
    action: "risk.accept",
  });

  if (!params.actorPermissions.has("m4.risks.accept")) {
    throw new AppError({
      statusCode: 403,
      code: "RISK_ACCEPTANCE_FORBIDDEN",
      message:
        "Hanya Governance Manager atau Lab Head berwenang yang dapat menyetujui penerimaan atau penutupan risiko.",
    });
  }

  if (!params.rationale || params.rationale.trim().length < 10) {
    throw new AppError({
      statusCode: 422,
      code: "RISK_RATIONALE_REQUIRED",
      message: `Perubahan status risiko ke ${params.targetStatus} wajib menyertakan alasan terdokumentasi minimal 10 karakter.`,
      details: [{ field: "rationale", issue: "Minimal 10 karakter diperlukan" }],
    });
  }
}

const ALLOWED_TREATMENT_TRANSITIONS: Readonly<
  Record<RiskTreatmentStatus, ReadonlyArray<RiskTreatmentStatus>>
> = {
  PLANNED: ["IN_PROGRESS", "DEFERRED", "ACCEPTED"],
  IN_PROGRESS: ["IMPLEMENTED", "DEFERRED", "ACCEPTED"],
  IMPLEMENTED: ["MONITORING", "COMPLETED", "IN_PROGRESS"],
  MONITORING: ["COMPLETED", "IN_PROGRESS", "DEFERRED"],
  DEFERRED: ["PLANNED", "IN_PROGRESS"],
  COMPLETED: [],
  ACCEPTED: [],
};

export function assertValidTreatmentTransition(
  from: RiskTreatmentStatus,
  to: RiskTreatmentStatus,
): void {
  if (from === to) {
    return;
  }
  const allowed = ALLOWED_TREATMENT_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TREATMENT_STATUS_TRANSITION",
      message: `Transisi status treatment dari ${from} ke ${to} tidak diizinkan.`,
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
 * Mandatory Evidence Gate for Risk Treatment Completion (SRS Section 5 & API Spec 2.5).
 */
export function assertTreatmentCompletionGate(params: {
  readonly nextStatus: RiskTreatmentStatus;
  readonly evidenceId: string | null | undefined;
}): void {
  if (params.nextStatus === "COMPLETED" && !params.evidenceId) {
    throw new AppError({
      statusCode: 422,
      code: "TREATMENT_EVIDENCE_REQUIRED",
      message:
        "Status treatment COMPLETED wajib menautkan bukti privat (evidence_id) yang valid.",
      details: [{ field: "evidenceId", issue: "Bukti penyelesaian wajib ditautkan" }],
    });
  }
}
