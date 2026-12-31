import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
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
const password = "Synthetic-only-" + randomUUID() + "!";
const credential = await hashPassword(password);
const apiOrigin = "http://127.0.0.1:4417";
const adminOrigin = "http://127.0.0.1:4287";
const proc = [];
let browser;

try {
  const client = await pool.connect();
  let ops, target, manager, reviewer, readOnly, appointment;
  try {
    await client.query("BEGIN");
    async function org(name) {
      return createOrganization(client, {
        legalName: name,
        displayName: name,
        organizationType: "hospital",
        status: "active"
      });
    }
    ops = await org("Synthetic Finance Operations");
    target = await org("Synthetic Finance Clinic");
    async function fixture(name, grants) {
      const person = await createPerson(client, { displayName: "Synthetic " + name });
      const account = await createUserAccount(client, {
        personId: person.id,
        loginEmail: `finance-${name}-${randomUUID()}@example.invalid`,
        status: "active"
      });
      await createPasswordCredential(client, {
        userAccountId: account.id,
        passwordHash: credential.hash,
        algorithm: credential.algorithm
      });
      const membership = await createMembership(client, {
        organizationId: ops.id,
        personId: person.id,
        status: "active"
      });
      await assignRole(client, {
        organizationId: ops.id,
        membershipId: membership.id,
        roleCode: "platform-admin"
      });
      const seed = randomBytes(20);
      await client.query(
        "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
        [account.id, ops.id, sealClinicianTotp(seed, key, account.id, ops.id)]
      );
      for (const cap of grants)
        await client.query(
          "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
          [ops.id, account.id, cap]
        );
      return { ...account, seed };
    }
    manager = await fixture("manager", ["finance.read", "finance.manage"]);
    reviewer = await fixture("reviewer", ["finance.read", "finance.manage"]);
    readOnly = await fixture("readonly", ["finance.read"]);
    appointment = randomUUID();
    await client.query(
      `INSERT INTO nelyo_appointment.appointment(appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,reason_for_visit,status)
      VALUES($1,$2,$3,$4,NOW()-INTERVAL '1 hour',NOW()-INTERVAL '30 minutes','consultation','PRIVATE SYNTHETIC VISIT MARKER','completed')`,
      [appointment, randomUUID(), randomUUID(), target.id]
    );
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
    NELYO_LOCAL_OPERATOR_TENANT: ops.id,
    NELYO_LOCAL_CARE_JOURNEY_TENANT: target.id,
    NELYO_LOCAL_FINANCE: "1",
    NELYO_LOCAL_FINANCE_TENANT: target.id,
    NELYO_API_BASE_URL: apiOrigin,
    HOST: "127.0.0.1"
  };
  delete env.NELYO_AUTH_MAIL_ENDPOINT;
  delete env.NELYO_AUTH_MAIL_BEARER;
  delete env.NELYO_LOCAL_SYNTHETIC_VIDEO;
  delete env.NELYO_TEST_ENABLE_VIDEO;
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
  start(process.execPath, ["apps/api/lib/nest/main.js"], root, { PORT: "4417" });
  start(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4287"],
    join(root, "apps/admin-web"),
    {}
  );
  async function ready(url) {
    for (let n = 0; n < 80; n++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        /* wait for local listener */
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("Service not ready: " + url);
  }
  await Promise.all([ready(apiOrigin + "/api/health"), ready(adminOrigin + "/operations")]);
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  async function login(who) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.route("**/*", (r) =>
      new URL(r.request().url()).origin === adminOrigin ? r.continue() : r.abort()
    );
    const page = await context.newPage();
    await page.goto(adminOrigin + "/operations");
    await page.getByLabel("Email address").fill(who.loginEmail);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page
      .getByLabel("Authenticator code")
      .fill(totpAtStep(who.seed, Math.floor(Date.now() / 30000)));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await page.getByRole("heading", { name: "Synthetic finance rehearsal" }).waitFor();
    return { context, page };
  }
  const a = await login(manager);
  const page = a.page;
  await page.getByLabel("Existing synthetic appointment UUID").fill(appointment);
  await page.getByLabel("Quote fixture amount (kobo)").fill("100000");
  await page.getByRole("button", { name: "Record fixture quote", exact: true }).click();
  const card = page.getByRole("article", { name: "Synthetic payment for " + appointment });
  await card.getByRole("heading", { name: /· quoted$/ }).waitFor();
  for (const state of ["initiated", "authorized", "settled"]) {
    await card.getByRole("button", { name: "Record fixture " + state, exact: true }).click();
    await card.getByRole("heading", { name: new RegExp("· " + state + "$") }).waitFor();
  }
  await card.getByText(/Balanced double-entry journal/).waitFor();
  await card.getByText(/Captured.*1,000/).waitFor();
  await card.getByLabel("Synthetic refund amount (kobo)").fill("25000");
  await card.getByRole("button", { name: "Record fixture refund request", exact: true }).click();
  await card.getByText(/· requested$/).waitFor();
  for (const state of ["eligibility-review", "approved", "processing", "completed"]) {
    await card.getByRole("button", { name: "Fixture refund " + state, exact: true }).click();
    await card.getByText(new RegExp("· " + state + "$")).waitFor();
  }
  await card.getByLabel("Synthetic observed net (kobo)").fill("100000");
  await card.getByRole("button", { name: "Compare fixture balances", exact: true }).click();
  await card.getByText(/discrepancy · Expected/).waitFor();
  await card.getByLabel("Synthetic observed net (kobo)").fill("75000");
  await card.getByRole("button", { name: "Compare fixture balances", exact: true }).click();
  await card.getByText(/matched · Expected/).waitFor();
  await card.getByLabel("Synthetic clinician tracking amount (kobo)").fill("45000");
  await card.getByRole("button", { name: "Record tracking only", exact: true }).click();
  await card.getByText(/recorded-fixture\. No money transferred/).waitFor();
  await card
    .getByRole("button", { name: "Review fixture record (second operator)", exact: true })
    .click();
  await page.getByRole("alert").filter({ hasText: "conflicted" }).waitFor();
  assert.equal(
    (
      await pool.query(
        "SELECT p.state FROM nelyo_foundation.synthetic_finance_payout_tracking p JOIN nelyo_foundation.synthetic_finance_payment f ON f.payment_id=p.payment_id WHERE f.tenant_id=$1 AND f.order_id=$2",
        [target.id, appointment]
      )
    ).rows[0].state,
    "recorded-fixture"
  );
  await a.context.close();

  const b = await login(reviewer);
  const reviewCard = b.page.getByRole("article", { name: "Synthetic payment for " + appointment });
  await reviewCard
    .getByRole("button", { name: "Review fixture record (second operator)", exact: true })
    .click();
  await reviewCard.getByText(/reviewed-fixture\. No money transferred/).waitFor();
  assert.equal(
    (
      await pool.query(
        "SELECT p.state FROM nelyo_foundation.synthetic_finance_payout_tracking p JOIN nelyo_foundation.synthetic_finance_payment f ON f.payment_id=p.payment_id WHERE f.tenant_id=$1 AND f.order_id=$2",
        [target.id, appointment]
      )
    ).rows[0].state,
    "reviewed-fixture"
  );
  const disputed = b.page.getByRole("article", { name: "Synthetic payment for " + appointment });
  await disputed.getByLabel("Reported fictional dispute amount").fill("1000");
  await disputed.getByRole("button", { name: "Record dispute hold only" }).click();
  await disputed.getByText("Settlement held for independent review.").waitFor();
  await b.context.close();

  const c = await login(readOnly);
  await c.page
    .getByRole("article", { name: "Synthetic payment for " + appointment })
    .getByText(/reviewed-fixture/)
    .waitFor();
  await c.page.getByText("Settlement held for independent review.").waitFor();
  assert.equal(await c.page.getByRole("button", { name: "Record dispute hold only" }).count(), 0);
  assert.equal(
    await c.page.getByRole("button", { name: "Record fixture quote", exact: true }).count(),
    0
  );
  assert.equal(
    await c.page
      .getByRole("button", { name: "Review fixture record (second operator)", exact: true })
      .count(),
    0
  );
  assert.equal(
    await c.page.getByText("PRIVATE SYNTHETIC VISIT MARKER", { exact: true }).count(),
    0
  );
  for (const width of [768, 390]) {
    await c.page.setViewportSize({ width, height: 844 });
    await c.page.getByText(/Balanced double-entry journal/).waitFor();
    const overflows = await c.page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert.equal(overflows, false, "Finance workspace must fit viewport " + width);
  }
  await c.context.close();
  const history = await pool.query(
    "SELECT command_name,outcome FROM nelyo_foundation.audit_event WHERE command_name LIKE 'finance.synthetic.%' AND actor_account_ref=ANY($1::text[])",
    [[manager.id, reviewer.id]]
  );
  assert.equal(history.rows.filter((r) => r.outcome === "committed").length, 14);
  console.log(
    "Finance browser: MFA, scoped read/manage, exact fixture capture, balanced ledger, partial refund, discrepancy/matched reconciliation, distinct reviewer, open dispute settlement hold, read-only controls, audit, desktop/tablet/mobile layout and no clinical marker passed."
  );
} finally {
  await browser?.close();
  for (const child of proc) child.kill();
  await pool.end();
}
