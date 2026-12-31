import { randomBytes, randomUUID, createHmac } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import {
  createDatabasePool,
  localDatabaseConfigFromEnv,
  createPerson,
  createUserAccount,
  createPasswordCredential,
  createMembership,
  assignRole,
  insertAvailabilitySlot,
  insertAppointment,
  transitionSlotStatusIf,
  loadAppointment
} from "../../packages/database/src/index.js";
import { hashPassword } from "../../apps/api/src/password-hashing.js";
import { sealClinicianTotp } from "../../apps/api/src/clinician-totp.js";
import { createPgConsentServiceDeps, grantConsent } from "../../apps/api/src/consent-service.js";

const enable = process.env.NELYO_TEST_APPOINTMENT_OPERATIONS === "1";
test("patient reschedules and cancels, assigned clinician records an elapsed no-show through real portals", async ({
  browser
}, info) => {
  test.skip(
    !enable || info.project.name !== "desktop",
    "Opt-in separate local synthetic appointment rehearsal."
  );
  const config = localDatabaseConfigFromEnv();
  const tenant = process.env.NELYO_LOCAL_CARE_JOURNEY_TENANT;
  const rawKey = process.env.NELYO_CLINICIAN_MFA_KEY ?? "";
  if (
    process.env.NELYO_DEPLOYMENT_ENV !== "local" ||
    process.env.RENDER ||
    config.host !== "127.0.0.1" ||
    config.ssl ||
    !/^nelyohealth_synthetic_[a-z0-9_]+$/.test(config.database) ||
    !tenant ||
    process.env.NELYO_CLINICIAN_MFA_ENABLED !== "1" ||
    !/^[0-9a-f]{64}$/i.test(rawKey)
  )
    throw new Error("Local MFA synthetic pilot required");
  const origin = (key: string) => {
    const value = new URL(process.env[key] ?? "");
    if (
      value.protocol !== "http:" ||
      value.hostname !== "127.0.0.1" ||
      !value.port ||
      value.username ||
      value.password ||
      value.pathname !== "/" ||
      value.search ||
      value.hash
    )
      throw new Error("Loopback origin required");
    return value.origin;
  };
  const po = origin("NELYO_TEST_PATIENT_ORIGIN"),
    co = origin("NELYO_TEST_PROVIDER_ORIGIN");
  const pool = createDatabasePool(config);
  const password = "Synthetic-" + randomUUID() + "!";
  const credential = await hashPassword(password);
  const seed = randomBytes(20);
  const actorIds: Record<string, { accountId: string; personId: string; email: string }> = {};
  const appointmentId = randomUUID(),
    missedId = randomUUID(),
    replacementId = randomUUID();
  const now = Date.now();
  const hour = 3600000;
  const start = new Date(now + hour * 90).toISOString(),
    replacement = new Date(now + hour * 94).toISOString(),
    past = new Date(now - hour * 4).toISOString();
  const end = (iso: string) => new Date(Date.parse(iso) + 30 * 60000).toISOString();
  const tag = () => ({
    requestId: randomUUID(),
    correlationId: randomUUID(),
    idempotencyKey: randomUUID(),
    operationTag: "synthetic-appointment-browser"
  });
  const contexts: Awaited<ReturnType<typeof browser.newContext>>[] = [];
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const role of ["patient", "clinician"]) {
        const email = `synthetic-operations-${role}-${randomUUID()}@example.invalid`;
        const person = await createPerson(client, { displayName: "Synthetic Appointment Browser" });
        const account = await createUserAccount(client, {
          personId: person.id,
          loginEmail: email,
          status: "active"
        });
        await createPasswordCredential(client, {
          userAccountId: account.id,
          passwordHash: credential.hash,
          algorithm: credential.algorithm
        });
        if (role === "patient") {
          await client.query(
            "UPDATE nelyo_identity.user_account SET patient_self_service=TRUE,email_activated_at=NOW(),identity_verified_at=NOW() WHERE id=$1",
            [account.id]
          );
        } else {
          const membership = await createMembership(client, {
            organizationId: tenant,
            personId: person.id,
            status: "active"
          });
          await assignRole(client, {
            organizationId: tenant,
            membershipId: membership.id,
            roleCode: "clinician"
          });
          await client.query(
            "INSERT INTO nelyo_identity.clinician_totp(user_account_id,tenant_id,secret_box) VALUES($1,$2,$3)",
            [
              account.id,
              tenant,
              sealClinicianTotp(seed, Buffer.from(rawKey, "hex"), account.id, tenant)
            ]
          );
        }
        actorIds[role] = { accountId: account.id, personId: person.id, email };
      }
      for (const [id, date, appt] of [
        [randomUUID(), start, appointmentId],
        [replacementId, replacement, null],
        [randomUUID(), past, missedId]
      ] as const) {
        await insertAvailabilitySlot(client, {
          slotId: id,
          organizationRef: tenant,
          clinicianRef: actorIds.clinician!.personId,
          startAt: date,
          endAt: end(date),
          createdAt: new Date(now).toISOString(),
          updatedAt: new Date(now).toISOString()
        });
        if (appt) {
          await transitionSlotStatusIf(client, {
            slotId: id,
            organizationRef: tenant,
            expected: "open",
            next: "booked",
            updatedAt: new Date(now).toISOString()
          });
          await insertAppointment(client, {
            appointmentId: appt,
            slotRef: id,
            patientRef: actorIds.patient!.personId,
            clinicianRef: actorIds.clinician!.personId,
            organizationRef: tenant,
            scheduledStart: date,
            scheduledEnd: end(date),
            appointmentType: "general",
            status: "confirmed",
            createdAt: new Date(now).toISOString(),
            updatedAt: new Date(now).toISOString()
          });
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await grantConsent(createPgConsentServiceDeps(pool), {
      patientRef: actorIds.patient!.personId,
      organizationRef: tenant,
      grantedDomains: [],
      effectiveDate: new Date(now - hour).toISOString(),
      actor: {
        accountRef: actorIds.patient!.accountId,
        actorRole: "patient",
        personaKind: "personal",
        tenantRef: null
      },
      safeContext: tag()
    });
    async function page(): Promise<Page> {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      contexts.push(ctx);
      await ctx.route("**/*", (r) =>
        [po, co].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort()
      );
      return ctx.newPage();
    }
    const patientPage = await page();
    await patientPage.goto(po + "/sign-in");
    await patientPage.getByLabel(/email address/i).fill(actorIds.patient!.email);
    await patientPage.locator("input[autocomplete=current-password]").fill(password);
    await patientPage.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(patientPage).toHaveURL(po + "/dashboard");
    await patientPage.goto(po + "/appointments");
    const patientBooking = patientPage.locator("li").filter({ hasText: appointmentId });
    await expect(
      patientBooking.getByRole("heading", { name: "Manage this appointment" })
    ).toBeVisible();
    await patientBooking.getByRole("button", { name: "Choose another time", exact: true }).click();
    await patientBooking.getByLabel("Replacement time (WAT)").selectOption(replacementId);
    await expect(patientBooking.getByText(/Your current time stays reserved/)).toBeVisible();
    for (const width of [1440, 768, 390]) {
      await patientPage.setViewportSize({ width, height: 900 });
      expect(
        await patientPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      ).toBe(true);
      const audit = await new AxeBuilder({ page: patientPage }).include("main").analyze();
      expect(audit.violations.map((v) => v.id)).toEqual([]);
    }
    await patientBooking.getByRole("button", { name: "Keep current time" }).click();
    await expect(patientBooking.locator(`time[datetime="${start}"]`)).toBeVisible();
    await patientBooking.getByRole("button", { name: "Choose another time" }).click();
    await patientBooking.getByLabel("Replacement time (WAT)").selectOption(replacementId);
    await patientPage.route("**/api/appointment-operations/*/reschedule", (r) => r.abort(), {
      times: 1
    });
    await patientBooking.getByRole("button", { name: "Confirm new time" }).click();
    await expect(
      patientBooking.getByRole("link", { name: "Refresh and check appointments" })
    ).toBeVisible();
    await expect(
      patientBooking.getByRole("button", { name: "Choose another time" })
    ).toBeDisabled();
    await patientBooking.getByRole("link", { name: "Refresh and check appointments" }).click();
    await expect(patientBooking.locator(`time[datetime="${start}"]`)).toBeVisible();
    await patientBooking.getByRole("button", { name: "Choose another time" }).click();
    await patientBooking.getByLabel("Replacement time (WAT)").selectOption(replacementId);
    await patientBooking.getByRole("button", { name: "Confirm new time", exact: true }).click();
    await expect(patientBooking.locator(`time[datetime="${replacement}"]`)).toBeVisible();
    await patientBooking.getByRole("button", { name: "Cancel booking", exact: true }).click();
    const dialog = patientPage.getByRole("dialog", { name: "Confirm appointment cancellation" });
    await dialog.getByRole("button", { name: "Keep appointment" }).click();
    await expect(patientBooking.locator(`time[datetime="${replacement}"]`)).toBeVisible();
    await patientBooking.getByRole("button", { name: "Cancel booking", exact: true }).click();
    await dialog.getByRole("button", { name: "Confirm cancellation", exact: true }).click();
    await expect(patientBooking.getByText("Cancelled", { exact: true })).toBeVisible();
    await expect(
      patientBooking.getByRole("button", { name: "Choose another time", exact: true })
    ).toHaveCount(0);
    const providerPage = await page();
    await providerPage.goto(co + "/sign-in");
    await providerPage.getByLabel(/email address/i).fill(actorIds.clinician!.email);
    await providerPage.locator("input[autocomplete=current-password]").fill(password);
    await providerPage.getByRole("button", { name: "Sign in", exact: true }).click();
    const codeInput = providerPage.getByRole("textbox", { name: /authenticator code/i });
    await expect(codeInput).toBeVisible();
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const digest = createHmac("sha1", seed).update(counter).digest();
    const code = String(
      (digest.readUInt32BE(digest[digest.length - 1]! & 15) & 0x7fffffff) % 1000000
    ).padStart(6, "0");
    await codeInput.fill(code);
    await providerPage.getByRole("button", { name: "Verify and sign in", exact: true }).click();
    await expect(providerPage).toHaveURL(co + "/schedule");
    await expect(
      providerPage.getByRole("heading", { name: "Current assigned appointments" })
    ).toBeVisible();
    await expect(providerPage.getByRole("heading", { name: "Visit history" })).toBeVisible();
    for (const width of [1440, 768, 390]) {
      await providerPage.setViewportSize({ width, height: 900 });
      const layout = await providerPage.evaluate(() => ({
        viewport: innerWidth,
        scroll: document.documentElement.scrollWidth,
        overflow: [...document.querySelectorAll("main,main *")]
          .filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
          .slice(0, 6)
          .map((e) => ({ tag: e.tagName, className: e.className }))
      }));
      expect(layout.scroll, JSON.stringify(layout)).toBeLessThanOrEqual(layout.viewport + 1);
      const audit = await new AxeBuilder({ page: providerPage }).include("main").analyze();
      expect(audit.violations.map((v) => v.id)).toEqual([]);
    }
    const noJs = await browser.newContext({
      javaScriptEnabled: false,
      viewport: { width: 390, height: 844 }
    });
    try {
      await noJs.route("**/*", (r) =>
        new URL(r.request().url()).origin === co ? r.continue() : r.abort()
      );
      await noJs.addCookies(await providerPage.context().cookies());
      const inert = await noJs.newPage();
      await inert.goto(co + "/schedule");
      await expect(inert.getByRole("button", { name: "Start visit" })).toBeDisabled();
    } finally {
      await noJs.close();
    }
    await providerPage.setViewportSize({ width: 1440, height: 900 });
    const missed = providerPage.locator("li").filter({ hasText: missedId });
    await missed.getByRole("button", { name: "Mark no-show", exact: true }).click();
    await missed.getByRole("button", { name: "Confirm no-show", exact: true }).click();
    await expect(missed.getByText("No show", { exact: true })).toBeVisible();
    await expect(missed.getByRole("button", { name: "Mark no-show", exact: true })).toHaveCount(0);
    await patientPage.reload();
    await expect(
      patientPage
        .locator("li")
        .filter({ hasText: missedId })
        .getByText("Not attended", { exact: true })
    ).toBeVisible();
    const providerCookie = (await providerPage.context().cookies()).find(
      (c) => c.name === "nelyo_provider_session_id"
    );
    expect(providerCookie).toBeTruthy();
    const expiry = await pool.query(
      "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
      [providerCookie!.value]
    );
    expect(expiry.rowCount).toBe(1);
    await providerPage.goto(co + "/schedule");
    await expect(
      providerPage
        .getByRole("status")
        .filter({ hasText: "Your session ended or your access changed." })
    ).toBeVisible();
    await expect(providerPage.getByRole("heading", { name: "Clinician schedule" })).toHaveCount(0);
    const verify = await pool.connect();
    try {
      expect((await loadAppointment(verify, appointmentId))?.status).toBe("cancelled");
      expect((await loadAppointment(verify, appointmentId))?.slotRef).toBe(replacementId);
      expect((await loadAppointment(verify, missedId))?.status).toBe("no-show");
    } finally {
      verify.release();
    }
  } finally {
    seed.fill(0);
    for (const ctx of contexts) await ctx.close();
    await pool.end();
  }
});
