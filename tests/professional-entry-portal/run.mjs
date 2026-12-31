import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { chromium } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
if (process.env.NELYO_DEPLOYMENT_ENV !== "local" || process.env.RENDER)
  throw Error("Local UI rehearsal only");
const children = [],
  root = process.cwd(),
  env = {
    ...process.env,
    HOST: "127.0.0.1",
    NELYO_LOCAL_CARE_JOURNEY_TENANT: "00000000-0000-0000-0000-000000000001",
    NELYO_LOCAL_DIAGNOSTICS: "1",
    NELYO_LOCAL_PHARMACY: "1",
    NELYO_LOCAL_OPERATOR_MFA: "1",
    NELYO_API_BASE_URL: "http://127.0.0.1:4489"
  };
for (const key of [
  "NELYO_AUTH_MAIL_ENDPOINT",
  "NELYO_AUTH_MAIL_BEARER",
  "NELYO_PATIENT_EMAIL_ORIGIN"
])
  delete env[key];
const specs = [
  {
    app: "provider-web",
    port: 4394,
    heading: "Care, connected through your work.",
    routes: [
      "/sign-in",
      "/diagnostics",
      "/pharmacy-workspace",
      "/pharmacy-management",
      "/pharmacy-operations"
    ]
  },
  {
    app: "admin-web",
    port: 4395,
    heading: "A clearer view of what needs attention.",
    routes: ["/operations"]
  },
  {
    app: "organization-web",
    port: 4396,
    heading: "One clear place to coordinate your team.",
    routes: []
  }
];
let browser;
try {
  for (const spec of specs)
    children.push(
      spawn(
        process.execPath,
        ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(spec.port)],
        { cwd: join(root, "apps", spec.app), env, stdio: ["ignore", "ignore", "inherit"] }
      )
    );
  async function ready(url) {
    for (let i = 0; i < 120; i++) {
      try {
        if ((await fetch(url, { redirect: "manual" })).status < 400) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 500));
    }
    throw Error("Readiness timeout " + url);
  }
  for (const spec of specs) await ready("http://127.0.0.1:" + spec.port);
  browser = await chromium.launch({ executablePath: process.env.NELYO_TEST_CHROMIUM });
  for (const spec of specs) {
    const origin = "http://127.0.0.1:" + spec.port,
      context = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        reducedMotion: "reduce"
      }),
      page = await context.newPage();
    const unexpected = [];
    page.on("request", (r) => {
      if (!r.url().startsWith(origin) && !r.url().startsWith("data:")) unexpected.push(r.url());
    });
    await page.goto(origin);
    await page.getByRole("heading", { level: 1, name: spec.heading }).waitFor();
    assert.equal(await page.getByText("Phase 2 Foundation", { exact: true }).count(), 0);
    assert.equal(await page.locator("main").count(), 1);
    const links = await page
      .locator("main a[href]")
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("href")));
    assert.deepEqual(links, spec.routes);
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      const analysis = await new AxeBuilder({ page }).analyze();
      assert.deepEqual(
        analysis.violations.map((v) => ({ id: v.id, impact: v.impact })),
        []
      );
      for (const link of await page.locator("main a[href]").all()) {
        assert((await link.boundingBox()).height >= 44);
      }
    }
    if (spec.routes.length) {
      const route = spec.routes[0];
      await page.locator('a[href="' + route + '"]').focus();
      await page.keyboard.press("Enter");
      await page.waitForURL(origin + route);
      assert.notEqual(await page.getByRole("heading", { level: 1 }).textContent(), "404");
      for (const path of spec.routes) {
        const response = await fetch(origin + path, { redirect: "manual" });
        assert.equal(response.status, 200, path);
      }
    } else
      await page
        .getByText(
          "This workspace is not yet available. No organization portal has been activated.",
          { exact: true }
        )
        .waitFor();
    assert.equal(unexpected.length, 0);
    await context.close();
    console.log(
      "PASS",
      spec.app,
      "responsive entry; axe; functional configured links; honest gated state."
    );
  }
} finally {
  await browser?.close();
  for (const child of children) child.kill();
}
