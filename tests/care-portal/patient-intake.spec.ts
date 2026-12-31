import { createDatabasePool } from "../../packages/database/src/index.js";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
function code(seed: string) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", Buffer.from(seed, "hex")).update(counter).digest();
  return String((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(6, "0");
}
async function post(page: Page, path: string, payload: unknown) {
  return page.evaluate(
    async ({ path, payload }) =>
      (
        await fetch(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload)
        })
      ).status,
    { path, payload }
  );
}
test("verified personal profile, explicit intake sharing, clinician routing and booking boundary", async ({
  browser
}, { project }) => {
  test.skip(project.name !== "desktop", "single dedicated fixture");
  test.setTimeout(90_000);
  const fixture = JSON.parse(await readFile(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE!, "utf8"));
  const patientOrigin = process.env.NELYO_TEST_PATIENT_ORIGIN!,
    providerOrigin = process.env.NELYO_TEST_PROVIDER_ORIGIN!;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }),
    clinicianContext = await browser.newContext({ viewport: { width: 1440, height: 900 } }),
    emergencyContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true
    });
  for (const c of [context, clinicianContext, emergencyContext])
    await c.route("**/*", (r) =>
      [patientOrigin, providerOrigin].includes(new URL(r.request().url()).origin)
        ? r.continue()
        : r.abort()
    );
  const patient = await context.newPage(),
    reviewer = await clinicianContext.newPage(),
    urgent = await emergencyContext.newPage();
  async function login(page: Page, origin: string, email: string, seed?: string) {
    await page.goto(origin + "/sign-in");
    await page.getByLabel(/email address/i).fill(email);
    await page.locator("input[autocomplete=current-password]").fill(fixture.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    if (seed) {
      await page.getByRole("textbox", { name: /authenticator code/i }).fill(code(seed));
      await page.getByRole("button", { name: "Verify and sign in" }).click();
      await expect(page).toHaveURL(origin + "/schedule");
    } else await expect(page).toHaveURL(origin + "/dashboard");
  }
  async function setup(page: Page, ref: string, urgency: string) {
    await page.goto(patientOrigin + "/care-intake");
    await expect(page.getByRole("heading", { name: "Care profile" })).toBeVisible();
    const rail = page.getByRole("list", { name: "Care intake progress" });
    await expect(rail).toBeVisible();
    await expect(rail.locator('[aria-current="step"]')).toContainText("Care profile");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true
    );
    const emergency = page.getByRole("link", { name: "Open emergency guidance" });
    expect(await emergency.getAttribute("href")).toBe("/emergency");
    expect((await emergency.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await page.getByLabel("Synthetic preferred name").fill("SYN-Test Patient");
    await page.getByLabel("Preferred language").selectOption("Igbo");
    await page.getByLabel(/I explicitly agree/).check();
    await page.getByRole("button", { name: "Save care profile" }).click();
    await expect(page.getByRole("heading", { name: "Structured intake" })).toBeVisible();
    await expect(rail.locator('[aria-current="step"]')).toContainText("Structured intake");
    await page.getByLabel("Synthetic intake reference").fill(ref);
    await page.getByLabel("Patient-reported urgency").selectOption(urgency);
    await page.getByLabel(/I authorize sharing/).check();
    await page.getByRole("button", { name: "Submit for review" }).click();
    await expect(page.getByText("Synthetic intake submitted.", { exact: true })).toBeVisible();
    await expect(rail.locator('[aria-current="step"]')).toContainText("Review status");
  }
  try {
    await login(patient, patientOrigin, fixture.emails.desktop);
    await patient.goto(patientOrigin + "/account");
    const profileLink = patient.getByRole("link", { name: "Open care profile" });
    await expect(profileLink).toHaveAttribute("href", "/care-intake#profile");
    await profileLink.click();
    await expect(patient.getByRole("heading", { name: "Profile and care intake" })).toBeVisible();
    await patient.goto(patientOrigin + "/appointments");
    await expect(patient.getByRole("link", { name: "Open profile and intake" })).toBeVisible();
    expect(
      await post(patient, "/api/appointments/book", { slotId: fixture.slots.desktop.id })
    ).toBe(403);
    const apiOrigin = process.env.NELYO_API_BASE_URL!;
    const session = (await context.cookies()).find((c) => c.name === "nelyo_session_id")?.value;
    expect(session).toBeTruthy();
    const direct = (path: string, body?: unknown) =>
      fetch(apiOrigin + path, {
        method: body ? "POST" : "GET",
        headers: { "x-nelyo-session": session!, "content-type": "application/json" },
        body: body ? JSON.stringify(body) : undefined
      });
    expect((await direct("/api/local-patient-intake/reviewer")).status).toBe(401);
    expect(
      (
        await direct("/api/appointments", {
          slotId: fixture.slots.desktop.id,
          appointmentType: "general"
        })
      ).status
    ).toBe(403);
    expect(
      (
        await direct("/api/local-patient-intake/patient/profile", {
          preferredName: "SYN-Other",
          preferredLanguage: "English",
          acceptProfileConsent: true,
          patientId: "forged"
        })
      ).status
    ).toBe(400);
    await setup(patient, "SYN-INTAKE-ROUTINE1", "routine");
    await patient.goto(patientOrigin + "/account/consents");
    await expect(patient.getByText("Intake sharing authorized", { exact: true })).toBeVisible();
    await patient.getByRole("link", { name: "Review or withdraw intake sharing" }).click();
    await expect(patient.getByRole("heading", { name: "Profile and care intake" })).toBeVisible();
    expect(
      await post(patient, "/api/care-intake", {
        action: "profile",
        command: {
          preferredName: "SYN-Updated",
          preferredLanguage: "Yoruba",
          acceptProfileConsent: true
        }
      })
    ).toBe(200);
    const profileAgain = await direct("/api/local-patient-intake/patient");
    expect((await profileAgain.json()).data.profile.preferredLanguage).toBe("Yoruba");

    expect(
      await post(patient, "/api/appointments/book", { slotId: fixture.slots.desktop.id })
    ).toBe(403);
    expect(
      (
        await direct("/api/appointments", {
          slotId: fixture.slots.desktop.id,
          appointmentType: "general"
        })
      ).status
    ).toBe(403);
    expect(
      await post(patient, "/api/care-intake", {
        action: "submit",
        command: {
          fixtureRef: "SYN-INTAKE-STALEREF",
          reason: "general-concern",
          urgency: "routine",
          communication: "unsure",
          shareWithReviewer: true,
          version: 0
        }
      })
    ).toBe(409);
    await login(urgent, patientOrigin, fixture.emails["other-patient"]);
    await setup(urgent, "SYN-INTAKE-URGENT01", "emergency-or-unsure");
    await expect(urgent.getByText(/Immediate external emergency guidance/)).toBeVisible();
    expect(await post(urgent, "/api/appointments/book", { slotId: fixture.slots.desktop.id })).toBe(
      403
    );
    expect(
      await post(urgent, "/api/care-intake", {
        action: "submit",
        command: {
          fixtureRef: "SYN-INTAKE-DOWNGRD1",
          reason: "general-concern",
          urgency: "routine",
          communication: "unsure",
          shareWithReviewer: true,
          version: 1
        }
      })
    ).toBe(409);
    const otherStatus = await direct("/api/local-patient-intake/patient");
    expect(JSON.stringify(await otherStatus.json())).not.toContain("SYN-INTAKE-URGENT01");
    await login(reviewer, providerOrigin, fixture.emails.clinician, fixture.totpSeeds.clinician);
    await expect(reviewer.getByRole("link", { name: "Synthetic intake review" })).toBeVisible();
    await reviewer.getByRole("link", { name: "Synthetic intake review" }).click();
    await expect(reviewer.getByRole("heading", { name: "Assigned intake inbox" })).toBeVisible();
    const emergencyRow = reviewer.getByRole("listitem").filter({ hasText: "SYN-INTAKE-URGENT01" });
    await expect(emergencyRow).toBeVisible();
    await expect(
      emergencyRow.getByRole("button", { name: "Clear routine fixture for rehearsal" })
    ).toHaveCount(0);
    const routine = reviewer.getByRole("listitem").filter({ hasText: "SYN-INTAKE-ROUTINE1" });
    await expect(routine).toBeVisible();
    for (const width of [1440, 768, 390]) {
      await reviewer.setViewportSize({ width, height: 900 });
      expect(
        await reviewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      ).toBe(true);
      const audit = await new AxeBuilder({ page: reviewer }).include("main").analyze();
      expect(audit.violations.map((v) => v.id)).toEqual([]);
    }
    await routine.getByRole("button", { name: "Clear routine fixture for rehearsal" }).click();
    const dialog = reviewer.getByRole("dialog", { name: "Confirm routine fixture decision" });
    await dialog.getByRole("button", { name: "Keep in queue" }).click();
    await expect(routine).toHaveCount(1);
    await routine.getByRole("button", { name: "Clear routine fixture for rehearsal" }).click();
    await dialog.getByRole("button", { name: "Confirm decision" }).click();
    await expect(routine).toHaveCount(0);
    await reviewer.setViewportSize({ width: 1440, height: 900 });
    await patient.getByRole("button", { name: "Refresh review status" }).click();
    await expect(patient.getByRole("link", { name: "Return to routine booking" })).toBeVisible();
    await patient.getByRole("button", { name: "Withdraw intake sharing" }).click();
    await expect(patient.getByText("Sharing withdrawn; routine booking unavailable")).toBeVisible();
    await patient.goto(patientOrigin + "/account/consents");
    await expect(patient.getByText("Intake sharing not authorized", { exact: true })).toBeVisible();
    await patient.getByRole("link", { name: "Review or withdraw intake sharing" }).click();
    await expect(patient.getByText("Sharing withdrawn; routine booking unavailable")).toBeVisible();
    expect(
      await post(patient, "/api/appointments/book", { slotId: fixture.slots.desktop.id })
    ).toBe(403);
    await patient.getByLabel("Synthetic intake reference").fill("SYN-INTAKE-ROUTINE2");
    await patient.getByLabel("Patient-reported urgency").selectOption("routine");
    await patient.getByLabel(/I authorize sharing/).check();
    await patient.getByRole("button", { name: "Submit for review" }).click();
    await reviewer.getByRole("button", { name: "Refresh intake queue" }).click();
    const revised = reviewer.getByRole("listitem").filter({ hasText: "SYN-INTAKE-ROUTINE2" });
    await expect(revised).toBeVisible();
    await revised.getByRole("button", { name: "Clear routine fixture for rehearsal" }).click();
    await reviewer
      .getByRole("dialog", { name: "Confirm routine fixture decision" })
      .getByRole("button", { name: "Confirm decision" })
      .click();
    await expect(revised).toHaveCount(0);
    expect(
      await post(patient, "/api/appointments/book", { slotId: fixture.slots.desktop.id })
    ).toBe(201);
    const db = createDatabasePool();
    try {
      const count = await db.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM nelyo_patient.patient_profile p JOIN nelyo_identity.user_account a ON a.person_id=p.person_ref WHERE a.login_email=$1 AND p.organization_ref=$2`,
        [fixture.emails.desktop, fixture.organizationId]
      );
      expect(count.rows[0].count).toBe(1);
      const history = await db.query<{ state: string }>(
        "SELECT h.state FROM nelyo_patient.synthetic_intake_history h JOIN nelyo_patient.synthetic_intake i ON i.intake_id=h.intake_id JOIN nelyo_identity.user_account a ON a.id=i.account_id WHERE a.login_email=$1 ORDER BY h.version",
        [fixture.emails.desktop]
      );
      expect(history.rows.map((x) => x.state)).toEqual([
        "pending-review",
        "cleared-for-rehearsal",
        "withdrawn",
        "pending-review",
        "cleared-for-rehearsal"
      ]);
      const audit = await db.query(
        "SELECT safe_details FROM nelyo_foundation.audit_event WHERE command_name LIKE 'local-intake.%'"
      );
      const encoded = JSON.stringify(audit.rows);
      expect(encoded).not.toContain("SYN-INTAKE-ROUTINE1");
      expect(encoded).not.toContain("SYN-Updated");
    } finally {
      await db.end();
    }
    const unassignedContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      await unassignedContext.route("**/*", (r) =>
        [patientOrigin, providerOrigin].includes(new URL(r.request().url()).origin)
          ? r.continue()
          : r.abort()
      );
      const unassigned = await unassignedContext.newPage();
      await login(
        unassigned,
        providerOrigin,
        fixture.emails["other-clinician"],
        fixture.totpSeeds["other-clinician"]
      );
      await expect(unassigned.getByRole("link", { name: "Synthetic intake review" })).toHaveCount(
        0
      );
      await unassigned.goto(providerOrigin + "/intake-review");
      await expect(
        unassigned
          .getByRole("alert")
          .filter({ hasText: "Intake review unavailable to this account." })
      ).toBeVisible();
      await expect(
        unassigned.getByRole("button", { name: "Clear routine fixture for rehearsal" })
      ).toHaveCount(0);
      await expect(unassigned.getByText("SYN-INTAKE-URGENT01")).toHaveCount(0);
      await unassigned.getByRole("link", { name: "Back to clinician schedule" }).click();
      await expect(unassigned.getByRole("heading", { name: "Clinician schedule" })).toBeVisible();
    } finally {
      await unassignedContext.close();
    }
    console.log(
      "Intake UI/API/DB: profile continuity, consent, emergency routing, no self-downgrade, reviewer authorization, withdrawal, audited history and gated booking passed."
    );
  } finally {
    await context.close();
    await clinicianContext.close();
    await emergencyContext.close();
  }
});
