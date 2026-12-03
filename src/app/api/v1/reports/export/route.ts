import type { DataClassification } from "@prisma/client";
import { NextResponse } from "next/server";
import { getPrismaClient } from "@/lib/database/prisma";
import {
  AppError,
  generateCorrelationId,
  toErrorNextResponse,
} from "@/lib/errors/app-error";
import { okResponse } from "@/lib/http/response";
import { requireAuthenticatedContext } from "@/server/application/identity/authz-guard";
import { exportGovernanceModuleReport } from "@/server/application/m1/dashboard-service";
import { exportPerformanceReport } from "@/server/application/m8/performance-service";
import { SlidingWindowRateLimiter } from "@/server/domain/security/rate-limiter";

const reportExportRateLimiter = new SlidingWindowRateLimiter(30, 60 * 60 * 1000);

export async function GET(request: Request) {
  const correlationId = generateCorrelationId();
  try {
    const prisma = getPrismaClient();
    const ctx = await requireAuthenticatedContext(prisma);

    const rate = reportExportRateLimiter.check(ctx.userId);
    if (!rate.allowed) {
      throw new AppError({
        statusCode: 429,
        code: "REPORT_EXPORT_RATE_LIMITED",
        message: "Batas ekspor laporan performa per jam telah tercapai.",
      });
    }

    const url = new URL(request.url);
    const format = url.searchParams.get("format") === "json" ? "json" : "csv";
    const moduleScope = url.searchParams.get("module") ?? "performance";
    const dc = url.searchParams.get("dataClassification");
    const dataClassification =
      dc === "REAL" || dc === "TEST" || dc === "SYNTHETIC_DEMO"
        ? (dc as DataClassification)
        : undefined;

    if (moduleScope === "executive_summary" || moduleScope === "audit_findings") {
      const govResult = await exportGovernanceModuleReport(
        prisma,
        ctx,
        {
          module: moduleScope,
          format,
          orgUnitId: url.searchParams.get("orgUnitId") ?? undefined,
          dateFrom: url.searchParams.has("dateFrom")
            ? (url.searchParams.get("dateFrom") ?? "")
            : url.searchParams.has("periodStart")
              ? (url.searchParams.get("periodStart") ?? "")
              : undefined,
          dateTo: url.searchParams.has("dateTo")
            ? (url.searchParams.get("dateTo") ?? "")
            : url.searchParams.has("periodEnd")
              ? (url.searchParams.get("periodEnd") ?? "")
              : undefined,
          dataClassification,
        },
        correlationId,
      );
      reportExportRateLimiter.recordAttempt(ctx.userId);

      if (govResult.format === "json") {
        return okResponse(govResult, {
          correlationId,
          dataClassification: govResult.metadata.dataClassification,
          containsSimulatedData: govResult.metadata.containsSimulatedData,
        });
      }

      return new NextResponse(govResult.csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${govResult.filename}"`,
          "X-Content-Type-Options": "nosniff",
          "X-Correlation-Id": correlationId,
        },
      });
    }

    const result = await exportPerformanceReport(
      prisma,
      ctx,
      {
        format,
        orgUnitId: url.searchParams.get("orgUnitId") ?? undefined,
        periodStart: url.searchParams.has("periodStart")
          ? (url.searchParams.get("periodStart") ?? "")
          : undefined,
        periodEnd: url.searchParams.has("periodEnd")
          ? (url.searchParams.get("periodEnd") ?? "")
          : undefined,
        dataClassification,
      },
      correlationId,
    );
    reportExportRateLimiter.recordAttempt(ctx.userId);

    if (result.format === "json") {
      return okResponse(result, { correlationId });
    }

    return new NextResponse(result.csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "X-Content-Type-Options": "nosniff",
        "X-Correlation-Id": correlationId,
      },
    });
  } catch (err) {
    return toErrorNextResponse(err, correlationId);
  }
}
