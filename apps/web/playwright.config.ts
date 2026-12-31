import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { assertWebServerDevTarget } from "../../scripts/lib/load-dev-env.mjs";

const webServerTarget = assertWebServerDevTarget({
  webRoot: __dirname,
  rootDir: path.resolve(__dirname, "../.."),
  baseURL: process.env.QA_BASE_URL || "http://localhost:3000",
  checkBuiltArtifacts: Boolean(process.env.CI),
});

const baseURL = webServerTarget.baseURL;

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 1,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
    ["json", { outputFile: "test-results/results.json" }],
  ],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] },
    },
  ],
  webServer: process.env.QA_SKIP_WEBSERVER
    ? undefined
    : {
        command: process.env.CI ? "pnpm start" : "pnpm dev",
        url: `${baseURL}/api/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        env: {
          ...process.env,
          ...webServerTarget.envForWebServer,
        },
      },
});
