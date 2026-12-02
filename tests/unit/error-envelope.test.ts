import { describe, expect, it } from "vitest";
import {
  AppError,
  buildSafeErrorPayload,
  generateCorrelationId,
} from "@/lib/errors/app-error";

describe("Safe API error envelope (Sprint 0)", () => {
  it("generates prefixed correlation IDs", () => {
    const id = generateCorrelationId();
    expect(id).toMatch(/^req_[a-f0-9]{16}$/);
  });

  it("exposes safe message and details for 4xx AppError", () => {
    const err = new AppError({
      statusCode: 403,
      code: "SOD_VIOLATION",
      message: "Pengaju perubahan tidak boleh menyetujui permintaannya sendiri.",
      details: [{ field: "approver_id", issue: "Must differ from proposer_id" }],
    });

    const { statusCode, body } = buildSafeErrorPayload(err, "req_test0000000001");
    expect(statusCode).toBe(403);
    expect(body.error.code).toBe("SOD_VIOLATION");
    expect(body.error.correlationId).toBe("req_test0000000001");
    expect(body.error.details?.[0]?.field).toBe("approver_id");
  });

  it("masks unknown internal errors and never leaks stack traces or SQL secrets", () => {
    const internalErr = new Error(
      "password authentication failed for postgresql://user:SECRET_DB_PASS@db:5432/prod",
    );

    const { statusCode, body } = buildSafeErrorPayload(
      internalErr,
      "req_test0000000002",
    );
    expect(statusCode).toBe(500);
    expect(body.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(body.error.message).toBe("Terjadi kesalahan internal pada server.");
    expect(JSON.stringify(body)).not.toContain("SECRET_DB_PASS");
    expect(JSON.stringify(body)).not.toContain("stack");
  });
});
