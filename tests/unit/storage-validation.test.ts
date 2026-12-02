import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AppError } from "@/lib/errors/app-error";
import {
  MAX_EVIDENCE_BYTES,
  resolveSafeStoragePath,
  sanitizeOriginalFileName,
  validateEvidenceUpload,
  verifyMagicBytes,
} from "@/server/infrastructure/storage/validation";
import { LocalPrivateStorageAdapter } from "@/server/infrastructure/storage/storage-adapter";

const tempDirs: string[] = [];

async function makeTempStorageDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "govlab-storage-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe("F0 Evidence File Validation & Path Traversal Protection", () => {
  it("accepts valid PDF, PNG, JPEG, and CSV files with matching magic bytes and computes SHA-256", () => {
    const pdfBuf = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n", "ascii");
    const pdfRes = validateEvidenceUpload({
      fileName: "Laporan Audit Lab 2026.pdf",
      mimeType: "application/pdf",
      buffer: pdfBuf,
    });
    expect(pdfRes.extension).toBe(".pdf");
    expect(pdfRes.sha256Checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(pdfRes.sizeBytes).toBe(pdfBuf.length);

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(verifyMagicBytes("image/png", pngBuf)).toBe(true);

    const jpgBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    expect(verifyMagicBytes("image/jpeg", jpgBuf)).toBe(true);

    const csvBuf = Buffer.from("asset_code,status\nLAB-PC-01,ACTIVE\n", "utf8");
    const csvRes = validateEvidenceUpload({
      fileName: "inventory.csv",
      mimeType: "text/csv",
      buffer: csvBuf,
    });
    expect(csvRes.extension).toBe(".csv");
  });

  it("blocks disallowed executable/script/HTML/SVG extensions", () => {
    const blockedCases: ReadonlyArray<readonly [string, string]> = [
      ["payload.html", "text/html"],
      ["vector.svg", "image/svg+xml"],
      ["shell.sh", "application/x-sh"],
      ["malware.exe", "application/octet-stream"],
      ["script.js", "application/javascript"],
    ];
    for (const [fileName, mimeType] of blockedCases) {
      expect(() =>
        validateEvidenceUpload({
          fileName,
          mimeType,
          buffer: Buffer.from("content"),
        }),
      ).toThrow(AppError);
    }
  });

  it("rejects spoofed MIME / magic byte mismatch (e.g., HTML renamed to .pdf or CSV with <script>)", () => {
    expect(() =>
      validateEvidenceUpload({
        fileName: "fake.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("<html><script>alert(1)</script></html>", "utf8"),
      }),
    ).toThrow(AppError);

    expect(() =>
      validateEvidenceUpload({
        fileName: "xss.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("col1,col2\n<script>alert(1)</script>,x\n", "utf8"),
      }),
    ).toThrow(AppError);
  });

  it("rejects empty files and files exceeding 10 MB limit", () => {
    expect(() =>
      validateEvidenceUpload({
        fileName: "empty.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.alloc(0),
      }),
    ).toThrow(AppError);

    const oversized = Buffer.alloc(MAX_EVIDENCE_BYTES + 1);
    oversized.write("%PDF-", 0, "ascii");
    expect(() =>
      validateEvidenceUpload({
        fileName: "huge.pdf",
        mimeType: "application/pdf",
        buffer: oversized,
      }),
    ).toThrow(AppError);
  });

  it("sanitizes malicious filenames and blocks path traversal in storage keys", () => {
    expect(sanitizeOriginalFileName("../../etc/passwd.pdf")).toBe("passwd.pdf");
    expect(sanitizeOriginalFileName("report\x00name;rm -rf.pdf")).toBe("reportname_rm -rf.pdf");

    const root = "/tmp/govlab-private-root";
    expect(() => resolveSafeStoragePath(root, "../secret.txt")).toThrow(AppError);
    expect(() => resolveSafeStoragePath(root, "/etc/passwd")).toThrow(AppError);
    expect(() => resolveSafeStoragePath(root, "evidence/../../escape.pdf")).toThrow(AppError);
    expect(() => resolveSafeStoragePath(root, "evidence/file\x00.pdf")).toThrow(AppError);

    const safe = resolveSafeStoragePath(root, "evidence/2026-12-02/uuid.pdf");
    expect(safe.startsWith(path.resolve(root))).toBe(true);
  });
});

describe("F0 LocalPrivateStorageAdapter (Atomic Write & Integrity Verification)", () => {
  it("stores object atomically with UUID key, verifies SHA-256 checksum, detects corruption, and handles missing files", async () => {
    const tempRoot = await makeTempStorageDir();
    const adapter = new LocalPrivateStorageAdapter(tempRoot);
    const payload = Buffer.from("%PDF-1.7\nGOVLAB Sprint 1 Evidence\n", "ascii");

    const stored = await adapter.put({
      buffer: payload,
      extension: ".pdf",
      prefix: "evidence",
    });

    expect(stored.storageKey).toMatch(/^evidence\/\d{4}-\d{2}-\d{2}\/[0-9a-f-]{36}\.pdf$/);
    expect(stored.sizeBytes).toBe(payload.length);
    expect(await adapter.exists(stored.storageKey)).toBe(true);
    expect(await adapter.verifyChecksum(stored.storageKey, stored.sha256Checksum)).toBe(true);

    // Simulate file corruption on disk -> checksum verification must return false
    const onDiskPath = resolveSafeStoragePath(tempRoot, stored.storageKey);
    await fs.writeFile(onDiskPath, Buffer.from("%PDF-1.7\nCORRUPTED\n", "ascii"));
    expect(await adapter.verifyChecksum(stored.storageKey, stored.sha256Checksum)).toBe(false);

    // Cleanup and verify 404 on missing file
    await adapter.delete(stored.storageKey);
    expect(await adapter.exists(stored.storageKey)).toBe(false);
    await expect(adapter.getBuffer(stored.storageKey)).rejects.toThrow(AppError);
  });
});
