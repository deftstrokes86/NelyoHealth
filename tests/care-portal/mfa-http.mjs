import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { totpAtStep } from "../../apps/api/lib/clinician-totp.js";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv
} from "../../packages/database/lib/index.js";

const config = localDatabaseConfigFromEnv();
const origin = new URL(process.env.NELYO_API_BASE_URL ?? "");
assert.equal(process.env.NELYO_DEPLOYMENT_ENV, "local");
assert.equal(process.env.NELYO_CLINICIAN_MFA_ENABLED, "1");
assert.equal(config.host, "127.0.0.1");
assert.match(config.database, /^nelyohealth_synthetic_/);
assert.equal(config.ssl, false);
assert.equal(origin.hostname, "127.0.0.1");
assert.equal(origin.protocol, "http:");
const fixture = JSON.parse(await readFile(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE, "utf8"));
const email = fixture.emails["mfa-test-clinician"];
const seed = Buffer.from(fixture.totpSeeds["mfa-test-clinician"], "hex");
assert.match(email, /@example\.invalid$/);
const pool = createDatabasePool(config);
const post = (path, body) =>
  fetch(new URL("/api/auth/clinician-mfa/" + path, origin), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
const start = async () => {
  const response = await post("start", { email, password: fixture.password });
  assert.equal(response.status, 201);
  const { data } = await response.json();
  assert.deepEqual(Object.keys(data), ["challengeToken"]);
  assert.match(data.challengeToken, /^[a-zA-Z0-9_-]{43}$/);
  return data.challengeToken;
};
try {
  const deniesActor = await post("start", {
    email: fixture.emails.desktop,
    password: fixture.password
  });
  assert.equal(deniesActor.status, 401);
  const cancelled = await start();
  assert.equal((await post("cancel", { challengeToken: cancelled })).status, 204);
  assert.equal(
    (
      await post("complete", {
        challengeToken: cancelled,
        code: totpAtStep(seed, Math.floor(Date.now() / 30000))
      })
    ).status,
    401
  );
  const expired = await start();
  await pool.query(
    "UPDATE nelyo_identity.clinician_mfa_challenge SET expires_at=NOW()-INTERVAL '1 second' WHERE digest=$1",
    [createHash("sha256").update(expired).digest("hex")]
  );
  let n = Math.floor(Date.now() / 30000);
  assert.equal(
    (await post("complete", { challengeToken: expired, code: totpAtStep(seed, n) })).status,
    401
  );
  const [first, second] = await Promise.all([start(), start()]);
  n = Math.floor(Date.now() / 30000);
  const good = totpAtStep(seed, n);
  const valid = new Set([-2, -1, 0, 1, 2].map((d) => totpAtStep(seed, n + d)));
  const wrong = Array.from({ length: 8 }, (_, i) => String(i).padStart(6, "0")).find(
    (x) => !valid.has(x)
  );
  assert(wrong);
  assert.equal((await post("complete", { challengeToken: first, code: wrong })).status, 401);
  const responses = await Promise.all(
    [first, second].map((challengeToken) => post("complete", { challengeToken, code: good }))
  );
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 401]);
  const {
    data: { sessionId }
  } = await responses.find((r) => r.status === 201).json();
  const resolved = await fetch(new URL("/api/session/context", origin), {
    headers: { "x-nelyo-session": sessionId }
  });
  assert.equal(resolved.status, 200);
  const { data: session } = await resolved.json();
  assert.equal(session.authLevel, "elevated");
  assert.equal(session.activeTenantId, fixture.organizationId);
  assert(session.persona.actorRoles.includes("clinician"));
  assert.equal((await post("complete", { challengeToken: first, code: good })).status, 401);
  console.log(
    "Clinician MFA: ineligible account, expired challenge, wrong code, simultaneous replay, and elevated tenant session passed."
  );
} finally {
  seed.fill(0);
  await pool.end();
}
