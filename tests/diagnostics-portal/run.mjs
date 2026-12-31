import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { hashPassword } from "../../apps/api/lib/password-hashing.js";
import { sealClinicianTotp, totpAtStep } from "../../apps/api/lib/clinician-totp.js";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import {
  createDatabaseClient,
  localDatabaseConfigFromEnv
} from "../../packages/database/lib/index.js";
const cfg = localDatabaseConfigFromEnv();
if (
  process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
  cfg.host !== "127.0.0.1" ||
  cfg.ssl ||
  !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) ||
  process.env.RENDER
)
  throw new Error("Disposable synthetic database required.");
const db = createDatabaseClient(cfg),
  root = process.cwd(),
  children = [];
const api = "http://127.0.0.1:4421",
  patientWeb = "http://127.0.0.1:4293",
  providerWeb = "http://127.0.0.1:4294";
let browser;
try {
  await db.connect();
  const care = randomUUID(),
    lab = randomUUID(),
    branch = randomUUID(),
    testCode = "SYN-LAB-" + randomUUID().slice(0, 8).toUpperCase();
  for (const [id, type] of [
    [care, "hospital"],
    [lab, "laboratory"]
  ])
    await db.query(
      "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,'SYN-Browser','SYN-Browser',$2)",
      [id, type]
    );
  const password = "Synthetic-lab-" + randomUUID() + "!",
    labKey = randomBytes(32),
    credential = await hashPassword(password);
  async function account(tenant, role = "lab-technician") {
    const person = randomUUID(),
      id = randomUUID(),
      session = randomUUID();
    await db.query(
      "INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,'SYN-Browser Person')",
      [person]
    );
    await db.query(
      "INSERT INTO nelyo_identity.user_account(id,person_id,status,login_email,patient_self_service,identity_verified_at,email_activated_at) VALUES($1,$2,'active',$3,$4,NOW(),NOW())",
      [id, person, id + "@example.invalid", !tenant]
    );
    if (tenant) {
      const m = randomUUID();
      await db.query(
        "INSERT INTO nelyo_tenancy.organization_membership(id,organization_id,person_id,status) VALUES($1,$2,$3,'active')",
        [m, tenant, person]
      );
      await db.query(
        "INSERT INTO nelyo_tenancy.role_assignment(organization_id,membership_id,role_code) VALUES($1,$2,$3)",
        [tenant, m, role]
      );
    }
    await db.query(
      "INSERT INTO nelyo_identity.session(id,user_account_id,active_tenant_id,auth_level,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '1 hour')",
      [session, id, tenant ?? null, tenant ? "elevated" : "primary"]
    );
    const email = id + "@example.invalid";
    let seed;
    if (tenant) {
      seed = randomBytes(20);
      await db.query(
        "INSERT INTO nelyo_identity.password_credential(user_account_id,password_hash,algorithm) VALUES($1,$2,$3)",
        [id, credential.hash, credential.algorithm]
      );
      await db.query(
        "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
        [id, tenant, sealClinicianTotp(seed, labKey, id, tenant)]
      );
    }
    return { id, session, email, seed };
  }
  const patient = await account(),
    tech = await account(lab),
    reviewer = await account(lab),
    labAdmin = await account(lab, "organization-admin");
  await db.query(
    "INSERT INTO nelyo_tenancy.facility(id,organization_id,display_name) VALUES($1,$2,'SYN-Browser Branch')",
    [branch, lab]
  );
  await db.query(
    "INSERT INTO nelyo_marketplace.synthetic_lab_catalog(code,display_name,self_request_allowed,enabled) VALUES($1,'SYN-Browser Test',true,true)",
    [testCode]
  );
  await db.query(
    "INSERT INTO nelyo_marketplace.synthetic_lab_branch(branch_id,lab_org_id,care_tenant_id,provider_display_name,position,verified) VALUES($1,$2,$3,'SYN-Browser Lab',ST_SetSRID(ST_MakePoint(0.01,0),4326)::geography,true)",
    [branch, lab, care]
  );
  await db.query(
    "INSERT INTO nelyo_marketplace.synthetic_lab_staff(branch_id,account_id,qualified_reviewer,verified) VALUES($1,$2,false,true),($1,$3,true,true)",
    [branch, tech.id, reviewer.id]
  );
  await db.query(
    "INSERT INTO nelyo_marketplace.synthetic_lab_slot(branch_id,test_code,starts_at,price_minor,enabled) VALUES($1,$2,NOW()+INTERVAL '1 day',150000,true)",
    [branch, testCode]
  );
  const env = {
    ...process.env,
    NELYO_LOCAL_DIAGNOSTICS: "1",
    NELYO_LOCAL_LABORATORY_TENANT: lab,
    NELYO_LOCAL_LABORATORY_MFA_KEY: labKey.toString("hex"),
    NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
    NELYO_LOCAL_CARE_JOURNEY_TENANT: care,
    NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: randomUUID(),
    NELYO_API_BASE_URL: api,
    HOST: "127.0.0.1"
  };
  const start = (args, cwd, extra = {}) => {
    const p = spawn(process.execPath, args, {
      cwd,
      env: { ...env, ...extra },
      stdio: ["ignore", "ignore", "inherit"]
    });
    children.push(p);
  };
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4421" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4293"],
    join(root, "apps/patient-web")
  );
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4294"],
    join(root, "apps/provider-web")
  );
  async function ready(url) {
    for (let n = 0; n < 120; n++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        /* local service starting */
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("Service unavailable: " + url);
  }
  await Promise.all([
    ready(api + "/api/health"),
    ready(patientWeb + "/diagnostics"),
    ready(providerWeb + "/diagnostics")
  ]);
  browser = await chromium.launch({
    executablePath: process.env.NELYO_TEST_CHROMIUM,
    args: ["--no-sandbox"]
  });
  async function open(who, url, viewport, staff = false) {
    const context = await browser.newContext({ viewport });
    await context.route("**/*", (r) =>
      new URL(r.request().url()).origin === url ? r.continue() : r.abort()
    );
    if (!staff)
      await context.addCookies([
        {
          name: staff ? "nelyo_provider_session_id" : "nelyo_session_id",
          value: who.session,
          url,
          httpOnly: true,
          sameSite: "Lax"
        }
      ]);
    const page = await context.newPage();
    await page.goto(url + "/diagnostics");
    if (staff) {
      await page.getByLabel("Fixture email").waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2));
      const audit = await new AxeBuilder({ page }).include("form").analyze();
      assert.deepEqual(
        audit.violations.map((v) => v.id),
        []
      );
      await page.getByLabel("Fixture email").fill(who.email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await page.getByLabel("Authenticator code").waitFor();
      const oldChallenge = (await context.cookies()).find(
        (c) => c.name === "__Host-nelyo_diagnostic_staff_challenge"
      );
      assert.ok(oldChallenge);
      await page.getByRole("button", { name: "Start sign-in again" }).click();
      await page.getByLabel("Fixture email").waitFor();
      const denied = await fetch(api + "/api/auth/laboratory-mfa/staff/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken: oldChallenge.value,
          code: totpAtStep(who.seed, Math.floor(Date.now() / 30000))
        })
      });
      assert.equal(denied.status, 401);
      assert.equal(
        (await context.cookies()).some((c) => c.name === "__Host-nelyo_diagnostic_staff_challenge"),
        false
      );

      await page.getByLabel("Fixture email").fill(who.email);
      await page.getByLabel("Password", { exact: true }).fill(password);
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await page
        .getByLabel("Authenticator code")
        .fill(totpAtStep(who.seed, Math.floor(Date.now() / 30000)));
      await page.getByRole("button", { name: "Verify", exact: true }).click();
      await page.getByRole("button", { name: "Sign out" }).waitFor();
      if (process.env.NELYO_LOCAL_ACCOUNT_SETTINGS === "1") {
        await page.getByText("Account preferences", { exact: true }).click();
        const settings = page.locator(".nh-staff-preferences");
        await settings.getByLabel("Preferred display name").fill("Synthetic laboratory preference");
        await settings.getByRole("button", { name: "Save preferences" }).click();
        await settings.getByText("Preferences saved.", { exact: true }).waitFor();
        assert.equal(
          await settings.getByLabel("Preferred display name").inputValue(),
          "Synthetic laboratory preference"
        );
        await page.getByText("Account preferences", { exact: true }).click();
      }
    }
    return { context, page };
  }
  const p = await open(patient, patientWeb, { width: 390, height: 844 });
  await p.page.getByRole("combobox", { name: "Test" }).selectOption(testCode);
  await p.page.getByRole("button", { name: "Request test" }).click();
  await p.page.getByText("Status: requested").waitFor();
  await p.page.getByRole("checkbox", { name: /Allow the fictional location/ }).check();
  await p.page.getByRole("button", { name: /Find laboratories/ }).click();
  await p.page.getByText(/SYN-Browser Lab/).waitFor();
  await p.page.getByRole("button", { name: "Select appointment" }).click();
  await p.page.getByText("Status: selected").waitFor();
  await p.page.getByRole("button", { name: /Simulate payment/ }).click();
  await p.page.getByText("Status: booked").waitFor();
  const spec = await p.page
    .getByText("Specimen reference:", { exact: false })
    .locator("code")
    .textContent();
  assert.match(spec ?? "", /^[a-f0-9-]{36}$/);
  assert.equal(
    await p.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
    true,
    "patient mobile horizontal overflow"
  );
  const t = await open(tech, providerWeb, { width: 1280, height: 900 }, true);
  await t.page.getByLabel("Confirm specimen reference").fill(spec);
  await t.page.getByRole("button", { name: "Record collection" }).click();
  await t.page.getByLabel("Fictional result").fill("SYN-BROWSER-RESULT");
  await t.page.getByLabel("Confirm specimen reference").fill(spec);
  await t.page.getByRole("button", { name: /Submit for independent review/ }).click();
  await t.page.getByRole("button", { name: /Verify result/ }).waitFor();
  const r = await open(reviewer, providerWeb, { width: 768, height: 1024 }, true);
  await r.page.getByRole("button", { name: /Verify result/ }).click();
  await r.page.getByRole("button", { name: "Release to patient" }).click();
  await r.page.getByText("released", { exact: true }).waitFor();
  await p.page.reload();
  await p.page.getByText(/Reviewed fictional result .*SYN-BROWSER-RESULT/).waitFor();
  assert.equal(
    await p.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
    true,
    "released patient mobile horizontal overflow"
  );
  await r.page.getByRole("button", { name: "Request independently reviewed correction" }).click();
  await t.page.reload();
  await t.page.getByLabel("Confirm specimen reference").fill(spec);
  await t.page.getByLabel("Fictional result").fill("SYN-CRITICAL-REVIEW");
  await t.page.getByRole("button", { name: /Submit for independent review/ }).click();
  await r.page.reload();
  await r.page.getByRole("button", { name: /Verify result/ }).click();
  await r.page.getByText(/Critical fixture held for independently approved escalation/).waitFor();
  assert.equal(await r.page.getByRole("button", { name: "Release to patient" }).count(), 0);
  await p.page.reload();
  await p.page.getByText(/Reviewed fictional result .*SYN-BROWSER-RESULT/).waitFor();
  assert.ok(!(await p.page.locator("body").textContent()).includes("SYN-CRITICAL-REVIEW"));

  const managementContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const management = await managementContext.newPage();
  await management.goto(providerWeb + "/diagnostics/management");
  await management.getByLabel("Fixture email").fill(labAdmin.email);
  await management.getByLabel("Password", { exact: true }).fill(password);
  await management.getByRole("button", { name: "Continue", exact: true }).click();
  await management
    .getByLabel("Authenticator code")
    .fill(totpAtStep(labAdmin.seed, Math.floor(Date.now() / 30000)));
  await management.getByRole("button", { name: "Verify", exact: true }).click();
  await management.getByRole("button", { name: "Sign out" }).waitFor();
  const managementCookie = (await managementContext.cookies()).find(
    (c) => c.name === "__Host-nelyo_diagnostic_management_session"
  );
  assert.ok(managementCookie);
  await db.query(
    "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
    [managementCookie.value]
  );
  await management.reload();
  await management.getByLabel("Fixture email").waitFor();
  await managementContext.close();
  const staffCookie = (await t.context.cookies()).find(
    (c) => c.name === "__Host-nelyo_diagnostic_staff_session"
  );
  assert.ok(staffCookie);
  await db.query(
    "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
    [staffCookie.value]
  );
  await t.page.reload();
  await t.page.getByLabel("Fixture email").waitFor();
  assert.equal(await t.page.getByLabel("Confirm specimen reference").count(), 0);
  children[0].kill("SIGTERM");
  if (children[0].exitCode === null)
    await new Promise((resolve) => children[0].once("exit", resolve));
  await r.page.reload();
  await r.page.getByRole("button", { name: "Retry workspace access" }).waitFor();
  assert.equal(await r.page.getByRole("button", { name: "Release to patient" }).count(), 0);
  await r.page.getByRole("button", { name: "Retry workspace access" }).click();
  await r.page.getByRole("button", { name: "Retry workspace access" }).waitFor();
  console.log(
    "PASS: actual laboratory staff, reviewer and management MFA, challenge cancellation, expired sessions, dependency outage and scoped real browser result workflow."
  );

  await Promise.all([p.context.close(), t.context.close(), r.context.close()]);
} finally {
  await browser?.close();
  for (const p of children) p.kill("SIGTERM");
  await db.end();
}
