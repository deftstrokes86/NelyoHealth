import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { join } from "node:path";
import {
  createDatabaseClient,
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
  throw Error("Disposable synthetic database required");
const db = createDatabaseClient(cfg),
  root = process.cwd(),
  api = "http://127.0.0.1:4478",
  patientWeb = "http://127.0.0.1:4388",
  providerWeb = "http://127.0.0.1:4389";
const children = [];
let browser;
try {
  await db.connect();
  const tenant = randomUUID(),
    reviewer = randomUUID();
  await db.query(
    "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,'SYN-Clinic Browser','SYN-Clinic Browser','hospital')",
    [tenant]
  );
  async function fixture(staff = false) {
    const person = randomUUID(),
      account = randomUUID(),
      session = randomUUID(),
      membership = randomUUID(),
      role = randomUUID();
    await db.query(
      "INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,'SYN-Browser Person')",
      [person]
    );
    await db.query(
      "INSERT INTO nelyo_identity.user_account(id,person_id,status,login_email,patient_self_service,identity_verified_at) VALUES($1,$2,'active',$3,$4,NOW())",
      [account, person, account + "@example.invalid", !staff]
    );
    await db.query(
      "INSERT INTO nelyo_identity.session(id,user_account_id,active_tenant_id,auth_level,expires_at) VALUES($1,$2,$3,$4,NOW()+INTERVAL '1 hour')",
      [session, account, staff ? tenant : null, staff ? "elevated" : "primary"]
    );
    if (staff) {
      await db.query(
        "INSERT INTO nelyo_tenancy.organization_membership(id,organization_id,person_id,status) VALUES($1,$2,$3,'active')",
        [membership, tenant, person]
      );
      await db.query(
        "INSERT INTO nelyo_tenancy.role_assignment(id,organization_id,membership_id,role_code) VALUES($1,$2,$3,'clinician')",
        [role, tenant, membership]
      );
      await db.query(
        "INSERT INTO nelyo_foundation.synthetic_clinician_application(tenant_id,account_id,person_id,credential_ref,specialty,state,version,membership_id,role_assignment_id) VALUES($1,$2,$3,'SYN-LIC-FIXTURE1','general-practice','approved',1,$4,$5)",
        [tenant, account, person, membership, role]
      );
    } else
      await db.query(
        "INSERT INTO nelyo_patient.patient_profile(patient_id,person_ref,organization_ref,status) VALUES($1,$2,$3,'active')",
        [randomUUID(), person, tenant]
      );
    return { person, account, session };
  }
  const [patient, clinician] = [await fixture(), await fixture(true)],
    appointment = randomUUID(),
    consultation = randomUUID(),
    consent = randomUUID();
  await db.query(
    "INSERT INTO nelyo_consent.consent_record(consent_id,patient_ref,organization_ref,current_version) VALUES($1,$2,$3,1)",
    [consent, patient.person, tenant]
  );
  await db.query(
    "INSERT INTO nelyo_consent.consent_version(consent_id,version,status,granted_domains,effective_date,created_at,created_by_actor_ref) VALUES($1,1,'granted','{}',NOW()-INTERVAL '1 day',NOW(),$2)",
    [consent, patient.account]
  );
  await db.query(
    "INSERT INTO nelyo_appointment.appointment(appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,status) VALUES($1,$2,$3,$4,NOW(),NOW()+INTERVAL '1 hour','telemedicine','completed')",
    [appointment, patient.person, clinician.person, tenant]
  );
  await db.query(
    "INSERT INTO nelyo_consultation.consultation(consultation_id,appointment_ref,patient_ref,clinician_ref,organization_ref,modality,status,clinical_notes) VALUES($1,$2,$3,$4,$5,'telemedicine','completed','PRIVATE-CLINICAL-SENTINEL')",
    [consultation, appointment, patient.person, clinician.person, tenant]
  );
  await db.query(
    "INSERT INTO nelyo_consultation.portal_visit(appointment_ref,consultation_ref) VALUES($1,$2)",
    [appointment, consultation]
  );
  await db.query(
    "INSERT INTO nelyo_consultation.portal_visit_release(consultation_ref,signed_by_account_ref,signed_at,patient_summary,next_steps) VALUES($1,$2,NOW(),'SYN-BROWSER SUMMARY','SYN-BROWSER NEXT STEPS')",
    [consultation, clinician.account]
  );
  const env = {
    ...process.env,
    NELYO_LOCAL_CLINICAL_RECORDS: "1",
    NELYO_LOCAL_SYNTHETIC_ID_REVIEW: "1",
    NELYO_LOCAL_CARE_JOURNEY_TENANT: tenant,
    NELYO_LOCAL_SYNTHETIC_ID_REVIEWER: reviewer,
    NELYO_API_BASE_URL: api,
    HOST: "127.0.0.1",
    NELYO_PROVIDER_WEB_ORIGIN: providerWeb
  };
  delete env.NELYO_AUTH_MAIL_ENDPOINT;
  delete env.NELYO_AUTH_MAIL_BEARER;
  delete env.NELYO_PATIENT_EMAIL_ORIGIN;
  function start(args, cwd, more = {}) {
    const p = spawn(process.execPath, args, {
      cwd,
      env: { ...env, ...more },
      stdio: ["ignore", "ignore", "inherit"]
    });
    children.push(p);
  }
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4478" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4388"],
    join(root, "apps/patient-web")
  );
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4389"],
    join(root, "apps/provider-web")
  );
  async function ready(url) {
    for (let i = 0; i < 120; i++) {
      try {
        const r = await fetch(url, { redirect: "manual" });
        if (r.status < 400) return;
      } catch {
        /* wait */
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw Error("Local service not ready: " + url);
  }
  await Promise.all([
    ready(api + "/api/health"),
    ready(patientWeb + "/clinical-records"),
    ready(providerWeb + "/clinical-records")
  ]);
  browser = await chromium.launch({
    executablePath: process.env.NELYO_TEST_CHROMIUM,
    args: ["--no-sandbox"]
  });
  async function open(who, web, viewport) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    const errors = [],
      network = [];
    await context.route("**/*", (r) =>
      new URL(r.request().url()).origin === web ? r.continue() : r.abort()
    );
    await context.addCookies([
      {
        name: web === patientWeb ? "nelyo_session_id" : "nelyo_provider_session_id",
        value: who.session,
        url: web,
        httpOnly: true,
        sameSite: "Lax"
      }
    ]);
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("requestfailed", (r) => {
      if (r.failure()?.errorText !== "net::ERR_ABORTED")
        errors.push(r.url() + ": " + r.failure()?.errorText);
    });
    page.on("response", (r) => {
      if (r.url().includes("/api/clinical-records") && r.request().method() === "GET")
        network.push(r);
    });
    if (web === providerWeb) {
      await page.goto(providerWeb + "/schedule");
      await page.getByRole("link", { name: "Fictional clinical release and messaging" }).click();
    } else await page.goto(web + "/clinical-records");
    await page
      .getByRole("heading", {
        name: web === patientWeb ? "Fictional care history" : "Fictional clinical release queue"
      })
      .waitFor();
    return { context, page, errors, network };
  }
  const desktop = await open(patient, patientWeb, { width: 1440, height: 900 });
  const tablet = await open(clinician, providerWeb, { width: 834, height: 1194 });
  const mobile = await open(patient, patientWeb, { width: 390, height: 844 });
  await desktop.page.bringToFront();
  await desktop.page.getByText("SYN-BROWSER SUMMARY", { exact: true }).waitFor();
  await tablet.page.bringToFront();
  await tablet.page.getByText("No authorized signed visits.", { exact: true }).waitFor();
  await mobile.page.bringToFront();
  await mobile.page.getByRole("button", { name: "Authorize this visit's sharing" }).focus();
  assert.equal(
    await mobile.page
      .getByRole("button", { name: "Authorize this visit's sharing" })
      .evaluate((el) => el === document.activeElement),
    true
  );
  await mobile.page.keyboard.press("Enter");
  await mobile.page.getByRole("button", { name: "Withdraw this visit's sharing" }).waitFor();
  await mobile.page.getByRole("button", { name: "Record fictional follow-up question" }).click();
  await mobile.page.getByText(/patient: question-fixture/).waitFor();
  await tablet.page.bringToFront();
  await tablet.page.getByRole("button", { name: "Refresh authorized visits" }).click();
  await tablet.page.getByText("SYN-BROWSER SUMMARY", { exact: true }).waitFor();
  await tablet.page.getByLabel("Corrected summary").fill("SYN-BROWSER CORRECTED");
  await tablet.page.getByLabel("Corrected next steps").fill("SYN-BROWSER NEXT VERSION");
  await tablet.page.getByLabel("Correction reason").fill("SYN-BROWSER CORRECTION");
  await tablet.page.getByLabel("Sign this fictional correction").check();
  await tablet.page.getByRole("button", { name: "Append signed version" }).click();
  await tablet.page.getByRole("heading", { name: "Signed version 2 · current" }).waitFor();
  await tablet.page.getByRole("button", { name: "Record fictional acknowledgement" }).click();
  await tablet.page.getByText(/clinician: acknowledged-fixture/).waitFor();
  await desktop.page.bringToFront();
  await desktop.page.getByRole("button", { name: "Refresh care history" }).click();
  await desktop.page.getByText("SYN-BROWSER CORRECTED", { exact: true }).waitFor();
  await desktop.page.getByText("Earlier signed releases", { exact: true }).click();
  await desktop.page.getByText("SYN-BROWSER SUMMARY", { exact: true }).waitFor();
  await desktop.page.getByText(/clinician: acknowledged-fixture/).waitFor();
  for (const [name, { context, page, errors, network }] of [
    ["desktop", desktop],
    ["tablet", tablet],
    ["mobile", mobile]
  ]) {
    await page.bringToFront();
    const access = await new AxeBuilder({ page })
      .include("main")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    assert.deepEqual(
      access.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })),
      []
    );
    assert.equal(
      await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches),
      true
    );
    if (process.env.NELYO_STAGE8_SCREENSHOT_DIR) {
      await mkdir(process.env.NELYO_STAGE8_SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({
        path: join(process.env.NELYO_STAGE8_SCREENSHOT_DIR, name + ".png"),
        fullPage: true
      });
    }
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true
    );
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0);
    assert.deepEqual(errors, []);
    for (const r of network) {
      assert.match(r.headers()["cache-control"], /no-store/);
      assert(!(await r.text()).includes("PRIVATE-CLINICAL-SENTINEL"));
    }
    const blocked = await context.request.post(
      page.url().replace("/clinical-records", "/api/clinical-records"),
      {
        headers: { origin: "https://unrelated.example.invalid" },
        data: { visitId: appointment, command: { action: "grant", version: 1 } }
      }
    );
    assert.equal(blocked.status(), 403);
  }
  await desktop.page.bringToFront();
  await desktop.page.getByRole("button", { name: "Withdraw this visit's sharing" }).click();
  await desktop.page.getByRole("button", { name: "Authorize this visit's sharing" }).waitFor();
  await tablet.page.bringToFront();
  await tablet.page.getByRole("button", { name: "Refresh authorized visits" }).click();
  await tablet.page.getByText("No authorized signed visits.", { exact: true }).waitFor();
  assert.equal(await tablet.page.getByText("SYN-BROWSER CORRECTED", { exact: true }).count(), 0);
  await desktop.page.bringToFront();
  await desktop.page.getByText("SYN-BROWSER CORRECTED", { exact: true }).waitFor();
  const actual = (
    await db.query(
      "SELECT version,patient_summary FROM nelyo_consultation.portal_visit_release_versions WHERE consultation_ref=$1 ORDER BY version",
      [consultation]
    )
  ).rows;
  assert.deepEqual(actual, [
    { version: 1, patient_summary: "SYN-BROWSER SUMMARY" },
    { version: 2, patient_summary: "SYN-BROWSER CORRECTED" }
  ]);
  console.log(
    "PASS: actual Next/Nest/PostgreSQL browser journey; desktop and mobile patient plus tablet clinician; keyboard consent, scoped messages, signed append-only correction, revocation, private field exclusion, no storage, no cache, CSRF protection, no overflow, no page/network errors."
  );
} finally {
  await browser?.close();
  for (const child of children) child.kill("SIGTERM");
  await db.end();
}
