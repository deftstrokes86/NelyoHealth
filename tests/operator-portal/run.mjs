import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import {
  createDatabasePool,
  createOrganization,
  createPerson,
  createUserAccount,
  createMembership,
  createPasswordCredential,
  assignRole,
  localDatabaseConfigFromEnv
} from "../../packages/database/lib/index.js";
import { hashPassword } from "../../apps/api/lib/password-hashing.js";
import { sealClinicianTotp, totpAtStep } from "../../apps/api/lib/clinician-totp.js";
import { chromium } from "@playwright/test";
const cfg = localDatabaseConfigFromEnv();
if (
  process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
  cfg.host !== "127.0.0.1" ||
  cfg.ssl ||
  !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) ||
  process.env.RENDER
)
  throw new Error("Disposable synthetic database required");
const pool = createDatabasePool(cfg);
const key = randomBytes(32);
const allPanels = process.env.NELYO_TEST_NEXT_PRIORITIES === "1";
const password = "Synthetic-only-" + randomUUID() + "!";
const credential = await hashPassword(password);
const apiOrigin = "http://127.0.0.1:4411";
const adminOrigin = "http://127.0.0.1:4285";
const proc = [];
let browser;
const temp = await mkdtemp(join(tmpdir(), "nelyo-operator-"));
try {
  const client = await pool.connect();
  let tenant,
    other,
    operator,
    testOperator,
    handoffOperator,
    readOnly,
    noGrant,
    wrongMember,
    patient,
    caseA,
    caseB,
    foreign;
  try {
    await client.query("BEGIN");
    tenant = await createOrganization(client, {
      legalName: "Synthetic Operations",
      displayName: "Synthetic Operations",
      organizationType: "hospital",
      status: "active"
    });
    other = await createOrganization(client, {
      legalName: "Synthetic Other Tenant",
      displayName: "Synthetic Other Tenant",
      organizationType: "hospital",
      status: "active"
    });
    async function fixture(name, org, role) {
      const person = await createPerson(client, { displayName: "Synthetic " + name });
      const account = await createUserAccount(client, {
        personId: person.id,
        loginEmail: `op-${name}-${randomUUID()}@example.invalid`,
        status: "active"
      });
      await createPasswordCredential(client, {
        userAccountId: account.id,
        passwordHash: credential.hash,
        algorithm: credential.algorithm
      });
      const seed = randomBytes(20);
      if (org) {
        const membership = await createMembership(client, {
          organizationId: org.id,
          personId: person.id,
          status: "active"
        });
        await assignRole(client, {
          organizationId: org.id,
          membershipId: membership.id,
          roleCode: role
        });
        await client.query(
          "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
          [account.id, org.id, sealClinicianTotp(seed, key, account.id, org.id)]
        );
      }
      return { ...account, seed };
    }
    operator = await fixture("browser", tenant, "platform-admin");
    testOperator = await fixture("api", tenant, "platform-admin");
    handoffOperator = await fixture("handoff", tenant, "platform-admin");
    readOnly = await fixture("read-only", tenant, "platform-admin");
    noGrant = await fixture("no-grants", tenant, "platform-admin");
    for (const [who, grants] of [
      [
        operator,
        [
          "dashboard.read",
          "exceptions.read",
          "exceptions.manage",
          "permissions.read",
          "permissions.manage",
          ...(allPanels
            ? [
                "clinicians.read",
                "clinicians.manage",
                "clinics.read",
                "clinics.manage",
                "patients.read",
                "patients.manage",
                "appointments.read",
                "appointments.manage",
                "finance.read",
                "finance.manage",
                "notifications.read",
                "notifications.manage"
              ]
            : [])
        ]
      ],
      [testOperator, ["dashboard.read", "exceptions.read", "exceptions.manage"]],
      [handoffOperator, ["dashboard.read", "exceptions.read", "exceptions.manage"]],
      [readOnly, ["exceptions.read"]]
    ]) {
      for (const capability of grants)
        await client.query(
          "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
          [tenant.id, who.id, capability]
        );
    }
    wrongMember = await fixture("wrong-role", tenant, "clinician");
    patient = await fixture("patient", null, null);
    async function createCase(org, kind) {
      return (
        await client.query(
          "INSERT INTO nelyo_foundation.synthetic_operator_exception(tenant_id,kind) VALUES($1,$2) RETURNING id",
          [org.id, kind]
        )
      ).rows[0].id;
    }
    caseA = await createCase(tenant, "booking-handoff");
    caseB = await createCase(tenant, "notification-delivery");
    foreign = await createCase(other, "identity-review-routing");
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  const env = {
    ...process.env,
    NELYO_LOCAL_OPERATOR_MFA: "1",
    NELYO_LOCAL_OPERATOR_MFA_KEY: key.toString("hex"),
    NELYO_LOCAL_OPERATOR_TENANT: tenant.id,
    NELYO_API_BASE_URL: apiOrigin,
    HOST: "127.0.0.1",
    ...(allPanels
      ? {
          NELYO_LOCAL_CLINIC_MANAGEMENT: "1",
          NELYO_LOCAL_SYNTHETIC_CLINICIAN_ONBOARDING: "1",
          NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT: other.id,
          NELYO_CLINICIAN_MFA_ENABLED: "1",
          NELYO_CLINICIAN_MFA_TENANT_ID: other.id,
          NELYO_CLINICIAN_MFA_KEY: randomBytes(32).toString("hex"),
          NELYO_LOCAL_CARE_JOURNEY_TENANT: other.id,
          NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
          NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: wrongMember.id,
          NELYO_LOCAL_PATIENT_SUPPORT: "1",
          NELYO_LOCAL_FINANCE: "1",
          NELYO_LOCAL_FINANCE_TENANT: other.id,
          NELYO_LOCAL_NOTIFICATIONS_ENABLED: "1"
        }
      : {})
  };
  delete env.NELYO_AUTH_MAIL_ENDPOINT;
  delete env.NELYO_AUTH_MAIL_BEARER;
  const start = (cmd, args, cwd, more) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...env, ...more },
      stdio: ["ignore", "ignore", "ignore"]
    });
    proc.push(child);
    return child;
  };
  const root = process.cwd();
  start(process.execPath, ["apps/api/lib/nest/main.js"], root, { PORT: "4411" });
  start(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4285"],
    join(root, "apps/admin-web"),
    {}
  );
  async function ready(url) {
    for (let n = 0; n < 80; n++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        // The loopback listener may not yet be ready. Retry within the bounded wait.
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("Service did not become ready: " + url);
  }
  await Promise.all([ready(apiOrigin + "/api/health"), ready(adminOrigin + "/operations")]);
  async function request(path, body, session, method) {
    return fetch(apiOrigin + path, {
      method: method ?? (body ? "POST" : "GET"),
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        ...(session ? { "x-nelyo-session": session } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
  }
  const helper = (who) =>
    request("/api/auth/operator-mfa/start", { email: who.loginEmail, password });
  assert.equal((await helper(wrongMember)).status, 401);
  assert.equal((await helper(patient)).status, 401);
  const personal = await request("/api/auth/sessions", { email: patient.loginEmail, password });
  assert.equal(personal.status, 201);
  const personalId = (await personal.json()).data.sessionId;
  assert.ok(!(await request("/api/local-operator-exceptions", undefined, personalId)).ok);
  assert.ok(!(await request("/api/local-operator-exceptions")).ok);
  const startResult = await helper(testOperator);
  assert.equal(startResult.status, 201);
  const token = (await startResult.json()).data.challengeToken;
  assert.equal((await request("/api/local-operator-exceptions", undefined, token)).status, 401);
  const step = Math.floor(Date.now() / 30000);
  const code = totpAtStep(testOperator.seed, step);
  const bad = Array.from({ length: 10 }, (_, i) => String(i).repeat(6)).find(
    (c) => ![step - 1, step, step + 1].some((n) => totpAtStep(testOperator.seed, n) === c)
  );
  assert.equal(
    (await request("/api/auth/operator-mfa/complete", { challengeToken: token, code: bad })).status,
    401
  );
  const outcomes = await Promise.all(
    [1, 2].map(() => request("/api/auth/operator-mfa/complete", { challengeToken: token, code }))
  );
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [201, 401]);
  const session = (await outcomes.find((r) => r.status === 201).json()).data.sessionId;
  assert.equal(
    (await request("/api/local-operator-control/access", undefined, session)).status,
    200
  );
  assert.equal(
    (await request("/api/local-operator-control/dashboard", undefined, session)).status,
    200
  );
  assert.equal(
    (await request("/api/local-operator-control/permissions", undefined, session)).status,
    404
  );
  async function operatorLogin(who) {
    const challenge = await helper(who);
    assert.equal(challenge.status, 201);
    const token = (await challenge.json()).data.challengeToken;
    const auth = await request("/api/auth/operator-mfa/complete", {
      challengeToken: token,
      code: totpAtStep(who.seed, Math.floor(Date.now() / 30000))
    });
    assert.equal(auth.status, 201);
    return (await auth.json()).data.sessionId;
  }
  const readID = await operatorLogin(readOnly);
  assert.equal((await request("/api/local-operator-exceptions", undefined, readID)).status, 200);
  assert.equal(
    (
      await request(
        "/api/local-operator-exceptions/" + caseA,
        { action: "acknowledge", reason: "investigation-started", version: 1 },
        readID
      )
    ).status,
    404
  );
  const noID = await operatorLogin(noGrant);
  assert.equal((await request("/api/local-operator-control/access", undefined, noID)).status, 404);
  assert.equal((await request("/api/local-operator-exceptions", undefined, noID)).status, 404);
  const queue = await request("/api/local-operator-exceptions", undefined, session);
  assert.equal(queue.status, 200);
  const data = (await queue.json()).data;
  assert.equal(data.length, 2);
  assert.ok(!data.some((r) => r.id === foreign));
  assert.equal(
    (
      await request(
        "/api/local-operator-exceptions/" + foreign,
        { action: "acknowledge", reason: "investigation-started", version: 1 },
        session
      )
    ).status,
    404
  );
  assert.equal(
    (
      await request(
        "/api/local-operator-exceptions/" + caseA,
        { action: "resolve", reason: "fixture-verified", version: 1 },
        session
      )
    ).status,
    409
  );
  assert.equal(
    (
      await request(
        "/api/local-operator-exceptions/" + caseA,
        {
          action: "acknowledge",
          reason: "investigation-started",
          version: 1,
          patientRef: "forged"
        },
        session
      )
    ).status,
    400
  );
  const race = await Promise.all(
    [1, 2].map(() =>
      request(
        "/api/local-operator-exceptions/" + caseA,
        { action: "acknowledge", reason: "investigation-started", version: 1 },
        session
      )
    )
  );
  assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
  const handoffSession = await operatorLogin(handoffOperator);
  const command = (action, reason, version, actor) =>
    request("/api/local-operator-exceptions/" + caseA, { action, reason, version }, actor);
  assert.equal((await command("resolve", "fixture-verified", 2, handoffSession)).status, 409);
  assert.equal(
    (await command("reclaim", "previous-owner-unavailable", 2, handoffSession)).status,
    409
  );
  assert.equal((await command("resolve", "escalated-to-owner", 2, session)).status, 400);
  const escalation = await command("escalate", "requires-owner-follow-up", 2, session);
  assert.equal(escalation.status, 200);
  assert.equal((await escalation.json()).data.state, "escalated");
  assert.equal((await command("resolve", "fixture-verified", 3, session)).status, 409);
  assert.equal((await command("accept-handoff", "owner-handoff-accepted", 3, session)).status, 409);
  const accepted = await command("accept-handoff", "owner-handoff-accepted", 3, handoffSession);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).data.owner, "mine");
  assert.equal((await command("resolve", "fixture-verified", 4, session)).status, 409);
  assert.equal((await command("resolve", "fixture-verified", 4, handoffSession)).status, 200);
  const history = await pool.query(
    "SELECT action,reason,actor_account_id,version FROM nelyo_foundation.synthetic_operator_exception_history WHERE exception_id=$1 ORDER BY version",
    [caseA]
  );
  assert.deepEqual(
    history.rows.map((r) => [r.action, r.version, r.actor_account_id]),
    [
      ["acknowledge", 2, testOperator.id],
      ["escalate", 3, testOperator.id],
      ["accept-handoff", 4, handoffOperator.id],
      ["resolve", 5, handoffOperator.id]
    ]
  );
  const audit = await pool.query(
    "SELECT command_name,outcome FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND source='command'",
    [caseA]
  );
  assert.equal(audit.rows.filter((r) => r.outcome === "committed").length, 4);
  assert.equal(
    (await request("/api/auth/sessions/current", undefined, session, "DELETE")).status,
    204
  );
  assert.ok(!(await request("/api/local-operator-exceptions", undefined, session)).ok);
  console.log(
    "Operator direct API: wrong-role and unauthenticated denials, MFA replay, tenant isolation, conflicts, audit, sign-out passed."
  );
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route("**/*", (r) =>
    new URL(r.request().url()).origin === adminOrigin ? r.continue() : r.abort()
  );
  const page = await context.newPage();
  await page.goto(adminOrigin + "/operations");
  await page.getByLabel("Email address").waitFor();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (width <= 800) assert((await page.locator("main form").first().boundingBox()).y < 440);
  }
  await page.getByLabel("Email address").fill(operator.loginEmail);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page
    .getByLabel("Authenticator code")
    .fill(totpAtStep(operator.seed, Math.floor(Date.now() / 30000)));
  await page.getByRole("button", { name: "Verify and sign in" }).click();
  await page.getByRole("heading", { name: "Synthetic exceptions" }).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("heading", { name: "Operations overview" }).waitFor();
  await page.getByRole("heading", { name: "Operator permissions" }).waitFor();
  if (process.env.NELYO_LOCAL_ACCOUNT_SETTINGS === "1") {
    await page.getByText("Account preferences", { exact: true }).click();
    const settings = page.locator(".nh-staff-preferences");
    await settings.getByLabel("Preferred communication language").selectOption("Hausa");
    await settings.getByLabel("Preferred display name").fill("Synthetic operator preference");
    await settings.getByRole("button", { name: "Save preferences" }).click();
    await settings.getByText("Preferences saved.", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("Account preferences", { exact: true }).click();
    assert.equal(
      await settings.getByLabel("Preferred display name").inputValue(),
      "Synthetic operator preference"
    );
    assert.equal(
      await settings.getByLabel("Preferred communication language").inputValue(),
      "Hausa"
    );
    if (process.env.NELYO_LOCAL_SESSION_REVIEW === "1") {
      await settings.getByText("Sessions and devices", { exact: true }).click();
      await settings
        .locator(".nh-staff-security")
        .getByText("This session", { exact: false })
        .waitFor();
      await settings.getByText("Sessions and devices", { exact: true }).click();
    }
    await page.getByText("Account preferences", { exact: true }).click();
  }

  if (allPanels) {
    for (const heading of [
      "Clinician applications",
      "Partner clinics",
      "Patient account support",
      "Appointment oversight",
      "Synthetic finance rehearsal",
      "Notification monitoring"
    ]) {
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    }
    for (const view of [
      "clinicians",
      "clinics",
      "patients",
      "appointments",
      "finance",
      "notifications"
    ]) {
      assert.equal(
        await page.evaluate(
          async (view) => (await fetch("/api/operator?view=" + view)).status,
          view
        ),
        200,
        view + " BFF"
      );
    }
    const clinic = page.getByRole("region", { name: "Partner clinics" });
    await clinic.getByLabel("Clinic fixture code").fill("SYN-CLINIC-TEST01");
    await clinic.getByLabel("First facility code").fill("FAC-MAIN");
    await clinic.getByRole("button", { name: "Register pending clinic" }).click();
    await clinic.getByRole("button", { name: "Activate clinic" }).click();
    await clinic.getByRole("button", { name: "Suspend clinic (close open slots)" }).click();
    console.log(
      "All six specialist panels rendered; their BFF reads and clinic onboarding/activation/suspension completed."
    );
  }
  const target = page
    .locator("article")
    .filter({ has: page.getByRole("heading", { name: "Synthetic read-only", exact: true }) });
  await target.getByLabel("Capability for Synthetic read-only").selectOption("dashboard.read");
  await target.getByRole("button", { name: "Grant", exact: true }).click();
  await target.locator("p").filter({ hasText: "dashboard.read" }).waitFor();
  assert.equal(
    (await request("/api/local-operator-control/dashboard", undefined, readID)).status,
    200
  );
  await target.getByRole("button", { name: "Revoke", exact: true }).click();
  await target.locator("p").filter({ hasText: "dashboard.read" }).waitFor({ state: "hidden" });
  assert.equal(
    (await request("/api/local-operator-control/dashboard", undefined, readID)).status,
    404
  );

  const row = page.getByRole("listitem").filter({ hasText: "Notification delivery" });
  await row.getByRole("button", { name: "Claim and acknowledge" }).click();
  await row.getByRole("button", { name: "Resolve verified fixture" }).click();
  await row.getByText("State: resolved · Owner: You · Revision 3").waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.getByRole("heading", { name: "Operator sign-in" }).waitFor();
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM nelyo_foundation.synthetic_operator_exception_history WHERE exception_id=$1 AND actor_account_id=$2",
        [caseB, operator.id]
      )
    ).rows[0].count,
    2
  );
  await context.close();
  console.log(
    "Operator browser: password + authenticator, acknowledge, resolve, audit and sign-out passed."
  );
} finally {
  await browser?.close();
  for (const c of proc) c.kill();
  await Promise.all(
    proc.map((c) =>
      c.exitCode !== null ? Promise.resolve() : new Promise((r) => c.once("exit", r))
    )
  );
  await pool.end();
  await rm(temp, { recursive: true, force: true });
}
