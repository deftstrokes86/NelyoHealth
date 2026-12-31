import { AxeBuilder } from "@axe-core/playwright";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
test("professional authenticator recovery through real pharmacy workspace", async ({
  page: pharmacist
}, { project }) => {
  test.skip(process.env.NELYO_TEST_STAFF_RECOVERY !== "1", "local synthetic recovery only");
  const fixture = JSON.parse(await readFile(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE!, "utf8"));
  const login = fixture.pharmacyFixture.lanes[project.name];
  const providerOrigin = process.env.NELYO_TEST_PROVIDER_ORIGIN!;
  const otp = (seed: Buffer, step: number) => {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(step));
    const digest = createHmac("sha1", seed).update(counter).digest();
    return String(
      (digest.readUInt32BE(digest[digest.length - 1]! & 15) & 0x7fffffff) % 1000000
    ).padStart(6, "0");
  };
  const oldSeed = Buffer.from(login.seed, "hex");
  await pharmacist.goto(providerOrigin + "/pharmacy-workspace");
  await expect(pharmacist.getByLabel("Email address")).toBeVisible();
  await pharmacist.getByLabel("Email address").fill(login.email);
  await pharmacist.getByLabel("Password", { exact: true }).fill(fixture.password);
  await pharmacist.getByRole("button", { name: "Sign in", exact: true }).click();
  // Keep the fixture's accepted TOTP step strictly increasing.
  const step = Math.floor(Date.now() / 30000);
  await pharmacist.getByLabel("Authenticator code").fill(otp(oldSeed, step));
  await pharmacist.getByRole("button", { name: "Verify authenticator" }).click();
  await pharmacist.getByText("Account preferences", { exact: true }).click();
  await pharmacist.getByText("Authenticator recovery", { exact: true }).click();
  const recovery = pharmacist.getByRole("region", { name: "Authenticator recovery" });
  await recovery.getByLabel("Current password").fill(fixture.password);
  await recovery.getByLabel("Fresh authenticator code").fill(otp(oldSeed, step + 1));
  await recovery.getByRole("button", { name: "Create backup codes" }).click();
  const codes = recovery.getByRole("list", { name: "One-time backup codes" }).getByRole("listitem");
  await expect(codes).toHaveCount(8);
  const proof = (await codes.first().textContent())!.trim();
  expect(proof).toMatch(/^[a-f0-9]{32}$/);
  const audit = await new AxeBuilder({ page: pharmacist }).include(".nh-staff-contact").analyze();
  expect(audit.violations.map((v) => v.id)).toEqual([]);
  expect(await recovery.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

  await recovery.getByRole("button", { name: "Hide backup codes" }).click();
  await expect(codes).toHaveCount(0);
  await pharmacist.getByRole("button", { name: "Sign out", exact: true }).click();
  await pharmacist.getByLabel("Email address").fill(login.email);
  await pharmacist.getByLabel("Password", { exact: true }).fill(fixture.password);
  await pharmacist.getByRole("button", { name: "Sign in", exact: true }).click();
  await pharmacist.getByRole("button", { name: "Use a backup code" }).click();
  await pharmacist.getByLabel("Backup code", { exact: true }).fill(proof);
  await pharmacist.getByRole("button", { name: "Verify authenticator" }).click();
  await pharmacist.getByText("Account preferences", { exact: true }).click();
  await pharmacist.getByText("Authenticator recovery", { exact: true }).click();
  await recovery.getByLabel("Current password").fill(fixture.password);
  await recovery.getByRole("button", { name: "Set up replacement authenticator" }).click();
  await expect(recovery.getByLabel("New authenticator setup key")).toBeVisible();
  await recovery.getByLabel("Current password").fill(fixture.password);
  await recovery.getByRole("button", { name: "Cancel replacement" }).click();
  await expect(recovery.getByText(/Replacement cancelled/)).toBeVisible();
  await expect(recovery.getByLabel("New authenticator setup key")).toHaveCount(0);
  await recovery.getByLabel("Current password").fill(fixture.password);
  await recovery.getByRole("button", { name: "Set up replacement authenticator" }).click();
  const secret = (await recovery.getByLabel("New authenticator setup key").textContent())!.trim();
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("");
  const seed = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  await recovery.getByLabel("Current password").fill(fixture.password);
  const newStep = Math.floor(Date.now() / 30000);
  await recovery.getByLabel("New authenticator code").fill(otp(seed, newStep));
  await recovery.getByRole("button", { name: "Confirm replacement" }).click();
  await expect(pharmacist.getByLabel("Email address")).toBeVisible();
  await pharmacist.getByLabel("Email address").fill(login.email);
  await pharmacist.getByLabel("Password", { exact: true }).fill(fixture.password);
  await pharmacist.getByRole("button", { name: "Sign in", exact: true }).click();
  await pharmacist.getByLabel("Authenticator code").fill(otp(seed, newStep + 1));
  await pharmacist.getByRole("button", { name: "Verify authenticator" }).click();
  await expect(pharmacist.getByRole("button", { name: "Refresh workspace" })).toBeVisible();
});
