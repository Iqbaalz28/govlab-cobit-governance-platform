import { describe, expect, it } from "vitest";
import {
  assertPasswordPolicy,
  hashPassword,
  PASSWORD_MIN_LENGTH,
  validatePasswordPolicy,
  verifyPassword,
} from "@/server/domain/security/password";
import { SlidingWindowRateLimiter } from "@/server/domain/security/rate-limiter";
import { assertSameOriginRequest } from "@/server/domain/security/csrf";
import { AppError } from "@/lib/errors/app-error";

describe("F0 Password Policy & Argon2id Hashing", () => {
  it("accepts strong passwords meeting minimum length and character diversity", () => {
    const res = validatePasswordPolicy("GovLabSecure2026!");
    expect(res.valid).toBe(true);
    expect(res.issues).toHaveLength(0);
    expect(() => assertPasswordPolicy("GovLabSecure2026!")).not.toThrow();
  });

  it("rejects weak passwords (too short, missing uppercase, lowercase, or digit)", () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);

    const shortRes = validatePasswordPolicy("Ab1short");
    expect(shortRes.valid).toBe(false);
    expect(shortRes.issues.length).toBeGreaterThanOrEqual(1);

    const noUpper = validatePasswordPolicy("alllowercase1234");
    expect(noUpper.valid).toBe(false);

    const noLower = validatePasswordPolicy("ALLUPPERCASE1234");
    expect(noLower.valid).toBe(false);

    const noDigit = validatePasswordPolicy("NoDigitsHereAtAll!");
    expect(noDigit.valid).toBe(false);

    expect(() => assertPasswordPolicy("weak")).toThrow(AppError);
  });

  it("hashes password securely (Argon2id/scrypt) and verifies matching vs non-matching passwords", async () => {
    const plain = "GovLab#StrongPass2026";
    const hash = await hashPassword(plain);

    expect(hash).not.toBe(plain);
    expect(hash.includes(plain)).toBe(false);
    expect(
      hash.startsWith("$argon2id$") || hash.startsWith("scrypt$"),
    ).toBe(true);

    expect(await verifyPassword(plain, hash)).toBe(true);
    expect(await verifyPassword("WrongPassword2026", hash)).toBe(false);
    expect(await verifyPassword("", hash)).toBe(false);
  });
});

describe("F0 SlidingWindowRateLimiter (Brute-Force Protection)", () => {
  it("blocks on the 6th failed attempt after 5 failures within 15 minutes and allows after window or reset", () => {
    const limiter = new SlidingWindowRateLimiter(5, 15 * 60 * 1000);
    const key = "127.0.0.1:admin@govlab.local";
    const t0 = 1_700_000_000_000;

    expect(limiter.check(key, t0).allowed).toBe(true);

    for (let i = 0; i < 4; i++) {
      const dec = limiter.recordAttempt(key, t0 + i * 1000);
      expect(dec.allowed).toBe(true);
      expect(dec.remaining).toBe(5 - (i + 1));
    }

    // 5th failure fills the window
    const fifth = limiter.recordAttempt(key, t0 + 4000);
    expect(fifth.allowed).toBe(false);
    expect(fifth.remaining).toBe(0);
    expect(fifth.retryAfterSeconds).toBeGreaterThan(0);

    // 6th check within window is rejected
    const blocked = limiter.check(key, t0 + 60_000);
    expect(blocked.allowed).toBe(false);

    // After 15 minutes + 1ms, window expires and access is restored
    const afterWindow = limiter.check(key, t0 + 15 * 60 * 1000 + 5000);
    expect(afterWindow.allowed).toBe(true);

    // Explicit reset clears the bucket
    limiter.recordAttempt(key, t0 + 16 * 60 * 1000);
    limiter.reset(key);
    expect(limiter.check(key, t0 + 16 * 60 * 1000).remaining).toBe(5);
  });
});

describe("F0 CSRF Same-Origin Protection", () => {
  it("allows safe methods (GET/HEAD/OPTIONS) and matching Origin/Referer", () => {
    const getReq = new Request("http://localhost:3000/api/v1/users", {
      method: "GET",
      headers: { origin: "https://evil.example" },
    });
    expect(() => assertSameOriginRequest(getReq)).not.toThrow();

    const sameOriginPost = new Request("http://localhost:3000/api/v1/users", {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
        host: "localhost:3000",
      },
    });
    expect(() => assertSameOriginRequest(sameOriginPost)).not.toThrow();
  });

  it("rejects cross-origin state-changing requests with 403 CSRF_ORIGIN_MISMATCH", () => {
    const evilPost = new Request("http://localhost:3000/api/v1/users", {
      method: "POST",
      headers: {
        origin: "https://attacker.invalid",
        host: "localhost:3000",
      },
    });
    expect(() => assertSameOriginRequest(evilPost)).toThrow(AppError);
    try {
      assertSameOriginRequest(evilPost);
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).statusCode).toBe(403);
      expect((err as AppError).code).toBe("CSRF_ORIGIN_MISMATCH");
    }
  });
});
