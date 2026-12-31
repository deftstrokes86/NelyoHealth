import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import {
  createDatabaseClient,
  localDatabaseConfigFromEnv,
  createPerson,
  createUserAccount,
  createSession,
  registerDevice,
  getDeviceById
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
  api = "http://127.0.0.1:4483",
  web = "http://127.0.0.1:4393",
  children = [];
let browser;
try {
  await db.connect();
  const person = await createPerson(db, { displayName: "Synthetic Session Review" });
  const account = await createUserAccount(db, {
    personId: person.id,
    loginEmail: randomUUID() + "@example.invalid",
    status: "active"
  });
  await db.query("UPDATE nelyo_identity.user_account SET patient_self_service=true WHERE id=$1", [
    account.id
  ]);
  const device = await registerDevice(db, {
    userAccountId: account.id,
    displayName: "Synthetic study tablet",
    trusted: true
  });
  const expiry = new Date(Date.now() + 3600000).toISOString();
  const current = await createSession(db, {
    userAccountId: account.id,
    expiresAtIso: expiry,
    authLevel: "elevated"
  });
  const other = await createSession(db, { userAccountId: account.id, expiresAtIso: expiry });
  const linked = await createSession(db, {
    userAccountId: account.id,
    expiresAtIso: expiry,
    trustedDeviceId: device.id
  });
  const env = {
    ...process.env,
    HOST: "127.0.0.1",
    NELYO_API_BASE_URL: api,
    NELYO_LOCAL_SESSION_REVIEW: "1",
    NELYO_SESSION_REVIEW_KEY: randomBytes(32).toString("hex")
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
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4483" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4393"],
    join(root, "apps/patient-web")
  );
  async function ready(url) {
    for (let i = 0; i < 120; i++) {
      try {
        if ((await fetch(url, { redirect: "manual" })).status < 400) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    throw Error("Readiness timeout");
  }
  await ready(api + "/api/health");
  await ready(web + "/sign-in");
  assert.equal((await fetch(web + "/api/session-review")).status, 401);
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([
    { name: "nelyo_session_id", value: current.id, url: web, httpOnly: true, sameSite: "Lax" }
  ]);
  const page = await context.newPage();
  await page.goto(web + "/account");
  await page.getByRole("link", { name: "Sessions & devices", exact: true }).click();
  await page.getByRole("heading", { name: "Sessions & devices", exact: true }).waitFor();
  const otherCard = page.getByRole("article").filter({ hasText: "Other signed-in session" });
  await otherCard.getByRole("button", { name: "Sign out session" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
  assert.equal(
    (await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": other.id } }))
      .status,
    200
  );
  await otherCard.getByRole("button", { name: "Sign out session" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm sign out" }).click();
  await page
    .getByRole("status")
    .filter({ hasText: "The other session has been signed out" })
    .waitFor();
  await otherCard.waitFor({ state: "detached" });
  assert.equal(
    (await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": other.id } }))
      .status,
    403
  );
  assert.equal(
    (await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": current.id } }))
      .status,
    200
  );
  const wire = await page.evaluate(async () => {
    const r = await fetch("/api/session-review");
    return { data: await r.json(), cache: r.headers.get("cache-control") };
  });
  assert.match(wire.cache, /no-store/);
  for (const id of [current.id, other.id, linked.id, device.id])
    assert(!JSON.stringify(wire.data).includes(id));
  await page.setViewportSize({ width: 390, height: 844 });
  const deviceCard = page
    .getByRole("region", { name: "Registered devices" })
    .getByRole("article")
    .filter({ hasText: "Synthetic study tablet" });
  const remove = deviceCard.getByRole("button", { name: "Remove device trust" });
  assert((await remove.boundingBox()).height >= 44);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await remove.click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove trust", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "Device trust removed" }).waitFor();
  assert.equal((await getDeviceById(db, device.id)).trusted, false);
  assert.equal(
    (await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": linked.id } }))
      .status,
    403
  );
  assert.equal(
    (await fetch(api + "/api/session/context", { headers: { "x-nelyo-session": current.id } }))
      .status,
    200
  );
  const cross = await context.request.post(web + "/api/session-review", {
    headers: { origin: "https://example.invalid", cookie: "nelyo_session_id=" + current.id },
    data: { kind: "session", ref: wire.data.sessions[0].ref, idempotencyKey: randomUUID() }
  });
  assert.equal(cross.status(), 403);
  console.log(
    "PASS session review: desktop session removal/cancel, mobile device distrust and linked session revocation, no exposed ids, current session preserved, cross-origin denied."
  );
} finally {
  await browser?.close();
  for (const c of children) c.kill();
  await db.end();
}
