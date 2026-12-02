import type { AssetStatus, MaintenanceStatus } from "@prisma/client";
import { AppError } from "@/lib/errors/app-error";

/**
 * M2 Asset & Maintenance Domain Rules (design/02_FINAL_SRS.md BR-RULE-07 & §5)
 *
 * Asset Lifecycle State Machine:
 *   DRAFT -> ACTIVE | RETIRED
 *   ACTIVE -> IN_REPAIR | RETIRED
 *   IN_REPAIR -> ACTIVE | RETIRED
 *   RETIRED -> [] (terminal)
 *
 * Maintenance State Machine:
 *   SCHEDULED -> IN_PROGRESS | CANCELLED
 *   IN_PROGRESS -> COMPLETED | CANCELLED
 *   COMPLETED -> [] (terminal)
 *   CANCELLED -> [] (terminal)
 */

const ASSET_TAG_REGEX = /^[A-Z0-9][A-Z0-9._-]{1,63}$/;
const CATEGORY_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,31}$/;

export const ALLOWED_ASSET_CONDITIONS = [
  "GOOD",
  "FAIR",
  "DEGRADED",
  "FAULTY",
] as const;

export type AssetCondition = (typeof ALLOWED_ASSET_CONDITIONS)[number];

export const ALLOWED_MAINTENANCE_TYPES = [
  "PREVENTIVE",
  "CORRECTIVE",
  "INSPECTION",
] as const;

export type MaintenanceType = (typeof ALLOWED_MAINTENANCE_TYPES)[number];

export const ALLOWED_ASSET_TRANSITIONS: Readonly<
  Record<AssetStatus, ReadonlyArray<AssetStatus>>
> = {
  DRAFT: ["ACTIVE", "RETIRED"],
  ACTIVE: ["IN_REPAIR", "RETIRED"],
  IN_REPAIR: ["ACTIVE", "RETIRED"],
  RETIRED: [],
};

export const ALLOWED_MAINTENANCE_TRANSITIONS: Readonly<
  Record<MaintenanceStatus, ReadonlyArray<MaintenanceStatus>>
> = {
  SCHEDULED: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

export function normalizeAssetTag(rawTag: string): string {
  const normalized = rawTag.trim().toUpperCase();
  if (!ASSET_TAG_REGEX.test(normalized)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_ASSET_TAG",
      message:
        "Kode aset (asset_tag) harus 2–64 karakter alfanumerik huruf besar, titik, tanda hubung, atau garis bawah.",
      details: [{ field: "assetTag", issue: "Format asset_tag tidak valid" }],
    });
  }
  return normalized;
}

export function normalizeCategoryCode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase();
  if (!CATEGORY_CODE_REGEX.test(normalized)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_CATEGORY_CODE",
      message:
        "Kode kategori aset harus 2–32 karakter alfanumerik huruf besar, tanda hubung, atau garis bawah.",
      details: [{ field: "code", issue: "Format kode kategori tidak valid" }],
    });
  }
  return normalized;
}

export function normalizeSerialNo(rawSerial: string | null | undefined): string | null {
  if (!rawSerial) return null;
  const trimmed = rawSerial.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > 100) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_SERIAL_NO",
      message: "Nomor seri aset maksimal 100 karakter.",
      details: [{ field: "serialNo", issue: "Exceeds 100 characters" }],
    });
  }
  return trimmed;
}

export function assertValidAssetTransition(
  from: AssetStatus,
  to: AssetStatus,
): void {
  if (from === to) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_ASSET_TRANSITION",
      message: `Aset sudah berada pada status ${to}.`,
      details: [{ field: "toStatus", issue: `No-op transition ${from} -> ${to}` }],
    });
  }

  const allowed = ALLOWED_ASSET_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_ASSET_TRANSITION",
      message:
        from === "RETIRED"
          ? "Aset berstatus RETIRED bersifat terminal dan tidak dapat diaktifkan kembali."
          : `Transisi status aset dari ${from} ke ${to} tidak diizinkan.`,
      details: [
        {
          field: "toStatus",
          issue: `Allowed transitions from ${from}: ${allowed.join(", ") || "none (terminal)"}`,
        },
      ],
    });
  }
}

export function assertAssetNotRetired(status: AssetStatus): void {
  if (status === "RETIRED") {
    throw new AppError({
      statusCode: 422,
      code: "ASSET_RETIRED_READONLY",
      message: "Aset berstatus RETIRED bersifat read-only dan tidak dapat dimodifikasi.",
      details: [{ field: "status", issue: "RETIRED assets are read-only" }],
    });
  }
}

export function assertAssetDatesValid(
  acquisitionDate: Date | null | undefined,
  warrantyEndDate: Date | null | undefined,
): void {
  if (acquisitionDate && warrantyEndDate && warrantyEndDate < acquisitionDate) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_WARRANTY_DATE",
      message: "Tanggal akhir garansi tidak boleh lebih awal dari tanggal perolehan aset.",
      details: [{ field: "warrantyEndDate", issue: "Must be >= acquisitionDate" }],
    });
  }
}

export function assertValidMaintenanceTransition(
  from: MaintenanceStatus,
  to: MaintenanceStatus,
): void {
  const allowed = ALLOWED_MAINTENANCE_TRANSITIONS[from];
  if (!allowed.includes(to)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_MAINTENANCE_TRANSITION",
      message: `Transisi status pemeliharaan dari ${from} ke ${to} tidak diizinkan.`,
      details: [
        {
          field: "status",
          issue: `Allowed transitions from ${from}: ${allowed.join(", ") || "none (terminal)"}`,
        },
      ],
    });
  }
}

export function assertOptimisticVersion(
  currentVersion: number,
  expectedVersion: number | undefined,
  entityLabel: string,
): void {
  if (expectedVersion !== undefined && currentVersion !== expectedVersion) {
    throw new AppError({
      statusCode: 409,
      code: "VERSION_CONFLICT",
      message: `Data ${entityLabel} telah diperbarui oleh pengguna lain. Muat ulang data sebelum menyimpan perubahan.`,
      details: [
        {
          field: "version",
          issue: `Expected version ${expectedVersion}, actual version ${currentVersion}`,
        },
      ],
    });
  }
}
