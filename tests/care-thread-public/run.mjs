import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
if (process.env.NELYO_DEPLOYMENT_ENV !== "local" || process.env.RENDER)
  throw Error("Local UI rehearsal only");
const web = "http://127.0.0.1:4397",
  root = process.cwd(),
  child = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4397"],
    {
      cwd: join(root, "apps/patient-web"),
      env: { ...process.env, HOST: "127.0.0.1" },
      stdio: ["ignore", "ignore", "inherit"]
    }
  );
let browser;
try {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(web)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce"
    }),
    page = await context.newPage();
  await page.goto(web);
  await page.getByRole("heading", { name: "Care, without losing the thread.", level: 1 }).waitFor();
  assert.equal(await page.locator("main").count(), 1);
  assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1);
  const tablist = page.getByRole("tablist", { name: "Choose your care pathway" }),
    personal = tablist.getByRole("tab", { name: "For my own care" }),
    support = tablist.getByRole("tab", { name: "For someone I support" });
  assert.equal(await personal.getAttribute("aria-selected"), "true");
  await support.click();
  await page.getByRole("heading", { name: "Be there, from wherever you are." }).waitFor();
  assert.equal(await support.getAttribute("aria-selected"), "true");
  await support.press("ArrowLeft");
  await page.getByRole("heading", { name: "Your health, your next step." }).waitFor();
  assert.equal(await personal.getAttribute("aria-selected"), "true");
  await personal.press("ArrowRight");
  await page.getByRole("heading", { name: "Be there, from wherever you are." }).waitFor();
  await page.getByRole("button", { name: "Respect their choices", exact: false }).click();
  const next = page.getByRole("link", { name: "Explore this step" });
  assert.equal(await next.getAttribute("href"), "/consent-policy");
  await next.click();
  await page.waitForURL(web + "/consent-policy");
  await page.goto(web);
  const query = page
    .locator("summary")
    .filter({ hasText: "Is NelyoHealth providing live healthcare now?" });
  await query.click();
  assert.equal(await query.locator("..").getAttribute("open"), "");
  await page.getByRole("link", { name: "See platform status", exact: true }).waitFor();
  const links = await page.locator("a[href]").evaluateAll((nodes) => [
    ...new Set(
      nodes
        .map((n) => new URL(n.getAttribute("href"), location.href))
        .filter((u) => u.origin === location.origin && ["http:", "https:"].includes(u.protocol))
        .map((u) => u.pathname + u.search)
    )
  ]);
  for (let i = 0; i < links.length; i += 6)
    await Promise.all(
      links
        .slice(i, i + 6)
        .map(async (path) => assert.equal((await fetch(web + path)).status, 200, path))
    );
  for (const width of [1440, 1280, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    const axe = await new AxeBuilder({ page }).include("main").analyze();
    assert.deepEqual(
      axe.violations.map((v) => ({ id: v.id, impact: v.impact })),
      []
    );
    for (const el of await page.locator("main button, main a[href],main summary").all()) {
      if (await el.isVisible()) assert((await el.boundingBox()).height >= 44);
    }
  }
  const help = page.getByRole("button", { name: "Help", exact: true });
  await help.scrollIntoViewIfNeeded();
  await help.click();
  await page.getByRole("dialog", { name: "Help", exact: true }).waitFor();
  await page.getByRole("button", { name: "Close help panel" }).click();
  await page.getByRole("dialog", { name: "Help", exact: true }).waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1280, height: 900 });
  const surface = page.locator("main > div").first();
  const light = await surface.evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole("button", { name: "Use system theme", exact: true }).click();
  await page.locator('html[data-theme="dark"]').waitFor();
  assert.notEqual(await surface.evaluate((el) => getComputedStyle(el).backgroundColor), light);
  const darkAxe = await new AxeBuilder({ page }).include("main").analyze();
  assert.deepEqual(
    darkAxe.violations.map((v) => ({ id: v.id, impact: v.impact })),
    []
  );
  await page.getByRole("button", { name: "Use dark theme", exact: true }).click();
  await page.locator('html[data-theme="light"]').waitFor();
  assert.equal(await surface.evaluate((el) => getComputedStyle(el).backgroundColor), light);
  console.log(
    "PASS care-thread homepage: accessible keyboard and touch audience/step choices, real destinations, FAQ disclosure, " +
      links.length +
      " local links, responsive 390/768/1024/1280/1440, working theme control, axe on main, ≥44px visible controls."
  );
} finally {
  await browser?.close();
  child.kill();
}
