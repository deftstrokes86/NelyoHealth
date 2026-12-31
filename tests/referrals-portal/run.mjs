import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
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
  children = [],
  id = randomUUID;
const api = "http://127.0.0.1:4422",
  patientWeb = "http://127.0.0.1:4295",
  providerWeb = "http://127.0.0.1:4296";
let browser;
try {
  await db.connect();
  const care = id(),
    receiving = id(),
    facility = id();
  for (const org of [care, receiving])
    await db.query(
      "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,'SYN-Clinic','SYN-Clinic','hospital')",
      [org]
    );
  await db.query(
    "INSERT INTO nelyo_tenancy.facility(id,organization_id,display_name) VALUES($1,$2,'SYN-Specialist')",
    [facility, receiving]
  );
  async function account(tenant, scopedFacility = null) {
    const person = id(),
      account = id(),
      session = id(),
      membership = id(),
      role = id();
    await db.query("INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,'SYN-Person')", [
      person
    ]);
    await db.query(
      "INSERT INTO nelyo_identity.user_account(id,person_id,status,login_email,patient_self_service,identity_verified_at,email_activated_at) VALUES($1,$2,'active',$3,$4,NOW(),NOW())",
      [account, person, account + "@example.invalid", tenant === null]
    );
    if (tenant) {
      await db.query(
        "INSERT INTO nelyo_tenancy.organization_membership(id,organization_id,person_id,status) VALUES($1,$2,$3,'active')",
        [membership, tenant, person]
      );
      await db.query(
        "INSERT INTO nelyo_tenancy.role_assignment(id,organization_id,membership_id,role_code,facility_id) VALUES($1,$2,$3,'clinician',$4)",
        [role, tenant, membership, scopedFacility]
      );
      await db.query(
        "INSERT INTO nelyo_foundation.synthetic_clinician_application(tenant_id,account_id,person_id,credential_ref,specialty,state,version,membership_id,role_assignment_id) VALUES($1,$2,$3,'SYN-LIC-FIXTURE1','general-practice','approved',1,$4,$5)",
        [tenant, account, person, membership, role]
      );
    }
    await db.query(
      "INSERT INTO nelyo_identity.session(id,user_account_id,active_tenant_id,auth_level,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '1 hour')",
      [session, account, tenant, tenant ? "elevated" : "primary"]
    );
    return { person, account, session };
  }
  const owner = await account(care),
    receiver = await account(receiving, facility),
    patient = await account(null);
  await db.query(
    "INSERT INTO nelyo_patient.patient_profile(patient_id,person_ref,organization_ref,status) VALUES($1,$2,$3,'active')",
    [id(), patient.person, care]
  );
  await db.query(
    "INSERT INTO nelyo_foundation.synthetic_referral_directory(facility_id,receiver_tenant_id,source_tenant_id,receiver_account_id,display_name,capability,enabled) VALUES($1,$2,$3,$4,'SYN-Specialist','specialist-fixture',true)",
    [facility, receiving, care, receiver.account]
  );
  const appt = id(),
    consult = id();
  await db.query(
    "INSERT INTO nelyo_appointment.appointment(appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,status) VALUES($1,$2,$3,$4,NOW(),NOW()+INTERVAL '1 hour','telemedicine','checked-in')",
    [appt, patient.person, owner.person, care]
  );
  await db.query(
    "INSERT INTO nelyo_consultation.consultation(consultation_id,appointment_ref,patient_ref,clinician_ref,organization_ref,modality,status) VALUES($1,$2,$3,$4,$5,'telemedicine','in-progress')",
    [consult, appt, patient.person, owner.person, care]
  );
  await db.query(
    "INSERT INTO nelyo_consultation.portal_visit(appointment_ref,consultation_ref) VALUES($1,$2)",
    [appt, consult]
  );
  const env = {
    ...process.env,
    NELYO_LOCAL_REFERRALS: "1",
    NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
    NELYO_LOCAL_CARE_JOURNEY_TENANT: care,
    NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: owner.account,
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
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4422" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4295"],
    join(root, "apps/patient-web")
  );
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4296"],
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
    ready(patientWeb + "/referrals"),
    ready(providerWeb + "/referrals")
  ]);
  browser = await chromium.launch({
    executablePath: process.env.NELYO_TEST_CHROMIUM,
    args: ["--no-sandbox"]
  });
  async function open(who, url, viewport, staff = false, path = "/referrals") {
    const context = await browser.newContext({ viewport });
    await context.route("**/*", (r) =>
      new URL(r.request().url()).origin === url ? r.continue() : r.abort()
    );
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
    if (staff && path.startsWith("/referrals?appointment=")) {
      await page.goto(url + "/schedule");
      await page.getByRole("link", { name: "Synthetic referral and acute follow-up" }).waitFor();
      await page.getByRole("link", { name: "Issue a fictional referral" }).click();
      await page.waitForURL(url + path);
    } else await page.goto(url + path);
    return { context, page };
  }
  const o = await open(
    owner,
    providerWeb,
    { width: 1280, height: 900 },
    true,
    "/referrals?appointment=" + appt
  );
  const p = await open(patient, patientWeb, { width: 390, height: 844 }),
    r = await open(receiver, providerWeb, { width: 768, height: 1024 }, true);
  await o.page.getByLabel("Approved fictional receiving facility").selectOption(facility);
  await o.page.getByLabel(/Clinician-selected priority/).selectOption("urgent");
  await o.page.getByRole("checkbox").check();
  const [issueResponse] = await Promise.all([
    o.page.waitForResponse(
      (r) => r.url().endsWith("/api/referrals") && r.request().method() === "POST"
    ),
    o.page.getByRole("button", { name: /Issue.*referral/i }).click()
  ]);
  assert.equal(issueResponse.status(), 200, "fixture referral issuance");
  await o.page.getByText("State: issued · owner").waitFor();
  await r.page.getByRole("button", { name: "Refresh" }).click();
  assert.equal(await r.page.getByText("State: issued · receiver").count(), 0);
  await p.page.getByRole("button", { name: "Refresh" }).click();
  await p.page.getByRole("button", { name: /Authorize sharing/ }).click();
  await p.page.getByText("State: sent").waitFor();
  await r.page.getByRole("button", { name: "Refresh" }).click();
  for (const [button, state] of [
    ["Accept", "accepted"],
    ["Record fixture appointment", "scheduled"],
    ["Record attendance", "attended"],
    ["Record fixture outcome", "outcome-returned"]
  ]) {
    await r.page.getByRole("button", { name: button, exact: true }).click();
    await r.page.getByText("State: " + state + " · receiver").waitFor();
  }
  await o.page.getByRole("button", { name: "Refresh" }).click();
  await o.page.getByText("State: outcome-returned · owner").waitFor();
  await o.page.getByRole("button", { name: "Record confirmed contact" }).click();
  await o.page.getByRole("button", { name: "Record verified fixture outcome" }).click();
  const acute = o.page.getByRole("region", { name: "Acute concern follow-up" });
  await acute.getByRole("button", { name: "Review and close" }).click();
  const referrals = o.page.getByRole("region", { name: /Referral cases/i });
  await referrals.getByRole("button", { name: "Review and close" }).click();
  await o.page.getByText("State: closed · owner").waitFor();
  await p.page.getByRole("button", { name: "Refresh" }).click();
  await p.page.getByRole("button", { name: "Withdraw ongoing referral sharing" }).click();
  await p.page.getByText("State: closed").waitFor();
  assert.equal(
    await p.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
    true
  );
  console.log(
    "PASS: real local referral clinician/desktop, patient/mobile consent and withdrawal, receiver/tablet and acute follow-up."
  );
  await Promise.all([o.context.close(), p.context.close(), r.context.close()]);
} finally {
  await browser?.close();
  for (const p of children) p.kill("SIGTERM");
  await db.end();
}
