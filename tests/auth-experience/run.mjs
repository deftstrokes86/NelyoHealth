import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { totpAtStep } from "../../apps/api/lib/clinician-totp.js";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import {
  localDatabaseConfigFromEnv,
  createDatabasePool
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
const root = process.cwd(),
  api = "http://127.0.0.1:4482",
  web = "http://127.0.0.1:4392";
const temp = await mkdtemp(join(tmpdir(), "nelyo-auth-ui-"));
const mailFile = join(temp, "mail.jsonl");
const children = [];
let browser;
const email = "synthetic-auth-" + randomUUID() + "@example.test";
const password = "Synthetic-Original-" + randomUUID() + "!";
let changed = "Synthetic-Recovery-" + randomUUID() + "!";
const env = {
  ...process.env,
  HOST: "127.0.0.1",
  NELYO_API_BASE_URL: api,
  NELYO_PATIENT_EMAIL_ORIGIN: web,
  NELYO_SYNTHETIC_AUTH_MAIL_FILE: mailFile
};
const exerciseMfa = process.env.NELYO_TEST_PATIENT_MFA === "1";
const exerciseRecovery = process.env.NELYO_TEST_PATIENT_RECOVERY === "1";
if (exerciseRecovery) env.NELYO_LOCAL_PATIENT_RECOVERY = "1";
const exerciseSettings = process.env.NELYO_TEST_ACCOUNT_SETTINGS === "1";
if (exerciseSettings) env.NELYO_LOCAL_ACCOUNT_SETTINGS = "1";
if (exerciseMfa) {
  env.NELYO_LOCAL_PATIENT_MFA = "1";
  env.NELYO_PATIENT_MFA_KEY = randomBytes(32).toString("hex");
}
delete env.NELYO_AUTH_MAIL_ENDPOINT;
delete env.NELYO_AUTH_MAIL_BEARER;
function start(args, cwd, extra = {}) {
  children.push(
    spawn(process.execPath, args, {
      cwd,
      env: { ...env, ...extra },
      stdio: ["ignore", "ignore", "inherit"]
    })
  );
}
async function ready(url) {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url, { redirect: "manual" })).status < 400) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw Error("Readiness timeout");
}
async function mailLink(template, previous = "", recipient = email) {
  for (let i = 0; i < 60; i++) {
    try {
      const entries = (await readFile(mailFile, "utf8"))
        .trim()
        .split("\n")
        .map((s) => JSON.parse(s));
      const entry = entries.findLast(
        (m) => m.to === recipient && m.template === template && m.actionUrl !== previous
      );
      if (entry) {
        const url = new URL(entry.actionUrl);
        assert.equal(url.origin, web);
        return url.toString();
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw Error("Expected local-only synthetic email missing");
}
try {
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4482" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4392"],
    join(root, "apps/patient-web")
  );
  await ready(api + "/api/health");
  await ready(web + "/sign-in");
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  // Slow/no JavaScript: form must never submit credentials through a native GET.
  const noScript = await browser.newContext({ javaScriptEnabled: false });
  const fallback = await noScript.newPage();
  for (const path of ["/sign-in", "/create-account", "/forgot-password"]) {
    await fallback.goto(web + path);
    const secure = fallback.locator("main form").first();
    await secure.waitFor();
    assert.equal(await secure.getAttribute("method"), "post");
    assert.equal(await secure.locator("fieldset").first().getAttribute("disabled"), "");
    assert.equal(await secure.locator("input").first().isDisabled(), true);
    assert.equal(await secure.getByRole("button", { name: /Preparing secure/ }).isDisabled(), true);
  }
  await noScript.close();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce"
  });
  const page = await context.newPage();
  await page.goto(web + "/sign-in");
  const form = page.locator("form").first();
  await form.waitFor();
  assert.equal(
    await page.locator(".nh-site-header").count(),
    0,
    "auth must not show public marketing chrome"
  );
  assert.equal(await page.locator("main").count(), 1);
  assert.ok(
    (await form.boundingBox()).y < 320,
    "mobile account form must be immediately accessible"
  );
  assert.equal(
    await page.getByRole("button", { name: /google|apple|microsoft/i }).count(),
    0,
    "unconfigured login options must not look like actions"
  );
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (process.env.NELYO_AUTH_UI_SCREENSHOT_DIR) {
    await mkdir(process.env.NELYO_AUTH_UI_SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
      path: join(process.env.NELYO_AUTH_UI_SCREENSHOT_DIR, "sign-in-mobile.png"),
      fullPage: true
    });
  }
  const createLink = page.locator('a[href="/create-account"]').first();
  assert.ok((await createLink.boundingBox()).height >= 44);
  await page
    .getByRole("link", { name: /create.*account/i })
    .first()
    .click();
  await page.waitForURL("**/create-account");
  const intents = page.getByRole("group", { name: "How do you plan to use your account?" });
  await intents.waitFor();
  await intents.getByRole("radio", { name: /Support someone else/ }).check();
  await intents.getByText(/separate consent and relationship authorization/).waitFor();
  const familyLink = intents.getByRole("link", { name: "Understand family access" });
  assert.equal(await familyLink.getAttribute("href"), "/family-health");
  assert.ok((await page.request.get(web + "/family-health")).ok());
  await intents.getByRole("radio", { name: /Professional or team member/ }).check();
  await intents.getByText(/does not grant credentials or organization membership/).waitFor();
  assert.equal(
    await intents.getByRole("link", { name: "Review professional access" }).getAttribute("href"),
    "/doctors"
  );
  assert.ok((await page.request.get(web + "/doctors")).ok());
  await intents.getByRole("radio", { name: /For myself/ }).check();
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const audit = await new AxeBuilder({ page }).include("main").analyze();
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      []
    );
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Recover an existing account" }).waitFor();
  await page.getByRole("textbox", { name: /name/i }).fill("Synthetic UI Applicant");
  await page.getByRole("textbox", { name: /email/i }).fill(email);
  const consent = page.getByRole("checkbox");
  await consent.focus();
  await consent.press("Space");
  assert.equal(await consent.isChecked(), true, "keyboard consent must update the actual checkbox");
  await page.getByRole("button", { name: /create.*account/i }).click();
  const activation = await mailLink("activate");
  await page.getByRole("heading", { name: "Check your email to continue.", exact: true }).waitFor();
  const firstRegistrationHeading = await page.getByRole("heading", { level: 1 }).innerText();
  console.log("Synthetic registration and local activation email accepted.");
  await page.goto(activation);
  await page.getByLabel("Choose a password").fill(password);
  await page.getByLabel("Confirm password").fill(password + "different");
  await page.getByRole("button", { name: "Verify and activate" }).click();
  await page
    .getByRole("alert")
    .filter({ hasText: /passwords don’t match/i })
    .waitFor();
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Verify and activate" }).click();
  await page.getByText("Email verified. You can now sign in.", { exact: true }).waitFor();
  console.log("Activation and password mismatch workflow passed.");
  await page.getByRole("link", { name: "Go to sign in" }).click();
  await page.waitForURL("**/sign-in");
  await page.goto(web + "/create-account");
  await page.getByRole("textbox", { name: /name/i }).fill("Synthetic UI Applicant");
  await page.getByRole("textbox", { name: /email/i }).fill(email);
  await page.getByRole("checkbox").focus();
  await page.getByRole("checkbox").press("Space");
  await page.getByRole("button", { name: /create.*account/i }).click();
  await page.getByRole("heading", { name: firstRegistrationHeading, exact: true }).waitFor();
  const duplicatePool = createDatabasePool(cfg);
  try {
    const count = (
      await duplicatePool.query(
        "SELECT count(*)::int AS count FROM nelyo_identity.user_account WHERE login_email=$1",
        [email]
      )
    ).rows[0].count;
    assert.equal(count, 1, "duplicate enrollment must not create another account");
  } finally {
    await duplicatePool.end();
  }
  console.log(
    "Account pathway eligibility, real links and privacy-safe duplicate registration passed."
  );
  await page.goto(web + "/sign-in");
  async function signIn(pw) {
    await page.getByRole("textbox", { name: /email/i }).fill(email);
    await page
      .getByLabel(/password/i, { exact: false })
      .first()
      .fill(pw);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
  }
  await signIn("wrong-" + password);
  await page.getByRole("alert").waitFor();
  assert.ok(page.url().endsWith("/sign-in"));
  await signIn(password);
  await page.waitForURL(/\/(dashboard|account)$/);
  await page.getByRole("button", { name: "Open care navigation" }).click();
  await page.getByRole("navigation", { name: "Care workspace navigation" }).waitFor();
  await page.getByRole("button", { name: "Close care navigation" }).click();
  console.log("Invalid password, successful sign-in and mobile workspace verified.");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.waitForURL("**/sign-in");
  const forgot = page.getByRole("link", { name: /forgot.*password/i });
  assert.ok((await forgot.boundingBox()).height >= 44);
  await forgot.click();
  await page.waitForURL("**/forgot-password");
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send email link" }).click();
  const expiredReset = await mailLink("password-reset");
  console.log("Local account recovery email accepted.");
  const challengePool = createDatabasePool(cfg);
  try {
    assert.equal(
      (
        await challengePool.query(
          "UPDATE nelyo_identity.account_email_challenge SET expires_at=NOW()-INTERVAL '1 second',issued_at=NOW()-INTERVAL '3 minutes' WHERE email=$1 AND purpose='password-reset'",
          [email]
        )
      ).rowCount,
      1
    );
  } finally {
    await challengePool.end();
  }
  await page.goto(expiredReset);
  await page.getByLabel("New password").fill(changed);
  await page.getByLabel("Confirm password").fill(changed);
  await page.getByRole("button", { name: "Set new password" }).click();
  await page.getByText(/This link is invalid or expired/).waitFor();
  await page.getByRole("link", { name: "Request a new link" }).click();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Send email link" }).click();
  const reset = await mailLink("password-reset", expiredReset);
  await page.goto(reset);
  await page.getByLabel("New password").fill(changed);
  await page.getByLabel("Confirm password").fill(changed);
  await page.getByRole("button", { name: "Set new password" }).click();
  await page
    .getByText("Password changed. Sign in with your new password.", { exact: true })
    .waitFor();
  await page.getByRole("link", { name: "Go to sign in" }).click();
  await page.waitForURL("**/sign-in");
  await signIn(changed);
  await page.waitForURL(/\/(dashboard|account)$/);
  if (exerciseMfa) {
    await page.goto(web + "/account");
    const panel = page.getByRole("region", { name: "Two-step verification" });
    await panel.getByRole("button", { name: "Set up authenticator" }).click();
    await panel.getByLabel("Current password").fill(changed);
    await panel.getByRole("button", { name: "Continue setup" }).click();
    await panel.getByLabel("Private authenticator setup key").waitFor();
    await panel.getByRole("button", { name: "Cancel setup" }).click();
    await panel.getByRole("status").filter({ hasText: "Authenticator setup cancelled" }).waitFor();
    assert.equal(await panel.getByLabel("Private authenticator setup key").count(), 0);
    await panel.getByRole("button", { name: "Set up authenticator" }).click();
    await panel.getByLabel("Current password").fill(changed);
    await panel.getByRole("button", { name: "Continue setup" }).click();
    const key = panel.getByLabel("Private authenticator setup key");
    await key.waitFor();
    const secret = await key.textContent();
    let accumulator = 0,
      bits = 0;
    const decoded = [];
    for (const c of secret) {
      accumulator = (accumulator << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        decoded.push((accumulator >> bits) & 255);
        accumulator &= (1 << bits) - 1;
      }
    }
    let seed = Buffer.from(decoded);
    const step = Math.floor(Date.now() / 30000);
    await panel.getByLabel("Current password").fill(changed);
    await panel.getByLabel("Authenticator code").fill(totpAtStep(seed, step - 1));
    await panel.getByRole("button", { name: "Confirm authenticator" }).click();
    await page.waitForURL("**/sign-in");
    await signIn(changed);
    await page.getByRole("alert").waitFor();
    await page.getByRole("textbox", { name: /email/i }).fill(email);
    await page
      .getByLabel(/password/i, { exact: false })
      .first()
      .fill(changed);
    let loginStep = Math.max(step, Math.floor(Date.now() / 30000));
    await page.locator('input[autocomplete="one-time-code"]').fill(totpAtStep(seed, loginStep));
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.waitForURL(/\/(dashboard|account)$/);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(web + "/account");
    if (exerciseRecovery) {
      const deniedReplace = await page.evaluate(
        async (password) =>
          (
            await fetch("/api/auth/patient-mfa", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ action: "recover-start", password })
            })
          ).status,
        changed
      );
      assert.equal(deniedReplace, 401);
      await panel.getByRole("button", { name: "Generate recovery codes" }).click();
      await panel.getByLabel("Current password").fill(changed);
      const generateStep = Math.max(loginStep + 1, Math.floor(Date.now() / 30000));
      while (Math.floor(Date.now() / 30000) + 1 < generateStep)
        await new Promise((r) => setTimeout(r, 250));
      await panel.getByLabel("Authenticator code").fill(totpAtStep(seed, generateStep));
      await panel.getByRole("button", { name: "Generate private codes" }).click();
      const codeList = panel.getByRole("list", { name: "Private recovery codes" });
      await codeList.waitFor();
      const codes = await codeList.locator("code").allTextContents();
      assert.equal(codes.length, 8);
      assert.ok(codes.every((c) => /^[a-f0-9]{32}$/.test(c)));
      assert.equal(new Set(codes).size, 8);
      const digestPool = createDatabasePool(cfg);
      try {
        const stored = await digestPool.query(
          "SELECT digest FROM nelyo_identity.patient_recovery_code c JOIN nelyo_identity.user_account a ON a.id=c.user_account_id WHERE a.login_email=$1",
          [email]
        );
        assert.equal(stored.rows.length, 8);
        assert.ok(
          stored.rows.every((r) => /^[a-f0-9]{64}$/.test(r.digest) && !codes.includes(r.digest))
        );
      } finally {
        await digestPool.end();
      }

      await panel.getByRole("button", { name: "I have saved my codes" }).click();
      assert.equal(await codeList.count(), 0);
      const recoveryContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const recovered = await recoveryContext.newPage();
      await recovered.goto(web + "/sign-in");
      await recovered.getByLabel(/email address/i).fill(email);
      await recovered
        .getByLabel(/password/i, { exact: false })
        .first()
        .fill(changed);
      await recovered.getByRole("button", { name: "Use a recovery code" }).click();
      await recovered.getByLabel("One-time recovery code").fill(codes[0]);
      await recovered.getByRole("button", { name: "Sign in", exact: true }).click();
      await recovered.waitForURL(/\/(dashboard|account)$/);
      await page.goto(web + "/dashboard");
      await page
        .getByRole("status")
        .filter({ hasText: "Your session ended or your access changed." })
        .waitFor();
      const replay = await fetch(api + "/api/auth/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: changed, patientRecoveryCode: codes[0] })
      });
      assert.equal(replay.status, 401);
      await recovered.goto(web + "/account");
      const recoveredPanel = recovered.getByRole("region", { name: "Two-step verification" });
      await recoveredPanel.getByRole("button", { name: "Replace lost authenticator" }).click();
      await recoveredPanel.getByLabel("Current password").fill(changed);
      await recoveredPanel.getByRole("button", { name: "Start replacement" }).click();
      const replacement = recoveredPanel.getByLabel("Private authenticator setup key");
      await replacement.waitFor();
      const replacementSecret = await replacement.textContent();
      let acc = 0,
        bits = 0;
      const bytes = [];
      for (const c of replacementSecret) {
        acc = (acc << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
        bits += 5;
        if (bits >= 8) {
          bits -= 8;
          bytes.push((acc >> bits) & 255);
          acc &= (1 << bits) - 1;
        }
      }
      seed = Buffer.from(bytes);
      const newStep = Math.floor(Date.now() / 30000);
      await recoveredPanel.getByLabel("Current password").fill(changed);
      await recoveredPanel.getByLabel("Authenticator code").fill(totpAtStep(seed, newStep - 1));
      await recoveredPanel.getByRole("button", { name: "Confirm replacement" }).click();
      await recovered.waitForURL("**/sign-in");
      await recoveryContext.close();
      const db = createDatabasePool(cfg);
      try {
        const rows = await db.query(
          "SELECT count(*)::int AS count FROM nelyo_identity.patient_recovery_code c JOIN nelyo_identity.user_account a ON a.id=c.user_account_id WHERE a.login_email=$1",
          [email]
        );
        assert.equal(rows.rows[0].count, 0);
      } finally {
        await db.end();
      }
      await page.goto(web + "/sign-in");
      await page.getByLabel(/email address/i).fill(email);
      await page
        .getByLabel(/password/i, { exact: false })
        .first()
        .fill(changed);
      loginStep = Math.max(newStep, Math.floor(Date.now() / 30000));
      await page.locator('input[autocomplete="one-time-code"]').fill(totpAtStep(seed, loginStep));
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.waitForURL(/\/(dashboard|account)$/);
      await page.goto(web + "/account");
      console.log(
        "Lost authenticator: private codes generated once, recovered sign-in, old session revoked, replay denied, replacement factor confirmed and fresh-code sign-in passed."
      );
    }
    await panel.getByRole("button", { name: "Manage authenticator" }).click();
    await panel.getByLabel("Current password").fill(changed);
    const disableStep = Math.max(loginStep + 1, Math.floor(Date.now() / 30000));
    while (Math.floor(Date.now() / 30000) + 1 < disableStep)
      await new Promise((r) => setTimeout(r, 250));
    await panel.getByLabel("Authenticator code").fill(totpAtStep(seed, disableStep));
    await panel.getByRole("button", { name: "Disable authenticator" }).click();
    await page.waitForURL("**/sign-in");
    await signIn(changed);
    await page.waitForURL(/\/(dashboard|account)$/);
    console.log(
      "PASS authenticator: actual cancellation, enrollment, code-required sign-in, fresh code accepted, disable, password-only sign-in restored."
    );
  }
  if (exerciseSettings) {
    await page.goto(web + "/account/settings");
    const settings = page.locator("#account-settings");
    try {
      await settings.getByText(email, { exact: true }).first().waitFor({ timeout: 10000 });
    } catch (error) {
      const r = await page.request.get(web + "/api/local-account-settings");
      console.error("Settings diagnostic", {
        url: page.url(),
        status: r.status(),
        headings: await page.getByRole("heading").allTextContents()
      });
      throw error;
    }
    assert.equal((await fetch(api + "/api/session/local-account-settings")).status, 401);
    const name = settings.getByLabel("Preferred display name");
    await name.fill("Temporary display name");
    await settings.getByRole("button", { name: "Discard changes" }).click();
    assert.equal(await name.inputValue(), "");
    const baseSize = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).fontSize)
    );
    await name.fill("Synthetic Care Name");
    await settings.getByLabel("Preferred communication language").selectOption("Igbo");
    await settings.getByLabel("Use larger text").check();
    await settings.getByLabel("Reduce motion").check();
    await settings.getByRole("button", { name: "Save preferences" }).click();
    await settings.getByText("Preferences saved.", { exact: true }).waitFor();
    await page.reload();
    await settings.getByLabel("Preferred display name").waitFor();
    assert.equal(await name.inputValue(), "Synthetic Care Name");
    assert.equal(
      await settings.getByLabel("Preferred communication language").inputValue(),
      "Igbo"
    );
    assert.equal(await settings.getByLabel("Use larger text").isChecked(), true);
    assert.equal(await settings.getByLabel("Reduce motion").isChecked(), true);
    await page.waitForFunction(
      () => document.documentElement.getAttribute("data-nh-reduced-motion") === "true"
    );
    assert.ok(
      (await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize))) >
        baseSize
    );
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const audit = await new AxeBuilder({ page }).include("#account-settings").analyze();
      assert.deepEqual(
        audit.violations.map((v) => v.id),
        []
      );
    }
    const malformed = await page.evaluate(
      async () =>
        (
          await fetch("/api/local-account-settings", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ accountId: "other" })
          })
        ).status
    );
    assert.equal(malformed, 400);
    const fixtureCookie = (await context.cookies()).find((c) => c.name === "nelyo_session_id");
    assert.ok(fixtureCookie, "authenticated synthetic request required");
    const csrf = await page.request.post(web + "/api/local-account-settings", {
      headers: {
        origin: "https://example.invalid",
        cookie: "nelyo_session_id=" + fixtureCookie.value
      },
      data: {}
    });
    assert.equal(csrf.status(), 403);
    const secondary = "synthetic-secondary-" + randomUUID() + "@example.test";
    await settings.getByLabel("Secondary email address").fill(secondary);
    await settings.getByLabel("Current password").fill("wrong-" + changed);
    await settings.getByRole("button", { name: "Send verification link" }).click();
    await settings.getByText(/Verification not accepted/).waitFor();
    await settings.getByLabel("Secondary email address").fill(secondary);
    await settings.getByLabel("Current password").fill(changed);
    await settings.getByRole("button", { name: "Send verification link" }).click();
    await settings.getByText("Pending verification: " + secondary, { exact: true }).waitFor();
    const contactLink = await mailLink("verify-secondary-contact", "", secondary);
    const proof = new URLSearchParams(new URL(contactLink).hash.slice(1)).get("contactToken");
    assert.ok(proof);
    await page.goto(contactLink);
    await settings.getByLabel("Private verification code").waitFor();
    await page.waitForFunction(
      (expected) =>
        Array.from(document.querySelectorAll("input")).some((input) => input.value === expected),
      proof
    );
    assert.equal(await settings.getByLabel("Private verification code").inputValue(), proof);
    assert.equal(new URL(page.url()).hash, "");
    await settings.getByRole("button", { name: "Verify secondary email" }).click();
    await settings.getByText("Secondary email verified.", { exact: true }).waitFor();
    await settings.getByText("Email: " + secondary, { exact: true }).waitFor();
    await page.reload();
    await settings.getByText("Email: " + secondary, { exact: true }).waitFor();
    const replay = await page.evaluate(
      async (token) =>
        (
          await fetch("/api/local-account-settings/contact", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "verify", token })
          })
        ).status,
      proof
    );
    assert.equal(replay, 403);
    assert.ok(
      await settings.getByText(email, { exact: true }).first().isVisible(),
      "sign-in identity unchanged"
    );

    const resetPool = createDatabasePool(cfg);
    try {
      await resetPool.query(
        "UPDATE nelyo_identity.account_email_challenge SET issued_at=NOW()-INTERVAL '3 minutes' WHERE email=$1 AND purpose='password-reset'",
        [email]
      );
    } finally {
      await resetPool.end();
    }
    await settings.getByRole("button", { name: "Send password reset link to my email" }).click();
    await settings.getByText(/Recovery request accepted/).waitFor();
    const ownReset = await mailLink("password-reset", reset);
    const oldSession = (await context.cookies()).find((c) => c.name === "nelyo_session_id");
    assert.ok(oldSession);
    const recovery = await context.newPage();
    await recovery.goto(ownReset);
    const nextPassword = "Synthetic-Changed-" + randomUUID() + "!";
    await recovery.getByLabel("New password").fill(nextPassword);
    await recovery.getByLabel("Confirm password").fill(nextPassword);
    await recovery.getByRole("button", { name: "Set new password" }).click();
    await recovery
      .getByText("Password changed. Sign in with your new password.", { exact: true })
      .waitFor();
    await recovery.goto(ownReset);
    await recovery.getByLabel("New password").fill(changed);
    await recovery.getByLabel("Confirm password").fill(changed);
    await recovery.getByRole("button", { name: "Set new password" }).click();
    await recovery.getByText(/This link is invalid or expired/).waitFor();
    await recovery.close();
    const revokedPool = createDatabasePool(cfg);
    try {
      assert.equal(
        (
          await revokedPool.query("SELECT status FROM nelyo_identity.session WHERE id=$1", [
            oldSession.value
          ])
        ).rows[0].status,
        "revoked"
      );
    } finally {
      await revokedPool.end();
    }
    await page.goto(web + "/dashboard");
    await page
      .getByRole("status")
      .filter({ hasText: "Your session ended or your access changed." })
      .waitFor();
    changed = nextPassword;
    await signIn(changed);
    await page.waitForURL(/\/(dashboard|account)$/);
    await page.goto(web + "/dashboard");
    await page.getByText("· Synthetic Care Name", { exact: false }).waitFor();
    console.log(
      "Account settings: own email-activated identity, discard/save, persisted preferences, text scaling, reduced motion, CSRF, own-account password reset, token replay and session revocation passed; three responsive accessibility checks passed."
    );
  }
  const sessionCookie = (await context.cookies()).find((c) => c.name === "nelyo_session_id");
  assert.ok(sessionCookie);
  const expiryPool = createDatabasePool(cfg);
  try {
    assert.equal(
      (
        await expiryPool.query(
          "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
          [sessionCookie.value]
        )
      ).rowCount,
      1
    );
  } finally {
    await expiryPool.end();
  }
  await page.goto(web + "/dashboard");
  await page
    .getByRole("status")
    .filter({ hasText: "Your session ended or your access changed." })
    .waitFor({ timeout: 3000 });
  await signIn(changed);
  await page.waitForURL(/\/(dashboard|account)$/);
  const missing = await page.goto(web + "/account/does-not-exist");
  assert.equal(missing.status(), 404);
  assert.equal(await page.locator(".nh-site-header").count(), 0);
  assert.equal(await page.locator("main").count(), 1);
  await page.getByRole("heading", { name: /This page couldn.t be found/ }).waitFor();
  await page.getByRole("link", { name: "Open your workspace" }).click();
  await page.waitForURL("**/dashboard");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.waitForURL("**/sign-in");
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await page.locator("main").count(), 1);
  if (process.env.NELYO_AUTH_UI_SCREENSHOT_DIR)
    await page.screenshot({
      path: join(process.env.NELYO_AUTH_UI_SCREENSHOT_DIR, "sign-in-desktop.png"),
      fullPage: true
    });
  await page.goto(web + "/sign-in");
  const signInResponse = page.waitForResponse(
    (r) => r.url().endsWith("/api/auth/sign-in") && r.request().method() === "POST"
  );
  await signIn(changed);
  assert.equal((await signInResponse).status(), 200);
  await page.waitForURL(/\/(dashboard|account)$/);
  await page.goto(web + "/dashboard");
  await page.getByRole("heading", { name: "Your health dashboard" }).waitFor();
  assert.ok(
    (await context.cookies()).some((c) => c.name === "nelyo_session_id"),
    "outage rehearsal requires a genuine signed-in session"
  );
  children[0].kill("SIGTERM");
  if (children[0].exitCode === null)
    await new Promise((resolve) => children[0].once("exit", resolve));
  await assert.rejects(fetch(api + "/api/health", { signal: AbortSignal.timeout(3000) }));
  const outageResponse = await page.goto(web + "/dashboard");
  try {
    await page
      .getByRole("heading", { name: /We couldn.t verify your workspace/ })
      .waitFor({ timeout: 10000 });
  } catch (error) {
    console.error("Outage diagnostic", {
      url: page.url(),
      status: outageResponse?.status(),
      headings: await page.getByRole("heading").allTextContents()
    });
    throw error;
  }
  assert.equal(await page.getByRole("heading", { name: "Your health dashboard" }).count(), 0);
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("heading", { name: /We couldn.t verify your workspace/ }).waitFor();
  await page.getByRole("link", { name: "Return to sign in" }).click();
  await page.waitForURL("**/sign-in");
  console.log(
    "Expired session, legitimate missing route and real local dependency outage recovery passed."
  );
  await context.close();
  console.log(
    "PASS: actual synthetic account sign-up, local email activation, password mismatch, invalid and valid sign-in, protected workspace/logout, real local reset and changed-password sign-in, mobile-first form and no dormant OAuth buttons."
  );
} finally {
  await browser?.close();
  for (const p of children) p.kill("SIGTERM");
  await rm(temp, { recursive: true, force: true });
}
