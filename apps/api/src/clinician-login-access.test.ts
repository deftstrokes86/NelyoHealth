import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { localClinicianLoginTenant } from "./clinician-login-access.js";

describe("local synthetic clinician device proof scope", () => {
  const tenantId = randomUUID();
  const deviceProof = randomUUID();
  const config = {
    NODE_ENV: "test" as const,
    NELYO_DEPLOYMENT_ENV: "local",
    NELYO_LOCAL_CARE_JOURNEY_TENANT: tenantId,
    NELYO_LOCAL_POSTGRES_DB: "nelyohealth_synthetic_care",
    NELYO_LOCAL_POSTGRES_HOST: "localhost"
  };

  const clinician = {
    loginEmail: "assigned-clinician@example.test",
    remoteAddress: "127.0.0.1",
    deviceProof
  };

  it("uses only the configured organization for a local synthetic identity", () => {
    expect(localClinicianLoginTenant(config, clinician)).toBe(tenantId);
    expect(
      localClinicianLoginTenant(config, {
        ...clinician,
        remoteAddress: "::ffff:127.0.0.1",
        loginEmail: "assigned-clinician@example.invalid"
      })
    ).toBe(tenantId);
  });

  it.each([
    { NELYO_DEPLOYMENT_ENV: "production" },
    { NELYO_DEPLOYMENT_ENV: "staging" },
    { NELYO_LOCAL_CARE_JOURNEY_TENANT: undefined },
    { NELYO_LOCAL_CARE_JOURNEY_TENANT: "invalid" },
    { NELYO_LOCAL_POSTGRES_DB: "nelyohealth_local" },
    { NELYO_LOCAL_POSTGRES_HOST: "database.example.test" }
  ])("rejects out-of-scope configuration %o", (override) => {
    expect(localClinicianLoginTenant({ ...config, ...override }, clinician)).toBeNull();
  });

  it.each([
    { remoteAddress: "192.0.2.1" },
    { loginEmail: "clinician@clinic.example" },
    { loginEmail: "clinician@example.test.fake" },
    { deviceProof: "invalid" }
  ])("rejects out-of-scope callers %o", (override) => {
    expect(localClinicianLoginTenant(config, { ...clinician, ...override })).toBeNull();
  });
});
