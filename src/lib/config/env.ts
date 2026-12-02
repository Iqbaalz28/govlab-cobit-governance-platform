import path from "node:path";
import * as z from "zod";

const postgresUrlSchema = z
  .string()
  .trim()
  .refine(
    (value) =>
      value.length === 0 ||
      value.startsWith("postgresql://") ||
      value.startsWith("postgres://"),
    {
      message:
        "DATABASE_URL must be empty or use the postgresql:// or postgres:// scheme",
    },
  );

const storageRootSchema = z
  .string()
  .trim()
  .min(1, "STORAGE_ROOT must not be empty")
  .refine(
    (value) => {
      const normalized = path.posix
        .normalize(value.replaceAll("\\", "/"))
        .toLowerCase();
      return (
        normalized !== "public" &&
        !normalized.startsWith("public/") &&
        !normalized.includes("/public/") &&
        !normalized.endsWith("/public")
      );
    },
    {
      message:
        "STORAGE_ROOT must point outside the public/ web root for evidence security",
    },
  );

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    APP_URL: z
      .string()
      .trim()
      .url("APP_URL must be a valid http(s) URL")
      .default("http://localhost:3000"),
    APP_TIMEZONE: z.string().trim().min(1).default("Asia/Jakarta"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
      .default("info"),
    DATABASE_URL: postgresUrlSchema.optional().default(""),
    CASE_STUDY_MODE: z.enum(["MODE_A", "MODE_B"]).default("MODE_B"),
    DEFAULT_DATA_CLASSIFICATION: z
      .enum(["REAL", "TEST", "SYNTHETIC_DEMO"])
      .default("SYNTHETIC_DEMO"),
    STORAGE_DRIVER: z.enum(["local-private", "s3"]).default("local-private"),
    STORAGE_ROOT: storageRootSchema.default("./storage_private_dev"),
    MAX_UPLOAD_BYTES: z.coerce
      .number()
      .int()
      .positive()
      .max(10_485_760, "MAX_UPLOAD_BYTES must not exceed 10 MB (10485760 bytes)")
      .default(10_485_760),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === "production" && data.DATABASE_URL.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DATABASE_URL"],
        message: "DATABASE_URL is required when NODE_ENV=production",
      });
    }
    if (
      data.CASE_STUDY_MODE === "MODE_B" &&
      data.DEFAULT_DATA_CLASSIFICATION === "REAL"
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DEFAULT_DATA_CLASSIFICATION"],
        message:
          "MODE_B (structured simulation) must not default to REAL data classification",
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

export interface EnvValidationResult {
  readonly ok: boolean;
  readonly data?: AppEnv;
  readonly issues?: ReadonlyArray<{ path: string; message: string }>;
}

/**
 * Validates raw process environment variables without exposing secret values in error messages.
 */
export function parseEnv(
  rawEnv: Readonly<Record<string, string | undefined>>,
): EnvValidationResult {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join(".") || "env",
        message: issue.message,
      })),
    };
  }
  return { ok: true, data: result.data };
}

let cachedEnv: AppEnv | null = null;

/**
 * Returns validated application environment configuration and fails safely if invalid.
 */
export function getEnv(): AppEnv {
  if (cachedEnv) {
    return cachedEnv;
  }
  const parsed = parseEnv(process.env);
  if (!parsed.ok || !parsed.data) {
    const summary = (parsed.issues ?? [])
      .map((i) => `${i.path}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid GOVLAB environment configuration: ${summary}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
