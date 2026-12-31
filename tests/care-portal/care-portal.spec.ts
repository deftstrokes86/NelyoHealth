import { AxeBuilder } from "@axe-core/playwright";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

function loopbackOrigin(value: string | undefined, label: string): string {
  const url = new URL(value ?? "");
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    throw new Error(`${label} must be an HTTP loopback origin with an explicit port.`);
  }
  return url.origin;
}

interface Fixture {
  emails: Record<string, string>;
  devices: Record<string, string>;
  totpSeeds?: Record<string, string>;
  password: string;
  slots: Record<string, { id: string; startsAt: string }>;
}

async function signIn(
  page: Page,
  origin: string,
  target: "/dashboard" | "/schedule",
  email: string,
  password: string,
  deviceProof?: string,
  mfaSeed?: string
): Promise<void> {
  await page.goto(`${origin}/sign-in`);
  await expect(page.locator("main")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true
  );
  const form = page.locator("main form").first();
  await form.waitFor();
  if ((page.viewportSize()?.width ?? 1280) <= 800)
    expect((await form.boundingBox())?.y ?? 9999).toBeLessThan(440);
  await page.getByLabel(/email address/i).fill(email);
  await page.locator("input[autocomplete=current-password]").fill(password);
  if (deviceProof && !mfaSeed)
    await page.getByLabel(/synthetic trusted device proof/i).fill(deviceProof);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  if (mfaSeed) {
    const codeInput = page.getByRole("textbox", { name: /authenticator code/i });
    await expect(codeInput).toBeVisible();
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const h = createHmac("sha1", Buffer.from(mfaSeed, "hex")).update(counter).digest();
    const code = String((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(
      6,
      "0"
    );
    await codeInput.fill(code);
    await page.getByRole("button", { name: "Verify and sign in", exact: true }).click();
  }
  await expect(page).toHaveURL(`${origin}${target}`);
}

async function postFromPage(page: Page, path: string, data: Record<string, unknown>) {
  // Chromium sends the same Secure loopback cookie the UI just used. Playwright's
  // separate API request client does not apply Chromium's loopback cookie behavior.
  return page.evaluate(
    async ({ path, data }) => {
      const response = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data)
      });
      return response.status;
    },
    { path, data }
  );
}

test("books in the patient portal, signs in the clinician portal and reads only the released text", async ({
  browser
}, { project }) => {
  const identityReview =
    project.name === "desktop" && process.env.NELYO_LOCAL_SYNTHETIC_ID_REVIEW === "1";
  if (identityReview) test.setTimeout(180_000);
  const video = project.name === "desktop" && process.env.NELYO_LOCAL_SYNTHETIC_VIDEO === "1";
  const race = process.env.NELYO_CARE_RACE === "1";
  const file = process.env.NELYO_LOCAL_CARE_FIXTURE_FILE;
  if (process.env.NELYO_DEPLOYMENT_ENV !== "local" || !file) {
    throw new Error("An explicitly local fixture is required.");
  }
  const patientOrigin = loopbackOrigin(process.env.NELYO_TEST_PATIENT_ORIGIN, "Patient");
  const providerOrigin = loopbackOrigin(process.env.NELYO_TEST_PROVIDER_ORIGIN, "Clinician");
  const fixture = JSON.parse(await readFile(file, "utf8")) as Fixture;
  expect(Object.values(fixture.emails).every((email) => email.endsWith("@example.invalid"))).toBe(
    true
  );

  const contexts: BrowserContext[] = [];
  const newPage = async (): Promise<Page> => {
    const context = await browser.newContext({
      viewport: project.use.viewport,
      isMobile: project.use.isMobile
    });
    context.setDefaultTimeout(12_000);
    context.setDefaultNavigationTimeout(15_000);
    contexts.push(context);
    // No external fonts, trackers or services in this synthetic run.
    await context.route("**/*", (route) => {
      const origin = new URL(route.request().url()).origin;
      return [patientOrigin, providerOrigin].includes(origin) ? route.continue() : route.abort();
    });
    return context.newPage();
  };

  try {
    const patient = await newPage();
    const clinician = await newPage();

    await patient.goto(`${patientOrigin}/appointments`);
    await expect(patient).toHaveURL(`${patientOrigin}/sign-in`);
    await clinician.goto(`${providerOrigin}/schedule`);
    await expect(clinician).toHaveURL(`${providerOrigin}/sign-in`);

    // Do not weaken the existing identity gate for the sake of an end-to-end demo.
    if (project.name === "desktop") {
      const restricted = await newPage();
      await signIn(
        restricted,
        patientOrigin,
        "/dashboard",
        fixture.emails["pending-review"]!,
        fixture.password
      );
      await restricted.getByRole("link", { name: "Book an appointment or view follow-up" }).click();
      await expect(
        restricted.getByText(/until an approved identity review is complete/i)
      ).toBeVisible();
      await expect(restricted.getByRole("button", { name: "Book appointment" })).toHaveCount(0);
    }

    const assignedClinician = fixture.totpSeeds?.[`clinician-${project.name}`]
      ? `clinician-${project.name}`
      : "clinician";
    if (identityReview) {
      const api = loopbackOrigin(process.env.NELYO_API_BASE_URL, "API");
      const email = `care-fresh-${randomUUID()}@example.invalid`;
      const request = (path: string, body: unknown) =>
        fetch(api + path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body)
        });
      expect(
        (await request("/api/auth/registrations", { fullName: "Synthetic Fresh Patient", email }))
          .status
      ).toBe(201);
      const mailPath = process.env.NELYO_SYNTHETIC_AUTH_MAIL_FILE;
      if (!mailPath) throw new Error("Local synthetic mail capture is required");
      const entries = (await readFile(mailPath, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const action = new URL(
        entries.findLast((entry) => entry.to === email && entry.template === "activate").actionUrl
      );
      expect(action.origin).toBe(patientOrigin);
      const token = new URLSearchParams(action.hash.slice(1)).get("token");
      expect(
        (await request("/api/auth/activate", { token, password: fixture.password })).status
      ).toBe(200);
      await signIn(patient, patientOrigin, "/dashboard", email, fixture.password);
      if (process.env.NELYO_LOCAL_PATIENT_MFA === "1") {
        await patient.goto(patientOrigin + "/account");
        await expect(patient.getByRole("heading", { name: "Two-step verification" })).toBeVisible();
        await patient.getByLabel("Current password").fill(fixture.password);
        await patient.getByRole("button", { name: "Set up authenticator" }).click();
        const setupKey = patient.locator("code");
        await expect(setupKey).toHaveText(/^[A-Z2-7]{32}$/);
        let accumulator = 0,
          bits = 0;
        const decoded: number[] = [];
        for (const c of (await setupKey.textContent())!) {
          accumulator = (accumulator << 5) | "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c);
          bits += 5;
          if (bits >= 8) {
            bits -= 8;
            decoded.push((accumulator >> bits) & 255);
            accumulator &= (1 << bits) - 1;
          }
        }
        const seed = Buffer.from(decoded);
        const step = Math.floor(Date.now() / 30000);
        const authenticator = (s: number) => {
          const counter = Buffer.alloc(8);
          counter.writeBigUInt64BE(BigInt(s));
          const h = createHmac("sha1", seed).update(counter).digest();
          return String((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(
            6,
            "0"
          );
        };
        await patient.getByLabel("Current password").fill(fixture.password);
        await patient.getByLabel("Authenticator code").fill(authenticator(step - 1));
        await patient.getByRole("button", { name: "Confirm authenticator" }).click();
        await expect(patient).toHaveURL(patientOrigin + "/sign-in");
        await patient.getByLabel(/email address/i).fill(email);
        await patient.locator("input[autocomplete=current-password]").fill(fixture.password);
        await patient.getByRole("button", { name: "Sign in", exact: true }).click();
        await expect(
          patient.getByRole("alert").filter({ hasText: "Sign-in details were not accepted" })
        ).toBeVisible();
        await patient.getByLabel("Authenticator code (if enabled)").fill(authenticator(step));
        await patient.getByRole("button", { name: "Sign in", exact: true }).click();
        await expect(patient).toHaveURL(patientOrigin + "/dashboard");
        await patient.goto(patientOrigin + "/account");
        await expect(patient.getByText(/Authenticator active/)).toBeVisible();
        await patient.getByLabel("Current password").fill(fixture.password);
        await patient.getByLabel("Authenticator code").fill(authenticator(step + 1));
        await patient.getByRole("button", { name: "Disable authenticator" }).click();
        await expect(patient).toHaveURL(patientOrigin + "/sign-in");
        await signIn(patient, patientOrigin, "/dashboard", email, fixture.password);
      }
      await signIn(
        clinician,
        providerOrigin,
        "/schedule",
        fixture.emails[assignedClinician]!,
        fixture.password,
        fixture.devices[assignedClinician]!,
        fixture.totpSeeds?.[assignedClinician]
      );
      await clinician.getByRole("link", { name: "Synthetic identity review" }).click();
      await expect(clinician.getByRole("heading", { name: "Review inbox" })).toBeVisible();
      await patient.getByRole("link", { name: "Open identity review" }).click();
      await expect(patient).toHaveURL(patientOrigin + "/account/identity-review");
      await expect(
        patient.getByRole("heading", { name: "Your identity and access" })
      ).toBeVisible();
      await expect(patient.getByRole("list", { name: "Identity review progress" })).toBeVisible();
      await expect(
        patient.getByRole("listitem").filter({ hasText: "Submit reference" })
      ).toHaveAttribute("aria-current", "step");
      expect(
        await patient.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      ).toBe(true);
      const identityAudit = await new AxeBuilder({ page: patient }).include("main").analyze();
      expect(identityAudit.violations.map((v) => v.id)).toEqual([]);
      for (const width of [768, 390]) {
        await patient.setViewportSize({ width, height: 900 });
        expect(
          await patient.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
        ).toBe(true);
        const audit = await new AxeBuilder({ page: patient }).include("main").analyze();
        expect(audit.violations.map((v) => v.id)).toEqual([]);
      }
      await patient.setViewportSize({ width: 1440, height: 900 });
      expect(
        await postFromPage(patient, "/api/appointments/book", { slotId: fixture.slots.desktop!.id })
      ).toBe(403);
      const submit = async (ref: string) => {
        await patient.getByLabel("Synthetic ID reference").fill(ref);
        await patient.getByRole("button", { name: "Submit for review" }).click();
        await expect(patient.getByText("Submitted. Booking unlocks after approval.")).toBeVisible();
        await clinician.getByRole("button", { name: "Refresh queue" }).click();
        const row = clinician.getByRole("listitem").filter({ hasText: ref });
        await expect(row).toHaveCount(1);
        return row;
      };
      const initial = await submit("SYN-ID-CASE0001");
      await initial.getByRole("button", { name: "Request more information" }).click();
      const correction = clinician.getByRole("dialog", { name: "Confirm correction request" });
      await expect(correction).toBeVisible();
      await correction.getByRole("button", { name: "Keep in queue" }).click();
      await expect(initial).toHaveCount(1);
      await initial.getByRole("button", { name: "Request more information" }).click();
      await correction.getByRole("button", { name: "Confirm decision" }).click();
      await expect(initial).toHaveCount(0);
      await patient.getByRole("button", { name: "Refresh review status" }).click();
      await expect(patient.getByText(/reviewer needs more information/i)).toBeVisible();
      const revised = await submit("SYN-ID-CASE0002");
      const duplicateApplicant = await newPage();
      await signIn(
        duplicateApplicant,
        patientOrigin,
        "/dashboard",
        fixture.emails["pending-review"]!,
        fixture.password
      );
      await duplicateApplicant.goto(patientOrigin + "/account/identity-review");
      await duplicateApplicant.getByLabel("Synthetic ID reference").fill("SYN-ID-CASE0002");
      await duplicateApplicant.getByRole("button", { name: "Submit for review" }).click();
      await expect(
        duplicateApplicant.getByText("Submitted. Booking unlocks after approval.")
      ).toBeVisible();
      await clinician.getByRole("button", { name: "Refresh queue" }).click();
      const duplicateRows = clinician.getByRole("listitem").filter({ hasText: "SYN-ID-CASE0002" });
      await expect(duplicateRows).toHaveCount(2);
      for (const item of await duplicateRows.all()) {
        await expect(item.getByText(/possible duplicate reference/i)).toBeVisible();
        await expect(item.getByRole("button", { name: "Approve fixture" })).toBeDisabled();
      }
      const conflicted = await clinician.evaluate(async () =>
        (await (await fetch("/api/identity-review")).json()).data.find(
          (x: { evidenceRef: string; version: number }) =>
            x.evidenceRef === "SYN-ID-CASE0002" && x.version === 1
        )
      );
      expect(
        await postFromPage(clinician, "/api/identity-review", {
          reviewId: conflicted.reviewId,
          version: conflicted.version,
          action: "approved"
        })
      ).toBe(409);
      await duplicateRows
        .filter({ hasText: "Version 1" })
        .getByRole("button", { name: "Request more information" })
        .click();
      await clinician
        .getByRole("dialog", { name: "Confirm correction request" })
        .getByRole("button", { name: "Confirm decision" })
        .click();
      await expect(duplicateRows).toHaveCount(1);
      await expect(revised.getByRole("button", { name: "Approve fixture" })).toBeEnabled();

      for (const width of [1440, 768, 390]) {
        await clinician.setViewportSize({ width, height: 900 });
        expect(
          await clinician.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
        ).toBe(true);
        const audit = await new AxeBuilder({ page: clinician }).include("main").analyze();
        expect(audit.violations.map((v) => v.id)).toEqual([]);
      }
      await clinician.emulateMedia({ colorScheme: "dark" });
      const darkReviewAudit = await new AxeBuilder({ page: clinician }).include("main").analyze();
      expect(darkReviewAudit.violations.map((v) => v.id)).toEqual([]);
      await clinician.emulateMedia({ colorScheme: "light" });
      await revised.getByRole("button", { name: "Approve fixture" }).click();
      const approval = clinician.getByRole("dialog", { name: "Confirm fictional approval" });
      await expect(approval).toBeVisible();
      await approval.getByRole("button", { name: "Confirm decision" }).click();
      await expect(revised).toHaveCount(0);
      await duplicateApplicant.getByRole("button", { name: "Refresh review status" }).click();
      await expect(duplicateApplicant.getByText(/reviewer needs more information/i)).toBeVisible();
      await duplicateApplicant.getByLabel("Synthetic ID reference").fill("SYN-ID-CASE0002");
      await duplicateApplicant.getByRole("button", { name: "Submit for review" }).click();
      await expect(
        duplicateApplicant.getByText("Submitted. Booking unlocks after approval.")
      ).toBeVisible();
      await clinician.getByRole("button", { name: "Refresh queue" }).click();
      const claimed = clinician.getByRole("listitem").filter({ hasText: "SYN-ID-CASE0002" });
      await expect(claimed.getByText(/possible duplicate reference/i)).toBeVisible();
      await expect(claimed.getByRole("button", { name: "Approve fixture" })).toBeDisabled();
      await claimed.getByRole("button", { name: "Request more information" }).click();
      await clinician
        .getByRole("dialog", { name: "Confirm correction request" })
        .getByRole("button", { name: "Confirm decision" })
        .click();
      await duplicateApplicant.getByRole("button", { name: "Refresh review status" }).click();
      await duplicateApplicant.getByLabel("Synthetic ID reference").fill("SYN-ID-CASE0003");
      await duplicateApplicant.getByRole("button", { name: "Submit for review" }).click();
      await expect(
        duplicateApplicant.getByText("Submitted. Booking unlocks after approval.")
      ).toBeVisible();
      await clinician.getByRole("button", { name: "Refresh queue" }).click();
      const corrected = clinician.getByRole("listitem").filter({ hasText: "SYN-ID-CASE0003" });
      await expect(corrected.getByRole("button", { name: "Approve fixture" })).toBeEnabled();
      await corrected.getByRole("button", { name: "Approve fixture" }).click();
      await clinician
        .getByRole("dialog", { name: "Confirm fictional approval" })
        .getByRole("button", { name: "Confirm decision" })
        .click();
      await expect(corrected).toHaveCount(0);
      await duplicateApplicant.getByRole("button", { name: "Refresh review status" }).click();
      await expect(duplicateApplicant.getByText(/identity review approved/i)).toBeVisible();

      await expect(revised).toHaveCount(0);
      await expect(clinician.getByText("Fictional reference approved.")).toBeVisible();
      await clinician.setViewportSize({ width: 1440, height: 900 });
      await patient.getByRole("button", { name: "Refresh review status" }).click();
      await expect(patient.getByText("Identity review approved.", { exact: true })).toBeVisible();
      await patient.getByRole("link", { name: "Open appointments" }).click();
      await expect(
        patient.getByRole("button", { name: "Book appointment", exact: true })
      ).toBeVisible();
      await clinician.getByRole("link", { name: "Back to the schedule" }).click();
    } else {
      await signIn(
        patient,
        patientOrigin,
        "/dashboard",
        fixture.emails[project.name]!,
        fixture.password
      );
      await patient.getByRole("link", { name: "Book an appointment or view follow-up" }).click();
    }
    await expect(patient.getByRole("heading", { name: "Your appointments" })).toBeVisible();
    const slot = fixture.slots[project.name]!;
    const slotInput = patient.locator(`input[type="radio"][value="${slot.id}"]`);
    await expect(patient.locator("label").filter({ has: slotInput })).toContainText(
      /11:00\s*(?:a[.\s]*m[.\s]*)?WAT/i
    );
    if (race) {
      const attempts = await Promise.all([
        postFromPage(patient, "/api/appointments/book", { slotId: slot.id }),
        postFromPage(patient, "/api/appointments/book", { slotId: slot.id })
      ]);
      expect(attempts.sort()).toEqual([201, 409]);
      await patient.reload();
    } else {
      await expect(
        patient.getByRole("button", { name: "Book appointment", exact: true })
      ).toBeDisabled();
      await slotInput.check();
      await expect(patient.getByRole("heading", { name: "Your selected time" })).toBeVisible();
      await expect(
        patient.getByText("Consultation · Final availability is checked when you book.")
      ).toBeVisible();
      await patient.getByRole("button", { name: "Book appointment", exact: true }).click();
      await expect(patient.getByText("Appointment booked", { exact: false }).first()).toBeVisible();
    }
    const booked = patient.getByRole("listitem").filter({ hasText: "Reference:" });
    await expect(booked).toHaveCount(1);
    await expect(patient.getByRole("region", { name: "Current appointments" })).toBeVisible();
    await expect(patient.getByRole("region", { name: "Appointment history" })).toBeVisible();
    const reference = (await booked.innerText()).match(/Reference:\s*([0-9a-f-]{36})/i)?.[1];
    expect(reference).toBeTruthy();
    await expect(booked).toContainText("WAT");
    await expect(booked.locator("time").first()).toHaveAttribute("datetime", slot.startsAt);
    await expect(booked.getByRole("heading", { name: "Visit summary" })).toHaveCount(0);

    const duplicate = await postFromPage(patient, "/api/appointments/book", { slotId: slot.id });
    expect(duplicate).toBe(409);

    if (project.name === "desktop") {
      const otherClinician = await newPage();
      await signIn(
        otherClinician,
        providerOrigin,
        "/schedule",
        fixture.emails["other-clinician"]!,
        fixture.password,
        fixture.devices["other-clinician"]!,
        fixture.totpSeeds?.["other-clinician"]
      );
      await expect(
        otherClinician.getByRole("heading", { name: "Clinician schedule" })
      ).toBeVisible();
      await expect(otherClinician.getByRole("article").filter({ hasText: reference! })).toHaveCount(
        0
      );
      if (identityReview) {
        await expect(
          otherClinician.getByRole("link", { name: "Synthetic identity review" })
        ).toHaveCount(0);
        await otherClinician.goto(providerOrigin + "/identity-review");
        await expect(
          otherClinician.getByText("This review workspace is unavailable for your current account.")
        ).toBeVisible();
        await expect(otherClinician.getByRole("button", { name: "Approve fixture" })).toHaveCount(
          0
        );
        await otherClinician.getByRole("link", { name: "Back to the schedule" }).click();
      }
      const unassigned = await postFromPage(
        otherClinician,
        `/api/appointments/${reference}/start`,
        {}
      );
      expect(unassigned).toBe(404);
    }

    if (!identityReview) {
      await signIn(
        clinician,
        providerOrigin,
        "/schedule",
        fixture.emails[assignedClinician]!,
        fixture.password,
        fixture.devices[assignedClinician]!,
        fixture.totpSeeds?.[assignedClinician]
      );
    }
    await expect(clinician.getByRole("heading", { name: "Clinician schedule" })).toBeVisible();
    if (identityReview) {
      // The reviewer returned to an already-rendered schedule before the patient booked.
      // Refresh through the actual clinician UI, including an initially empty schedule.
      await clinician.getByRole("link", { name: "Refresh schedule" }).click();
    }
    const appointment = clinician.getByRole("article").filter({ hasText: reference! });
    await expect(appointment).toHaveCount(1);
    await expect(appointment).toContainText("WAT");
    await expect(appointment.locator("time").first()).toHaveAttribute("datetime", slot.startsAt);
    if (identityReview) {
      // A fresh registration does not silently grant the clinician consent.
      expect(await postFromPage(clinician, `/api/appointments/${reference}/start`, {})).toBe(404);
      await expect(patient.getByText("Synthetic consultation consent not granted.")).toBeVisible();
      expect(
        await postFromPage(patient, "/api/consultation-consent", {
          action: "grant",
          patientRef: randomUUID()
        })
      ).toBe(422);
      await expect(patient.getByText("Synthetic consultation consent not granted.")).toBeVisible();
      await patient.getByRole("link", { name: "Consent & sharing", exact: true }).click();
      await expect(patient).toHaveURL(patientOrigin + "/account/consents");
      await expect(patient.getByRole("heading", { name: "Consent & sharing" })).toBeVisible();
      await expect(patient.getByText("Synthetic consultation consent not granted.")).toBeVisible();
      for (const width of [1440, 768, 390]) {
        await patient.setViewportSize({ width, height: 900 });
        expect(
          await patient.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
        ).toBe(true);
        const audit = await new AxeBuilder({ page: patient }).include("main").analyze();
        expect(audit.violations.map((v) => v.id)).toEqual([]);
      }
      const grant = async () => {
        await patient.getByRole("button", { name: "Grant synthetic consultation consent" }).click();
        const grantDialog = patient.getByRole("dialog", { name: "Confirm consultation consent" });
        await grantDialog.getByRole("button", { name: "Confirm grant" }).click();
        await expect(patient.getByText("Synthetic consultation consent granted.")).toBeVisible();
      };
      await grant();
      const withdraw = patient.getByRole("button", {
        name: "Withdraw synthetic consultation consent"
      });
      await withdraw.click();
      const withdrawDialog = patient.getByRole("dialog", { name: "Confirm withdrawal" });
      await withdrawDialog.getByRole("button", { name: "Keep current permission" }).click();
      await expect(patient.getByText("Synthetic consultation consent granted.")).toBeVisible();
      await withdraw.click();
      await withdrawDialog.getByRole("button", { name: "Confirm withdrawal" }).click();
      await expect(patient.getByText("Synthetic consultation consent not granted.")).toBeVisible();
      expect(await postFromPage(clinician, `/api/appointments/${reference}/start`, {})).toBe(404);
      await grant();
      await patient.getByRole("link", { name: "Refresh permissions" }).click();
      await expect(patient.getByText("Synthetic consultation consent granted.")).toBeVisible();
      await patient.setViewportSize({ width: 1440, height: 900 });
      await patient.goto(patientOrigin + "/appointments");
      await expect(patient.getByText("Synthetic consultation consent granted.")).toBeVisible();
    }
    if (race) {
      const path = `/api/appointments/${reference}/start`;
      const attempts = await Promise.all([
        postFromPage(clinician, path, {}),
        postFromPage(clinician, path, {})
      ]);
      expect(attempts.sort()).toEqual([200, 409]);
      await clinician.reload();
    } else {
      const [startResponse] = await Promise.all([
        clinician.waitForResponse(
          (response) =>
            response.url().endsWith(`/api/appointments/${reference}/start`) &&
            response.request().method() === "POST"
        ),
        appointment.getByRole("button", { name: "Start visit", exact: true }).click()
      ]);
      expect(startResponse.status()).toBe(200);
    }
    await expect(appointment.getByText("Visit in progress", { exact: true })).toBeVisible();

    if (video) {
      await patient.reload();
      await appointment.getByRole("button", { name: "Open video" }).click();
      await expect(appointment.getByText("Waiting for the patient to join.")).toBeVisible();
      await booked.getByRole("button", { name: "Join video" }).click();
      for (const view of [booked, appointment]) {
        try {
          await expect(view.getByText("Video connected.")).toBeVisible({ timeout: 15000 });
        } catch (error) {
          console.log("Synthetic video status:", await view.getByRole("status").allTextContents());
          throw error;
        }
        await expect
          .poll(() =>
            view
              .getByLabel("Other participant")
              .evaluate((player) => (player as HTMLVideoElement).videoWidth)
          )
          .toBeGreaterThan(0);
      }
      await booked.getByRole("button", { name: "End video" }).click();
      await expect(
        appointment.getByRole("button", { name: "Sign and complete visit" })
      ).toBeVisible();
    }

    const marker = `PRIVATE FIXTURE MARKER - ${project.name}`;
    const summary = `Synthetic visit summary for the ${project.name} test.`;
    const next = `Synthetic ${project.name} next steps; no clinical advice.`;
    if (project.name === "desktop") {
      const withoutApproval = await postFromPage(
        clinician,
        `/api/appointments/${reference}/complete`,
        {
          privateNote: marker,
          patientSummary: summary,
          nextSteps: next,
          approvedForPatient: false
        }
      );
      expect(withoutApproval).toBe(422);
      await patient.reload();
      await expect(booked.getByRole("heading", { name: "Visit summary" })).toHaveCount(0);
    }
    if (race) {
      const path = `/api/appointments/${reference}/complete`;
      const body = {
        privateNote: marker,
        patientSummary: summary,
        nextSteps: next,
        approvedForPatient: true
      };
      const attempts = await Promise.all([
        postFromPage(clinician, path, body),
        postFromPage(clinician, path, body)
      ]);
      expect(attempts.sort()).toEqual([200, 409]);
    } else {
      await appointment.getByRole("textbox", { name: /^Private clinical note/i }).fill(marker);
      await appointment
        .getByRole("textbox", { name: "Patient summary", exact: true })
        .fill(summary);
      await appointment.getByRole("textbox", { name: "Next steps", exact: true }).fill(next);
      await appointment.getByRole("checkbox", { name: /reviewed/i }).check();
      await appointment.getByRole("button", { name: "Sign and complete visit" }).click();
      await expect(appointment.getByText(/visit signed|completed/i).first()).toBeVisible();
    }
    await clinician.reload();
    await expect(appointment.getByRole("button", { name: "Sign and complete visit" })).toHaveCount(
      0
    );
    await expect(appointment).toContainText(/completed/i);
    const repeat = await postFromPage(clinician, `/api/appointments/${reference}/complete`, {
      privateNote: "Replacement must not be stored.",
      patientSummary: "Replacement must not be released.",
      nextSteps: "Replacement must not be released.",
      approvedForPatient: true
    });
    expect(repeat).toBe(409);

    await patient.reload();
    await expect(booked).toContainText(reference!);
    await expect(booked.getByRole("heading", { name: "Visit summary" })).toBeVisible();
    await expect(booked.getByText(summary, { exact: true })).toBeVisible();
    await expect(booked.getByRole("heading", { name: "Next steps" })).toBeVisible();
    await expect(booked.getByText(next, { exact: true })).toBeVisible();
    expect(await patient.content()).not.toContain(marker);

    if (project.name === "desktop") {
      const otherPatient = await newPage();
      await signIn(
        otherPatient,
        patientOrigin,
        "/dashboard",
        fixture.emails["other-patient"]!,
        fixture.password
      );
      await otherPatient
        .getByRole("link", { name: "Book an appointment or view follow-up" })
        .click();
      await expect(otherPatient.getByRole("heading", { name: "Your appointments" })).toBeVisible();
      await expect(otherPatient.getByText("No appointments booked yet.")).toBeVisible();
      await expect(otherPatient.getByText(summary, { exact: true })).toHaveCount(0);
      expect(await otherPatient.content()).not.toContain(reference!);
    }
    const cookie = (await clinician.context().cookies()).find(
      (entry) => entry.name === "nelyo_provider_session_id"
    );
    expect(Boolean(cookie)).toBe(true);
    await clinician.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(clinician).toHaveURL(`${providerOrigin}/sign-in`);
    await clinician.goto(`${providerOrigin}/schedule`);
    await expect(clinician).toHaveURL(`${providerOrigin}/sign-in`);
    expect(
      (await clinician.context().cookies()).some(
        (entry) => entry.name === "nelyo_provider_session_id"
      )
    ).toBe(false);
    const api = loopbackOrigin(process.env.NELYO_API_BASE_URL, "API");
    const revoked = await fetch(`${api}/api/session/context`, {
      headers: { "x-nelyo-session": cookie!.value }
    });
    expect([401, 403]).toContain(revoked.status);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
