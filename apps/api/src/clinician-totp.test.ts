import { describe, expect, it } from "vitest";
import {
  openClinicianTotp,
  sealClinicianTotp,
  matchClinicianCode,
  totpAtStep
} from "./clinician-totp.js";
describe("clinician TOTP", () => {
  const seed = Buffer.from("12345678901234567890");
  const key = Buffer.alloc(32, 12);
  it("matches the six-digit suffixes of RFC 6238 SHA-1 vectors", () => {
    expect(totpAtStep(seed, (59 / 30) | 0)).toBe("287082");
    expect(totpAtStep(seed, Math.floor(1111111109 / 30))).toBe("081804");
    expect(totpAtStep(seed, Math.floor(1234567890 / 30))).toBe("005924");
  });
  it("accepts limited clock skew and denies reused or expired steps", () => {
    expect(matchClinicianCode(seed, totpAtStep(seed, 10), 330000, 9)).toBe(10);
    expect(matchClinicianCode(seed, totpAtStep(seed, 10), 330000, 10)).toBeNull();
    expect(matchClinicianCode(seed, totpAtStep(seed, 8), 330000, -1)).toBeNull();
  });
  it("authenticates the encrypted factor and binds it to both patient-free account and tenant references", () => {
    const sealed = sealClinicianTotp(seed, key, "account", "tenant");
    expect(openClinicianTotp(sealed, key, "account", "tenant")).toEqual(seed);
    expect(() => openClinicianTotp(sealed, key, "account", "other")).toThrow();
    expect(() => openClinicianTotp(sealed, key, "other", "tenant")).toThrow();
  });
});
