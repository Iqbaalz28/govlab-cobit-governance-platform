import { NextResponse } from "next/server";
import { parseEnv } from "@/lib/config/env";
import {
  checkDatabaseConnectivity,
  type DatabaseStatus,
} from "@/lib/database/prisma";
import {
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";

export const dynamic = "force-dynamic";

interface HealthResponseBody {
  readonly status: "ok" | "degraded" | "error";
  readonly application: "GOVLAB";
  readonly environment: "valid" | "invalid";
  readonly liveness: "alive";
  readonly readiness: "ready" | "not_ready";
  readonly database: DatabaseStatus;
  readonly timestamp: string;
}

export async function GET(): Promise<NextResponse> {
  const correlationId = generateCorrelationId();

  try {
    const envCheck = parseEnv(process.env);
    if (!envCheck.ok || !envCheck.data) {
      const body: HealthResponseBody = {
        status: "error",
        application: "GOVLAB",
        environment: "invalid",
        liveness: "alive",
        readiness: "not_ready",
        database: "not_configured",
        timestamp: new Date().toISOString(),
      };
      return NextResponse.json(body, {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
          "X-Correlation-Id": correlationId,
        },
      });
    }

    const databaseStatus = await checkDatabaseConnectivity();
    const isConnected = databaseStatus === "connected";
    const isDegradedUnconfigured = databaseStatus === "not_configured";

    const status: HealthResponseBody["status"] = isConnected
      ? "ok"
      : isDegradedUnconfigured
        ? "degraded"
        : "error";

    const httpStatus = databaseStatus === "disconnected" ? 503 : 200;

    const body: HealthResponseBody = {
      status,
      application: "GOVLAB",
      environment: "valid",
      liveness: "alive",
      readiness: isConnected ? "ready" : "not_ready",
      database: databaseStatus,
      timestamp: new Date().toISOString(),
    };

    return NextResponse.json(body, {
      status: httpStatus,
      headers: {
        "Cache-Control": "no-store",
        "X-Correlation-Id": correlationId,
      },
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
