// Actual applicant and reviewer browsers. Run only against a fresh disposable
// local synthetic DB with migrations, and built API/patient-web/admin-web.
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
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
const pool = createDatabasePool(cfg);
const operatorKey = randomBytes(32),
  clinicianKey = randomBytes(32),
  patientKey = randomBytes(32);
const password = "Synthetic-only-" + randomUUID() + "!";
const hashed = await hashPassword(password);
const root = process.cwd();
const apiOrigin = "http://127.0.0.1:4421",
  adminOrigin = "http://127.0.0.1:4295",
  patientOrigin = "http://127.0.0.1:4296";
let browser, operator, applicant, operatorOrg, clinic;
const processes = [];
try {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const org = (n) =>
      createOrganization(client, {
        legalName: "Synthetic " + n + " " + randomUUID(),
        displayName: "Synthetic " + n,
        organizationType: "hospital",
        status: "active"
      });
    operatorOrg = await org("Operator");
    clinic = await org("Clinician target");
    async function account(name) {
      const person = await createPerson(client, { displayName: "Synthetic " + name });
      const email = name + "-" + randomUUID() + "@example.invalid";
      const saved = await createUserAccount(client, {
        personId: person.id,
        loginEmail: email,
        status: "active"
      });
      await createPasswordCredential(client, {
        userAccountId: saved.id,
        passwordHash: hashed.hash,
        algorithm: hashed.algorithm
      });
      return { ...saved, email, seed: randomBytes(20) };
    }
    operator = await account("reviewoperator");
    applicant = await account("applicant");
    const membership = await createMembership(client, {
      organizationId: operatorOrg.id,
      personId: operator.personId,
      status: "active"
    });
    await assignRole(client, {
      organizationId: operatorOrg.id,
      membershipId: membership.id,
      roleCode: "platform-admin",
      status: "active"
    });
    for (const capability of ["clinicians.read", "clinicians.manage"])
      await client.query(
        "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
        [operatorOrg.id, operator.id, capability]
      );
    await client.query(
      "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
      [
        operator.id,
        operatorOrg.id,
        sealClinicianTotp(operator.seed, operatorKey, operator.id, operatorOrg.id)
      ]
    );
    await client.query(
      "UPDATE nelyo_identity.user_account SET patient_self_service=true,email_activated_at=NOW(),identity_verified_at=NOW() WHERE id=$1",
      [applicant.id]
    );
    await client.query(
      "INSERT INTO nelyo_identity.patient_totp(user_account_id,secret_box,last_accepted_step) VALUES($1,$2,0)",
      [applicant.id, sealPatientTotp(applicant.seed, patientKey, applicant.id)]
    );
    const clinicalSeed = randomBytes(20);
    await client.query(
      "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
      [
        applicant.id,
        clinic.id,
        sealClinicianTotp(clinicalSeed, clinicianKey, applicant.id, clinic.id)
      ]
    );
    clinicalSeed.fill(0);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
  const env = {
    ...process.env,
    HOST: "127.0.0.1",
    NELYO_LOCAL_OPERATOR_MFA: "1",
    NELYO_LOCAL_OPERATOR_MFA_KEY: operatorKey.toString("hex"),
    NELYO_LOCAL_OPERATOR_TENANT: operatorOrg.id,
    NELYO_CLINICIAN_MFA_ENABLED: "1",
    NELYO_CLINICIAN_MFA_KEY: clinicianKey.toString("hex"),
    NELYO_CLINICIAN_MFA_TENANT_ID: clinic.id,
    NELYO_LOCAL_PATIENT_MFA: "1",
    NELYO_PATIENT_MFA_KEY: patientKey.toString("hex"),
    NELYO_LOCAL_SYNTHETIC_CLINICIAN_ONBOARDING: "1",
    NELYO_LOCAL_CLINICIAN_ONBOARDING_TENANT: clinic.id,
    NELYO_API_BASE_URL: apiOrigin
  };
  delete env.NELYO_AUTH_MAIL_ENDPOINT;
  delete env.NELYO_AUTH_MAIL_BEARER;
  delete env.NELYO_LOCAL_SYNTHETIC_VIDEO;
  const start = (args, cwd, extra) =>
    processes.push(
      spawn(process.execPath, args, {
        cwd,
        env: { ...env, ...extra },
        stdio: ["ignore", "ignore", "ignore"]
      })
    );
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4421" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4295"],
    join(root, "apps/admin-web"),
    {}
  );
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4296"],
    join(root, "apps/patient-web"),
    {}
  );
  async function ready(url) {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        /* startup is asynchronous */
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("Local server did not become ready");
  }
  await Promise.all([
    ready(apiOrigin + "/api/health"),
    ready(adminOrigin + "/operations"),
    ready(patientOrigin + "/clinician-onboarding")
  ]);
  browser = await chromium.launch({
    headless: true,
    ...(process.env.NELYO_TEST_CHROMIUM ? { executablePath: process.env.NELYO_TEST_CHROMIUM } : {})
  });
  const candidateContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const candidate = await candidateContext.newPage();
  const reviewer = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  for (const page of [candidate, reviewer]) {
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.hostname === "127.0.0.1" ? route.continue() : route.abort();
    });
  }
  const code = (seed) => totpAtStep(seed, Math.floor(Date.now() / 30000));

  await candidate.goto(patientOrigin + "/sign-in");
  await candidate.getByRole("textbox", { name: "Email address (required)" }).fill(applicant.email);
  await candidate.locator('input[type="password"]').fill(password);
  await candidate.locator('input[autocomplete="one-time-code"]').fill(code(applicant.seed));
  await candidate.getByRole("button", { name: "Sign in", exact: true }).click();
  await candidate.waitForURL((url) => url.pathname !== "/sign-in");
  await candidate.goto(patientOrigin + "/clinician-onboarding");
  await candidate.getByRole("heading", { name: "not submitted", exact: false }).waitFor();
  await candidate.getByLabel("Synthetic credential reference").fill("SYN-LIC-BROWSER1");
  await candidate.route("**/api/clinician-onboarding", async (route) => {
    if (route.request().method() === "POST") await route.abort("failed");
    else await route.continue();
  });
  await candidate
    .getByRole("button", { name: "Submit synthetic application", exact: true })
    .click();
  await candidate
    .getByText("The result could not be confirmed. Refresh before trying again.", { exact: true })
    .waitFor();
  assert.equal(
    await candidate
      .getByRole("button", { name: "Submit synthetic application", exact: true })
      .count(),
    0
  );
  await candidate.unroute("**/api/clinician-onboarding");
  await candidate.getByRole("button", { name: "Refresh application status", exact: true }).click();
  await candidate.getByLabel("Synthetic credential reference").fill("SYN-LIC-BROWSER1");
  await candidate
    .getByRole("button", { name: "Submit synthetic application", exact: true })
    .click();
  await candidate.getByRole("heading", { name: "submitted", exact: true }).waitFor();
  const row = (
    await pool.query(
      "SELECT id,state,version FROM nelyo_foundation.synthetic_clinician_application WHERE tenant_id=$1 AND account_id=$2",
      [clinic.id, applicant.id]
    )
  ).rows[0];
  assert.equal(row.state, "submitted");
  for (const width of [390, 768, 1440]) {
    await candidate.setViewportSize({ width, height: 900 });
    assert.ok(
      await candidate.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
    );
    const audit = await new AxeBuilder({ page: candidate })
      .include("#clinician-application")
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      []
    );
  }

  await reviewer.goto(adminOrigin + "/operations");
  await reviewer.getByLabel("Email address").fill(operator.email);
  await reviewer.getByLabel("Password").fill(password);
  await reviewer.getByRole("button", { name: "Continue", exact: true }).click();
  await reviewer.getByLabel("Authenticator code").fill(code(operator.seed));
  await reviewer.getByRole("button", { name: "Verify and sign in" }).click();
  // Its module is mounted by the root operations page conditional on clinicians.read.
  const section = reviewer.getByRole("region", { name: "Clinician applications" });
  await section.getByText("Fixture SYN-LIC-BROWSER1").waitFor();
  await section.getByRole("button", { name: "Request correction", exact: true }).click();
  await section.getByText(/Correction requested · revision 2/).waitFor();
  await candidate.getByRole("button", { name: "Refresh application status", exact: true }).click();
  await candidate.getByRole("heading", { name: "needs information", exact: true }).waitFor();
  await candidate.getByLabel("Synthetic credential reference").fill("SYN-LIC-BROWSER2");
  await candidate.getByRole("button", { name: "Resubmit corrected application" }).click();
  await candidate.getByRole("heading", { name: "submitted", exact: true }).waitFor();
  await section.getByRole("button", { name: "Refresh clinician applications" }).click();
  await section.getByText("Fixture SYN-LIC-BROWSER2").waitFor();
  await section.getByRole("button", { name: "Approve synthetic credentials", exact: true }).click();
  await section.getByText(/Approved · revision 4/).waitFor();
  await candidate.getByRole("button", { name: "Refresh application status", exact: true }).click();
  await candidate.getByRole("heading", { name: "approved", exact: true }).waitFor();
  await section.getByRole("button", { name: "Suspend clinical access", exact: true }).click();
  await section.getByRole("button", { name: "Confirm suspension", exact: true }).click();
  await section.getByText(/Suspended · revision 5/).waitFor();
  await candidate.getByRole("button", { name: "Refresh application status", exact: true }).click();
  await candidate.getByRole("heading", { name: "suspended", exact: true }).waitFor();
  assert.equal(
    (
      await pool.query(
        "SELECT state FROM nelyo_foundation.synthetic_clinician_application WHERE id=$1",
        [row.id]
      )
    ).rows[0].state,
    "suspended"
  );
  console.log(
    "Clinician applicant/reviewer browser flows passed: personal MFA, synthetic submission, operator MFA, approval, suspension and readback."
  );
} finally {
  await browser?.close();
  for (const child of processes) child.kill("SIGTERM");
  await pool.end();
  operatorKey.fill(0);
  clinicianKey.fill(0);
  patientKey.fill(0);
  operator?.seed.fill(0);
  applicant?.seed.fill(0);
}
