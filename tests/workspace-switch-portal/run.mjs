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
  createMembership,
  assignRole,
  createSession
} from "../../packages/database/lib/index.js";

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
  api = "http://127.0.0.1:4481",
  web = "http://127.0.0.1:4391",
  children = [];
let browser;
try {
  await db.connect();
  const person = await createPerson(db, { displayName: "Synthetic Workspace Person" });
  const account = await createUserAccount(db, {
    personId: person.id,
    loginEmail: randomUUID() + "@example.invalid",
    status: "active"
  });
  await db.query("UPDATE nelyo_identity.user_account SET patient_self_service=true WHERE id=$1", [
    account.id
  ]);
  const org = await createOrganization(db, {
    legalName: "Synthetic Harbor Clinic",
    displayName: "Synthetic Harbor Clinic",
    organizationType: "hospital",
    status: "active"
  });
  const membership = await createMembership(db, {
    personId: person.id,
    organizationId: org.id,
    status: "active"
  });
  await assignRole(db, {
    organizationId: org.id,
    membershipId: membership.id,
    roleCode: "organization-admin"
  });
  const fixture = await createSession(db, {
    userAccountId: account.id,
    expiresAtIso: new Date(Date.now() + 3600000).toISOString(),
    authLevel: "elevated"
  });
  const env = {
    ...process.env,
    NELYO_LOCAL_WORKSPACE_SWITCH: "1",
    NELYO_API_BASE_URL: api,
    HOST: "127.0.0.1"
  };
  for (const key of [
    "NELYO_AUTH_MAIL_ENDPOINT",
    "NELYO_AUTH_MAIL_BEARER",
    "NELYO_PATIENT_EMAIL_ORIGIN"
  ])
    delete env[key];
  const start = (args, cwd, extra = {}) =>
    children.push(
      spawn(process.execPath, args, {
        cwd,
        env: { ...env, ...extra },
        stdio: ["ignore", "ignore", "inherit"]
      })
    );
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4481" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4391"],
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
  assert.equal((await fetch(web + "/api/workspaces")).status, 401);
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addCookies([
    { name: "nelyo_session_id", value: fixture.id, url: web, httpOnly: true, sameSite: "Lax" }
  ]);
  const page = await ctx.newPage();
  await page.goto(web + "/account");
  await page.getByRole("link", { name: "Workspaces", exact: true }).click();
  await page.getByRole("heading", { name: "One account. Your workspaces." }).waitFor();
  const card = page.getByRole("article").filter({ hasText: "Synthetic Harbor Clinic" });
  await card.getByRole("button", { name: "Open workspace" }).waitFor();
  const before = await page.evaluate(async () => {
    const r = await fetch("/api/workspaces");
    return { body: await r.json(), cache: r.headers.get("cache-control") };
  });
  assert.match(before.cache, /no-store/);
  assert(!JSON.stringify(before.body).includes(fixture.id));
  const resPromise = page.waitForResponse(
    (r) => r.url().endsWith("/api/workspaces") && r.request().method() === "POST"
  );
  await card.getByRole("button", { name: "Open workspace" }).click();
  const res = await resPromise;
  assert.equal(res.status(), 200);
  await page.waitForURL(web + "/account");
  const switched = (await ctx.cookies()).find((c) => c.name === "nelyo_session_id");
  assert(switched?.httpOnly && switched.value !== fixture.id);
  assert.equal(
    (await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": fixture.id } }))
      .status,
    403
  );
  const state = (
    await (
      await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": switched.value } })
    ).json()
  ).data;
  assert.equal(state.activeTenantId, org.id);
  assert.equal(state.workspace, "organization");
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole("button", { name: /Open care navigation/i });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("link", { name: "Workspaces", exact: true }).click();
  const personal = page.getByRole("article").filter({ hasText: "Personal care" });
  await personal.getByRole("button", { name: "Open workspace" }).waitFor();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const btn = await personal.getByRole("button", { name: "Open workspace" }).boundingBox();
  assert(btn.height >= 44);
  await personal.getByRole("button", { name: "Open workspace" }).click();
  await page.waitForURL(web + "/account");
  const returned = (await ctx.cookies()).find((c) => c.name === "nelyo_session_id");
  assert(returned?.httpOnly && returned.value !== switched.value);
  const personalState = (
    await (
      await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": returned.value } })
    ).json()
  ).data;
  assert.equal(personalState.workspace, "personal");
  assert.equal(personalState.activeTenantId, null);
  assert.equal(
    (await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": switched.value } }))
      .status,
    403
  );
  // Independent authenticated BFF request verifies the response body without navigation racing Chromium's response cache.
  const crossOrigin = await ctx.request.post(web + "/api/workspaces", {
    headers: { origin: "https://example.invalid", cookie: "nelyo_session_id=" + returned.value },
    data: { targetTenantId: org.id, idempotencyKey: randomUUID() }
  });
  assert.equal(crossOrigin.status(),403);
  const wire = await ctx.request.post(web + "/api/workspaces", {
    headers: { origin: web, cookie: "nelyo_session_id=" + returned.value },
    data: { targetTenantId: org.id, idempotencyKey: randomUUID() }
  });
  assert.equal(wire.status(),200);
  assert.deepEqual(await wire.json(),{status:"switched"});
  assert.match(wire.headers()["cache-control"],/no-store/);
  console.log(
    "PASS workspace: real desktop organization switch, mobile return to personal, session rotation, no exposed session id, old sessions denied, no overflow and touch target."
  );
} finally {
  await browser?.close();
  for (const child of children) child.kill();
  await db.end();
}
