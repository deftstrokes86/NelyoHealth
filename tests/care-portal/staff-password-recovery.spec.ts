import { AxeBuilder } from "@axe-core/playwright";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
for (const role of [
  "pharmacist",
  "clinician",
  "pharmacyOperations",
  "pharmacyManagement"
] as const) {
  test(
    "professional password recovery through existing verified contact and authenticator: " + role,
    async ({ page }, { project }) => {
      test.skip(
        process.env.NELYO_TEST_STAFF_PASSWORD_RECOVERY !== "1",
        "local synthetic recovery only"
      );
      const fixture = JSON.parse(
        await readFile(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE!, "utf8")
      );
      test.skip(
        role !== "pharmacist" && project.name !== "desktop",
        "shared responsive recovery already exercised by pharmacist"
      );
      const lane = fixture.pharmacyFixture.lanes[project.name];
      const login =
        role === "clinician"
          ? { email: fixture.emails.clinician, seed: fixture.totpSeeds.clinician }
          : role === "pharmacyOperations"
            ? lane.operations
            : role === "pharmacyManagement"
              ? fixture.pharmacyFixture.owner
              : lane;
      const route =
        role === "clinician"
          ? "/sign-in"
          : role === "pharmacyManagement"
            ? "/pharmacy-management"
            : role === "pharmacyOperations"
              ? "/pharmacy-operations"
              : "/pharmacy-workspace";
      const verifyButton = role === "clinician" ? "Verify and sign in" : "Verify authenticator";
      const origin = process.env.NELYO_TEST_PROVIDER_ORIGIN!;
      const seed = Buffer.from(login.seed, "hex");
      const otp = (step: number) => {
        const counter = Buffer.alloc(8);
        counter.writeBigUInt64BE(BigInt(step));
        const d = createHmac("sha1", seed).update(counter).digest();
        return String((d.readUInt32BE(d[d.length - 1]! & 15) & 0x7fffffff) % 1000000).padStart(
          6,
          "0"
        );
      };
      const secondary = randomUUID() + "@example.invalid",
        replacement = "New-fixture-" + randomUUID();
      async function mail(template: string) {
        const entries = (await readFile(process.env.NELYO_SYNTHETIC_AUTH_MAIL_FILE!, "utf8"))
          .trim()
          .split("\n")
          .map((x) => JSON.parse(x));
        const entry = entries.find((x) => x.template === template && x.to === secondary);
        expect(entry?.verificationCode).toMatch(/^[A-Za-z0-9_-]{43}$/);
        return entry.verificationCode as string;
      }
      await page.goto(origin + route);
      await page.getByLabel("Email address").fill(login.email);
      await page.getByLabel("Password", { exact: true }).fill(fixture.password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page.getByLabel("Authenticator code").fill(otp(Math.floor(Date.now() / 30000) - 1));
      await page.getByRole("button", { name: verifyButton }).click();
      await page.getByText("Account preferences", { exact: true }).click();
      await page.getByText("Contact methods", { exact: true }).click();
      const contact = page.locator(".nh-staff-contact").filter({ hasText: "Contact methods" });
      await contact.getByLabel("Secondary email address").fill(secondary);
      await contact.getByLabel("Current account password").fill(fixture.password);
      await contact.getByRole("button", { name: "Request verification code" }).click();
      await expect(contact.getByLabel("Contact verification code")).toBeVisible();
      await contact
        .getByLabel("Contact verification code")
        .fill(await mail("verify-staff-secondary-contact"));
      await contact.getByRole("button", { name: "Verify secondary email" }).click();
      await expect(
        contact.getByText("Secondary email verified. Your sign-in address has not changed.")
      ).toBeVisible();
      await page.getByRole("button", { name: "Sign out", exact: true }).click();
      await page.getByRole("link", { name: "Recover password" }).click();
      await page.getByLabel("Work sign-in email").fill(login.email);
      await page.getByLabel("Verified secondary email").fill(secondary);
      await page.getByRole("button", { name: "Request recovery code" }).click();
      await expect(page.getByText(/If your details match/)).toBeVisible();
      const token = await mail("staff-password-recovery");
      await page.getByLabel("Recovery email code").fill(token);
      const step = Math.floor(Date.now() / 30000);
      await page.getByLabel("Authenticator code").fill(otp(step));
      await page.getByLabel("New password", { exact: true }).fill(replacement);
      await page.getByLabel("Confirm new password").fill(replacement);
      const audit = await new AxeBuilder({ page }).include("main").analyze();
      expect(audit.violations.map((v) => v.id)).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      ).toBe(true);
      await page.getByRole("button", { name: "Change password" }).click();
      await expect(page.getByText(/Password changed/)).toBeVisible();
      await page.getByRole("link", { name: "Return to sign in" }).click();
      await page.getByLabel("Email address").fill(login.email);
      await page.getByLabel("Password", { exact: true }).fill(fixture.password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(
        page.getByText(
          role === "clinician"
            ? "We couldn’t sign you in. Check your credentials and clinician access."
            : "Action not accepted."
        )
      ).toBeVisible();
      await page.getByLabel("Password", { exact: true }).fill(replacement);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await page
        .getByLabel("Authenticator code")
        .fill(otp(Math.max(step + 1, Math.floor(Date.now() / 30000))));
      await page.getByRole("button", { name: verifyButton }).click();
      await expect(page.getByText("Account preferences", { exact: true })).toBeVisible();
    }
  );
}
