import { describe, expect, it } from "vitest";
import { sealClinicianTotp, openClinicianTotp, totpAtStep } from "./clinician-totp.js";
import {
  createPatientTotpSeed,
  matchPatientCode,
  openPatientTotp,
  patientTotpEnrollmentSecret,
  sealPatientTotp
} from "./patient-totp.js";

describe("patient personal-account authenticator material", () => {
  const factor = Buffer.from("12345678901234567890");
  const key = Buffer.alloc(32, 12);
  it("generates independent 160-bit seeds and encodes their enrollment material", () => {
    const a = createPatientTotpSeed();
    const b = createPatientTotpSeed();
    expect(a).toHaveLength(20);
    expect(a.equals(b)).toBe(false);
    expect(patientTotpEnrollmentSecret(factor)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(() => patientTotpEnrollmentSecret(Buffer.alloc(19))).toThrow();
  });
  it("binds the sealed factor to exactly one personal account", () => {
    const box = sealPatientTotp(factor, key, "account-a");
    expect(openPatientTotp(box, key, "account-a")).toEqual(factor);
    expect(() => openPatientTotp(box, key, "account-b")).toThrow();
    expect(() => openPatientTotp(box, Buffer.alloc(32, 13), "account-a")).toThrow();
    expect(() => openPatientTotp(box + ".extra", key, "account-a")).toThrow();
  });
  it("cannot reuse a clinician factor as a patient factor or vice versa", () => {
    const patient = sealPatientTotp(factor, key, "account");
    const clinician = sealClinicianTotp(factor, key, "account", "tenant");
    expect(() => openPatientTotp(clinician, key, "account")).toThrow();
    expect(() => openClinicianTotp(patient, key, "account", "tenant")).toThrow();
  });
  it("checks a six-digit code and rejects expired or already-accepted steps", () => {
    expect(matchPatientCode(factor, totpAtStep(factor, 10), 330000, 9)).toBe(10);
    expect(matchPatientCode(factor, totpAtStep(factor, 10), 330000, 10)).toBeNull();
    expect(matchPatientCode(factor, totpAtStep(factor, 8), 330000, -1)).toBeNull();
    expect(matchPatientCode(factor, "not-a-code", 330000, -1)).toBeNull();
  });
});
