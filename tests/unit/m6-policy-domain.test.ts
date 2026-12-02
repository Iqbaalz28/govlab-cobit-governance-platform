import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors/app-error";
import {
  assertDocumentVersionAccess,
  assertDraftEditableStatus,
  assertNewVersionStrictlyIncreases,
  assertPolicyApprovalAuthority,
  assertPolicyPublicationAuthority,
  assertPolicyReviewAuthority,
  assertValidLifecycleDates,
  assertValidVersionTransition,
  compareVersionNumbers,
  computeVersionMonitorStatus,
  formatDocumentCode,
  formatPolicyCode,
  hasPrivilegedGovernanceOrAuditRead,
  isVersionVisibleToGeneralUser,
  parseVersionNumber,
  suggestNextMajorVersion,
  suggestNextMinorVersion,
} from "@/server/domain/m6/policy-rules";

describe("M6 Domain Rules — policy-rules.ts (100% pure logic)", () => {
  it("formats POL-YYYY-NNNN and DOC-YYYY-NNNN codes and rejects invalid sequences", () => {
    expect(formatPolicyCode(2026, 1)).toBe("POL-2026-0001");
    expect(formatDocumentCode(2026, 42)).toBe("DOC-2026-0042");
    expect(() => formatPolicyCode(2026, 0)).toThrow(AppError);
    expect(() => formatDocumentCode(2026, -3)).toThrow(AppError);
  });

  it("parses, compares, suggests, and validates monotonic major.minor versions", () => {
    expect(parseVersionNumber(" 1.0 ")).toEqual({ major: 1, minor: 0 });
    expect(() => parseVersionNumber("v1")).toThrow(AppError);
    expect(() => parseVersionNumber("1.0.0")).toThrow(AppError);

    expect(compareVersionNumbers("1.0", "1.1")).toBeLessThan(0);
    expect(compareVersionNumbers("2.0", "1.9")).toBeGreaterThan(0);
    expect(compareVersionNumbers("1.2", "1.2")).toBe(0);

    expect(suggestNextMinorVersion("1.2")).toBe("1.3");
    expect(suggestNextMajorVersion("1.2")).toBe("2.0");

    expect(() =>
      assertNewVersionStrictlyIncreases("1.1", ["1.0"]),
    ).not.toThrow();
    expect(() =>
      assertNewVersionStrictlyIncreases("2.0", ["1.0", "1.1"]),
    ).not.toThrow();
    expect(() =>
      assertNewVersionStrictlyIncreases("1.1", ["1.0", "1.1"]),
    ).toThrow(/sudah terdaftar/);
    expect(() =>
      assertNewVersionStrictlyIncreases("1.0", ["1.1"]),
    ).toThrow(/lebih besar/);
  });

  it("enforces PolicyVersionStatus state transitions & draft editability", () => {
    expect(() => assertValidVersionTransition("DRAFT", "IN_REVIEW")).not.toThrow();
    expect(() =>
      assertValidVersionTransition("IN_REVIEW", "REVISION_REQUIRED"),
    ).not.toThrow();
    expect(() =>
      assertValidVersionTransition("REVISION_REQUIRED", "IN_REVIEW"),
    ).not.toThrow();
    expect(() =>
      assertValidVersionTransition("IN_REVIEW", "APPROVED"),
    ).not.toThrow();
    expect(() =>
      assertValidVersionTransition("APPROVED", "PUBLISHED"),
    ).not.toThrow();
    expect(() =>
      assertValidVersionTransition("PUBLISHED", "SUPERSEDED"),
    ).not.toThrow();
    expect(() =>
      assertValidVersionTransition("PUBLISHED", "RETIRED"),
    ).not.toThrow();

    // Forbidden shortcuts
    expect(() => assertValidVersionTransition("DRAFT", "PUBLISHED")).toThrow(
      AppError,
    );
    expect(() => assertValidVersionTransition("DRAFT", "APPROVED")).toThrow(
      AppError,
    );
    expect(() => assertValidVersionTransition("REJECTED", "DRAFT")).toThrow(
      AppError,
    );
    expect(() => assertValidVersionTransition("RETIRED", "PUBLISHED")).toThrow(
      AppError,
    );
    expect(() => assertValidVersionTransition("DRAFT", "DRAFT")).toThrow(
      AppError,
    );

    expect(() => assertDraftEditableStatus("DRAFT")).not.toThrow();
    expect(() => assertDraftEditableStatus("REVISION_REQUIRED")).not.toThrow();
    expect(() => assertDraftEditableStatus("PUBLISHED")).toThrow(AppError);
  });

  it("validates effectiveAt, reviewDueAt, expiresAt dates and computes distinct review/expiry badges", () => {
    const t0 = new Date("2026-01-01T00:00:00Z");
    const t1 = new Date("2026-06-01T00:00:00Z");
    const t2 = new Date("2026-12-31T00:00:00Z");

    expect(() =>
      assertValidLifecycleDates({
        effectiveAt: t0,
        reviewDueAt: t1,
        expiresAt: t2,
      }),
    ).not.toThrow();

    expect(() =>
      assertValidLifecycleDates({ effectiveAt: t1, expiresAt: t0 }),
    ).toThrow(/kedaluwarsa/i);
    expect(() =>
      assertValidLifecycleDates({ effectiveAt: t1, reviewDueAt: t0 }),
    ).toThrow(/peninjauan/i);

    expect(
      computeVersionMonitorStatus({
        status: "RETIRED",
        now: t1,
      }),
    ).toBe("RETIRED");
    expect(
      computeVersionMonitorStatus({
        status: "SUPERSEDED",
        now: t1,
      }),
    ).toBe("SUPERSEDED");
    expect(
      computeVersionMonitorStatus({
        status: "DRAFT",
        now: t1,
      }),
    ).toBe("UNPUBLISHED");
    expect(
      computeVersionMonitorStatus({
        status: "PUBLISHED",
        effectiveAt: t2,
        now: t1,
      }),
    ).toBe("NOT_YET_EFFECTIVE");
    expect(
      computeVersionMonitorStatus({
        status: "PUBLISHED",
        effectiveAt: t0,
        reviewDueAt: t0,
        expiresAt: t2,
        now: t1,
      }),
    ).toBe("REVIEW_DUE");
    expect(
      computeVersionMonitorStatus({
        status: "PUBLISHED",
        effectiveAt: t0,
        reviewDueAt: t0,
        expiresAt: t1,
        now: t2,
      }),
    ).toBe("EXPIRED");
    expect(
      computeVersionMonitorStatus({
        status: "PUBLISHED",
        effectiveAt: t0,
        reviewDueAt: t2,
        expiresAt: t2,
        now: t1,
      }),
    ).toBe("ACTIVE_PUBLISHED");
  });

  it("enforces SOD-03, SOD-04, mandatory comments, and SHA-256 checksum binding across review/approve/publish", () => {
    const hashA = "a".repeat(64);
    const hashB = "b".repeat(64);

    // Review authority
    expect(() =>
      assertPolicyReviewAuthority({
        actorRoles: ["GOVERNANCE_MANAGER"],
        comment: "Lolos tinjauan teknis",
      }),
    ).not.toThrow();
    expect(() =>
      assertPolicyReviewAuthority({
        actorRoles: ["INTERNAL_AUDITOR"],
        comment: "Auditor mencoba review",
      }),
    ).toThrow(/read-only/i);
    expect(() =>
      assertPolicyReviewAuthority({
        actorRoles: ["SUPER_ADMIN"],
        comment: "Admin mencoba review",
      }),
    ).toThrow(/Super Admin/i);
    expect(() =>
      assertPolicyReviewAuthority({
        actorRoles: ["LAB_HEAD"],
        comment: "ok",
      }),
    ).toThrow(/Minimal 5|minimal terdiri/i);

    // Approval authority
    expect(() =>
      assertPolicyApprovalAuthority({
        actorRoles: ["LAB_HEAD"],
        comment: "Disetujui secara resmi sesuai tata kelola laboratorium.",
        expectedChecksum: hashA,
        actualChecksum: hashA,
      }),
    ).not.toThrow();
    expect(() =>
      assertPolicyApprovalAuthority({
        actorRoles: ["SUPER_ADMIN"],
        comment: "Mencoba approve lewat super admin",
        expectedChecksum: hashA,
        actualChecksum: hashA,
      }),
    ).toThrow(/Super Admin/i);
    expect(() =>
      assertPolicyApprovalAuthority({
        actorRoles: ["INTERNAL_AUDITOR"],
        comment: "Mencoba approve lewat auditor",
        expectedChecksum: hashA,
        actualChecksum: hashA,
      }),
    ).toThrow(/read-only/i);
    expect(() =>
      assertPolicyApprovalAuthority({
        actorRoles: ["GOVERNANCE_MANAGER"],
        comment: "Singkat",
        expectedChecksum: hashA,
        actualChecksum: hashA,
      }),
    ).toThrow(/minimal 10/i);
    expect(() =>
      assertPolicyApprovalAuthority({
        actorRoles: ["GOVERNANCE_MANAGER"],
        comment: "Checksum berbeda harus ditolak dengan tegas.",
        expectedChecksum: hashA,
        actualChecksum: hashB,
      }),
    ).toThrow(/Checksum/i);

    // Publication authority
    const past = new Date("2025-01-01T00:00:00Z");
    const now = new Date("2026-06-01T00:00:00Z");
    const future = new Date("2027-01-01T00:00:00Z");

    expect(() =>
      assertPolicyPublicationAuthority({
        actorRoles: ["GOVERNANCE_MANAGER"],
        status: "APPROVED",
        effectiveAt: past,
        expiresAt: future,
        expectedChecksum: hashA,
        actualChecksum: hashA,
        now,
      }),
    ).not.toThrow();

    expect(() =>
      assertPolicyPublicationAuthority({
        actorRoles: ["SUPER_ADMIN"],
        status: "APPROVED",
        effectiveAt: past,
        expiresAt: future,
        expectedChecksum: hashA,
        actualChecksum: hashA,
        now,
      }),
    ).toThrow(/Super Admin/i);

    expect(() =>
      assertPolicyPublicationAuthority({
        actorRoles: ["GOVERNANCE_MANAGER"],
        status: "IN_REVIEW",
        expectedChecksum: hashA,
        actualChecksum: hashA,
        now,
      }),
    ).toThrow(/Transisi status/);

    expect(() =>
      assertPolicyPublicationAuthority({
        actorRoles: ["GOVERNANCE_MANAGER"],
        status: "APPROVED",
        effectiveAt: past,
        expiresAt: past,
        expectedChecksum: hashA,
        actualChecksum: hashA,
        now,
      }),
    ).toThrow(/kedaluwarsa/);

    expect(() =>
      assertPolicyPublicationAuthority({
        actorRoles: ["GOVERNANCE_MANAGER"],
        status: "APPROVED",
        effectiveAt: past,
        expiresAt: future,
        expectedChecksum: hashA,
        actualChecksum: hashB,
        now,
      }),
    ).toThrow(/SHA-256/i);
  });

  it("enforces Publication Gate and sensitivity visibility matrix across roles", () => {
    const past = new Date("2026-01-01T00:00:00Z");
    const now = new Date("2026-06-01T00:00:00Z");
    const future = new Date("2027-01-01T00:00:00Z");

    expect(hasPrivilegedGovernanceOrAuditRead(["INTERNAL_AUDITOR"])).toBe(true);
    expect(hasPrivilegedGovernanceOrAuditRead(["TECHNICIAN"])).toBe(false);
    expect(hasPrivilegedGovernanceOrAuditRead(["REQUESTER"])).toBe(false);

    // REQUESTER can access PUBLISHED ACTIVE PUBLIC_INTERNAL effective non-expired
    expect(
      isVersionVisibleToGeneralUser({
        policyStatus: "ACTIVE",
        documentStatus: "ACTIVE",
        versionStatus: "PUBLISHED",
        sensitivityLevel: "PUBLIC_INTERNAL",
        effectiveAt: past,
        expiresAt: future,
        actorRoles: ["REQUESTER"],
        now,
      }),
    ).toBe(true);

    // REQUESTER blocked on RESTRICTED, CONFIDENTIAL, DRAFT, future effectiveAt, expired, RETIRED
    expect(
      isVersionVisibleToGeneralUser({
        policyStatus: "ACTIVE",
        documentStatus: "ACTIVE",
        versionStatus: "PUBLISHED",
        sensitivityLevel: "RESTRICTED",
        effectiveAt: past,
        expiresAt: future,
        actorRoles: ["REQUESTER"],
        now,
      }),
    ).toBe(false);
    expect(
      isVersionVisibleToGeneralUser({
        policyStatus: "ACTIVE",
        documentStatus: "ACTIVE",
        versionStatus: "PUBLISHED",
        sensitivityLevel: "CONFIDENTIAL",
        effectiveAt: past,
        expiresAt: future,
        actorRoles: ["TECHNICIAN"],
        now,
      }),
    ).toBe(false);
    expect(
      isVersionVisibleToGeneralUser({
        policyStatus: "ACTIVE",
        documentStatus: "ACTIVE",
        versionStatus: "PUBLISHED",
        sensitivityLevel: "RESTRICTED",
        effectiveAt: past,
        expiresAt: future,
        actorRoles: ["TECHNICIAN"],
        now,
      }),
    ).toBe(true);
    expect(() =>
      assertDocumentVersionAccess({
        policyStatus: "ACTIVE",
        documentStatus: "ACTIVE",
        versionStatus: "DRAFT",
        sensitivityLevel: "PUBLIC_INTERNAL",
        actorRoles: ["REQUESTER"],
        now,
      }),
    ).toThrow(/PUBLISHED/);
    expect(() =>
      assertDocumentVersionAccess({
        policyStatus: "ACTIVE",
        documentStatus: "ACTIVE",
        versionStatus: "PUBLISHED",
        sensitivityLevel: "PUBLIC_INTERNAL",
        effectiveAt: future,
        actorRoles: ["TECHNICIAN"],
        now,
      }),
    ).toThrow(AppError);
    expect(() =>
      assertDocumentVersionAccess({
        policyStatus: "ACTIVE",
        documentStatus: "ACTIVE",
        versionStatus: "PUBLISHED",
        sensitivityLevel: "PUBLIC_INTERNAL",
        effectiveAt: past,
        expiresAt: past,
        actorRoles: ["REQUESTER"],
        now,
      }),
    ).toThrow(AppError);
  });
});
