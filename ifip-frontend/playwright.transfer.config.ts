import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "cohort-transfer.spec.ts",
  outputDir: ".next/transfer-test-results",
  workers: 1,
  timeout: 120000,
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:39550" },
  webServer: {
    command: "npm run dev -- --hostname 127.0.0.1 --port 39550",
    url: "http://127.0.0.1:39550",
    reuseExistingServer: false,
    timeout: 180000,
    env: { IFIP_ISOLATED_DEV: "1", NEXT_PUBLIC_API_URL: "http://127.0.0.1:39551/api/v1" },
  },
});
