import { AxeBuilder } from "@axe-core/playwright";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  createDatabasePool,
  createSession,
  registerDevice,
  getSessionById,
  getDeviceById
} from "../../packages/database/src/index.js";
test("patient pharmacy search and reservation through actual portal, pharmacist inventory through authenticated API", async ({
  page
}, { project }) => {
  const fixture = JSON.parse(await readFile(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE!, "utf8"));
  const patientOrigin = process.env.NELYO_TEST_PATIENT_ORIGIN!,
    apiOrigin = process.env.NELYO_API_BASE_URL!;
  const pool = createDatabasePool();
  const sku = "SYN-MED-" + project.name.toUpperCase();
  const method = project.name === "mobile" ? "pickup" : "delivery";

  const p = (
    await pool.query("SELECT person_id,id FROM nelyo_identity.user_account WHERE login_email=$1", [
      fixture.emails[project.name]
    ])
  ).rows[0];
  const providerOrigin = process.env.NELYO_TEST_PROVIDER_ORIGIN!;
  const login = fixture.pharmacyFixture.lanes[project.name];
  const branch = login.branch;
  const staff = await page
    .context()
    .browser()!
    .newContext({ viewport: page.viewportSize() ?? undefined });
  const opsContext = await page
    .context()
    .browser()!
    .newContext({ viewport: page.viewportSize() ?? undefined });
  try {
    const pharmacist = await staff.newPage();
    pharmacist.on("response", (response) => {
      const u = new URL(response.url());
      if (u.pathname === "/api/pharmacist")
        console.log(
          "Pharmacist portal request:",
          response.request().method(),
          u.searchParams.get("view") ?? "action",
          response.status()
        );
    });
    await pharmacist.goto(providerOrigin + "/pharmacy-workspace");
    await expect(pharmacist.getByLabel("Email address")).toBeVisible();
    for (const width of [390, 768, 1440]) {
      await pharmacist.setViewportSize({ width, height: 900 });
      expect(
        await pharmacist.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      ).toBe(true);
      const audit = await new AxeBuilder({ page: pharmacist }).include("form").analyze();
      expect(audit.violations.map((v) => v.id)).toEqual([]);
    }

    await pharmacist.getByLabel("Email address").fill(login.email);
    await pharmacist.getByLabel("Password", { exact: true }).fill(fixture.password);
    await pharmacist.getByRole("button", { name: "Sign in", exact: true }).click();
    const code = pharmacist.getByLabel("Authenticator code");
    await expect(code).toBeVisible();
    const previousChallenge = (await staff.cookies()).find(
      (c) => c.name === "__Host-nelyo_pharmacist_challenge"
    );
    expect(previousChallenge).toBeTruthy();
    await pharmacist.getByRole("button", { name: "Start sign-in again" }).click();
    await expect(pharmacist.getByLabel("Email address")).toBeVisible();
    const oldCounter = Buffer.alloc(8);
    oldCounter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const oldDigest = createHmac("sha1", Buffer.from(login.seed, "hex"))
      .update(oldCounter)
      .digest();
    const validOldCode = String(
      (oldDigest.readUInt32BE(oldDigest[oldDigest.length - 1] & 15) & 0x7fffffff) % 1000000
    ).padStart(6, "0");
    const cancelled = await fetch(apiOrigin + "/api/auth/pharmacist-mfa/complete", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ challengeToken: previousChallenge!.value, code: validOldCode })
    });
    expect(cancelled.status).toBe(401);
    expect(
      (await staff.cookies()).some((c) => c.name === "__Host-nelyo_pharmacist_challenge")
    ).toBe(false);

    await pharmacist.getByLabel("Email address").fill(login.email);
    await pharmacist.getByLabel("Password", { exact: true }).fill(fixture.password);
    await pharmacist.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(code).toBeVisible();
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const digest = createHmac("sha1", Buffer.from(login.seed, "hex")).update(counter).digest();
    await code.fill(
      String((digest.readUInt32BE(digest[digest.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(
        6,
        "0"
      )
    );
    const verified = pharmacist.waitForResponse(
      (r) => r.url().endsWith("/api/pharmacist") && r.request().method() === "POST"
    );
    await pharmacist.getByRole("button", { name: "Verify authenticator" }).click();
    expect((await verified).status()).toBe(200);
    if (process.env.NELYO_LOCAL_ACCOUNT_SETTINGS === "1") {
      await pharmacist.getByText("Account preferences", { exact: true }).click();
      const settings = pharmacist.locator(".nh-staff-preferences");
      const settingsUrl = providerOrigin + "/api/staff-settings?workspace=pharmacist";
      const ownCookie = (await staff.cookies()).find(
        (c) => c.name === "__Host-nelyo_pharmacist_session"
      );
      expect(ownCookie).toBeTruthy();
      expect(
        (
          await pharmacist.request.post(settingsUrl, {
            headers: {
              origin: "https://untrusted.example.invalid",
              cookie: ownCookie!.name + "=" + ownCookie!.value
            },
            data: {}
          })
        ).status()
      ).toBe(403);
      expect(
        (
          await pharmacist.request.get(
            providerOrigin + "/api/staff-settings?workspace=pharmacyManagement"
          )
        ).status()
      ).toBe(401);

      await settings.getByLabel("Preferred display name").fill("Synthetic pharmacist");
      await settings.getByLabel("Preferred communication language").selectOption("Igbo");
      await settings.getByLabel("Larger text").check();
      await settings.getByLabel("Reduce animation").check();
      await settings.getByRole("button", { name: "Save preferences" }).click();
      await expect(settings.getByText("Preferences saved.", { exact: true })).toBeVisible();
      expect(
        await pharmacist.evaluate(() => getComputedStyle(document.documentElement).fontSize)
      ).toBe("18px");
      expect(await pharmacist.locator("html").getAttribute("data-nh-staff-motion")).toBe("true");
      await pharmacist.reload();
      await pharmacist.getByText("Account preferences", { exact: true }).click();
      await expect(settings.getByLabel("Preferred display name")).toHaveValue(
        "Synthetic pharmacist"
      );
      await expect(settings.getByLabel("Preferred communication language")).toHaveValue("Igbo");
      await expect(settings.getByLabel("Larger text")).toBeChecked();
      for (const width of [390, 768, 1440]) {
        await pharmacist.setViewportSize({ width, height: 900 });
        expect(await settings.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        const audit = await new AxeBuilder({ page: pharmacist })
          .include(".nh-staff-preferences")
          .analyze();
        expect(audit.violations.map((v) => v.id)).toEqual([]);
      }
      if (process.env.NELYO_LOCAL_SESSION_REVIEW === "1") {
        const account = (
          await pool.query("SELECT id FROM nelyo_identity.user_account WHERE login_email=$1", [
            login.email
          ])
        ).rows[0].id;
        const actualSession = ownCookie!.value;
        const device = await registerDevice(pool, {
          userAccountId: account,
          displayName: "Synthetic staff review device",
          trusted: true
        });
        const other = await createSession(pool, {
          userAccountId: account,
          activeTenantId: fixture.pharmacyFixture.tenantId,
          expiresAtIso: new Date(Date.now() + 3600000).toISOString(),
          authLevel: "elevated"
        });
        const linked = await createSession(pool, {
          userAccountId: account,
          activeTenantId: fixture.pharmacyFixture.tenantId,
          expiresAtIso: new Date(Date.now() + 3600000).toISOString(),
          authLevel: "elevated",
          trustedDeviceId: device.id
        });
        await settings.getByText("Sessions and devices", { exact: true }).click();
        const security = settings.locator(".nh-staff-security");
        await security.getByRole("button", { name: "Refresh security review" }).click();
        await expect(
          security
            .getByRole("region", { name: "Active sessions" })
            .getByText("Other session", { exact: false })
        ).toHaveCount(2);
        await security
          .getByRole("region", { name: "Active sessions" })
          .getByRole("listitem")
          .filter({ hasText: "Sign-in without a registered device" })
          .filter({ hasText: "Other session" })
          .getByRole("button", { name: "Sign out session", exact: true })
          .click();
        await expect(security.getByRole("dialog")).toBeVisible();
        const securityAudit = await new AxeBuilder({ page: pharmacist })
          .include(".nh-staff-security__dialog")
          .analyze();
        expect(securityAudit.violations.map((v) => v.id)).toEqual([]);
        await security.getByRole("button", { name: "Keep it", exact: true }).click();
        expect((await getSessionById(pool, other.id))?.status).toBe("active");
        expect((await getSessionById(pool, linked.id))?.status).toBe("active");
        await security
          .getByRole("region", { name: "Active sessions" })
          .getByRole("listitem")
          .filter({ hasText: "Sign-in without a registered device" })
          .filter({ hasText: "Other session" })
          .getByRole("button", { name: "Sign out session", exact: true })
          .click();
        await security.getByRole("button", { name: "Confirm sign out", exact: true }).click();
        await expect(security.getByText("The other session has been signed out.")).toBeVisible();
        await security
          .getByRole("region", { name: "Registered devices" })
          .getByRole("button", { name: "Remove trust" })
          .click();
        await security.getByRole("button", { name: "Confirm removal", exact: true }).click();
        await expect(
          security.getByText("Device trust removed and linked sessions signed out.")
        ).toBeVisible();
        expect((await getDeviceById(pool, device.id))?.trusted).toBe(false);
        expect((await getSessionById(pool, linked.id))?.status).toBe("revoked");
        expect((await getSessionById(pool, actualSession))?.status).toBe("active");
        await expect(security.getByText("This session", { exact: false })).toBeVisible();
        await settings.getByText("Sessions and devices", { exact: true }).click();
      }
      if (process.env.NELYO_TEST_STAFF_CONTACT === "1") {
        const contact = settings.locator(".nh-staff-contact");
        await settings.getByText("Contact methods", { exact: true }).click();
        const secondary = randomUUID() + "@example.invalid";
        await contact.getByLabel("Secondary email address").fill(secondary);
        await contact.getByLabel("Current account password").fill(fixture.password);
        await contact.getByRole("button", { name: "Request verification code" }).click();
        await expect(
          contact.getByText(
            "Verification code requested. Check the secondary email. Local rehearsal only."
          )
        ).toBeVisible();
        const entries = (await readFile(process.env.NELYO_SYNTHETIC_AUTH_MAIL_FILE!, "utf8"))
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        const verification = entries.find(
          (entry) => entry.to === secondary && entry.template === "verify-staff-secondary-contact"
        );
        expect(verification?.verificationCode).toMatch(/^[A-Za-z0-9_-]{43}$/);
        await contact.getByLabel("Contact verification code").fill("a".repeat(43));
        await contact.getByRole("button", { name: "Verify secondary email" }).click();
        await expect(
          contact.getByText("Verification code not accepted. Check the code or request another.")
        ).toBeVisible();
        await contact.getByLabel("Contact verification code").fill(verification.verificationCode);
        await contact.getByRole("button", { name: "Verify secondary email" }).click();
        await expect(
          contact.getByText("Secondary email verified. Your sign-in address has not changed.")
        ).toBeVisible();
        await expect(contact.getByRole("listitem").filter({ hasText: secondary })).toContainText(
          "Verified"
        );
        await pharmacist.reload();
        await pharmacist.getByText("Account preferences", { exact: true }).click();
        await settings.getByText("Contact methods", { exact: true }).click();
        await expect(contact.getByRole("listitem").filter({ hasText: secondary })).toContainText(
          "Verified"
        );
        await settings.getByText("Contact methods", { exact: true }).click();
      }
      await settings.getByLabel("Preferred display name").fill("Discard me");
      await settings.getByRole("button", { name: "Discard changes" }).click();
      await expect(settings.getByLabel("Preferred display name")).toHaveValue(
        "Synthetic pharmacist"
      );
      await settings.getByLabel("Larger text").uncheck();
      await settings.getByLabel("Reduce animation").uncheck();
      await settings.getByRole("button", { name: "Save preferences" }).click();
      await expect(settings.getByText("Preferences saved.", { exact: true })).toBeVisible();
      await pharmacist.getByText("Account preferences", { exact: true }).click();
    }
    await pharmacist.getByRole("textbox", { name: "Medication SKU", exact: true }).fill(sku);
    await pharmacist.getByLabel("Strength").fill("SYN-Strength");
    await pharmacist.getByLabel("Dosage form").fill("SYN-Tablet");
    await pharmacist.getByLabel("On-hand units").fill("3");
    await pharmacist.getByLabel("Opening batch code").fill("SYN-OPENING-LOT");
    await pharmacist.getByLabel("Opening batch expiry").fill("2099-12-31");
    await pharmacist.getByLabel("Unit price in kobo").fill("250000");
    await pharmacist.getByRole("button", { name: "Save stock" }).click();
    await expect(
      pharmacist.getByRole("button", { name: "Edit " + sku, exact: true })
    ).toBeVisible();
    let session = (await staff.cookies()).find(
      (x) => x.name === "__Host-nelyo_pharmacist_session"
    )!.value;
    const stockUrl = apiOrigin + "/api/local-pharmacy/inventory/" + branch;
    let opsPage: typeof pharmacist | undefined, opsSession: string | undefined;
    if (project.name === "tablet") {
      opsPage = await opsContext.newPage();
      const op = login.operations;
      await opsPage.goto(providerOrigin + "/pharmacy-operations");
      await opsPage.getByLabel("Email address").fill(op.email);
      await opsPage.getByLabel("Password", { exact: true }).fill(fixture.password);
      await opsPage.getByRole("button", { name: "Sign in", exact: true }).click();
      const auth = opsPage.getByLabel("Authenticator code");
      await expect(auth).toBeVisible();
      const c = Buffer.alloc(8);
      c.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
      const h = createHmac("sha1", Buffer.from(op.seed, "hex")).update(c).digest();
      await auth.fill(
        String((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(6, "0")
      );
      await opsPage.getByRole("button", { name: "Verify authenticator" }).click();
      await opsPage.getByRole("button", { name: "Edit " + sku }).click();
      await opsPage.getByLabel("Unit price in kobo").fill("250000");
      await opsPage.getByRole("button", { name: "Save stock" }).click();
      await expect(opsPage.getByRole("button", { name: "Edit " + sku, exact: true })).toBeVisible();
      opsSession = (await opsContext.cookies()).find(
        (x) => x.name === "__Host-nelyo_pharmacy_operations_session"
      )!.value;
      expect(
        (
          await fetch(
            apiOrigin +
              "/api/local-pharmacy/inventory/" +
              fixture.pharmacyFixture.lanes.desktop.branch,
            { headers: { "x-nelyo-session": opsSession } }
          )
        ).ok
      ).toBe(false);
    }

    await page.goto(patientOrigin + "/sign-in");
    await page.getByLabel(/email address/i).fill(fixture.emails[project.name]);
    await page.locator("input[autocomplete=current-password]").fill(fixture.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(patientOrigin + "/dashboard");
    const book = await page.evaluate(async (slotId) => {
      const r = await fetch("/api/appointments/book", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slotId })
      });
      return r.status;
    }, fixture.slots[project.name].id);
    expect(book).toBe(201);
    const appointment = (
      await pool.query(
        "SELECT appointment_id FROM nelyo_appointment.appointment WHERE patient_ref=$1 AND organization_ref=$2",
        [p.person_id, fixture.organizationId]
      )
    ).rows[0].appointment_id;
    const provider = await page
      .context()
      .browser()!
      .newContext({ viewport: page.viewportSize() ?? undefined });
    try {
      const doc = await provider.newPage();
      const lane = project.name === "desktop" ? "clinician" : "clinician-" + project.name;
      await doc.goto(providerOrigin + "/sign-in");
      await doc.getByLabel(/email address/i).fill(fixture.emails[lane]);
      await doc.locator("input[autocomplete=current-password]").fill(fixture.password);
      await doc.getByRole("button", { name: "Sign in", exact: true }).click();
      const code = doc.getByRole("textbox", { name: /authenticator code/i });
      await expect(code).toBeVisible();
      const counter = Buffer.alloc(8);
      counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
      const h = createHmac("sha1", Buffer.from(fixture.totpSeeds[lane], "hex"))
        .update(counter)
        .digest();
      await code.fill(
        String((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(6, "0")
      );
      await doc.getByRole("button", { name: "Verify and sign in", exact: true }).click();
      await expect(doc).toHaveURL(providerOrigin + "/schedule");
      const docSession = (await provider.cookies()).find(
        (x) => x.name === "nelyo_provider_session_id"
      )!.value;
      const apiIssue = () =>
        fetch(apiOrigin + "/api/local-pharmacy/clinician/" + appointment + "/issue", {
          method: "POST",
          headers: { "x-nelyo-session": docSession, "content-type": "application/json" },
          body: JSON.stringify({ sku, quantity: 2, approved: true })
        });
      expect((await apiIssue()).ok).toBe(false);
      const item = doc.locator("li").filter({ hasText: appointment });
      await item.getByRole("button", { name: "Start visit", exact: true }).click();
      await expect(item.getByLabel("Fictional medication SKU")).toBeVisible();
      const consent = async (action: string) =>
        page.evaluate(
          async (action) =>
            (
              await fetch("/api/consultation-consent", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ action })
              })
            ).status,
          action
        );
      expect(await consent("withdraw")).toBe(200);
      expect((await apiIssue()).ok).toBe(false);
      expect(await consent("grant")).toBe(200);

      await item.getByLabel("Fictional medication SKU").fill(sku);
      await item.getByLabel("Quantity").fill("2");
      await item.getByLabel("I authorize signing this fictional prescription.").check();
      await item.getByRole("button", { name: "Sign fictional prescription" }).click();
      await expect(
        item.getByText("Fictional prescription signed and available to the patient.")
      ).toBeVisible();
      expect((await apiIssue()).status).toBe(409);
    } finally {
      await provider.close();
    }
    if ((page.viewportSize()?.width ?? 1440) < 900)
      await page.getByRole("button", { name: "Open care navigation" }).click();
    await page
      .getByRole("navigation", { name: "Care workspace navigation" })
      .getByRole("link", { name: "Pharmacy", exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "Prescription pharmacy search" })).toBeVisible();
    await expect(
      page.getByText("SYN-Medicine " + project.name.toUpperCase() + " · 2 units")
    ).toBeAttached();
    const find = page.getByRole("button", { name: "Find pharmacies within 4 km" });
    await expect(find).toBeDisabled();
    await page
      .getByRole("checkbox", { name: "I authorize this fictional location search." })
      .check();
    await find.click();
    await expect(page.getByRole("heading", { name: "SYN-Verified Pharmacy" })).toBeVisible();
    await expect(page.getByText("2 units · ₦5,000.00")).toBeVisible();
    await page.getByLabel("Fulfilment option").selectOption(method);
    await page.getByLabel("Sort pharmacy offers").selectOption("name");
    await expect(page.getByText("SYN-Private-Branch")).toHaveCount(0);
    await page
      .getByRole("button", {
        name: method === "pickup" ? "Reserve for pharmacy pickup" : "Reserve for delivery"
      })
      .click();
    await expect(page.getByText(new RegExp(method + " · reserved", "i"))).toBeVisible();
    const inventory = await fetch(stockUrl, { headers: { "x-nelyo-session": session } });
    expect(inventory.status).toBe(200);
    expect((await inventory.json()).data[0].reserved).toBe(2);
    const patientSession = (await page.context().cookies()).find(
      (x) => x.name === "nelyo_session_id"
    )!.value;
    expect((await fetch(stockUrl, { headers: { "x-nelyo-session": patientSession } })).ok).toBe(
      false
    );
    // Explicit sharing is a separate permission from discovery or reservation.
    await pharmacist.getByRole("button", { name: "Refresh workspace" }).click();
    await expect(pharmacist.getByRole("button", { name: "Accept prescription" })).toHaveCount(0);
    if (method === "delivery") await page.getByLabel(/Delivery candidate/).selectOption("bolt");
    await page
      .getByRole("button", { name: "Authorize prescription sharing with selected pharmacy" })
      .click();
    await expect(page.getByText("Order status: submitted")).toBeVisible();
    await pharmacist.getByRole("button", { name: "Refresh workspace" }).click();
    await expect(pharmacist.getByRole("button", { name: "Accept prescription" })).toBeVisible();
    const h = (
      await pool.query(
        "SELECT h.hold_id,o.order_id FROM nelyo_marketplace.synthetic_stock_hold h JOIN nelyo_marketplace.synthetic_pharmacy_order o ON o.hold_id=h.hold_id WHERE h.patient_account_id=$1",
        [p.id]
      )
    ).rows[0];
    const orderUrl = apiOrigin + "/api/local-pharmacy/orders/" + branch + "/" + h.order_id;
    const staffAct = (action: string, version: number, code?: string) =>
      fetch(orderUrl, {
        method: "POST",
        headers: { "x-nelyo-session": session, "content-type": "application/json" },
        body: JSON.stringify({ action, version, ...(code ? { code } : {}) })
      });
    const patientAct = (action: string, version: number) =>
      fetch(apiOrigin + "/api/local-pharmacy/patient/order", {
        method: "POST",
        headers: { "x-nelyo-session": patientSession, "content-type": "application/json" },
        body: JSON.stringify({ holdId: h.hold_id, action, version })
      });
    expect((await staffAct("dispense", 1)).status).toBe(409);
    expect((await patientAct("fixture-pay", 1)).status).toBe(409);
    await pharmacist.getByRole("button", { name: "Accept prescription" }).click();
    await expect(pharmacist.getByText(new RegExp(method + " · accepted"))).toBeVisible();
    let offset = 0;
    if (project.name === "desktop") {
      const ownerContext = await page
        .context()
        .browser()!
        .newContext({ viewport: page.viewportSize() ?? undefined });
      const owner = await ownerContext.newPage();
      const rep = fixture.pharmacyFixture.replacement,
        ownerLogin = fixture.pharmacyFixture.owner;
      async function staffSignIn(
        target: typeof pharmacist,
        url: string,
        who: { email: string; seed: string }
      ) {
        await target.goto(providerOrigin + url);
        await target.getByLabel("Email address").fill(who.email);
        await target.getByLabel("Password", { exact: true }).fill(fixture.password);
        await target.getByRole("button", { name: "Sign in", exact: true }).click();
        const auth = target.getByLabel("Authenticator code");
        await expect(auth).toBeVisible();
        const buf = Buffer.alloc(8);
        buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
        const digest = createHmac("sha1", Buffer.from(who.seed, "hex")).update(buf).digest();
        await auth.fill(
          String(
            (digest.readUInt32BE(digest[digest.length - 1] & 15) & 0x7fffffff) % 1000000
          ).padStart(6, "0")
        );
        await target.getByRole("button", { name: "Verify authenticator" }).click();
      }
      try {
        await staffSignIn(owner, "/pharmacy-management", ownerLogin);
        await expect(owner.getByRole("heading", { name: "Branch oversight" })).toBeVisible();
        await expect(owner.getByText(/3 branches ·/)).toBeVisible();
        const adminSession = (await ownerContext.cookies()).find(
          (x) => x.name === "__Host-nelyo_pharmacy_admin_session"
        )!.value;
        expect((await fetch(stockUrl, { headers: { "x-nelyo-session": adminSession } })).ok).toBe(
          false
        );
        expect(
          (
            await fetch(apiOrigin + "/api/local-pharmacy/management", {
              headers: { "x-nelyo-session": session }
            })
          ).ok
        ).toBe(false);
        await owner.getByLabel("Fictional branch name").fill("SYN-New Branch");
        await owner.getByRole("button", { name: "Request new branch verification" }).click();
        await expect(owner.getByText(/SYN-New Branch · verification pending/)).toBeVisible();
        const opsCandidate = fixture.pharmacyFixture.lanes.tablet.operations;
        await owner
          .getByLabel("Staff member", { exact: true })
          .selectOption(opsCandidate.accountId);
        await owner.getByLabel("Verified branch").selectOption(branch);
        await owner.getByRole("button", { name: "Assign operations staff to branch" }).click();
        await expect(
          owner.getByText(new RegExp(opsCandidate.email + ".*2 assigned branches"))
        ).toBeVisible();
        const [removeOpsResponse] = await Promise.all([
          owner.waitForResponse(
            (r) => r.url().endsWith("/api/pharmacy-management") && r.request().method() === "POST"
          ),
          owner.getByRole("button", { name: "Remove branch access" }).click()
        ]);
        expect(removeOpsResponse.status()).toBe(200);
        expect((await removeOpsResponse.json()).data?.action).toBe("remove-branch");

        await expect(
          owner.getByText(new RegExp(opsCandidate.email + ".*1 assigned branches"))
        ).toBeVisible();
        const opRoles = await pool.query(
          "SELECT r.role_code FROM nelyo_tenancy.role_assignment r JOIN nelyo_tenancy.organization_membership m ON m.id=r.membership_id JOIN nelyo_identity.user_account a ON a.person_id=m.person_id WHERE a.id=$1 AND r.status='active'",
          [opsCandidate.accountId]
        );
        expect(opRoles.rows.map((x) => x.role_code)).toEqual(["pharmacy-operations"]);
        await owner.getByLabel("Staff member", { exact: true }).selectOption(rep.accountId);
        const otherBranch = fixture.pharmacyFixture.lanes.tablet.branch;
        await owner.getByLabel("Verified branch").selectOption(otherBranch);
        await owner.getByRole("button", { name: "Assign pharmacist to branch" }).click();
        await expect(
          owner.getByText(new RegExp(rep.email + ".*1 assigned branches"))
        ).toBeVisible();
        await owner.getByLabel("Verified branch").selectOption(branch);
        await owner.getByRole("button", { name: "Assign pharmacist to branch" }).click();
        await expect(
          owner.getByText(new RegExp(rep.email + ".*2 assigned branches"))
        ).toBeVisible();
        await owner.getByLabel("Verified branch").selectOption(otherBranch);
        await owner.getByRole("button", { name: "Remove branch access" }).click();
        await expect(
          owner.getByText(new RegExp(rep.email + ".*1 assigned branches"))
        ).toBeVisible();
        const pending = await fetch(apiOrigin + "/api/auth/pharmacist-mfa/start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: login.email, password: fixture.password })
        });
        expect(pending.status).toBe(201);
        // Preserve an unrelated personal session; revoke only employer access.
        const personal = randomUUID();
        await pool.query(
          "INSERT INTO nelyo_identity.session(id,user_account_id,auth_level,expires_at) VALUES($1,$2,'primary',NOW()+INTERVAL '1 hour')",
          [personal, login.accountId]
        );
        await owner.getByLabel("Staff member", { exact: true }).selectOption(login.accountId);
        await owner.getByLabel(/Confirm employment termination/).check();
        const [offboardResponse] = await Promise.all([
          owner.waitForResponse(
            (r) => r.url().endsWith("/api/pharmacy-management") && r.request().method() === "POST"
          ),
          owner.getByRole("button", { name: "Offboard pharmacist" }).click()
        ]);
        expect(offboardResponse.status(), "owner offboard HTTP status").toBe(200);
        const offboardResult = await offboardResponse.json();
        expect(offboardResult.data?.rerouted, "outstanding order returned to same branch").toBe(1);

        await expect(owner.getByText(/1 outstanding order\(s\) returned/)).toBeVisible();
        expect((await fetch(stockUrl, { headers: { "x-nelyo-session": session } })).ok).toBe(false);
        expect(
          (
            await pool.query(
              "SELECT count(*)::int AS count FROM nelyo_identity.clinician_mfa_challenge WHERE user_account_id=$1 AND tenant_id=$2 AND consumed_at IS NULL",
              [login.accountId, fixture.pharmacyFixture.tenantId]
            )
          ).rows[0].count
        ).toBe(0);

        expect(
          (await pool.query("SELECT status FROM nelyo_identity.session WHERE id=$1", [session]))
            .rows[0].status
        ).toBe("revoked");
        expect(
          (await pool.query("SELECT status FROM nelyo_identity.session WHERE id=$1", [personal]))
            .rows[0].status
        ).toBe("active");
        expect(
          (
            await pool.query(
              "SELECT assigned_pharmacist_id FROM nelyo_marketplace.synthetic_pharmacy_order WHERE order_id=$1",
              [h.order_id]
            )
          ).rows[0].assigned_pharmacist_id
        ).toBeNull();
        await staffSignIn(pharmacist, "/pharmacy-workspace", rep);
        await expect(pharmacist.getByText(new RegExp(method + " · accepted"))).toBeVisible();
        session = (await staff.cookies()).find(
          (x) => x.name === "__Host-nelyo_pharmacist_session"
        )!.value;
        expect(
          (
            await fetch(apiOrigin + "/api/local-pharmacy/inventory/" + otherBranch, {
              headers: { "x-nelyo-session": session }
            })
          ).ok
        ).toBe(false);
        offset = 1;
        await owner
          .getByRole("navigation", { name: "Head office work areas" })
          .getByRole("button", { name: "Staff access" })
          .click();
        await owner.getByLabel("Search staff").fill(rep.email);
        await expect(owner.getByText(new RegExp(rep.email + ".*active"))).toBeVisible();
        await expect(owner.getByRole("heading", { name: "Branch oversight" })).not.toBeVisible();
        await pool.query(
          "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
          [adminSession]
        );
        await owner.getByRole("button", { name: "Refresh head office" }).click();
        await expect(owner.getByText(/Your session ended or your access changed/)).toBeVisible();
        await expect(owner.getByLabel("Email address")).toBeVisible();
        await expect(owner.getByRole("heading", { name: "Branch oversight" })).toHaveCount(0);
      } finally {
        await ownerContext.close();
      }
    }

    await page.getByRole("button", { name: "Refresh order status" }).click();
    await page.getByRole("button", { name: "Simulate order payment (no charge)" }).click();
    const pickup = await page.getByLabel("Fictional pickup code").textContent();
    expect(pickup).toMatch(/^[a-f0-9]{32}$/);
    expect((await patientAct("receive", 3 + offset)).status).toBe(409);
    await pharmacist.getByRole("button", { name: "Refresh workspace" }).click();
    let fulfiller = pharmacist;
    if (opsPage && opsSession) {
      const op = opsPage,
        token = opsSession;
      const opAct = (action: string, version: number) =>
        fetch(orderUrl, {
          method: "POST",
          headers: { "x-nelyo-session": token, "content-type": "application/json" },
          body: JSON.stringify({ action, version })
        });
      await op.getByRole("button", { name: "Refresh workspace" }).click();
      await expect(op.getByText("Awaiting pharmacist fulfilment authorization.")).toBeVisible();
      await expect(op.getByRole("button", { name: "Accept prescription" })).toHaveCount(0);
      await expect(op.getByRole("button", { name: "Record authorized preparation" })).toHaveCount(
        0
      );
      const queue = await (
        await fetch(apiOrigin + "/api/local-pharmacy/orders/" + branch, {
          headers: { "x-nelyo-session": token }
        })
      ).json();
      expect(queue.data[0].instructions).toBeNull();
      expect(queue.data[0].sku).toBeNull();
      expect((await opAct("accept", 3)).ok).toBe(false);
      expect((await opAct("authorize-fulfilment", 3)).ok).toBe(false);
      expect((await opAct("dispense", 3)).status).toBe(409);
      await pharmacist.getByRole("button", { name: "Authorize staff fulfilment" }).click();
      await expect(pharmacist.getByText("Pharmacist authorization recorded.")).toBeVisible();
      expect((await opAct("dispense", 3)).status).toBe(409);
      await pool.query(
        "UPDATE nelyo_marketplace.synthetic_pharmacy_staff_credential SET status='suspended' WHERE account_id=$1 AND pharmacy_org_id=$2",
        [login.accountId, fixture.pharmacyFixture.tenantId]
      );
      expect((await opAct("dispense", 4)).status).toBe(409);
      await pool.query(
        "UPDATE nelyo_marketplace.synthetic_pharmacy_staff_credential SET status='verified-fixture' WHERE account_id=$1 AND pharmacy_org_id=$2",
        [login.accountId, fixture.pharmacyFixture.tenantId]
      );
      await pool.query(
        "UPDATE nelyo_marketplace.synthetic_pharmacy_order SET dispense_authorized_at=NOW()-INTERVAL '16 minutes' WHERE order_id=$1",
        [h.order_id]
      );
      expect((await opAct("dispense", 4)).status).toBe(409);
      await pharmacist.getByRole("button", { name: "Refresh workspace" }).click();
      await expect(pharmacist.getByText("Pharmacist authorization recorded.")).toHaveCount(0);
      await pharmacist.getByRole("button", { name: "Authorize staff fulfilment" }).click();
      await expect(pharmacist.getByText("Pharmacist authorization recorded.")).toBeVisible();
      await op.getByRole("button", { name: "Refresh workspace" }).click();
      await op.getByRole("button", { name: "Record authorized preparation" }).click();
      await expect(op.getByText(new RegExp(method + " · dispensed"))).toBeVisible();
      const actors = (
        await pool.query(
          "SELECT dispense_authorized_by,fulfilled_by FROM nelyo_marketplace.synthetic_pharmacy_order WHERE order_id=$1",
          [h.order_id]
        )
      ).rows[0];
      expect(actors.dispense_authorized_by).toBe(login.accountId);
      expect(actors.fulfilled_by).toBe(login.operations.accountId);
      offset = 2;
      fulfiller = op;
    } else await pharmacist.getByRole("button", { name: "Record fictional dispense" }).click();

    await expect(fulfiller.getByText(new RegExp(method + " · dispensed"))).toBeVisible();
    expect((await staffAct("dispense", 4 + offset)).status).toBe(409);
    await fulfiller.getByLabel("Pickup proof code").fill("b".repeat(32));
    await fulfiller.getByRole("button", { name: "Confirm pickup or courier handoff" }).click();
    await expect(fulfiller.getByRole("alert")).toBeVisible();
    await fulfiller.getByLabel("Pickup proof code").fill(pickup!);
    await fulfiller.getByRole("button", { name: "Confirm pickup or courier handoff" }).click();
    await expect(fulfiller.getByText(new RegExp(method + " · handed-off"))).toBeVisible();
    expect((await staffAct("handoff", 5 + offset, pickup!)).status).toBe(409);
    await page.getByRole("button", { name: "Refresh order status" }).click();
    await page.getByRole("button", { name: "Confirm medication received" }).click();
    await expect(page.getByText("Order status: received")).toBeVisible();
    expect((await patientAct("receive", 6 + offset)).status).toBe(409);
    const finalStock = (
      await (await fetch(stockUrl, { headers: { "x-nelyo-session": session } })).json()
    ).data[0];
    expect(finalStock.reserved).toBe(0);
    expect(finalStock.onHand).toBe(1);
    await pharmacist
      .getByRole("navigation", { name: "Pharmacy work areas" })
      .getByRole("button", { name: "Orders", exact: true })
      .click();
    await expect(
      pharmacist.getByRole("heading", { name: "Inventory", exact: true })
    ).not.toBeVisible();
    await pharmacist.getByLabel("Order status", { exact: true }).selectOption("active");
    await pharmacist.getByRole("button", { name: "Refresh workspace" }).click();
    await expect(pharmacist.getByText("No orders match your filters.")).toBeVisible();
    expect(
      await pharmacist.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
    ).toBe(true);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
    ).toBe(true);

    if (opsPage)
      expect(
        (
          await pool.query(
            "SELECT handed_off_by FROM nelyo_marketplace.synthetic_pharmacy_order WHERE order_id=$1",
            [h.order_id]
          )
        ).rows[0].handed_off_by
      ).toBe(login.operations.accountId);

    for (const [surface, selector] of [
      [pharmacist, ".pharmacy-console"],
      [page, ".ph-patient"]
    ] as const) {
      const checks = await new AxeBuilder({ page: surface })
        .include(selector)
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect(
        checks.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          targets: v.nodes.map((n) => n.target)
        }))
      ).toEqual([]);
    }
    const history = await pool.query(
      "SELECT state FROM nelyo_marketplace.synthetic_pharmacy_order_history WHERE order_id=$1 ORDER BY version",
      [h.order_id]
    );
    expect(history.rows.map((x) => x.state)).toEqual([
      "submitted",
      "accepted",
      ...(project.name === "desktop" ? ["accepted"] : []),
      "fixture-paid",
      ...(opsPage ? ["fixture-paid", "fixture-paid"] : []),
      "dispensed",
      "handed-off",
      "received"
    ]);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count FROM nelyo_prescription.prescription_dispense d JOIN nelyo_marketplace.synthetic_stock_hold h ON h.prescription_id=d.prescription_ref WHERE h.hold_id=$1",
          [h.hold_id]
        )
      ).rows[0].count
    ).toBe(1);
    await pharmacist
      .getByRole("navigation", { name: "Pharmacy work areas" })
      .getByRole("button", { name: "Inventory", exact: true })
      .click();
    await expect(
      pharmacist.getByRole("textbox", { name: "Medication SKU", exact: true })
    ).toBeVisible();
    await pharmacist.route("**/api/pharmacist?view=inventory&branch=*", (route) =>
      route.abort("failed")
    );
    await pharmacist.getByRole("button", { name: "Refresh workspace" }).click();
    await expect(pharmacist.getByRole("button", { name: "Retry workspace access" })).toBeVisible();
    await expect(
      pharmacist.getByRole("textbox", { name: "Medication SKU", exact: true })
    ).toHaveCount(0);
    await pharmacist.unroute("**/api/pharmacist?view=inventory&branch=*");
    await pharmacist.getByRole("button", { name: "Retry workspace access" }).click();
    await expect(
      pharmacist.getByRole("textbox", { name: "Medication SKU", exact: true })
    ).toBeVisible();
    await expect(
      pharmacist.getByRole("button", { name: "Edit " + sku, exact: true })
    ).toBeVisible();
    if (opsPage && opsSession) {
      await pool.query(
        "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
        [opsSession]
      );
      await opsPage.getByRole("button", { name: "Refresh workspace" }).click();
      await expect(opsPage.getByText(/Your session ended or your access changed/)).toBeVisible();
      await expect(opsPage.getByLabel("Email address")).toBeVisible();
    }
    await pool.query(
      "UPDATE nelyo_identity.session SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",
      [session]
    );
    await pharmacist.getByRole("button", { name: "Refresh workspace" }).click();
    await expect(pharmacist.getByText(/Your session ended or your access changed/)).toBeVisible();
    await expect(pharmacist.getByLabel("Email address")).toBeVisible();
    expect((await fetch(stockUrl, { headers: { "x-nelyo-session": session } })).ok).toBe(false);
    console.log(
      "Full synthetic care-to-pharmacy: real clinician issuance, pharmacist MFA and inventory, consent, review, fixture payment, single dispense, proof and receipt."
    );
  } finally {
    await opsContext.close();
    await staff.close();
    await pool.end();
  }
});
