import { afterEach, describe, expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { resetEnvCache } from "@/lib/config/env";

describe("GET /api/health route handler (Sprint 0)", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
  });

  it("returns 200 degraded with database=not_configured when DATABASE_URL is empty in non-production", async () => {
    process.env.DATABASE_URL = "";
    resetEnvCache();

    const response = await GET();
    const body = (await response.json()) as {
      status: string;
      application: string;
      environment: string;
      liveness: string;
      readiness: string;
      database: string;
      timestamp: string;
    };

    expect(response.status).toBe(200);
    expect(body.application).toBe("GOVLAB");
    expect(body.status).toBe("degraded");
    expect(body.environment).toBe("valid");
    expect(body.liveness).toBe("alive");
    expect(body.readiness).toBe("not_ready");
    expect(body.database).toBe("not_configured");
    expect(response.headers.get("X-Correlation-Id")).toMatch(/^req_/);
  });

  it("returns 503 error when environment configuration is invalid without leaking secrets", async () => {
    process.env.APP_URL = "invalid-url";
    process.env.DATABASE_URL = "mysql://user:TOP_SECRET_99@host/db";
    resetEnvCache();

    const response = await GET();
    const text = await response.text();

    expect(response.status).toBe(503);
    expect(text).not.toContain("TOP_SECRET_99");
    const body = JSON.parse(text) as { status: string; environment: string };
    expect(body.status).toBe("error");
    expect(body.environment).toBe("invalid");
  });
});
