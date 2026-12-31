import { describe, expect, it } from "vitest";
import {
  assertLocalSyntheticActivation,
  evaluateLocalSyntheticActivation
} from "./local-runtime-guard.js";
const local = {
  NODE_ENV: "test" as const,
  NELYO_DEPLOYMENT_ENV: "local",
  HOST: "127.0.0.1",
  NELYO_LOCAL_DIAGNOSTICS: "1",
  NELYO_LOCAL_REFERRALS: "1"
};
const db = { host: "127.0.0.1", database: "nelyohealth_synthetic_stage9", ssl: false };
describe("local synthetic runtime activation boundary", () => {
  it("permits explicitly loopback synthetic rehearsal and leaves normal deployments with flags off", () => {
    expect(evaluateLocalSyntheticActivation(local, db)).toMatchObject({
      safe: true,
      enabledFeatures: ["NELYO_LOCAL_DIAGNOSTICS", "NELYO_LOCAL_REFERRALS"]
    });
    expect(
      evaluateLocalSyntheticActivation(
        { NODE_ENV: "test", NELYO_DEPLOYMENT_ENV: "staging" },
        { host: "db.example.invalid", database: "staging", ssl: true }
      )
    ).toMatchObject({ safe: true, enabledFeatures: [] });
  });
  it.each([
    [{ ...local, NELYO_DEPLOYMENT_ENV: "production" }, db, "non-local-deployment"],
    [{ ...local, HOST: "0.0.0.0" }, db, "non-loopback-listener"],
    [{ ...local, RENDER: "1" }, db, "external-host"],
    [local, { ...db, host: "db.example.invalid" }, "non-loopback-database"],
    [local, { ...db, database: "nelyohealth_main" }, "non-synthetic-database"],
    [local, { ...db, ssl: { rejectUnauthorized: true } }, "database-tls-enabled"],
    [{ ...local, NELYO_FEATURE_PAYMENTS_ENABLED: "true" }, db, "live-payment-flag"],
    [{ ...local, NELYO_FEATURE_PROVIDER_DISCLOSURE_ENABLED: "1" }, db, "live-disclosure-flag"],
    [
      {
        ...local,
        NELYO_AUTH_MAIL_ENDPOINT: "https://external.example.invalid/mail?token=protected"
      },
      db,
      "external-mail-endpoint"
    ]
  ])("rejects an unsafe runtime configuration", (env, db, reason) => {
    const result = evaluateLocalSyntheticActivation(env, db);
    expect(result.safe).toBe(false);
    expect(result.reasons).toContain(reason);
    expect(() => assertLocalSyntheticActivation(env, db)).toThrow(reason);
    expect(JSON.stringify(result)).not.toContain("protected");
  });
  it("includes newly added local features, but does not mistake database ports and IDs for feature flags", () => {
    expect(
      evaluateLocalSyntheticActivation(
        {
          ...local,
          NELYO_LOCAL_STAGE8_MESSAGES: "1",
          NELYO_LOCAL_POSTGRES_PORT: "1",
          NELYO_LOCAL_CARE_JOURNEY_TENANT: "1"
        },
        db
      ).enabledFeatures
    ).toEqual(["NELYO_LOCAL_DIAGNOSTICS", "NELYO_LOCAL_REFERRALS", "NELYO_LOCAL_STAGE8_MESSAGES"]);
  });
});
