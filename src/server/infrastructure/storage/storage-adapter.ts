import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getEnv } from "@/lib/config/env";
import { AppError } from "@/lib/errors/app-error";
import { resolveSafeStoragePath } from "@/server/infrastructure/storage/validation";

export interface StoredObjectResult {
  readonly storageKey: string;
  readonly sha256Checksum: string;
  readonly sizeBytes: number;
}

export interface StorageAdapter {
  put(params: {
    readonly buffer: Buffer;
    readonly extension: string;
    readonly prefix?: string;
  }): Promise<StoredObjectResult>;
  getBuffer(storageKey: string): Promise<Buffer>;
  verifyChecksum(storageKey: string, expectedSha256: string): Promise<boolean>;
  exists(storageKey: string): Promise<boolean>;
  delete(storageKey: string): Promise<void>;
}

/**
 * Local private filesystem StorageAdapter (MVP implementation).
 * Uses atomic write (temp file -> SHA-256 verification -> atomic rename),
 * UUID storage keys, and strict path containment outside public/.
 */
export class LocalPrivateStorageAdapter implements StorageAdapter {
  private readonly rootDir: string;

  constructor(storageRoot?: string) {
    const rawRoot = storageRoot ?? getEnv().STORAGE_ROOT;
    this.rootDir = path.resolve(rawRoot);
  }

  async put(params: {
    readonly buffer: Buffer;
    readonly extension: string;
    readonly prefix?: string;
  }): Promise<StoredObjectResult> {
    const safePrefix = (params.prefix ?? "evidence").replace(/[^a-zA-Z0-9_-]/g, "");
    const dateSegment = new Date().toISOString().slice(0, 10);
    const objectId = crypto.randomUUID();
    const safeExt = params.extension.toLowerCase().replace(/[^a-z0-9.]/g, "");
    const storageKey = `${safePrefix}/${dateSegment}/${objectId}${safeExt}`;

    const finalPath = resolveSafeStoragePath(this.rootDir, storageKey);
    const parentDir = path.dirname(finalPath);
    const tempPath = resolveSafeStoragePath(
      this.rootDir,
      `${safePrefix}/${dateSegment}/.tmp-${objectId}`,
    );

    await fs.mkdir(parentDir, { recursive: true, mode: 0o700 });

    const expectedChecksum = crypto
      .createHash("sha256")
      .update(params.buffer)
      .digest("hex");

    try {
      await fs.writeFile(tempPath, params.buffer, { mode: 0o600, flag: "wx" });
      const written = await fs.readFile(tempPath);
      const writtenChecksum = crypto
        .createHash("sha256")
        .update(written)
        .digest("hex");

      if (writtenChecksum !== expectedChecksum) {
        throw new Error("Atomic write checksum verification mismatch");
      }

      await fs.rename(tempPath, finalPath);

      return {
        storageKey,
        sha256Checksum: expectedChecksum,
        sizeBytes: params.buffer.length,
      };
    } catch (err) {
      await fs.rm(tempPath, { force: true }).catch(() => undefined);
      throw err;
    }
  }

  async getBuffer(storageKey: string): Promise<Buffer> {
    const targetPath = resolveSafeStoragePath(this.rootDir, storageKey);
    try {
      return await fs.readFile(targetPath);
    } catch {
      throw new AppError({
        statusCode: 404,
        code: "EVIDENCE_FILE_NOT_FOUND",
        message: "File bukti tidak ditemukan pada penyimpanan privat.",
      });
    }
  }

  async verifyChecksum(
    storageKey: string,
    expectedSha256: string,
  ): Promise<boolean> {
    const buffer = await this.getBuffer(storageKey);
    const actual = crypto.createHash("sha256").update(buffer).digest("hex");
    const a = Buffer.from(actual, "hex");
    const b = Buffer.from(expectedSha256, "hex");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async exists(storageKey: string): Promise<boolean> {
    const targetPath = resolveSafeStoragePath(this.rootDir, storageKey);
    try {
      await fs.access(targetPath);
      return true;
    } catch {
      return false;
    }
  }

  async delete(storageKey: string): Promise<void> {
    const targetPath = resolveSafeStoragePath(this.rootDir, storageKey);
    await fs.rm(targetPath, { force: true });
  }
}

export function createStorageAdapter(customRoot?: string): StorageAdapter {
  return new LocalPrivateStorageAdapter(customRoot);
}
