import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import {
  createDatabaseClient,
  localDatabaseConfigFromEnv,
  createPerson,
  createUserAccount,
  createOrganization,
  createFacility,
  createMembership,
  assignRole,
  createSession,
  updateMembershipStatus
} from "../../packages/database/lib/index.js";
const cfg = localDatabaseConfigFromEnv();
if (
  process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
  cfg.host !== "127.0.0.1" ||
  cfg.ssl ||
  !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) ||
  process.env.RENDER
)
  throw Error("Disposable synthetic DB required");
const db = createDatabaseClient(cfg),
  root = process.cwd(),
  api = "http://127.0.0.1:4484",
  web = "http://127.0.0.1:4391",
  orgWeb = "http://127.0.0.1:4399",
  children = [];
let browser;
try {
  await db.connect();
  const org = await createOrganization(db, {
    legalName: "Synthetic Meadow Health",
    displayName: "Synthetic Meadow Health",
    organizationType: "hospital",
    status: "active"
  });
  const first = await createFacility(db, {
    organizationId: org.id,
    displayName: "Synthetic North site",
    status: "active"
  });
  const second = await createFacility(db, {
    organizationId: org.id,
    displayName: "Synthetic South site",
    status: "active"
  });
  await createFacility(db, {
    organizationId: org.id,
    displayName: "Synthetic suspended site",
    status: "suspended"
  });
  async function member(role, facilityId) {
    const person = await createPerson(db, { displayName: "Synthetic organization person" });
    const account = await createUserAccount(db, {
      personId: person.id,
      loginEmail: randomUUID() + "@example.invalid",
      status: "active"
    });
    await db.query("UPDATE nelyo_identity.user_account SET patient_self_service=true WHERE id=$1", [
      account.id
    ]);
    const membership = await createMembership(db, {
      organizationId: org.id,
      personId: person.id,
      status: "active"
    });
    await assignRole(db, {
      organizationId: org.id,
      membershipId: membership.id,
      roleCode: role,
      facilityId
    });
    return { account, membership };
  }
  const admin = await member("organization-admin"),
    staff = await member("clinician", first.id);
  const expiry = new Date(Date.now() + 3600000).toISOString();
  const personal = await createSession(db, {
    userAccountId: admin.account.id,
    expiresAtIso: expiry,
    authLevel: "elevated"
  });
  const scoped = await createSession(db, {
    userAccountId: staff.account.id,
    activeTenantId: org.id,
    expiresAtIso: expiry,
    authLevel: "elevated"
  });
  const env = {
    ...process.env,
    HOST: "127.0.0.1",
    NELYO_API_BASE_URL: api,
    NELYO_LOCAL_WORKSPACE_SWITCH: "1",
    NELYO_LOCAL_ORGANIZATION_OVERVIEW: "1",
    NELYO_PATIENT_WEB_ORIGIN: web
  };
  for (const k of [
    "NELYO_AUTH_MAIL_ENDPOINT",
    "NELYO_AUTH_MAIL_BEARER",
    "NELYO_PATIENT_EMAIL_ORIGIN"
  ])
    delete env[k];
  const start = (args, cwd, extra = {}) =>
    children.push(
      spawn(process.execPath, args, {
        cwd,
        env: { ...env, ...extra },
        stdio: ["ignore", "ignore", "inherit"]
      })
    );
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4484" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4391"],
    join(root, "apps/patient-web")
  );
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4399"],
    join(root, "apps/organization-web")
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
  await ready(orgWeb);
  assert.equal((await fetch(web + "/api/organization-overview")).status, 401);
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([
    { name: "nelyo_session_id", value: personal.id, url: web, httpOnly: true, sameSite: "Lax" }
  ]);
  const page = await context.newPage();
  await page.goto(orgWeb);
  const entry = page.getByRole("link", { name: "Open organization workspace" });
  assert.equal(await entry.getAttribute("href"), web + "/account/workspaces");
  await entry.click();
  await page.waitForURL(web + "/account/workspaces");
  await page
    .getByRole("article")
    .filter({ hasText: org.displayName })
    .getByRole("button", { name: "Open workspace" })
    .click();
  await page.waitForURL(web + "/account/organization");
  await page.getByRole("heading", { name: org.displayName, level: 1 }).waitFor();
  assert.equal(await page.getByRole("heading", { name: first.displayName }).count(), 1);
  assert.equal(await page.getByRole("heading", { name: second.displayName }).count(), 1);
  if (process.env.NELYO_LOCAL_ACCOUNT_SETTINGS === "1") {
    await page.getByText("Account preferences", { exact: true }).click();
    const settings = page.locator(".nh-staff-preferences");
    await settings.getByLabel("Preferred communication language").selectOption("Yoruba");
    await settings.getByRole("button", { name: "Save preferences" }).click();
    await settings.getByText("Preferences saved.", { exact: true }).waitFor();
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

  assert.equal(await page.getByText("Synthetic suspended site").count(), 0);
  const dto = await page.evaluate(async () => {
    const r = await fetch("/api/organization-overview");
    return { body: await r.json(), cache: r.headers.get("cache-control") };
  });
  assert.match(dto.cache, /no-store/);
  for (const id of [org.id, first.id, second.id, personal.id, admin.account.id])
    assert(!JSON.stringify(dto.body).includes(id));
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const refresh = page.getByRole("button", { name: "Refresh access" });
  assert((await refresh.boundingBox()).height >= 44);
  await refresh.click();
  await page.getByRole("heading", { name: org.displayName, level: 1 }).waitFor();
  await page.getByRole("link", { name: "Switch workspace", exact: true }).click();
  await page
    .getByRole("article")
    .filter({ hasText: "Personal care" })
    .getByRole("button", { name: "Open workspace" })
    .click();
  await page.waitForURL(web + "/account");
  await page.goto(web + "/account/organization");
  await page.waitForURL(web + "/account/workspaces");
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await other.addCookies([
    { name: "nelyo_session_id", value: scoped.id, url: web, httpOnly: true, sameSite: "Lax" }
  ]);
  const scopedPage = await other.newPage();
  await scopedPage.goto(web + "/account/organization");
  await scopedPage.getByRole("heading", { name: org.displayName, level: 1 }).waitFor();
  assert.equal(await scopedPage.getByRole("heading", { name: first.displayName }).count(), 1);
  assert.equal(await scopedPage.getByText(second.displayName).count(), 0);
  await updateMembershipStatus(db, staff.membership.id, "suspended");
  await scopedPage.getByRole("button", { name: "Refresh access" }).click();
  await scopedPage.getByRole("alert").filter({ hasText: "This organization workspace" }).waitFor();
  assert.equal(await scopedPage.getByText(first.displayName).count(), 0);
  assert.equal(await scopedPage.getByText(org.displayName).count(), 0);
  console.log(
    "PASS actual organization shared-account entry, tenant switch, scoped facility view, refresh, personal return, revoked membership removes details, desktop/mobile, no raw IDs."
  );
} finally {
  await browser?.close();
  for (const c of children) c.kill();
  await db.end();
}
