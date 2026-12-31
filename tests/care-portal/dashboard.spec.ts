import { expect, test } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createDatabasePool,
  insertQueuedNotification,
  loadNotification
} from "../../packages/database/src/index.js";
test("dashboard actual confirmed cancellation, notification read and truthful next steps", async ({
  browser
}, { project }) => {
  test.skip(project.name !== "desktop", "one dedicated fixture with 3 responsive view checks");
  const fixture = JSON.parse(await readFile(process.env.NELYO_LOCAL_CARE_FIXTURE_FILE!, "utf8"));
  const origin = process.env.NELYO_TEST_PATIENT_ORIGIN!,
    api = process.env.NELYO_API_BASE_URL!;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const pool = createDatabasePool();
  try {
    await page.goto(origin + "/sign-in");
    await page.getByLabel(/email address/i).fill(fixture.emails.desktop);
    await page.locator("input[autocomplete=current-password]").fill(fixture.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(origin + "/dashboard");
    await expect(page.getByRole("heading", { name: "Your health dashboard" })).toBeVisible();
    const next = page.getByRole("link", { name: "Book an appointment or view follow-up" });
    await next.click();
    await expect(page.getByRole("heading", { name: "Your appointments" })).toBeVisible();
    await page.locator('input[type=radio][value="' + fixture.slots.desktop.id + '"]').check();
    await page.getByRole("button", { name: "Book appointment", exact: true }).click();
    await expect(page.getByText("Appointment booked", { exact: false }).first()).toBeVisible();
    const cookie = (await context.cookies()).find((c) => c.name === "nelyo_session_id")!.value;
    const get = async (path: string) => {
      const r = await fetch(api + path, { headers: { "x-nelyo-session": cookie } });
      expect(r.status).toBe(200);
      return (await r.json()).data;
    };
    const ctx = await get("/api/session/context"),
      booked = (await get("/api/me/appointments")).appointments[0];
    const nid = randomUUID(),
      now = new Date().toISOString();
    const db = await pool.connect();
    try {
      await insertQueuedNotification(db, {
        notificationId: nid,
        eventRef: randomUUID(),
        notificationType: "synthetic-dashboard-notice",
        recipientActorRef: ctx.accountId,
        channel: "email",
        templateId: "synthetic-dashboard-fixture",
        createdAt: now
      });
    } finally {
      db.release();
    }
    await page.goto(origin + "/dashboard");
    await expect(page.getByRole("heading", { name: "Your next appointment" })).toBeVisible();
    const appointments = page.getByRole("region", { name: "Appointments" }),
      cancel = appointments.getByRole("button", { name: /Cancel.*appointment/ });
    await cancel.click();
    const dialog = page.getByRole("dialog", { name: "Confirm appointment cancellation" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Keep appointment" }).click();
    expect(
      (await get("/api/me/appointments")).appointments.find(
        (a: any) => a.appointmentId === booked.appointmentId
      ).status
    ).not.toBe("cancelled");
    await cancel.click();
    await dialog.getByRole("button", { name: "Confirm cancellation" }).click();
    await expect(appointments.getByText("cancelled", { exact: true })).toBeVisible();
    expect(
      (await get("/api/me/appointments")).appointments.find(
        (a: any) => a.appointmentId === booked.appointmentId
      ).status
    ).toBe("cancelled");
    const notification = page
      .getByRole("region", { name: "Notifications" })
      .getByRole("listitem")
      .filter({ hasText: "synthetic dashboard notice" });
    await notification.getByRole("button", { name: "Mark read" }).click();
    await expect(notification.getByText("read", { exact: true })).toBeVisible();
    await expect(notification.getByRole("button", { name: "Mark read" })).toHaveCount(0);
    const c = await pool.connect();
    try {
      expect((await loadNotification(c, nid))?.readAt).toBeTruthy();
    } finally {
      c.release();
    }
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      ).toBe(true);
      const audit=await new AxeBuilder({page}).include("main").analyze();
      expect(audit.violations.map(v=>v.id)).toEqual([]);
    }
    await page.getByRole("button", { name: "Refresh dashboard" }).click();
    await expect(page.getByRole("heading", { name: "Your health dashboard" })).toBeVisible();
  } finally {
    await context.close();
    await pool.end();
  }
});
