import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import {
  createDatabaseClient,
  createDatabasePool,
  localDatabaseConfigFromEnv,
  insertRelationship,
  insertTimelineEntry
} from "../../packages/database/lib/index.js";
import {
  createPgConsentServiceDeps,
  withdrawConsent,
  grantConsent
} from "../../apps/api/lib/consent-service.js";
import {
  createPgRelationshipServiceDeps,
  revokeRelationship
} from "../../apps/api/lib/relationship-service.js";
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
  pool = createDatabasePool(cfg),
  root = process.cwd(),
  api = "http://127.0.0.1:4480",
  web = "http://127.0.0.1:4390";
const children = [];
let browser;
try {
  await db.connect();
  const tenant = randomUUID(),
    patient = randomUUID(),
    caregiverPerson = randomUUID(),
    account = randomUUID(),
    session = randomUUID(),
    relationshipId = randomUUID(),
    consentId = randomUUID();
  await db.query(
    "INSERT INTO nelyo_tenancy.organization(id,legal_name,display_name,organization_type) VALUES($1,'SYN-Coordination','SYN-Coordination','hospital')",
    [tenant]
  );
  for (const id of [patient, caregiverPerson])
    await db.query("INSERT INTO nelyo_identity.person(id,display_name) VALUES($1,'SYN-Fixture')", [
      id
    ]);
  await db.query(
    "INSERT INTO nelyo_identity.user_account(id,person_id,status,login_email,patient_self_service,identity_verified_at) VALUES($1,$2,'active',$3,true,NOW())",
    [account, caregiverPerson, account + "@example.invalid"]
  );
  await db.query(
    "INSERT INTO nelyo_identity.session(id,user_account_id,auth_level,expires_at) VALUES($1,$2,'primary',NOW()+INTERVAL '1 hour')",
    [session, account]
  );
  const now = new Date().toISOString();
  await insertRelationship(db, {
    relationshipId,
    actorRef: account,
    patientRef: patient,
    organizationRef: tenant,
    relationshipType: "caregiver-delegation",
    status: "active",
    verificationMethod: "organization-attestation",
    effectiveDate: "2026-01-01T00:00:00Z",
    permittedActions: ["read"],
    createdAt: now,
    updatedAt: now
  });
  await db.query(
    "INSERT INTO nelyo_consent.consent_record(consent_id,patient_ref,organization_ref,current_version) VALUES($1,$2,$3,1)",
    [consentId, patient, tenant]
  );
  await db.query(
    "INSERT INTO nelyo_consent.consent_version(consent_id,version,status,granted_domains,effective_date,created_at,created_by_actor_ref) VALUES($1,1,'granted','{}',NOW()-INTERVAL '1 day',NOW(),$2)",
    [consentId, patient]
  );
  const hiddenRef = randomUUID();
  for (const [resourceDomain, entryType, aggregateRef] of [
    ["appointment", "appointment-booked", randomUUID()],
    ["clinical-record", "record-entry-added", hiddenRef],
    ["message", "message-posted", randomUUID()]
  ]) {
    await insertTimelineEntry(db, {
      entryId: randomUUID(),
      sourceEventRef: randomUUID(),
      patientRef: patient,
      resourceDomain,
      entryType,
      aggregateRef,
      occurredAt: now
    });
  }
  const env = {
    ...process.env,
    NELYO_LOCAL_CARE_COORDINATION: "1",
    NELYO_API_BASE_URL: api,
    HOST: "127.0.0.1"
  };
  delete env.NELYO_AUTH_MAIL_ENDPOINT;
  delete env.NELYO_AUTH_MAIL_BEARER;
  delete env.NELYO_PATIENT_EMAIL_ORIGIN;
  function start(args, cwd, extra = {}) {
    children.push(
      spawn(process.execPath, args, {
        cwd,
        env: { ...env, ...extra },
        stdio: ["ignore", "ignore", "inherit"]
      })
    );
  }
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4480" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4390"],
    join(root, "apps/patient-web")
  );
  async function ready(url) {
    for (let i = 0; i < 120; i++) {
      try {
        if ((await fetch(url, { redirect: "manual" })).status < 400) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    throw Error("Readiness timeout " + url);
  }
  await ready(api + "/api/health");
  await ready(web + "/sign-in");
  assert.equal((await fetch(web + "/api/care-coordination")).status, 401);
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    timezoneId: "America/New_York"
  });
  await context.addCookies([
    { name: "nelyo_session_id", value: session, url: web, httpOnly: true, sameSite: "Lax" }
  ]);
  const page = await context.newPage();
  await page.goto(web + "/care-coordination");
  await page.getByRole("heading", { name: "Fictional caregiver coordination" }).waitFor();
  const nav = page.getByRole("navigation", { name: "Care workspace navigation" });
  await nav.waitFor({ timeout: 6000 });
  assert.equal(
    await nav
      .getByRole("link", { name: "Care coordination", exact: true })
      .getAttribute("aria-current"),
    "page"
  );
  assert.equal(await page.locator(".nh-site-header").count(), 0);
  const routeChecks = await page.evaluate(async () => {
    const links = [...document.querySelectorAll("#care-workspace-nav a[href]")].map((a) =>
      a.getAttribute("href")
    );
    return Promise.all(
      links.map(async (href) => {
        const r = await fetch(href, { redirect: "manual", cache: "no-store" });
        return { href, status: r.status };
      })
    );
  });
  assert.ok(
    routeChecks.every((x) => x.status === 200),
    JSON.stringify(routeChecks)
  );

  assert.equal(await nav.getByRole("link", { name: "Diagnostics", exact: true }).count(), 0);
  const anon = await browser.newContext();
  const publicPage = await anon.newPage();
  await publicPage.goto(web + "/");
  await publicPage.locator(".nh-site-header").waitFor();
  await publicPage.goto(web + "/pharmacy");
  await publicPage.waitForURL("**/sign-in");
  await anon.close();
  await page
    .getByRole("option", { name: "Fictional care recipient 1" })
    .waitFor({ state: "attached" });
  await page.getByLabel("Care recipient").selectOption(patient);
  await page.getByText("Appointment booked", { exact: true }).waitFor();
  assert.equal(await page.locator("main").count(), 1);
  assert.match(await page.locator("time").first().innerText(), / WAT$/);
  assert.equal(
    await page.getByLabel("Care recipient").getAttribute("aria-describedby"),
    "coordination-access-status"
  );
  if (process.env.NELYO_UI_P01_SCREENSHOT_DIR) {
    await mkdir(process.env.NELYO_UI_P01_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: join(process.env.NELYO_UI_P01_SCREENSHOT_DIR, "care-workspace-desktop.png"),
      fullPage: true
    });
  }
  const sizes = await nav.getByRole("link").evaluateAll((links) =>
    links.map((link) => ({
      height: link.getBoundingClientRect().height,
      width: link.getBoundingClientRect().width
    }))
  );
  assert.ok(sizes.every((x) => x.height >= 44 && x.width >= 24));
  const data = await page.evaluate(async (subject) => {
    const r = await fetch("/api/care-coordination?subject=" + subject);
    return { status: r.status, cache: r.headers.get("cache-control"), body: await r.json() };
  }, patient);
  assert.equal(data.status, 200);
  assert.match(data.cache, /no-store/);
  assert.equal(data.body.data.events.length, 1);
  assert.deepEqual(Object.keys(data.body.data.events[0]).sort(), ["label", "occurredAt"]);
  assert.ok(!JSON.stringify(data.body).includes(hiddenRef));
  assert.ok(!JSON.stringify(data.body).includes("clinical-record"));
  assert.equal(
    await page.evaluate(
      async (id) => (await fetch("/api/care-coordination?subject=" + id)).status,
      randomUUID()
    ),
    404
  );
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileMenu = page.getByRole("button", { name: "Open care navigation" });
  await mobileMenu.click();
  if (process.env.NELYO_UI_P01_SCREENSHOT_DIR)
    await page.screenshot({
      path: join(process.env.NELYO_UI_P01_SCREENSHOT_DIR, "care-workspace-mobile-nav.png"),
      fullPage: true
    });
  await nav.getByRole("link", { name: "Account", exact: true }).click();
  await page.waitForURL("**/account");
  assert.equal(await page.locator("main").count(), 1);
  await page.getByRole("button", { name: "Open care navigation" }).click();
  await nav.getByRole("link", { name: "Care coordination", exact: true }).click();
  await page.waitForURL("**/care-coordination");
  if (process.env.NELYO_UI_P01_SCREENSHOT_DIR)
    await page.screenshot({
      path: join(process.env.NELYO_UI_P01_SCREENSHOT_DIR, "care-workspace-mobile.png"),
      fullPage: true
    });
  await page
    .getByRole("option", { name: "Fictional care recipient 1" })
    .waitFor({ state: "attached" });
  await page.getByLabel("Care recipient").selectOption(patient);
  await page.getByText("Appointment booked", { exact: true }).waitFor();
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  );
  const actor = {
    accountRef: patient,
    personaKind: "personal",
    actorRole: "patient",
    tenantRef: null
  };
  const safeContext = (tag) => ({
    requestId: randomUUID(),
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    operationTag: tag
  });
  const consentDeps = createPgConsentServiceDeps(pool);
  await withdrawConsent(consentDeps, {
    patientRef: patient,
    organizationRef: tenant,
    revocationReason: "fixture-withdrawal",
    actor,
    safeContext: safeContext("coordination-withdraw")
  });
  assert.equal(
    await page.evaluate(
      async (id) => (await fetch("/api/care-coordination?subject=" + id)).status,
      patient
    ),
    404
  );
  await page
    .getByText("Current delegated access is unavailable.", { exact: true })
    .waitFor({ timeout: 25000 });
  await page.getByText("Appointment booked", { exact: true }).waitFor({ state: "hidden" });
  await grantConsent(consentDeps, {
    patientRef: patient,
    organizationRef: tenant,
    grantedDomains: [],
    effectiveDate: "2026-01-01T00:00:00Z",
    actor,
    safeContext: safeContext("coordination-regrant")
  });
  await revokeRelationship(createPgRelationshipServiceDeps(pool), {
    relationshipId,
    revocationReason: "fixture-revoked",
    actor,
    safeContext: safeContext("coordination-revoke")
  });
  const after = await page.evaluate(
    async () => await (await fetch("/api/care-coordination")).json()
  );
  assert.equal(after.data.recipients.length, 0);
  assert.equal(
    await page.evaluate(
      async (id) => (await fetch("/api/care-coordination?subject=" + id)).status,
      patient
    ),
    404
  );
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.waitForURL("**/sign-in");
  await context.close();
  console.log(
    "PASS: actual local caregiver portal; authenticated subject scoping, appointment-only projection, response no-store, mobile layout, consent withdrawal and relationship revocation denied immediately."
  );
} finally {
  await browser?.close();
  for (const p of children) p.kill("SIGTERM");
  await db.end();
  await pool.end();
}
