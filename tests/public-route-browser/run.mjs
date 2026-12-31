import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
if (process.env.NELYO_DEPLOYMENT_ENV !== "local" || process.env.RENDER)
  throw Error("Only local browser route checks are allowed");
const web = "http://127.0.0.1:4394";
const proc = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", "4394"],
  {
    cwd: join(process.cwd(), "apps/patient-web"),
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  for (const alias of ["/for-hospitals", "/hospitals-and-referrals"]) {
    const response = await page.goto(web + alias);
    assert.equal(response.status(), 200);
    assert.equal(new URL(page.url()).pathname, "/hospitals");
    await page.getByRole("heading", { level: 1 }).first().waitFor();
  }
  await page.goto(web);
  await page.locator(".nh-site-header").waitFor();
  const paths = await page.locator("a[href]").evaluateAll((links) => [
    ...new Set(
      links
        .map((a) => new URL(a.getAttribute("href"), location.href))
        .filter((u) => u.origin === location.origin && ["http:", "https:"].includes(u.protocol))
        .map((u) => u.pathname + u.search)
    )
  ]);
  // Only local authored navigation, never click external/integration links.
  for (let i = 0; i < paths.length; i += 5) {
    await Promise.all(
      paths.slice(i, i + 5).map(async (path) => {
        const response = await page.request.get(web + path, { failOnStatusCode: false });
        assert.equal(response.status(), 200, "Broken local public link: " + path);
      })
    );
  }
  console.log(
    "PASS: both hospital aliases resolve to real page; " +
      paths.length +
      " rendered local homepage link targets return 200."
  );
} finally {
  await browser?.close();
  proc.kill("SIGTERM");
}
