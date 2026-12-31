import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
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

// Requires compiled combined API/admin and a disposable, migrated local DB.
// The outer runner destroys the temporary database; no live credentials/network.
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
const apiOrigin = "http://127.0.0.1:4456",
  adminOrigin = "http://127.0.0.1:4296";
const key = randomBytes(32),
  password = "Synthetic-only-" + randomUUID() + "!";
const credential = await hashPassword(password);
const fixtureCode =
  "SYN-CLINIC-BROWSER" + randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase();
const processes = [];
let browser;
try {
  const client = await pool.connect();
  let tenant, manager, reviewer, viewer, staff, clinician;
  try {
    await client.query("BEGIN");
    tenant = await createOrganization(client, {
      legalName: "Synthetic Clinic Operator",
      displayName: "Synthetic Clinic Operator",
      organizationType: "hospital",
      status: "active"
    });
    async function account(label, capabilities) {
      const person = await createPerson(client, { displayName: "Synthetic " + label });
      const account = await createUserAccount(client, {
        personId: person.id,
        loginEmail: label + "-" + randomUUID() + "@example.invalid",
        status: "active"
      });
      if (!capabilities) return account;
      await createPasswordCredential(client, {
        userAccountId: account.id,
        passwordHash: credential.hash,
        algorithm: credential.algorithm
      });
      const membership = await createMembership(client, {
        organizationId: tenant.id,
        personId: person.id,
        status: "active"
      });
      await assignRole(client, {
        organizationId: tenant.id,
        membershipId: membership.id,
        roleCode: "platform-admin"
      });
      const seed = randomBytes(20);
      await client.query(
        "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
        [account.id, tenant.id, sealClinicianTotp(seed, key, account.id, tenant.id)]
      );
      for (const capability of capabilities)
        await client.query(
          "INSERT INTO nelyo_foundation.synthetic_operator_capability(tenant_id,account_id,capability) VALUES($1,$2,$3)",
          [tenant.id, account.id, capability]
        );
      return { ...account, seed };
    }
    manager = await account("clinic-manager", ["clinics.read", "clinics.manage"]);
    reviewer = await account("clinic-reviewer", ["clinics.read", "clinics.manage"]);
    viewer = await account("clinic-viewer", ["clinics.read"]);
    staff = await account("clinic-staff");
    clinician = await account("clinic-clinician");
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  const env = {
    ...process.env,
    NELYO_LOCAL_OPERATOR_MFA: "1",
    NELYO_LOCAL_OPERATOR_MFA_KEY: key.toString("hex"),
    NELYO_LOCAL_OPERATOR_TENANT: tenant.id,
    NELYO_LOCAL_CLINIC_MANAGEMENT: "1",
    NELYO_API_BASE_URL: apiOrigin,
    HOST: "127.0.0.1"
  };
  delete env.NELYO_AUTH_MAIL_ENDPOINT;
  delete env.NELYO_AUTH_MAIL_BEARER;
  const root = process.cwd();
  function start(args, cwd, extra) {
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...env, ...extra },
      stdio: ["ignore", "ignore", "ignore"]
    });
    processes.push(child);
  }
  start(["apps/api/lib/nest/main.js"], root, { PORT: "4456" });
  start(
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4296"],
    join(root, "apps/admin-web"),
    {}
  );
  async function wait(url) {
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(url)).ok) return;
      } catch {
        /* Bounded startup retry. */
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("Local service unavailable: " + url);
  }
  await Promise.all([wait(apiOrigin + "/api/health"), wait(adminOrigin + "/operations")]);
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  async function login(actor) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      timezoneId: "Asia/Tokyo"
    });
    await context.route("**/*", (r) =>
      new URL(r.request().url()).origin === adminOrigin ? r.continue() : r.abort()
    );
    const page = await context.newPage();
    await page.goto(adminOrigin + "/operations");
    await page.getByLabel("Email address").fill(actor.loginEmail);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page
      .getByLabel("Authenticator code")
      .fill(totpAtStep(actor.seed, Math.floor(Date.now() / 30000)));
    await page.getByRole("button", { name: "Verify and sign in" }).click();
    await page.getByRole("heading", { name: "Partner clinics", exact: true }).waitFor();
    return {
      context,
      page,
      panel: page.getByRole("region", { name: "Partner clinics", exact: true })
    };
  }
  const { context, page, panel } = await login(manager);
  await panel.getByLabel("Clinic fixture code").fill(fixtureCode);
  await panel.getByLabel("First facility code").fill("FAC-MAIN");
  await panel.getByRole("button", { name: "Register pending clinic" }).click();
  const card = panel.getByRole("article", { name: "Clinic " + fixtureCode });
  await card.getByText("pending", { exact: true }).waitFor();
  const clinic = (
    await pool.query(
      "SELECT organization_id FROM nelyo_tenancy.synthetic_clinic_partner WHERE operator_tenant_id=$1 AND fixture_code=$2",
      [tenant.id, fixtureCode]
    )
  ).rows[0].organization_id;
  await card.getByRole("button", { name: "Review and activate clinic", exact: true }).click();
  await panel.getByRole("alert").filter({ hasText: "independent reviewer" }).waitFor();
  await card.getByText("pending", { exact: true }).waitFor();
  const independent = await login(reviewer);
  await independent.panel.getByLabel("Select partner clinic").selectOption(clinic);
  const reviewCard = independent.panel.getByRole("article", { name: "Clinic " + fixtureCode });
  await reviewCard.getByRole("button", { name: "Review and activate clinic", exact: true }).click();
  await reviewCard.getByText("active", { exact: true }).waitFor();
  await panel.getByRole("button", { name: "Refresh clinics" }).click();
  await card.getByText("active", { exact: true }).waitFor();
  await card.getByLabel("Additional facility code").fill("FAC-SECOND");
  await card.getByRole("button", { name: "Submit facility for independent review" }).click();
  const site = card.getByRole("listitem").filter({ hasText: "Synthetic FAC-SECOND" });
  await site.getByText(/Review: pending/).waitFor();
  await site.getByRole("button", { name: "Independently approve site" }).click();
  await panel.getByRole("alert").filter({ hasText: "independent reviewer" }).waitFor();
  await independent.panel.getByRole("button", { name: "Refresh clinics" }).click();
  const reviewSite = reviewCard.getByRole("listitem").filter({ hasText: "Synthetic FAC-SECOND" });
  await reviewSite.getByRole("button", { name: "Independently approve site" }).click();
  await reviewSite.getByText(/Review: active/).waitFor();
  await panel.getByRole("button", { name: "Refresh clinics" }).click();
  await card.getByText(/Synthetic FAC-SECOND — active/).waitFor();
  await independent.page.getByRole("button", { name: "Sign out", exact: true }).click();
  await independent.context.close();
  await card.getByLabel("Preseeded synthetic staff account reference").fill(staff.id);
  await card.getByRole("button", { name: "Assign organization admin" }).click();
  await card.getByRole("button", { name: "Suspend admin" }).waitFor();
  await card.getByRole("button", { name: "Suspend admin" }).click();
  await card.getByRole("button", { name: "Reactivate admin" }).waitFor();
  await card.getByRole("button", { name: "Reactivate admin" }).click();
  await card.getByRole("button", { name: "Suspend admin" }).waitFor();
  const member = (
    await pool.query(
      "SELECT status FROM nelyo_tenancy.organization_membership WHERE organization_id=$1 AND person_id=$2",
      [clinic, staff.personId]
    )
  ).rows[0];
  assert.equal(member.status, "active");

  // The clinic only schedules already-approved clinician roles. Seed that
  // approved role through canonical tenancy fixtures, not the clinic mutation.
  const clinicClient = await pool.connect();
  try {
    const member = await createMembership(clinicClient, {
      organizationId: clinic,
      personId: clinician.personId,
      status: "active"
    });
    await assignRole(clinicClient, {
      organizationId: clinic,
      membershipId: member.id,
      roleCode: "clinician"
    });
  } finally {
    clinicClient.release();
  }
  await panel.getByRole("button", { name: "Refresh clinics" }).click();
  await card.getByRole("heading", { name: "Availability schedule" }).waitFor();
  const board = card.getByRole("region", { name: "Clinic appointment availability" });
  const starts = new Date(Math.ceil((Date.now() + 86400000) / 60000) * 60000);
  const ends = new Date(starts.getTime() + 1800000);
  const wat = (value) => new Date(value.getTime() + 3600000).toISOString().slice(0, 16);
  async function openSlot(s, e) {
    await card.getByLabel("Active clinician").selectOption(clinician.personId);
    await card.getByLabel("Slot starts (WAT)").fill(wat(s));
    await card.getByLabel("Slot ends (WAT)").fill(wat(e));
    await board.getByText("Selected availability", { exact: true }).waitFor();
    await board.getByText("30 minutes", { exact: true }).waitFor();
    await card.getByRole("button", { name: "Open appointment slot" }).click();
    await card.getByRole("button", { name: "Close open slot", exact: true }).waitFor();
  }
  await card.getByLabel("Active clinician").selectOption(clinician.personId);
  await card.getByLabel("Slot starts (WAT)").fill(wat(starts));
  await card.getByLabel("Slot ends (WAT)").fill(wat(new Date(starts.getTime() + 600000)));
  assert.ok(await card.getByRole("button", { name: "Open appointment slot" }).isDisabled());
  await openSlot(starts, ends);
  await card.getByLabel("Slot starts (WAT)").fill(wat(starts));
  await card.getByLabel("Slot ends (WAT)").fill(wat(ends));
  await card.getByRole("button", { name: "Open appointment slot" }).click();
  await panel.getByRole("alert").filter({ hasText: "conflicts with its current state" }).waitFor();
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM nelyo_appointment.availability_slot WHERE organization_ref=$1",
        [clinic]
      )
    ).rows[0].count,
    1
  );
  const slot = (
    await pool.query(
      "SELECT slot_id,start_at,end_at,status FROM nelyo_appointment.availability_slot WHERE organization_ref=$1",
      [clinic]
    )
  ).rows[0];
  assert.equal(slot.start_at.toISOString(), starts.toISOString());
  assert.equal(slot.end_at.toISOString(), ends.toISOString());
  assert.equal(slot.status, "open");
  await board.getByLabel("Filter availability").selectOption("booked");
  await board.getByText("No slots match this filter.").waitFor();
  await board.getByLabel("Filter availability").selectOption("open");
  const actualSlot = board.getByRole("article").filter({ hasText: slot.slot_id });
  await actualSlot.getByRole("button", { name: "Close open slot" }).waitFor();
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const bounds = await board.evaluate((e) => ({
      scroll: e.scrollWidth,
      client: e.clientWidth,
      right: e.getBoundingClientRect().right,
      viewport: innerWidth
    }));
    assert.ok(
      bounds.scroll <= bounds.client + 1 && bounds.right <= bounds.viewport + 1,
      JSON.stringify(bounds)
    );
    const audit = await new AxeBuilder({ page })
      .include('[aria-label="Clinic appointment availability"]')
      .analyze();
    assert.deepEqual(
      audit.violations.map((v) => v.id),
      []
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await actualSlot.getByRole("button", { name: "Close open slot" }).click();
  const closeDialog = page.getByRole("dialog", { name: "Confirm slot closure" });
  await closeDialog.getByRole("button", { name: "Keep slot open" }).click();
  await actualSlot.getByText("open", { exact: true }).waitFor();
  await actualSlot.getByRole("button", { name: "Close open slot" }).click();
  await closeDialog.getByRole("button", { name: "Confirm closure" }).click();
  await board.getByLabel("Filter availability").selectOption("closed");
  await actualSlot.getByText("closed", { exact: true }).waitFor();
  assert.equal(await actualSlot.getByRole("button", { name: "Close open slot" }).count(), 0);
  await board.getByLabel("Filter availability").selectOption("all");
  await openSlot(new Date(starts.getTime() + 3600000), new Date(ends.getTime() + 3600000));
  await card.getByRole("button", { name: "Suspend clinic (close open slots)" }).click();
  await card.getByText("suspended", { exact: true }).waitFor();
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS count FROM nelyo_appointment.availability_slot WHERE organization_ref=$1 AND status='open'",
        [clinic]
      )
    ).rows[0].count,
    0
  );
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("heading", { name: "Operator sign-in" }).waitFor();
  await context.close();

  const readonly = await login(viewer);
  await readonly.panel.getByLabel("Select partner clinic").selectOption(clinic);
  const readCard = readonly.panel.getByRole("article", { name: "Clinic " + fixtureCode });
  await readCard.getByText("suspended", { exact: true }).waitFor();
  assert.equal(
    await readonly.panel.getByRole("button", { name: "Register pending clinic" }).count(),
    0
  );
  assert.equal(
    await readCard.getByRole("button", { name: "Review and activate clinic", exact: true }).count(),
    0
  );
  // UI hiding is not authorization; demonstrate backend denial independently.
  const denied = await readonly.page.evaluate(
    async (body) => {
      return (
        await fetch("/api/operator", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body)
        })
      ).status;
    },
    {
      action: "module-action",
      module: "clinics",
      id: clinic,
      command: { action: "activate", version: 10 }
    }
  );
  assert.ok(denied === 401 || denied === 403 || denied === 404);
  const operatorCookie = (await readonly.context.cookies()).find(
    (c) => c.name === "nelyo_operator_session_id" || c.name.includes("operator_session")
  );
  assert.ok(operatorCookie);
  assert.equal(
    (
      await pool.query(
        "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
        [operatorCookie.value]
      )
    ).rowCount,
    1
  );
  await readonly.page.getByRole("button", { name: "Refresh workspace" }).click();
  await readonly.page
    .getByRole("status")
    .filter({ hasText: "Your session ended or your access changed." })
    .waitFor();
  await readonly.page.getByRole("heading", { name: "Operator sign-in" }).waitFor();
  assert.equal(await readonly.page.getByRole("heading", { name: "Partner clinics" }).count(), 0);
  await readonly.context.close();
  console.log(
    "Clinic admin browser: MFA, registration, activation, facilities, admin status, WAT times under Tokyo browser zone, close and suspend slots, read-only BFF denial, sign-out passed."
  );
} finally {
  await browser?.close();
  for (const process of processes) process.kill();
  await Promise.all(
    processes.map((child) =>
      child.exitCode !== null
        ? Promise.resolve()
        : new Promise((resolve) => child.once("exit", resolve))
    )
  );
  await pool.end();
}
