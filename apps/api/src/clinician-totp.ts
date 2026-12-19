import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual
} from "node:crypto";

const scope = (accountId: string, tenantId: string) =>
  Buffer.from(`nelyo:clinician-totp:v1:${accountId}:${tenantId}`);

export function sealClinicianTotp(
  seed: Buffer,
  key: Buffer,
  accountId: string,
  tenantId: string
): string {
  if (seed.length !== 20 || key.length !== 32) throw new Error("Invalid authenticator material");
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(scope(accountId, tenantId));
  const enc = Buffer.concat([cipher.update(seed), cipher.final()]);
  return [nonce, cipher.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}
export function openClinicianTotp(
  box: string,
  key: Buffer,
  accountId: string,
  tenantId: string
): Buffer {
  const values = box.split(".").map((v) => Buffer.from(v, "base64url"));
  const [nonce, tag, encrypted] = values;
  if (values.length !== 3 || nonce?.length !== 12 || tag?.length !== 16 || encrypted?.length !== 20)
    throw new Error("Invalid authenticator box");
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(scope(accountId, tenantId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}
/** RFC 6238: authenticator-compatible SHA-1, 30-second steps, six digits. */
export function totpAtStep(seed: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", seed).update(counter).digest();
  const offset = h[h.length - 1] & 15;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
export function matchClinicianCode(
  seed: Buffer,
  code: string,
  nowMs: number,
  lastStep: number
): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(nowMs / 30_000);
  let match: number | null = null;
  for (const n of [step - 1, step, step + 1]) {
    if (
      n >= 0 &&
      timingSafeEqual(Buffer.from(totpAtStep(seed, n)), Buffer.from(code)) &&
      n > lastStep
    )
      match = n;
  }
  return match;
}
