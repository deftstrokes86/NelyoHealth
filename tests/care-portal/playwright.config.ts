import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch:
    process.env.NELYO_TEST_STAFF_PASSWORD_RECOVERY === "1"
      ? "staff-password-recovery.spec.ts"
      : process.env.NELYO_TEST_STAFF_RECOVERY === "1"
        ? "staff-recovery.spec.ts"
        : process.env.NELYO_TEST_DASHBOARD === "1"
          ? "dashboard.spec.ts"
          : process.env.NELYO_TEST_INVENTORY_ADVANCED === "1"
            ? "inventory-advanced.spec.ts"
            : process.env.NELYO_TEST_PHARMACY === "1"
              ? "pharmacy-inventory.spec.ts"
              : process.env.NELYO_TEST_PATIENT_INTAKE === "1"
                ? "patient-intake.spec.ts"
                : process.env.NELYO_TEST_APPOINTMENT_OPERATIONS === "1"
                  ? ["care-portal.spec.ts", "appointment-operations.spec.ts"]
                  : "care-portal.spec.ts",
  outputDir: "../../test-results/care-portal",
  workers: 1,
  retries: 0,
  timeout: 60_000,
  use: {
    browserName: "chromium",
    actionTimeout: 12_000,
    navigationTimeout: 15_000,
    trace: "off",
    screenshot: "off",
    video: "off",
    launchOptions: {
      executablePath: process.env.NELYO_TEST_CHROMIUM,
      ...(process.env.NELYO_LOCAL_SYNTHETIC_VIDEO === "1"
        ? {
            args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]
          }
        : {})
    }
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "tablet", use: { viewport: { width: 768, height: 1024 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, isMobile: true } }
  ]
});
