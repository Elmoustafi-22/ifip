import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "applicant-email-recovery.spec.ts",
  outputDir: ".next/email-recovery-test-results",
  workers: 1,
  timeout: 120000,
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:39552" },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 39552",
    url: "http://127.0.0.1:39552",
    reuseExistingServer: false,
    timeout: 180000,
    env: { IFIP_ISOLATED_DEV: "1", NEXT_PUBLIC_API_URL: "http://127.0.0.1:39553/api/v1" },
  },
});
