import crypto from "node:crypto";

export interface CanonicalAuditPayload {
  readonly sequenceNo: string;
  readonly prevHash: string | null;
  readonly createdAtIso: string;
  readonly actorId: string | null;
  readonly actorRoleContext: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string | null;
  readonly orgUnitId: string | null;
  readonly correlationId: string;
  readonly metadataJson: unknown;
  readonly dataClassification: string;
}

const SENSITIVE_META_KEYS = new Set([
  "password",
  "passwordhash",
  "token",
  "tokenhash",
  "sessiontoken",
  "secret",
  "apikey",
  "authorization",
  "cookie",
  "databaseurl",
  "evidencecontent",
]);

/**
 * Recursively sanitizes metadata and sorts object keys for deterministic canonical hashing.
 */
export function canonicalizeMetadata(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeMetadata(item));
  }

  const record = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(record).sort()) {
    if (SENSITIVE_META_KEYS.has(key.toLowerCase())) {
      sorted[key] = "[REDACTED]";
    } else {
      sorted[key] = canonicalizeMetadata(record[key]);
    }
  }
  return sorted;
}

export function buildCanonicalAuditString(
  payload: CanonicalAuditPayload,
): string {
  const normalized = {
    sequenceNo: payload.sequenceNo,
    prevHash: payload.prevHash ?? "GENESIS",
    createdAtIso: payload.createdAtIso,
    actorId: payload.actorId ?? null,
    actorRoleContext: payload.actorRoleContext ?? null,
    action: payload.action,
    entityType: payload.entityType,
    entityId: payload.entityId ?? null,
    orgUnitId: payload.orgUnitId ?? null,
    correlationId: payload.correlationId,
    metadataJson: canonicalizeMetadata(payload.metadataJson),
    dataClassification: payload.dataClassification,
  };
  return JSON.stringify(normalized);
}

export function computeAuditEntryHash(payload: CanonicalAuditPayload): string {
  return crypto
    .createHash("sha256")
    .update(buildCanonicalAuditString(payload), "utf8")
    .digest("hex");
}

export interface AuditChainEntry extends CanonicalAuditPayload {
  readonly id: string;
  readonly entryHash: string;
}

export interface AuditChainVerificationResult {
  readonly valid: boolean;
  readonly checkedCount: number;
  readonly brokenAtSequence: string | null;
  readonly reason: string | null;
}

/**
 * Verifies sequence continuity, prevHash linkage, and SHA-256 entryHash integrity
 * across an ordered sequence of audit log entries.
 */
export function verifyAuditChainEntries(
  entries: ReadonlyArray<AuditChainEntry>,
): AuditChainVerificationResult {
  let expectedPrevHash: string | null = null;
  let expectedSequence = BigInt(1);

  for (const entry of entries) {
    const seq = BigInt(entry.sequenceNo);
    if (seq !== expectedSequence) {
      return {
        valid: false,
        checkedCount: entries.length,
        brokenAtSequence: entry.sequenceNo,
        reason: `Sequence gap or reordering detected: expected ${expectedSequence.toString()}, found ${entry.sequenceNo}`,
      };
    }

    if ((entry.prevHash ?? null) !== expectedPrevHash) {
      return {
        valid: false,
        checkedCount: entries.length,
        brokenAtSequence: entry.sequenceNo,
        reason: "Previous hash linkage mismatch",
      };
    }

    const recomputed = computeAuditEntryHash(entry);
    if (recomputed !== entry.entryHash) {
      return {
        valid: false,
        checkedCount: entries.length,
        brokenAtSequence: entry.sequenceNo,
        reason: "Entry hash mismatch (record payload was altered)",
      };
    }

    expectedPrevHash = entry.entryHash;
    expectedSequence += BigInt(1);
  }

  return {
    valid: true,
    checkedCount: entries.length,
    brokenAtSequence: null,
    reason: null,
  };
}
