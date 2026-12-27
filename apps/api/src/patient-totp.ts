import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { matchClinicianCode } from "./clinician-totp.js";

// A patient factor belongs to a personal account, never a clinician tenant.
// Separate AAD and a separately configured key prevent cross-role reuse.
const scope = (accountId: string) => Buffer.from(`nelyo:patient-totp:v1:${accountId}`);
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function createPatientTotpSeed(): Buffer {
  return randomBytes(20);
}

/** RFC 4648 Base32; a 20-byte authenticator seed is exactly 32 characters. */
export function patientTotpEnrollmentSecret(seed: Buffer): string {
  if (seed.length !== 20) throw new Error("Invalid authenticator material");
  let remaining = 0;
  let bits = 0;
  let encoded = "";
  for (const byte of seed) {
    remaining = (remaining << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32[(remaining >>> bits) & 31];
    }
    remaining &= (1 << bits) - 1;
  }
  return encoded;
}

export function sealPatientTotp(seed: Buffer, key: Buffer, accountId: string): string {
  if (seed.length !== 20 || key.length !== 32 || !accountId) {
    throw new Error("Invalid authenticator material");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(scope(accountId));
  const encrypted = Buffer.concat([cipher.update(seed), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".");
}

export function openPatientTotp(box: string, key: Buffer, accountId: string): Buffer {
  if (key.length !== 32 || !accountId) throw new Error("Invalid authenticator material");
  const parts = box.split(".").map((part) => Buffer.from(part, "base64url"));
  const [iv, tag, encrypted] = parts;
  if (parts.length !== 3 || iv?.length !== 12 || tag?.length !== 16 || encrypted?.length !== 20) {
    throw new Error("Invalid authenticator box");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(scope(accountId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

/** Caller must compare and persist the accepted step in one locked transaction. */
export const matchPatientCode = matchClinicianCode;
