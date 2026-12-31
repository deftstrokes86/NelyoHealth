import { test } from "node:test";
import assert from "node:assert/strict";
import { validateRehearsal } from "./local-restore-rehearsal.mjs";
const safe = {
  NELYO_DEPLOYMENT_ENV: "local",
  NELYO_LOCAL_POSTGRES_HOST: "127.0.0.1",
  NELYO_LOCAL_POSTGRES_PORT: "55470",
  NELYO_LOCAL_POSTGRES_DB: "nelyohealth_synthetic_recovery_source",
  NELYO_LOCAL_POSTGRES_USER: "nelyo",
  NELYO_LOCAL_POSTGRES_SSL: "false"
};
test("requires local isolated distinct synthetic databases", () => {
  assert.equal(
    validateRehearsal(safe, "nelyohealth_synthetic_recovery_target").source,
    safe.NELYO_LOCAL_POSTGRES_DB
  );
  for (const env of [
    { ...safe, NELYO_DEPLOYMENT_ENV: "production" },
    { ...safe, RENDER: "true" },
    { ...safe, NELYO_LOCAL_POSTGRES_HOST: "example.com" },
    { ...safe, NELYO_LOCAL_POSTGRES_DB: "production" },
    { ...safe, NELYO_LOCAL_POSTGRES_SSL: "true" }
  ])
    assert.throws(() => validateRehearsal(env, "nelyohealth_synthetic_recovery_target"));
  assert.throws(() => validateRehearsal(safe, safe.NELYO_LOCAL_POSTGRES_DB));
  assert.throws(() => validateRehearsal(safe, "production"));
});
