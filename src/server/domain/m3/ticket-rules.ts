import type { PriorityLevel, TicketStatus } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";
import { assertTicketClosureResolution } from "@/server/domain/rbac/sod-policy";

/**
 * M3 Incident & Service Request Domain Rules
 * Authority:
 *  - design/02_FINAL_SRS.md BR-RULE-09 (Priority Matrix), BR-RULE-11 (Resolution Gate),
 *    BR-RULE-12 (Requester Isolation), §5 (8-State Ticket Machine)
 *  - design/05_RBAC_AND_SOD_DESIGN.md SOD-06 (assertTicketClosureResolution)
 */

export type TicketKind = "INCIDENT" | "SERVICE_REQUEST";

export const ALLOWED_TICKET_TRANSITIONS: Readonly<
  Record<TicketStatus, ReadonlyArray<TicketStatus>>
> = {
  NEW: ["TRIAGED", "ASSIGNED"],
  TRIAGED: ["ASSIGNED"],
  ASSIGNED: ["IN_PROGRESS", "PENDING"],
  IN_PROGRESS: ["PENDING", "RESOLVED"],
  PENDING: ["IN_PROGRESS"],
  RESOLVED: ["CLOSED", "REOPENED"],
  CLOSED: ["REOPENED"],
  REOPENED: ["IN_PROGRESS", "ASSIGNED"],
};

/**
 * BR-RULE-09: Deterministic Impact x Urgency -> Priority Matrix.
 *   HIGH x HIGH -> CRITICAL
 *   HIGH x MEDIUM or MEDIUM x HIGH -> HIGH
 *   MEDIUM x MEDIUM, HIGH x LOW, LOW x HIGH -> MEDIUM
 *   CRITICAL on either axis -> CRITICAL
 *   otherwise -> LOW
 */
export function computeTicketPriority(
  impact: PriorityLevel,
  urgency: PriorityLevel,
): PriorityLevel {
  if (impact === "CRITICAL" || urgency === "CRITICAL") {
    return "CRITICAL";
  }
  if (impact === "HIGH" && urgency === "HIGH") {
    return "CRITICAL";
  }
  if (
    (impact === "HIGH" && urgency === "MEDIUM") ||
    (impact === "MEDIUM" && urgency === "HIGH")
  ) {
    return "HIGH";
  }
  if (
    (impact === "MEDIUM" && urgency === "MEDIUM") ||
    (impact === "HIGH" && urgency === "LOW") ||
    (impact === "LOW" && urgency === "HIGH")
  ) {
    return "MEDIUM";
  }
  return "LOW";
}

export function formatTicketNumber(
  kind: TicketKind,
  yearUtc: number,
  sequenceNumber: number,
): string {
  if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
    throw new AppError({
      statusCode: 500,
      code: "INVALID_TICKET_SEQUENCE",
      message: "Nomor urut tiket tidak valid.",
    });
  }
  const codePrefix = kind === "INCIDENT" ? "INC" : "SRQ";
  return `${codePrefix}-${yearUtc}-${String(sequenceNumber).padStart(4, "0")}`;
}

export function assertValidTicketTransition(
  from: TicketStatus,
  to: TicketStatus,
): void {
  if (from === to) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TICKET_TRANSITION",
      message: `Tiket sudah berada pada status ${to}.`,
      details: [{ field: "toStatus", issue: `No-op transition ${from} -> ${to}` }],
    });
  }

  const allowed = ALLOWED_TICKET_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_TICKET_TRANSITION",
      message: `Transisi status tiket dari ${from} ke ${to} tidak diizinkan oleh state machine.`,
      details: [
        {
          field: "toStatus",
          issue: `Allowed from ${from}: ${allowed.join(", ")}`,
        },
      ],
    });
  }
}

/**
 * BR-RULE-11 & SOD-06: Mandatory resolution_category + resolution_summary >= 10 chars.
 */
export function assertTicketResolutionGate(params: {
  readonly resolutionCategory: string | null | undefined;
  readonly resolutionSummary: string | null | undefined;
}): void {
  if (!params.resolutionCategory || params.resolutionCategory.trim().length < 2) {
    throw new AppError({
      statusCode: 422,
      code: "RESOLUTION_CATEGORY_REQUIRED",
      message: "Kategori penyelesaian tiket wajib diisi sebelum RESOLVED atau CLOSED.",
      details: [{ field: "resolutionCategory", issue: "Required for RESOLVED/CLOSED" }],
    });
  }
  // Enforces SOD-06 from Sprint 1 policy engine (>= 10 non-whitespace characters)
  assertTicketClosureResolution(params.resolutionSummary);
}

export function assertReopenReason(reason: string | null | undefined): string {
  const trimmed = reason?.trim() ?? "";
  if (trimmed.length < 5) {
    throw new AppError({
      statusCode: 422,
      code: "REOPEN_REASON_REQUIRED",
      message: "Pembukaan kembali tiket (REOPENED) wajib menyertakan alasan minimal 5 karakter.",
      details: [{ field: "reason", issue: "Minimum 5 characters required for REOPENED" }],
    });
  }
  return trimmed;
}
