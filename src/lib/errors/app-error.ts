import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createRequestLogger } from "@/lib/logging/logger";

export interface ErrorDetail {
  readonly field?: string;
  readonly issue: string;
}

export interface ApiErrorEnvelope {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: ReadonlyArray<ErrorDetail>;
    readonly correlationId: string;
  };
}

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: ReadonlyArray<ErrorDetail>;
  readonly expose: boolean;

  constructor(params: {
    message: string;
    statusCode: number;
    code: string;
    details?: ReadonlyArray<ErrorDetail>;
    expose?: boolean;
  }) {
    super(params.message);
    this.name = "AppError";
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.details = params.details;
    this.expose = params.expose ?? params.statusCode < 500;
  }
}

export function generateCorrelationId(): string {
  return `req_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`;
}

/**
 * Maps known domain errors or unknown runtime errors into the safe SRS API error envelope.
 * Never exposes stack traces, SQL strings, or environment secrets.
 */
export function buildSafeErrorPayload(
  err: unknown,
  correlationId = generateCorrelationId(),
): { statusCode: number; body: ApiErrorEnvelope } {
  const reqLogger = createRequestLogger(correlationId);

  if (err instanceof AppError) {
    reqLogger.warn(
      { code: err.code, statusCode: err.statusCode },
      "Handled application error",
    );
    return {
      statusCode: err.statusCode,
      body: {
        error: {
          code: err.code,
          message: err.expose
            ? err.message
            : "Terjadi kesalahan internal pada server.",
          ...(err.details && err.details.length > 0
            ? { details: err.details }
            : {}),
          correlationId,
        },
      },
    };
  }

  reqLogger.error(
    {
      errorName: err instanceof Error ? err.name : "UnknownError",
    },
    "Unhandled internal error",
  );

  return {
    statusCode: 500,
    body: {
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Terjadi kesalahan internal pada server.",
        correlationId,
      },
    },
  };
}

export function toErrorNextResponse(
  err: unknown,
  correlationId = generateCorrelationId(),
): NextResponse<ApiErrorEnvelope> {
  const { statusCode, body } = buildSafeErrorPayload(err, correlationId);
  return NextResponse.json(body, {
    status: statusCode,
    headers: {
      "X-Correlation-Id": correlationId,
      "Cache-Control": "no-store",
    },
  });
}
