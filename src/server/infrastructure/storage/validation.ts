import crypto from "node:crypto";
import path from "node:path";
import { AppError } from "@/lib/errors/app-error";

export const MAX_EVIDENCE_BYTES = 10_485_760; // 10 MB

const ALLOWED_EXTENSIONS_BY_MIME: Readonly<Record<string, ReadonlyArray<string>>> = {
  "application/pdf": [".pdf"],
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "text/csv": [".csv"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
};

const BLOCKED_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".svg",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".sh",
  ".bash",
  ".exe",
  ".bat",
  ".cmd",
  ".php",
  ".py",
  ".rb",
]);

export function sanitizeOriginalFileName(rawName: string): string {
  const base = path.posix.basename(rawName.replaceAll("\\", "/"));
  const cleaned = base
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[^a-zA-Z0-9._\- ]/g, "_")
    .replace(/\.{2,}/g, ".")
    .trim();

  if (!cleaned || cleaned === "." || cleaned === "..") {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_FILENAME",
      message: "Nama file tidak valid.",
    });
  }

  return cleaned.slice(0, 200);
}

/**
 * Verifies file content magic bytes match the declared MIME type to block spoofed uploads.
 */
export function verifyMagicBytes(mimeType: string, buffer: Buffer): boolean {
  if (buffer.length === 0) return false;

  switch (mimeType) {
    case "application/pdf":
      return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
    case "image/png":
      return (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    case "image/jpeg":
      return (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
      return (
        buffer.length >= 4 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        (buffer[2] === 0x03 || buffer[2] === 0x05) &&
        (buffer[3] === 0x04 || buffer[3] === 0x06)
      );
    case "text/csv": {
      // Reject binary NUL bytes and obvious HTML/SVG script payloads
      if (buffer.includes(0x00)) return false;
      const sample = buffer.subarray(0, Math.min(buffer.length, 4096)).toString("utf8").toLowerCase();
      if (
        sample.includes("<script") ||
        sample.includes("<html") ||
        sample.includes("<svg")
      ) {
        return false;
      }
      return true;
    }
    default:
      return false;
  }
}

export interface ValidatedEvidenceFile {
  readonly safeOriginalName: string;
  readonly extension: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256Checksum: string;
}

export function validateEvidenceUpload(params: {
  readonly fileName: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
  readonly maxBytes?: number;
}): ValidatedEvidenceFile {
  const maxBytes = params.maxBytes ?? MAX_EVIDENCE_BYTES;
  const safeOriginalName = sanitizeOriginalFileName(params.fileName);
  const extension = path.posix.extname(safeOriginalName).toLowerCase();

  if (!extension || BLOCKED_EXTENSIONS.has(extension)) {
    throw new AppError({
      statusCode: 422,
      code: "DISALLOWED_FILE_TYPE",
      message: "Tipe file ini tidak diizinkan untuk diunggah sebagai bukti.",
      details: [{ field: "file", issue: `Blocked or missing extension: ${extension || "(none)"}` }],
    });
  }

  const allowedExts = ALLOWED_EXTENSIONS_BY_MIME[params.mimeType];
  if (!allowedExts || !allowedExts.includes(extension)) {
    throw new AppError({
      statusCode: 422,
      code: "INVALID_MIME_TYPE",
      message: "Tipe MIME atau ekstensi file tidak diizinkan.",
      details: [{ field: "file", issue: `Unsupported MIME/extension pair: ${params.mimeType} (${extension})` }],
    });
  }

  if (params.buffer.length === 0) {
    throw new AppError({
      statusCode: 422,
      code: "EMPTY_FILE",
      message: "File bukti tidak boleh kosong.",
    });
  }

  if (params.buffer.length > maxBytes) {
    throw new AppError({
      statusCode: 422,
      code: "FILE_TOO_LARGE",
      message: `Ukuran file melebihi batas maksimum ${Math.floor(maxBytes / 1024 / 1024)} MB.`,
    });
  }

  if (!verifyMagicBytes(params.mimeType, params.buffer)) {
    throw new AppError({
      statusCode: 422,
      code: "FILE_SIGNATURE_MISMATCH",
      message: "Konten biner file tidak cocok dengan tipe file yang dideklarasikan.",
    });
  }

  const sha256Checksum = crypto
    .createHash("sha256")
    .update(params.buffer)
    .digest("hex");

  return {
    safeOriginalName,
    extension,
    mimeType: params.mimeType,
    sizeBytes: params.buffer.length,
    sha256Checksum,
  };
}

/**
 * Resolves an internal storageKey safely inside storageRoot and rejects any path traversal.
 */
export function resolveSafeStoragePath(
  storageRoot: string,
  storageKey: string,
): string {
  if (
    !storageKey ||
    storageKey.includes("\0") ||
    storageKey.includes("..") ||
    storageKey.startsWith("/") ||
    storageKey.startsWith("\\") ||
    !/^[a-zA-Z0-9/_\-.]+$/.test(storageKey)
  ) {
    throw new AppError({
      statusCode: 400,
      code: "INVALID_STORAGE_KEY",
      message: "Kunci penyimpanan file tidak valid.",
    });
  }

  const resolvedRoot = path.resolve(storageRoot);
  const resolvedTarget = path.resolve(resolvedRoot, storageKey);

  if (
    resolvedTarget !== resolvedRoot &&
    !resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
  ) {
    throw new AppError({
      statusCode: 400,
      code: "PATH_TRAVERSAL_BLOCKED",
      message: "Akses jalur file di luar direktori penyimpanan privat ditolak.",
    });
  }

  return resolvedTarget;
}
