import { PrismaClient } from "@prisma/client";
import { getEnv } from "@/lib/config/env";
import { logger } from "@/lib/logging/logger";

declare global {
  var __govlabPrisma: PrismaClient | undefined;
}

export type DatabaseStatus = "connected" | "not_configured" | "disconnected";

/**
 * Returns a single shared PrismaClient instance across Next.js hot reloads.
 * Throws safely if DATABASE_URL is not configured.
 */
export function getPrismaClient(): PrismaClient {
  const env = getEnv();
  if (!env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not configured");
  }

  if (!globalThis.__govlabPrisma) {
    globalThis.__govlabPrisma = new PrismaClient({
      datasourceUrl: env.DATABASE_URL,
      log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    });
  }

  return globalThis.__govlabPrisma;
}

/**
 * Verifies live PostgreSQL connectivity honestly without ever faking a connected status.
 */
export async function checkDatabaseConnectivity(): Promise<DatabaseStatus> {
  const env = getEnv();
  if (!env.DATABASE_URL) {
    return "not_configured";
  }

  try {
    const client = getPrismaClient();
    await client.$queryRaw`SELECT 1`;
    return "connected";
  } catch (err) {
    logger.warn(
      { errorName: err instanceof Error ? err.name : "DatabaseError" },
      "Database connectivity check failed",
    );
    return "disconnected";
  }
}

export async function disconnectPrisma(): Promise<void> {
  if (globalThis.__govlabPrisma) {
    await globalThis.__govlabPrisma.$disconnect();
    globalThis.__govlabPrisma = undefined;
  }
}
