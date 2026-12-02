import { afterEach, describe, expect, it } from "vitest";
import { getEnv, parseEnv, resetEnvCache } from "@/lib/config/env";

describe("Environment configuration validation (Sprint 0)", () => {
  afterEach(() => {
    resetEnvCache();
  });

  it("accepts valid development defaults when DATABASE_URL is omitted", () => {
    const result = parseEnv({
      NODE_ENV: "development",
      APP_URL: "http://localhost:3000",
      CASE_STUDY_MODE: "MODE_B",
      DEFAULT_DATA_CLASSIFICATION: "SYNTHETIC_DEMO",
      STORAGE_DRIVER: "local-private",
      STORAGE_ROOT: "./storage_private_dev",
    });

    expect(result.ok).toBe(true);
    expect(result.data?.CASE_STUDY_MODE).toBe("MODE_B");
    expect(result.data?.DEFAULT_DATA_CLASSIFICATION).toBe("SYNTHETIC_DEMO");
    expect(result.data?.DATABASE_URL).toBe("");
    expect(result.data?.MAX_UPLOAD_BYTES).toBe(10_485_760);
  });

  it("accepts valid production configuration with PostgreSQL DATABASE_URL", () => {
    const result = parseEnv({
      NODE_ENV: "production",
      APP_URL: "https://govlab.example.edu",
      DATABASE_URL: "postgresql://govlab_app:placeholder@db:5432/govlab_prod",
      CASE_STUDY_MODE: "MODE_A",
      DEFAULT_DATA_CLASSIFICATION: "REAL",
      STORAGE_DRIVER: "local-private",
      STORAGE_ROOT: "/var/govlab/storage",
    });

    expect(result.ok).toBe(true);
    expect(result.data?.NODE_ENV).toBe("production");
    expect(result.data?.DEFAULT_DATA_CLASSIFICATION).toBe("REAL");
  });

  it("rejects production startup when DATABASE_URL is empty", () => {
    const result = parseEnv({
      NODE_ENV: "production",
      APP_URL: "https://govlab.example.edu",
      DATABASE_URL: "",
    });

    expect(result.ok).toBe(false);
    expect(result.issues?.some((i) => i.path === "DATABASE_URL")).toBe(true);
  });

  it("rejects non-PostgreSQL DATABASE_URL schemes without echoing credentials", () => {
    const fakeSecret = "SUPER_SECRET_PASS_999";
    const result = parseEnv({
      NODE_ENV: "development",
      DATABASE_URL: `mysql://root:${fakeSecret}@localhost:3306/govlab`,
    });

    expect(result.ok).toBe(false);
    const serialized = JSON.stringify(result.issues ?? []);
    expect(serialized).not.toContain(fakeSecret);
  });

  it("rejects STORAGE_ROOT inside public/ web root", () => {
    const direct = parseEnv({ STORAGE_ROOT: "./public/uploads" });
    const nested = parseEnv({ STORAGE_ROOT: "app/public/evidence" });

    expect(direct.ok).toBe(false);
    expect(nested.ok).toBe(false);
  });

  it("rejects MODE_B combined with REAL data classification", () => {
    const result = parseEnv({
      CASE_STUDY_MODE: "MODE_B",
      DEFAULT_DATA_CLASSIFICATION: "REAL",
    });

    expect(result.ok).toBe(false);
    expect(
      result.issues?.some((i) => i.path === "DEFAULT_DATA_CLASSIFICATION"),
    ).toBe(true);
  });

  it("rejects invalid APP_URL and oversized MAX_UPLOAD_BYTES", () => {
    const result = parseEnv({
      APP_URL: "not-a-valid-url",
      MAX_UPLOAD_BYTES: "20000000",
    });

    expect(result.ok).toBe(false);
    expect(result.issues?.some((i) => i.path === "APP_URL")).toBe(true);
    expect(result.issues?.some((i) => i.path === "MAX_UPLOAD_BYTES")).toBe(true);
  });

  it("getEnv returns validated object in test environment", () => {
    const env = getEnv();
    expect(env.APP_TIMEZONE).toBe("Asia/Jakarta");
  });
});
