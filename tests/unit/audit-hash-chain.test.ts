import { describe, expect, it } from "vitest";
import {
  canonicalizeMetadata,
  computeAuditEntryHash,
  verifyAuditChainEntries,
  type AuditChainEntry,
  type CanonicalAuditPayload,
} from "@/server/infrastructure/audit/hash-chain";

function makeEntry(
  sequenceNo: number,
  prevHash: string | null,
  overrides: Partial<CanonicalAuditPayload> = {},
): AuditChainEntry {
  const payload: CanonicalAuditPayload = {
    sequenceNo: String(sequenceNo),
    prevHash,
    createdAtIso: `2026-12-02T12:00:0${sequenceNo}.000Z`,
    actorId: "00000000-0000-0000-0000-000000000001",
    actorRoleContext: "SUPER_ADMIN",
    action: "USER_CREATED",
    entityType: "User",
    entityId: `00000000-0000-0000-0000-00000000001${sequenceNo}`,
    orgUnitId: "00000000-0000-0000-0000-000000000100",
    correlationId: `corr-${sequenceNo}`,
    metadataJson: { step: sequenceNo },
    dataClassification: "INTERNAL",
    ...overrides,
  };
  return {
    id: `entry-${sequenceNo}`,
    ...payload,
    entryHash: computeAuditEntryHash(payload),
  };
}

describe("F0 Tamper-Evident Audit Hash Chain", () => {
  it("redacts sensitive metadata keys recursively and sorts object keys deterministically", () => {
    const sanitized = canonicalizeMetadata({
      zebra: 1,
      password: "SuperSecretPassword123",
      nested: {
        token: "raw-session-token",
        authorization: "Bearer xyz",
        safeField: "ok",
      },
      apiKey: "key-123",
    }) as Record<string, unknown>;

    expect(Object.keys(sanitized)).toEqual(["apiKey", "nested", "password", "zebra"]);
    expect(sanitized.password).toBe("[REDACTED]");
    expect(sanitized.apiKey).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).token).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).authorization).toBe("[REDACTED]");
    expect((sanitized.nested as Record<string, unknown>).safeField).toBe("ok");
  });

  it("verifies an intact 3-entry sequential hash chain", () => {
    const e1 = makeEntry(1, null);
    const e2 = makeEntry(2, e1.entryHash);
    const e3 = makeEntry(3, e2.entryHash);

    const result = verifyAuditChainEntries([e1, e2, e3]);
    expect(result).toEqual({
      valid: true,
      checkedCount: 3,
      brokenAtSequence: null,
      reason: null,
    });
  });

  it("detects payload tampering on a middle record", () => {
    const e1 = makeEntry(1, null);
    const e2 = makeEntry(2, e1.entryHash);
    const e3 = makeEntry(3, e2.entryHash);

    const tamperedE2: AuditChainEntry = {
      ...e2,
      action: "USER_DELETED_TAMPERED",
    };

    const result = verifyAuditChainEntries([e1, tamperedE2, e3]);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe("2");
    expect(result.reason).toContain("Entry hash mismatch");
  });

  it("detects broken prevHash linkage", () => {
    const e1 = makeEntry(1, null);
    const e2 = makeEntry(2, "0".repeat(64));

    const result = verifyAuditChainEntries([e1, e2]);
    expect(result.valid).toBe(false);
    expect(result.brokenAtSequence).toBe("2");
    expect(result.reason).toContain("Previous hash linkage mismatch");
  });

  it("detects deleted record / sequence gap and reordered entries", () => {
    const e1 = makeEntry(1, null);
    const e2 = makeEntry(2, e1.entryHash);
    const e3 = makeEntry(3, e2.entryHash);

    const gapResult = verifyAuditChainEntries([e1, e3]);
    expect(gapResult.valid).toBe(false);
    expect(gapResult.brokenAtSequence).toBe("3");
    expect(gapResult.reason).toContain("Sequence gap or reordering");

    const reorderedResult = verifyAuditChainEntries([e2, e1]);
    expect(reorderedResult.valid).toBe(false);
    expect(reorderedResult.brokenAtSequence).toBe("2");
  });
});
