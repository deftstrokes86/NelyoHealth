import { AxeBuilder } from "@axe-core/playwright";
import { createHmac } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test, type Page, type BrowserContext } from "@playwright/test";
import { createDatabasePool } from "../../packages/database/src/index.js";
test("batch inventory operations screens: supplier, alerts, physical count, reconciliation and transfer", async ({
  browser
}) => {
  const fixture = JSON.parse(await readFile(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE!, "utf8")),
    origin = process.env.NELYO_TEST_PROVIDER_ORIGIN!,
    single = process.env.NELYO_TEST_SINGLE_STORE === "1";
  const pool = createDatabasePool(),
    contexts: BrowserContext[] = [];
  async function login(path: string, actor: { email: string; seed: string }) {
    const ctx = await browser.newContext({
      viewport: single ? { width: 390, height: 844 } : { width: 1440, height: 900 }
    });
    contexts.push(ctx);
    const page = await ctx.newPage();
    await page.goto(origin + path);
    await page.getByLabel("Email address").fill(actor.email);
    await page.getByLabel("Password", { exact: true }).fill(fixture.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    const input = page.getByLabel("Authenticator code");
    await expect(input).toBeVisible();
    const n = Buffer.alloc(8);
    n.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
    const h = createHmac("sha1", Buffer.from(actor.seed, "hex")).update(n).digest();
    await input.fill(
      String((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1000000).padStart(6, "0")
    );
    await page.getByRole("button", { name: "Verify authenticator" }).click();
    return page;
  }
  const sku = "SYN-MED-ADVANCED",
    source = fixture.pharmacyFixture.lanes.desktop.branch;
  async function catalog(page: Page, code = sku) {
    await page.getByLabel("Medication SKU", { exact: true }).fill(code);
    await page.getByLabel("Strength").fill("SYN-Strength");
    await page.getByLabel("Dosage form").fill("SYN-Tablet");
    await page.getByLabel("On-hand units").fill("0");
    await page.getByLabel("Unit price in kobo").fill("200000");
    await page.getByRole("button", { name: "Save stock" }).click();
    await expect(page.getByRole("button", { name: "Edit " + code, exact: true })).toBeVisible();
  }
  const panel = (p: Page) =>
    p
      .locator("section")
      .filter({ has: p.getByRole("heading", { name: "Batch inventory control", exact: true }) });
  try {
    const pharmacist = await login("/pharmacy-workspace", fixture.pharmacyFixture.lanes.desktop);
    await catalog(pharmacist);
    await catalog(pharmacist, "SYN-MED-UX-EXTRA");
    let destination: Page | undefined;
    if (!single) {
      destination = await login("/pharmacy-workspace", fixture.pharmacyFixture.lanes.tablet);
      await catalog(destination);
    }
    const operations = await login(
        "/pharmacy-operations",
        fixture.pharmacyFixture.lanes.desktop.operations
      ),
      p = panel(operations);
    await operations
      .getByRole("navigation", { name: "Pharmacy work areas" })
      .getByRole("button", { name: "Batch controls" })
      .click();
    await expect(
      operations.getByRole("heading", { name: "Inventory", exact: true })
    ).not.toBeVisible();
    await p
      .getByRole("navigation", { name: "Inventory work areas" })
      .getByRole("button", { name: "Stock health" })
      .click();
    await p.getByLabel("Search stock and batches").fill("no-such-medication");
    await expect(p.getByText("No stock matches these filters.")).toBeVisible();
    await p.getByLabel("Search stock and batches").fill("");
    await p.getByLabel("Select inventory " + sku).check();
    await p.getByLabel("Select inventory SYN-MED-UX-EXTRA").check();
    await p.getByLabel("Bulk reorder threshold").fill("2");
    await expect(p.getByRole("button", { name: "Apply bulk reorder threshold" })).toBeDisabled();
    await p.getByLabel("Confirm threshold update for selected SKUs.").check();
    await p.getByRole("button", { name: "Apply bulk reorder threshold" }).click();
    await expect(p.getByText("Inventory command recorded: updated · 2 items")).toBeVisible();
    const points = await pool.query(
      "SELECT reorder_point FROM nelyo_marketplace.synthetic_inventory WHERE branch_id=$1",
      [source]
    );
    expect(points.rows.map((x) => x.reorder_point)).toEqual([2, 2]);
    await p
      .getByRole("navigation", { name: "Inventory work areas" })
      .getByRole("button", { name: "All inventory" })
      .click();
    await p.getByLabel("Fictional supplier name").fill("SYN-Test Supplier");
    await p.getByLabel("Supplier reference").fill("SYN-SUP-TEST");
    const [supplierResponse] = await Promise.all([
      operations.waitForResponse(
        (r) => r.url().endsWith("/api/pharmacy-operations") && r.request().method() === "POST"
      ),
      p.getByRole("button", { name: "Add supplier" }).click()
    ]);
    expect(supplierResponse.status(), "Supplier save status").toBe(200);
    expect((await supplierResponse.json()).data?.state).toBe("added");

    await expect(p.getByText(/SYN-Test Supplier · SYN-SUP-TEST · active/)).toBeVisible();
    await p.getByLabel("Receipt batch code").fill("SYN-TEST-LOT");
    const expires = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
    await p.getByLabel("Receipt expiry").fill(expires);
    await p.getByLabel(/Receipt supplier/).selectOption({ label: "SYN-Test Supplier" });
    await p.getByLabel("Receipt quantity").fill("4");
    const [receiptResponse] = await Promise.all([
      operations.waitForResponse(
        (r) => r.url().endsWith("/api/pharmacy-operations") && r.request().method() === "POST"
      ),
      p.getByRole("button", { name: "Record batch receipt" }).click()
    ]);
    expect(receiptResponse.status(), "Receipt save status").toBe(200);

    await expect(p.getByText(/SYN-MED-ADVANCED: 4 available.*4 near expiry/)).toBeVisible();
    await p.getByLabel("Low-stock threshold").fill("5");
    await p.getByRole("button", { name: "Set reorder threshold" }).click();
    await expect(
      p
        .locator("li")
        .filter({ hasText: /SYN-MED-ADVANCED: 4 available/ })
        .getByText("Low-stock alert", { exact: true })
    ).toBeVisible();
    await p.getByLabel("Observed physical count").fill("3");
    await p.getByLabel(/Count reason/).selectOption("variance");
    await p.getByRole("button", { name: "Submit stocktake" }).click();
    await expect(p.getByText(/expected 4, observed 3 · pending/)).toBeVisible();
    const review = panel(pharmacist);
    await review.getByRole("button", { name: "Refresh batch ledger" }).click();
    await review.getByRole("button", { name: "Approve count reconciliation" }).click();
    await expect(review.getByText(/expected 4, observed 3 · reconciled/)).toBeVisible();
    await p.getByRole("button", { name: "Refresh batch ledger" }).click();
    await expect(p.getByText(/SYN-TEST-LOT.*3 on hand/)).toBeVisible();
    if (destination) {
      await p.getByLabel("Transfer quantity").fill("2");
      await p.getByRole("button", { name: "Record transfer dispatch" }).click();
      await expect(p.getByText(/SYN-TEST-LOT · 2 units · in-transit/)).toBeVisible();
      const dest = panel(destination);
      await dest.getByRole("button", { name: "Refresh batch ledger" }).click();
      await dest.getByRole("button", { name: "Confirm physical transfer receipt" }).click();
      await expect(dest.getByText(/SYN-TEST-LOT · 2 units · received/)).toBeVisible();
      await expect(dest.getByText(/SYN-TEST-LOT.*2 on hand/)).toBeVisible();
      await p.getByRole("button", { name: "Refresh batch ledger" }).click();
      await expect(p.getByText(/SYN-TEST-LOT · 2 units · received/)).toBeVisible();
    } else {
      await expect(p.getByText(/Standalone pharmacies do not need transfers/)).toBeVisible();
      const owner = await login("/pharmacy-management", fixture.pharmacyFixture.owner);
      await expect(owner.getByText(/1 branches ·/)).toBeVisible();
    }
    await p.getByLabel("Receipt batch code").fill("SYN-UX-LOT");
    await p.getByLabel("Receipt expiry").fill(expires);
    await p.getByLabel(/Receipt supplier/).selectOption({ label: "SYN-Test Supplier" });
    await p.getByLabel("Receipt quantity").fill("1");
    await p.getByRole("button", { name: "Record batch receipt" }).click();
    await expect(p.getByLabel("Select batch SYN-UX-LOT")).toBeVisible();
    await p.getByLabel("Select batch SYN-TEST-LOT").check();
    await p.getByLabel("Select batch SYN-UX-LOT").check();
    await expect(
      p.getByRole("button", { name: "Quarantine selected batches", exact: true })
    ).toBeDisabled();
    await p.getByLabel("Confirm quarantine for these selected batches.").check();
    await p.getByRole("button", { name: "Quarantine selected batches", exact: true }).click();
    await expect(p.getByText("Inventory command recorded: quarantined · 2 items")).toBeVisible();

    await expect(p.getByText(/SYN-TEST-LOT.*quarantined/)).toBeVisible();
    await p.getByRole("button", { name: "Disable SYN-Test Supplier" }).click();
    await expect(p.getByText(/SYN-Test Supplier · SYN-SUP-TEST · inactive/)).toBeVisible();
    const totals = (
      await pool.query(
        "SELECT i.on_hand,i.reserved,COALESCE(sum(b.on_hand),0)::int AS batch_total FROM nelyo_marketplace.synthetic_inventory i JOIN nelyo_marketplace.synthetic_inventory_batch b ON b.inventory_id=i.inventory_id WHERE i.branch_id=$1 AND i.sku=$2 GROUP BY i.inventory_id",
        [source, sku]
      )
    ).rows[0];
    expect(totals.on_hand).toBe(single ? 4 : 2);
    expect(totals.on_hand).toBe(totals.batch_total);
    expect(totals.reserved).toBe(0);
    expect(
      await operations.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
    ).toBe(true);
    const accessibility = await new AxeBuilder({ page: operations })
      .include(".pharmacy-console")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(
      accessibility.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.target)
      }))
    ).toEqual([]);
    const screenshot = process.env.NELYO_UX_SCREENSHOT_PATH;
    if (screenshot)
      await operations.screenshot({ path: screenshot, fullPage: true, animations: "disabled" });
    console.log(
      "Advanced inventory browser: supplier, receipt, low-stock alert, independent count, " +
        (single ? "standalone branch" : "transfer and receipt") +
        ", quarantine, supplier disable and ledger readback."
    );
  } finally {
    for (const c of contexts) await c.close();
    await pool.end();
  }
});
