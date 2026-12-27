import { describe, expect, it } from "vitest";
import { configuredCareTenant } from "./portal-visit-service.js";

const tenant = "6ad0586a-b226-4c8c-95ca-15d2f607be45";
const storage = { host: "dpg-fictitious-a", database: "nelyohealth_synthetic_render_review" };
const approved = {
  NODE_ENV: "test" as const,
  NELYO_DEPLOYMENT_ENV: "staging",
  RENDER: "true",
  NELYO_RENDER_REVIEW_APPROVED: "1",
  NELYO_RENDER_SYNTHETIC_STAGING: "1",
  NELYO_RENDER_INTERNAL_DATASTORES: "1",
  NELYO_CLINICIAN_MFA_ENABLED: "1",
  NELYO_CLINICIAN_MFA_TENANT_ID: tenant
};
describe("review portal scope", () => {
  it("allows only the exact approved Render staging tenant and designated synthetic database", () => {
    expect(configuredCareTenant(approved, storage)).toBe(tenant);
    for (const config of [
      { ...approved, NELYO_DEPLOYMENT_ENV: "production" },
      { ...approved, NELYO_RENDER_REVIEW_APPROVED: "0" },
      { ...approved, NELYO_CLINICIAN_MFA_ENABLED: "0" },
      { ...approved, RENDER_EXTERNAL_HOSTNAME: "public.onrender.com" },
      { ...approved, NELYO_RENDER_INTERNAL_DATASTORES: "0" }
    ])
      expect(configuredCareTenant(config, storage)).toBeNull();
    expect(configuredCareTenant(approved, { ...storage, database: "production" })).toBeNull();
    expect(configuredCareTenant(approved, { ...storage, host: "dpg-internal.example" })).toBeNull();
  });
  it("preserves the existing dedicated loopback rehearsal", () => {
    const env = {
      NODE_ENV: "test" as const,
      NELYO_DEPLOYMENT_ENV: "local",
      NELYO_LOCAL_CARE_JOURNEY_TENANT: tenant
    };
    const db = { host: "127.0.0.1", database: "nelyohealth_synthetic_local", ssl: false };
    expect(configuredCareTenant(env, db)).toBe(tenant);
    expect(configuredCareTenant(env, { ...db, host: "elsewhere.example" })).toBeNull();
  });
});
