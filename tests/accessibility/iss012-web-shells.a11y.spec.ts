import { AxeBuilder } from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import {
  expectNoBrowserGuardFailures,
  expectNoProtectedSentinels,
  expectNoViewportOverflow,
  installBrowserGuards
} from "../helpers/browser-assertions.js";

const expectedHeadingByProject: Record<string, string> = {
  "patient-shell-a11y": "Patient Web Shell",
  "provider-shell-a11y": "Care, connected through your work.",
  "organization-shell-a11y": "One clear place to coordinate your team.",
  "admin-shell-a11y": "A clearer view of what needs attention."
};

test.describe("ISS-012 Next.js web shell accessibility smoke", () => {
  test("passes shell-level accessibility assertions", async ({ page }, testInfo) => {
    const expectedHeading = expectedHeadingByProject[testInfo.project.name];
    test.skip(
      !expectedHeading,
      `ISS-012 shell accessibility smoke requires shell project names, got '${testInfo.project.name}'.`
    );

    const guards = installBrowserGuards(page, testInfo);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: expectedHeading })).toBeVisible();
    if (testInfo.project.name.startsWith("patient-")) {
      await expect(page.getByText("This shell is synthetic-only", { exact: false })).toBeVisible();
      await expect(page.getByText("Phase 2 Foundation")).toBeVisible();
    } else {
      await expect(page.getByText("Professional access", { exact: true })).toBeVisible();
      await expect(page.getByText("Phase 2 Foundation")).toHaveCount(0);
      await expect(page.locator("nav[aria-label*='scaffold']")).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Choose your workspace" })).toBeVisible();
    }

    await expectNoViewportOverflow(page);
    await expectNoProtectedSentinels(page);

    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
    await expectNoBrowserGuardFailures(guards);
  });
});
