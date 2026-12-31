/**
 * Actual local browser rehearsal of patient self-intake plus operator handoff,
 * including independent reviewer approval with MFA and patient acknowledgement.
 * Requires an empty disposable synthetic DB and already built API/web apps.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv,
  createOrganization,
  createPerson,
  createUserAccount,
  createMembership,
  createPasswordCredential,
  assignRole
} from "../../packages/database/lib/index.js";
import { hashPassword } from "../../apps/api/lib/password-hashing.js";
import { sealClinicianTotp, totpAtStep } from "../../apps/api/lib/clinician-totp.js";
import { sealPatientTotp } from "../../apps/api/lib/patient-totp.js";

const cfg = localDatabaseConfigFromEnv();
if (
  process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
  cfg.host !== "127.0.0.1" ||
  cfg.ssl ||
  !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) ||
  process.env.RENDER
)
  throw new Error("Disposable synthetic database required");
const port = (name, fallback) => {
  const parsed = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(parsed) || parsed < 1024 || parsed > 65535) throw new Error("Invalid port");
  return parsed;
};
const apiPort = port("NELYO_SUPPORT_TEST_API_PORT", 4416);
const adminPort = port("NELYO_SUPPORT_TEST_ADMIN_PORT", 4288);
const patientPort = port("NELYO_SUPPORT_TEST_PATIENT_PORT", 4289);
assert.equal(new Set([apiPort, adminPort, patientPort]).size, 3);
const apiOrigin = "http://127.0.0.1:" + apiPort;
const adminOrigin = "http://127.0.0.1:" + adminPort;
const patientOrigin = "http://127.0.0.1:" + patientPort;
const pool = createDatabasePool(cfg);
const operatorKey = randomBytes(32),
  clinicianKey = randomBytes(32),
  patientKey = randomBytes(32);
const credential = "Synthetic-only-" + randomUUID() + "!";
const hash = await hashPassword(credential);
const processes = [];
let browser;
try {
  let ops, clinical, patient, operator, reviewer;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // This must not run against an already populated care environment.
    assert.equal(
      (await client.query("SELECT COUNT(*)::int AS count FROM nelyo_identity.user_account")).rows[0]
        .count,
      0
    );
    ops = await createOrganization(client, {
      legalName: "Synthetic Operations",
      displayName: "Synthetic Operations",
      organizationType: "hospital",
      status: "active"
    });
    clinical = await createOrganization(client, {
      legalName: "Synthetic Clinical Review",
      displayName: "Synthetic Clinical Review",
      organizationType: "hospital",
      status: "active"
    });
    async function fixture(name, organization, role, key) {
      const person = await createPerson(client, { displayName: "Synthetic " + name });
      const account = await createUserAccount(client, {
        personId: person.id,
        loginEmail: `support-${name}-${randomUUID()}@example.invalid`,
        status: "active"
      });
      await createPasswordCredential(client, {
        userAccountId: account.id,
        passwordHash: hash.hash,
        algorithm: hash.algorithm
      });
      const seed = randomBytes(20);
      if (organization) {
        const membership = await createMembership(client, {
          organizationId: organization.id,
          personId: person.id,
          status: "active"
        });
        await assignRole(client, {
          organizationId: organization.id,
          membershipId: membership.id,
          roleCode: role
        });
        await client.query(
          "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
          [account.id, organization.id, sealClinicianTotp(seed, key, account.id, organization.id)]
        );
      } else {
        await client.query(
          "UPDATE nelyo_identity.user_account SET patient_self_service=TRUE,email_activated_at=NOW() WHERE id=$1",
          [account.id]
        );
        await client.query(
          "INSERT INTO nelyo_identity.patient_totp(user_account_id,secret_box,last_accepted_step) VALUES($1,$2,0)",
          [account.id, sealPatientTotp(seed, key, account.id)]
        );
      }
      return { ...account, seed };
    }
    patient = await fixture("patient", null, null, patientKey);
    operator = await fixture("operator", ops, "platform-admin", operatorKey);
    reviewer = await fixture("reviewer", clinical, "clinician", clinicianKey);
    for (const capability of ["patients.read", "patients.manage"])
      await client.query(
        "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
        [ops.id, operator.id, capability]
      );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const env = {
    ...process.env,
    NELYO_DEPLOYMENT_ENV: "local",
    NELYO_LOCAL_PATIENT_SUPPORT: "1",
    NELYO_LOCAL_OPERATOR_MFA: "1",
    NELYO_LOCAL_OPERATOR_MFA_KEY: operatorKey.toString("hex"),
    NELYO_LOCAL_OPERATOR_TENANT: ops.id,
    NELYO_CLINICIAN_MFA_ENABLED: "1",
    NELYO_CLINICIAN_MFA_KEY: clinicianKey.toString("hex"),
    NELYO_CLINICIAN_MFA_TENANT_ID: clinical.id,
    NELYO_LOCAL_CARE_JOURNEY_TENANT: clinical.id,
    NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
    NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: reviewer.id,
    NELYO_LOCAL_PATIENT_MFA: "1",
    NELYO_PATIENT_MFA_KEY: patientKey.toString("hex"),
    NELYO_LOCAL_SYNTHETIC_VIDEO: "0",
    NELYO_API_BASE_URL: apiOrigin,
    HOST: "127.0.0.1"
  };
  delete env.NELYO_AUTH_MAIL_ENDPOINT;
  delete env.NELYO_AUTH_MAIL_BEARER;
  function start(args, cwd, extra = {}) {
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...env, ...extra },
      stdio: ["ignore", "ignore", "ignore"]
    });
    processes.push(child);
  }
  const root = process.cwd();
  start(["apps/api/lib/nest/main.js"], root, { PORT: String(apiPort) });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(adminPort)],
    join(root, "apps/admin-web")
  );
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(patientPort)],
    join(root, "apps/patient-web")
  );
  async function ready(url) {
    for (let n = 0; n < 100; n++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        /* bounded retry while local listener starts */
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("Local server not ready: " + url);
  }
  await Promise.all([
    ready(apiOrigin + "/api/health"),
    ready(adminOrigin + "/operations"),
    ready(patientOrigin + "/sign-in")
  ]);
  async function send(path, body, session) {
    return fetch(apiOrigin + path, {
      method: body ? "POST" : "GET",
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        ...(session ? { "x-nelyo-session": session } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
  }
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  const patientContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true
  });
  const adminContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await patientContext.route("**/*", (r) =>
    new URL(r.request().url()).origin === patientOrigin ? r.continue() : r.abort()
  );
  await adminContext.route("**/*", (r) =>
    new URL(r.request().url()).origin === adminOrigin ? r.continue() : r.abort()
  );
  const p = await patientContext.newPage(),
    a = await adminContext.newPage();
  p.setDefaultTimeout(12000);
  a.setDefaultTimeout(12000);
  const codeFor = (seed) => totpAtStep(seed, Math.floor(Date.now() / 30000));
  await p.goto(patientOrigin + "/sign-in");
  await p.getByLabel(/email address/i).fill(patient.loginEmail);
  await p.locator("input[autocomplete=current-password]").fill(credential);
  await p.getByLabel("Authenticator code (if enabled)").fill(codeFor(patient.seed));
  await p.getByRole("button", { name: "Sign in", exact: true }).click();
  await p.waitForURL("**/dashboard");
  console.log("Patient MFA login confirmed.");
  await p.goto(patientOrigin + "/account/support");
  await p.getByRole("heading", { name: "Account support", exact: true }).waitFor();
  await p.getByRole("heading", { name: "Support case timeline" }).waitFor();
  await p.getByText("No support requests yet.").waitFor();
  await p.getByLabel("Category").selectOption("lost-authenticator");
  await p.getByRole("button", { name: "Create support request" }).click();
  const patientCase = p.locator("article").filter({
    has: p.getByRole("heading", { name: "Lost authenticator assistance", exact: true })
  });
  await patientCase.getByText("open · revision 1").waitFor();
  assert.ok(await p.getByRole("button", { name: "Create support request" }).isDisabled());
  for (const width of [390, 768, 1440]) {
    await p.setViewportSize({ width, height: 900 });
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const audit = await new AxeBuilder({ page: p }).include("main").analyze();
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      []
    );
  }
  await p.setViewportSize({ width: 390, height: 844 });
  console.log("Patient browser created support case.");

  await a.goto(adminOrigin + "/operations");
  await a.getByLabel("Email address").fill(operator.loginEmail);
  await a.getByLabel("Password").fill(credential);
  await a.getByRole("button", { name: "Continue", exact: true }).click();
  await a.getByLabel("Authenticator code").fill(codeFor(operator.seed));
  await a.getByRole("button", { name: "Verify and sign in" }).click();
  await a.getByRole("heading", { name: "Patient account support" }).waitFor();
  console.log("Operator MFA login and support panel confirmed.");
  const operatorCase = a
    .locator("article")
    .filter({ has: a.getByRole("heading", { name: "Lost authenticator handoff", exact: true }) });
  await operatorCase.getByText(/open · revision 1/).waitFor();
  await operatorCase.getByRole("button", { name: "Triage support case" }).click();
  await operatorCase.getByText(/triaged · revision 2/).waitFor();
  await operatorCase.getByRole("button", { name: "Route support handoff" }).click();
  await a.getByRole("alert").filter({ hasText: "required independent identity review" }).waitFor();

  // Existing identity-review workflow, not a fixture-side approval or admin shortcut.
  const submitted = await p.evaluate(
    async () =>
      (
        await fetch("/api/identity-review", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ evidence: "SYN-ID-SUPP0001", version: 0 })
        })
      ).status
  );
  assert.equal(submitted, 200);
  const startReviewer = await send("/api/auth/clinician-mfa/start", {
    email: reviewer.loginEmail,
    password: credential
  });
  assert.equal(startReviewer.status, 201);
  const challengeToken = (await startReviewer.json()).data.challengeToken;
  const signedReviewer = await send("/api/auth/clinician-mfa/complete", {
    challengeToken,
    code: codeFor(reviewer.seed)
  });
  assert.equal(signedReviewer.status, 201);
  const reviewerSession = (await signedReviewer.json()).data.sessionId;
  const q = await send("/api/local-identity-review/reviewer", undefined, reviewerSession);
  assert.equal(q.status, 200);
  const review = (await q.json()).data[0];
  assert.ok(review?.reviewId);
  const approved = await send(
    "/api/local-identity-review/reviewer/" + review.reviewId,
    { action: "approved", version: review.version },
    reviewerSession
  );
  assert.equal(approved.status, 200);
  console.log("Existing independent clinician review approved.");

  await operatorCase.getByRole("button", { name: "Route support handoff" }).click();
  await operatorCase.getByText(/awaiting patient · revision 3/).waitFor();
  await p.getByRole("button", { name: "Refresh my cases" }).click();
  await patientCase.getByText("awaiting patient · revision 3").waitFor();
  const ack = patientCase.getByRole("button", { name: "Acknowledge support handoff" });
  assert.ok(await ack.isDisabled());
  await patientCase
    .getByRole("checkbox", { name: /I acknowledge this support handoff only/ })
    .check();
  await ack.click();
  await patientCase.getByText("handoff ready · revision 4").waitFor();
  await a.getByRole("button", { name: "Refresh patient support" }).click();
  await operatorCase.getByText(/handoff ready · revision 4/).waitFor();
  await operatorCase.getByRole("button", { name: "Close support case" }).click();
  await operatorCase.getByText(/closed · revision 5/).waitFor();
  await p.getByRole("button", { name: "Refresh my cases" }).click();
  await patientCase.getByText("closed · revision 5").waitFor();
  const rows = (
    await pool.query(
      "SELECT c.id,c.state,c.version,c.identity_review_id,c.acknowledged_at,f.revoked_at FROM nelyo_foundation.synthetic_patient_support_case c JOIN nelyo_identity.patient_totp f ON f.user_account_id=c.account_id WHERE c.account_id=$1",
      [patient.id]
    )
  ).rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].state, "closed");
  assert.equal(rows[0].version, 5);
  assert.equal(rows[0].identity_review_id, review.reviewId);
  assert.ok(rows[0].acknowledged_at);
  assert.equal(rows[0].revoked_at, null);
  assert.equal(
    (await send("/api/auth/sessions", { email: patient.loginEmail, password: credential })).status,
    401
  );
  assert.deepEqual(
    (
      await pool.query(
        "SELECT action FROM nelyo_foundation.synthetic_patient_support_history WHERE case_id=$1 ORDER BY version",
        [rows[0].id]
      )
    ).rows.map((r) => r.action),
    ["request", "triage", "route", "acknowledge", "close"]
  );
  assert.equal(
    (
      await pool.query(
        "SELECT COUNT(*)::int AS count FROM nelyo_foundation.audit_event WHERE aggregate_id=$1 AND outcome='committed' AND source='command'",
        [rows[0].id]
      )
    ).rows[0].count,
    5
  );
  await p.getByLabel("Category").selectOption("account-help");
  await p.getByRole("button", { name: "Create support request" }).click();
  const cancellation = p
    .locator("article")
    .filter({ has: p.getByRole("heading", { name: "Account assistance", exact: true }) });
  await cancellation.getByText("open · revision 1").waitFor();
  await cancellation.getByRole("button", { name: "Cancel support case" }).click();
  const dlg = p.getByRole("dialog", { name: "Confirm support cancellation" });
  await dlg.getByRole("button", { name: "Keep request" }).click();
  await cancellation.getByText("open · revision 1").waitFor();
  await cancellation.getByRole("button", { name: "Cancel support case" }).click();
  await dlg.getByRole("button", { name: "Confirm cancellation" }).click();
  await cancellation.getByText("cancelled · revision 2").waitFor();
  assert.deepEqual(
    (
      await pool.query(
        "SELECT state,version FROM nelyo_foundation.synthetic_patient_support_case WHERE account_id=$1 AND kind='account-help'",
        [patient.id]
      )
    ).rows,
    [{ state: "cancelled", version: 2 }]
  );
  console.log(
    "Support cancellation confirmation, duplicate control and responsive accessibility passed."
  );
  console.log(
    "PASS: patient mobile-size browser sign-in+MFA, self intake, operator MFA/triage, route blocked without independent identity review, existing reviewer authentication+approval, patient consent acknowledgement, operator close, persistence/audit history, no MFA bypass."
  );
  await patientContext.close();
  await adminContext.close();
} finally {
  await browser?.close();
  for (const child of processes) child.kill();
  await Promise.all(
    processes.map((c) =>
      c.exitCode !== null || c.signalCode !== null
        ? Promise.resolve()
        : new Promise((resolve) => c.once("exit", resolve))
    )
  );
  await pool.end();
}
