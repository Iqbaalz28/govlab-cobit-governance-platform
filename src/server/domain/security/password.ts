import crypto from "node:crypto";
import { AppError } from "@/lib/errors/app-error";

export const PASSWORD_MIN_LENGTH = 12;

export function validatePasswordPolicy(password: string): {
  readonly valid: boolean;
  readonly issues: ReadonlyArray<string>;
} {
  const issues: string[] = [];
  if (password.length < PASSWORD_MIN_LENGTH) {
    issues.push(`Kata sandi minimal ${PASSWORD_MIN_LENGTH} karakter`);
  }
  if (!/[A-Z]/.test(password)) {
    issues.push("Kata sandi harus mengandung minimal satu huruf kapital");
  }
  if (!/[a-z]/.test(password)) {
    issues.push("Kata sandi harus mengandung minimal satu huruf kecil");
  }
  if (!/[0-9]/.test(password)) {
    issues.push("Kata sandi harus mengandung minimal satu angka");
  }
  return { valid: issues.length === 0, issues };
}

export function assertPasswordPolicy(password: string): void {
  const result = validatePasswordPolicy(password);
  if (!result.valid) {
    throw new AppError({
      statusCode: 422,
      code: "WEAK_PASSWORD",
      message: "Kata sandi tidak memenuhi kebijakan keamanan.",
      details: result.issues.map((issue) => ({ field: "password", issue })),
    });
  }
}

interface BunPasswordRuntime {
  readonly password?: {
    hash(
      password: string,
      options: { algorithm: "argon2id"; memoryCost: number; timeCost: number },
    ): Promise<string>;
    verify(password: string, hash: string): Promise<boolean>;
  };
}

function getBunPassword(): BunPasswordRuntime["password"] {
  const runtime = (globalThis as unknown as { Bun?: BunPasswordRuntime }).Bun;
  return runtime?.password;
}

/**
 * Hashes passwords using Argon2id (OWASP minimum parameters: m=19456 KiB, t=2)
 * via Bun's native password hashing implementation.
 */
export async function hashPassword(plainPassword: string): Promise<string> {
  const bunPassword = getBunPassword();
  if (bunPassword) {
    return bunPassword.hash(plainPassword, {
      algorithm: "argon2id",
      memoryCost: 19456,
      timeCost: 2,
    });
  }

  // Fallback for pure Node.js runtimes: scrypt with random 16-byte salt
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(plainPassword, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

export async function verifyPassword(
  plainPassword: string,
  storedHash: string,
): Promise<boolean> {
  if (storedHash.startsWith("scrypt$")) {
    const [, salt, hexHash] = storedHash.split("$");
    if (!salt || !hexHash) return false;
    const derived = await new Promise<Buffer>((resolve, reject) => {
      crypto.scrypt(plainPassword, salt, 64, (err, key) => {
        if (err) reject(err);
        else resolve(key);
      });
    });
    const expected = Buffer.from(hexHash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  const bunPassword = getBunPassword();
  if (bunPassword) {
    return bunPassword.verify(plainPassword, storedHash);
  }

  return false;
}
