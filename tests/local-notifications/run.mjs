import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv,
  createOrganization,
  createPerson,
  createUserAccount,
  createMembership,
  assignRole,
  createPasswordCredential,
  createSession
} from "../../packages/database/lib/index.js";
import { hashPassword } from "../../apps/api/lib/password-hashing.js";
import { sealClinicianTotp, totpAtStep } from "../../apps/api/lib/clinician-totp.js";

const cfg = localDatabaseConfigFromEnv();
if (
  process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
  cfg.host !== "127.0.0.1" ||
  cfg.ssl ||
  !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(cfg.database) ||
  process.env.RENDER
)
  throw new Error("Disposable local synthetic database required.");
const pool = createDatabasePool(cfg);
const key = randomBytes(32);
const password = `Rehearsal-only-${randomUUID()}!`;
const credential = await hashPassword(password);
const ports = { api: 4423, patient: 4292, admin: 4293, worker: 4123 };
const origin = (name) => `http://127.0.0.1:${ports[name]}`;
const processes = [];
let browser;
let tenant;
let operatorTenant;
let patient;
let unrelated;
let operator;
let readOnly;
let noGrant;
let appointment;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function launch(label, args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "ignore", "ignore"] });
  processes.push(child);
  child.on("error", () => {
    console.error(label + " failed to launch.");
  });
  return child;
}
async function available(url) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {
      /* service not listening yet */
    }
    await wait(250);
  }
  throw new Error("Local test service did not become ready: " + url);
}
async function fixture(name, org, caps = []) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const person = await createPerson(client, { displayName: "Synthetic " + name });
    const account = await createUserAccount(client, {
      personId: person.id,
      loginEmail: `notify-${randomUUID()}@example.invalid`,
      status: "active"
    });
    await createPasswordCredential(client, {
      userAccountId: account.id,
      passwordHash: credential.hash,
      algorithm: credential.algorithm
    });
    const seed = randomBytes(20);
    if (!org) {
      await client.query(
        "UPDATE nelyo_identity.user_account SET patient_self_service=TRUE,email_activated_at=NOW(),identity_verified_at=NOW() WHERE id=$1",
        [account.id]
      );
    } else {
      const membership = await createMembership(client, {
        organizationId: org.id,
        personId: person.id,
        status: "active"
      });
      await assignRole(client, {
        organizationId: org.id,
        membershipId: membership.id,
        roleCode: "platform-admin"
      });
      await client.query(
        "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
        [account.id, org.id, sealClinicianTotp(seed, key, account.id, org.id)]
      );
      for (const cap of caps)
        await client.query(
          "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
          [org.id, account.id, cap]
        );
    }
    const session = await createSession(client, {
      userAccountId: account.id,
      expiresAtIso: new Date(Date.now() + 3600000).toISOString(),
      authLevel: org ? "elevated" : "primary",
      activeTenantId: org?.id
    });
    await client.query("COMMIT");
    return { account, person, session, seed };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
async function request(path, who, method = "GET", body) {
  return fetch(origin("api") + path, {
    method,
    headers: {
      ...(who ? { "x-nelyo-session": who.session.id } : {}),
      ...(body ? { "content-type": "application/json" } : {})
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000)
  });
}
try {
  const client = await pool.connect();
  try {
    tenant = await createOrganization(client, {
      legalName: "Synthetic notifications clinic",
      displayName: "Synthetic notifications clinic",
      organizationType: "hospital",
      status: "active"
    });
    operatorTenant = await createOrganization(client, {
      legalName: "Synthetic notifications operators",
      displayName: "Synthetic notifications operators",
      organizationType: "hospital",
      status: "active"
    });
  } finally {
    client.release();
  }
  patient = await fixture("patient", null);
  unrelated = await fixture("other patient", null);
  operator = await fixture("operator", operatorTenant, [
    "notifications.read",
    "notifications.manage"
  ]);
  readOnly = await fixture("read-only operator", operatorTenant, ["notifications.read"]);
  noGrant = await fixture("no grant operator", operatorTenant, []);
  const consent = randomUUID();
  await pool.query(
    "INSERT INTO nelyo_consent.consent_record (consent_id,patient_ref,organization_ref,current_version) VALUES($1,$2,$3,1)",
    [consent, patient.person.id, tenant.id]
  );
  await pool.query(
    "INSERT INTO nelyo_consent.consent_version (consent_id,version,status,effective_date,created_at,created_by_actor_ref) VALUES($1,1,'granted',NOW(),NOW(),$2)",
    [consent, patient.account.id]
  );
  appointment = randomUUID();
  await pool.query(
    `INSERT INTO nelyo_appointment.appointment
    (appointment_id,patient_ref,clinician_ref,organization_ref,scheduled_start,scheduled_end,appointment_type,reason_for_visit,status)
    VALUES($1,$2,$3,$4,NOW()+INTERVAL '2 hours',NOW()+INTERVAL '3 hours','general','FICTIONAL-PRIVATE-DETAIL','confirmed')`,
    [appointment, patient.person.id, randomUUID(), tenant.id]
  );
  const env = {
    ...process.env,
    NELYO_DEPLOYMENT_ENV: "local",
    NELYO_LOCAL_NOTIFICATIONS_ENABLED: "1",
    NELYO_LOCAL_NOTIFICATION_SIMULATION: "accept",
    NELYO_LOCAL_CARE_JOURNEY_TENANT: tenant.id,
    NELYO_LOCAL_OPERATOR_MFA: "1",
    NELYO_LOCAL_OPERATOR_TENANT: operatorTenant.id,
    NELYO_LOCAL_OPERATOR_MFA_KEY: key.toString("hex"),
    NELYO_API_BASE_URL: origin("api"),
    HOST: "127.0.0.1"
  };
  for (const name of [
    "RENDER",
    "NELYO_AUTH_MAIL_ENDPOINT",
    "NELYO_AUTH_MAIL_BEARER",
    "NELYO_PATIENT_EMAIL_ORIGIN",
    "NELYO_LOCAL_PATIENT_MFA",
    "NELYO_PATIENT_MFA_KEY",
    "NELYO_CLINICIAN_MFA_ENABLED",
    "NELYO_CLINICIAN_MFA_TENANT_ID",
    "NELYO_CLINICIAN_MFA_KEY",
    "NELYO_LOCAL_SYNTHETIC_VIDEO"
  ])
    delete env[name];
  const root = process.cwd();
  launch("API", ["apps/api/lib/nest/main.js"], root, { ...env, PORT: String(ports.api) });
  launch(
    "patient web",
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(ports.patient)],
    root + "/apps/patient-web",
    env
  );
  launch(
    "admin web",
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(ports.admin)],
    root + "/apps/admin-web",
    env
  );
  await Promise.all([
    available(origin("api") + "/api/health"),
    available(origin("patient") + "/sign-in"),
    available(origin("admin") + "/operations")
  ]);

  const preference = "/api/local-notifications/preferences",
    monitor = "/api/local-notifications/monitor",
    sweep = "/api/local-notifications/sweep";
  assert.equal((await request(preference)).status, 401);
  assert.deepEqual((await (await request(preference, patient)).json()).data, { enabled: false });
  assert.deepEqual((await (await request(preference, unrelated)).json()).data, { enabled: false });
  assert.equal((await request(preference, operator)).ok, false);
  assert.equal(
    (await request(preference, patient, "POST", { enabled: true, accountId: unrelated.account.id }))
      .ok,
    false
  );
  assert.equal((await request(monitor, patient)).ok, false);
  assert.equal((await request(monitor, noGrant)).ok, false);
  assert.equal((await request(monitor, readOnly)).status, 200);
  assert.equal((await request(sweep, readOnly, "POST", {})).ok, false);
  assert.equal((await request(sweep, operator, "POST", { tenantId: randomUUID() })).ok, false);
  assert.equal((await request(monitor, operator)).status, 200);
  assert.equal((await (await request(monitor, operator)).json()).data.retainedOccurrences, 0);
  console.log(
    "Registered notification endpoints: auth, patient scoping, malformed body, read/manage capabilities passed."
  );

  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  const patientContext = await browser.newContext();
  const patientPage = await patientContext.newPage();
  await patientPage.goto(origin("patient") + "/sign-in");
  await patientPage.getByLabel(/email address/i).fill(patient.account.loginEmail);
  await patientPage.locator('input[autocomplete="current-password"]').fill(password);
  await patientPage.getByRole("button", { name: "Sign in", exact: true }).click();
  await patientPage.getByRole("heading", { name: "Your health dashboard" }).waitFor();
  await patientPage.goto(origin("patient") + "/notification-preferences");
  const prefs = patientPage.getByRole("region", {
    name: "Appointment and follow-up notifications"
  });
  await prefs.getByText("Synthetic notifications disabled.", { exact: true }).waitFor();
  await patientPage.route("**/api/local-notification-preferences", async (route) => {
    if (route.request().method() === "POST") await route.abort("failed");
    else await route.continue();
  });
  await prefs.getByRole("button", { name: "Enable synthetic notifications" }).focus();
  await prefs.getByRole("button", { name: "Enable synthetic notifications" }).press("Space");
  await prefs
    .getByText("Change not confirmed. Refresh your preference before trying again.", {
      exact: true
    })
    .waitFor();
  assert.equal(
    await prefs.getByRole("button", { name: "Enable synthetic notifications" }).count(),
    0
  );
  await patientPage.unroute("**/api/local-notification-preferences");
  await prefs.getByRole("button", { name: "Refresh preference" }).click();
  await prefs.getByText("Synthetic notifications disabled.", { exact: true }).waitFor();
  await prefs.getByRole("button", { name: "Enable synthetic notifications" }).click();
  await patientPage.getByText("Preference saved.", { exact: true }).waitFor();
  await patientPage.reload();
  await prefs.getByText("Synthetic notifications enabled.", { exact: true }).waitFor();
  for (const width of [390, 768, 1440]) {
    await patientPage.setViewportSize({ width, height: 900 });
    assert.ok(
      await patientPage.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth + 1
      )
    );
    const audit = await new AxeBuilder({ page: patientPage })
      .include("#notification-preferences")
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      []
    );
  }
  // Real worker loop, not a direct scheduler invocation or fake API response.
  launch("worker", ["apps/worker/lib/main.js"], root, {
    ...env,
    WORKER_HEALTH_HOST: "127.0.0.1",
    WORKER_HEALTH_PORT: String(ports.worker),
    WORKER_NOTIFICATION_RETRY_MS: "400"
  });
  await available(origin("worker") + "/health");
  let sent = false;
  for (let i = 0; i < 40; i++) {
    const result = (await (await request(monitor, operator)).json()).data;
    if (result?.sent === 1) {
      sent = true;
      break;
    }
    await wait(250);
  }
  assert.equal(sent, true, "Running worker accepted one synthetic pending reminder.");
  const rows = await pool.query(
    "SELECT n.recipient_actor_ref,n.target_ref,n.status,n.provider_message_ref FROM nelyo_notification.notification n JOIN nelyo_notification.synthetic_occurrence e ON e.notification_id=n.notification_id WHERE e.organization_ref=$1",
    [tenant.id]
  );
  assert.equal(rows.rows.length, 1);
  assert.equal(rows.rows[0].recipient_actor_ref, patient.account.id);
  assert.equal(rows.rows[0].target_ref, appointment);
  assert.equal(rows.rows[0].status, "sent");
  assert.match(rows.rows[0].provider_message_ref, /^local-synthetic-/);
  await patientPage.goto(origin("patient") + "/dashboard");
  await patientPage.getByText("synthetic appointment reminder", { exact: true }).waitFor();
  const inbox = await request("/api/notifications", unrelated);
  assert.equal(
    (await inbox.json()).data.notifications.some(
      (n) => n.notificationType === "synthetic-appointment-reminder"
    ),
    false
  );
  await patientPage.goto(origin("patient") + "/notification-preferences");
  await patientPage.getByRole("button", { name: "Disable synthetic notifications" }).click();
  await patientPage.getByText("Preference saved.", { exact: true }).waitFor();
  await patientPage.reload();
  await prefs.getByText("Synthetic notifications disabled.", { exact: true }).waitFor();
  console.log(
    "Preference UI: keyboard opt-in, interrupted write, refresh, persisted opt-in/out and three responsive accessibility checks passed."
  );

  const adminPage = await browser.newPage();
  await adminPage.goto(origin("admin") + "/operations");
  await adminPage.getByLabel("Email address").fill(operator.account.loginEmail);
  await adminPage.getByLabel("Password").fill(password);
  await adminPage.getByRole("button", { name: "Continue", exact: true }).click();
  await adminPage
    .getByLabel("Authenticator code")
    .fill(totpAtStep(operator.seed, Math.floor(Date.now() / 30000)));
  await adminPage.getByRole("button", { name: "Verify and sign in" }).click();
  const section = adminPage.getByRole("region", { name: "Notification monitoring" });
  await section.getByRole("heading", { name: "Notification monitoring" }).waitFor();
  await section.getByText("Simulated accepted", { exact: true }).waitFor();
  await section.getByRole("button", { name: "Run local notification check" }).click();
  await section.getByText(/Rehearsal completed|worker is already checking/).waitFor();
  assert.equal(
    (
      await pool.query(
        "SELECT COUNT(*)::int n FROM nelyo_notification.synthetic_occurrence WHERE organization_ref=$1",
        [tenant.id]
      )
    ).rows[0].n,
    1
  );
  console.log(
    "Browser: patient opt-in/out, running worker, account-scoped inbox and operator authenticated monitor/sweep passed. No external delivery."
  );
} finally {
  await browser?.close();
  for (const child of processes) if (child.exitCode === null) child.kill("SIGTERM");
  await pool.end();
}
