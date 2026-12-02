export interface RateLimitDecision {
  readonly allowed: boolean;
  readonly remaining: number;
  readonly retryAfterSeconds: number;
}

interface BucketEntry {
  timestamps: number[];
}

/**
 * Sliding-window in-memory rate limiter for authentication & sensitive F0 endpoints.
 * Default login policy (design/02_FINAL_SRS.md BR-RULE-02): 5 failed attempts / 15 minutes.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, BucketEntry>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
  ) {}

  check(key: string, nowMs = Date.now()): RateLimitDecision {
    const cutoff = nowMs - this.windowMs;
    const entry = this.buckets.get(key);
    const active = (entry?.timestamps ?? []).filter((ts) => ts > cutoff);

    if (active.length === 0) {
      this.buckets.delete(key);
    } else if (entry) {
      entry.timestamps = active;
    }

    if (active.length >= this.maxAttempts) {
      const oldest = active[0] ?? nowMs;
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + this.windowMs - nowMs) / 1000),
      );
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    return {
      allowed: true,
      remaining: this.maxAttempts - active.length,
      retryAfterSeconds: 0,
    };
  }

  recordAttempt(key: string, nowMs = Date.now()): RateLimitDecision {
    const cutoff = nowMs - this.windowMs;
    const existing = this.buckets.get(key)?.timestamps.filter((ts) => ts > cutoff) ?? [];
    existing.push(nowMs);
    this.buckets.set(key, { timestamps: existing });
    return this.check(key, nowMs);
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  clearAll(): void {
    this.buckets.clear();
  }
}

export const loginFailureRateLimiter = new SlidingWindowRateLimiter(
  5,
  15 * 60 * 1000,
);

export const evidenceUploadRateLimiter = new SlidingWindowRateLimiter(
  20,
  60 * 60 * 1000,
);
