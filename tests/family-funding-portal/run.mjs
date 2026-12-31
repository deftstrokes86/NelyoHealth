import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import {
  createDatabaseClient,
  createOrganization,
  createPerson,
  createUserAccount,
  createSession,
  localDatabaseConfigFromEnv
} from "../../packages/database/lib/index.js";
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

const db = createDatabaseClient(cfg),
  root = process.cwd();
const api = "http://127.0.0.1:4419",
  web = "http://127.0.0.1:4291";
const children = [];
let browser;

try {
  await db.connect();
  const tenant = await createOrganization(db, {
    legalName: "SYN-Family Browser",
    displayName: "SYN-Family Browser"
  });
  async function fixture() {
    const person = await createPerson(db, {
      displayName: "SYN-Family Adult",
      dateOfBirthIso: "1990-01-01"
    });
    const account = await createUserAccount(db, {
      personId: person.id,
      loginEmail: `family-${randomUUID()}@example.invalid`,
      status: "active"
    });
    await db.query(
      "UPDATE nelyo_identity.user_account SET patient_self_service=TRUE,email_activated_at=NOW(),identity_verified_at=NOW() WHERE id=$1",
      [account.id]
    );
    const session = await createSession(db, {
      userAccountId: account.id,
      expiresAtIso: new Date(Date.now() + 3600000).toISOString()
    });
    return { person: person.id, account: account.id, session: session.id };
  }
  const sponsor = await fixture(),
    beneficiary = await fixture(),
    appointment = randomUUID(),
    payment = randomUUID();
  await db.query(
    `INSERT INTO nelyo_appointment.appointment(appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,status,reason_for_visit)
      VALUES($1,$2,$3,$4,NOW(),NOW()+INTERVAL '30 minutes','consultation','confirmed','SYN-PRIVATE-MARKER')`,
    [appointment, beneficiary.person, randomUUID(), tenant.id]
  );
  await db.query(
    "INSERT INTO nelyo_foundation.synthetic_finance_payment(payment_id,tenant_id,order_id,amount_minor,state) VALUES($1,$2,$3,250000,'quoted')",
    [payment, tenant.id, appointment]
  );

  const env = {
    ...process.env,
    NELYO_LOCAL_FAMILY_FUNDING: "1",
    NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
    NELYO_LOCAL_CARE_JOURNEY_TENANT: tenant.id,
    NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: randomUUID(),
    NELYO_API_BASE_URL: api,
    HOST: "127.0.0.1"
  };
  delete env.NELYO_AUTH_MAIL_ENDPOINT;
  delete env.NELYO_AUTH_MAIL_BEARER;
  delete env.NELYO_PATIENT_EMAIL_ORIGIN;
  const start = (args, cwd, more = {}) => {
    const p = spawn(process.execPath, args, {
      cwd,
      env: { ...env, ...more },
      stdio: ["ignore", "ignore", "inherit"]
    });
    children.push(p);
    return p;
  };
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4419" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4291"],
    join(root, "apps/patient-web")
  );
  async function ready(url) {
    for (let n = 0; n < 120; n++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        /* Wait for the local listener. */
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("Local service not ready: " + url);
  }
  await Promise.all([ready(api + "/api/health"), ready(web + "/family-funding")]);
  browser = await chromium.launch({
    executablePath: process.env.NELYO_TEST_CHROMIUM,
    args: ["--no-sandbox"]
  });
  async function open(who, viewport) {
    const c = await browser.newContext({ viewport });
    await c.route("**/*", (r) =>
      new URL(r.request().url()).origin === web ? r.continue() : r.abort()
    );
    await c.addCookies([
      { name: "nelyo_session_id", value: who.session, url: web, httpOnly: true, sameSite: "Lax" }
    ]);
    const page = await c.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(web + "/family-funding");
    await page.getByRole("heading", { name: "Your private invitation reference" }).waitFor();
    return { c, page, errors };
  }
  const a = await open(sponsor, { width: 1440, height: 900 }),
    b = await open(beneficiary, { width: 390, height: 844 });
  await a.page.getByLabel("Plan kind").selectOption("diaspora");
  await a.page.getByRole("button", { name: "Create fictional plan" }).click();
  await a.page.getByRole("heading", { name: "diaspora · sponsor" }).waitFor();
  await a.page.getByLabel("Verified adult invitation reference").fill(beneficiary.account);
  await a.page.getByRole("button", { name: "Invite beneficiary" }).click();
  await a.page.getByText("invited", { exact: true }).waitFor();
  await b.page.reload();
  await b.page.getByRole("heading", { name: "diaspora · beneficiary" }).waitFor();
  assert.equal(await b.page.getByRole("button", { name: "Accept invitation" }).isEnabled(), false);
  await b.page
    .getByLabel(
      "I accept financial-only support. I do not grant clinical access or care authority."
    )
    .check();
  await b.page.getByRole("button", { name: "Accept invitation" }).click();
  await b.page.getByText("accepted", { exact: true }).waitFor();
  await b.page.getByLabel("Your own consultation quote").selectOption(payment);
  await b.page.getByRole("button", { name: "Request fictional funding" }).click();
  await b.page.getByText("₦2,500.00 · pending-review", { exact: true }).waitFor();
  await a.page.reload();
  await a.page.getByText("₦2,500.00 · pending-review", { exact: true }).waitFor();
  await a.page.getByRole("button", { name: "Approve fixture" }).click();
  await a.page.getByText("₦2,500.00 · approved-fixture", { exact: true }).waitFor();
  const sponsorBody = await (await a.c.request.get(web + "/api/family-funding")).text();
  assert(
    !sponsorBody.includes(appointment) &&
      !sponsorBody.includes(payment) &&
      !sponsorBody.includes("SYN-PRIVATE-MARKER")
  );
  const csrf = await a.c.request.post(web + "/api/family-funding", {
    headers: { origin: "https://unrelated.example.invalid" },
    data: { action: "create" }
  });
  assert.equal(csrf.status(), 403);
  await b.page.reload();
  await b.page.getByText("₦2,500.00 · approved-fixture", { exact: true }).waitFor();
  assert.equal(
    await b.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true
  );
  assert.equal(
    await a.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    true
  );
  await b.page.getByRole("button", { name: "Leave or withdraw invitation" }).click();
  await b.page.getByText("revoked", { exact: true }).waitFor();
  await a.page.reload();
  await a.page.getByText("₦2,500.00 · withdrawn", { exact: true }).waitFor();
  const actualPayment = await db.query(
    "SELECT state FROM nelyo_foundation.synthetic_finance_payment WHERE payment_id=$1",
    [payment]
  );
  assert.equal(actualPayment.rows[0].state, "quoted");
  assert.deepEqual([...a.errors, ...b.errors], []);
  console.log(
    "PASS: desktop sponsor + mobile adult beneficiary; create, invite, accept, request, review, immediate leave; private projection, CSRF denial, no charge, no horizontal overflow, no page errors."
  );
} finally {
  if (browser) await browser.close();
  for (const child of children) child.kill("SIGTERM");
  await db.end().catch(() => {});
}
