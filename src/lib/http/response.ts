import { NextResponse } from "next/server";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import type * as z from "zod";

export interface PaginationMeta {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly totalPages: number;
}

export function okResponse<T>(
  data: T,
  options?: {
    readonly status?: number;
    readonly pagination?: PaginationMeta;
    readonly correlationId?: string;
    readonly dataClassification?: "REAL" | "TEST" | "SYNTHETIC_DEMO";
    readonly containsSimulatedData?: boolean;
  },
) {
  const env = getEnv();
  const resolvedClassification =
    options?.dataClassification ?? env.DEFAULT_DATA_CLASSIFICATION;
  const resolvedSimulated =
    options?.containsSimulatedData ??
    (env.CASE_STUDY_MODE === "MODE_B" ||
      resolvedClassification === "SYNTHETIC_DEMO");
  const body = {
    data,
    meta: {
      ...(options?.pagination ? { pagination: options.pagination } : {}),
      dataClassification: resolvedClassification,
      containsSimulatedData: resolvedSimulated,
      timestampUtc: new Date().toISOString(),
    },
  };

  return NextResponse.json(body, {
    status: options?.status ?? 200,
    headers: {
      "Cache-Control": "no-store",
      ...(options?.correlationId
        ? { "X-Correlation-Id": options.correlationId }
        : {}),
    },
  });
}

export function extractClientIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() ?? null;
  }
  return request.headers.get("x-real-ip");
}

export async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_JSON",
      message: "Format JSON pada body permintaan tidak valid.",
    });
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 422,
      code: "VALIDATION_ERROR",
      message: "Data masukan tidak valid.",
      details: parsed.error.issues.map((issue) => ({
        field: issue.path.join(".") || undefined,
        issue: issue.message,
      })),
    });
  }
  return parsed.data;
}
