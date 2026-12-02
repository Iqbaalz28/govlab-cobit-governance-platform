import { NextRequest } from "next/server";
import * as z from "zod";
import { AppError } from "@/lib/errors/app-error";

export const uuidParamSchema = z.string().uuid("ID harus berupa UUID yang valid.");

export function parseUuidParam(raw: string, fieldName = "id"): string {
  const result = uuidParamSchema.safeParse(raw);
  if (!result.success) {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_UUID",
      message: `Parameter ${fieldName} tidak valid.`,
      details: [{ field: fieldName, issue: "Harus berupa UUID valid" }],
    });
  }
  return result.data;
}

export function getPaginationQuery(req: NextRequest): {
  readonly page: number;
  readonly pageSize: number;
} {
  const sp = req.nextUrl.searchParams;
  const pageRaw = Number(sp.get("page") ?? "1");
  const sizeRaw = Number(sp.get("pageSize") ?? "20");
  return {
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
    pageSize:
      Number.isFinite(sizeRaw) && sizeRaw >= 1
        ? Math.min(100, Math.floor(sizeRaw))
        : 20,
  };
}
