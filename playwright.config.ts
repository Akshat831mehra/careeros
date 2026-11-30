import { defineConfig, devices } from "@playwright/test";
import { configureIntegrationEnv } from "./tests/integration/test-db";

// E2E uses the same dedicated database contract as the integration suite.
configureIntegrationEnv();
process.env.NEXT_DIST_DIR ??= ".next-e2e";

// E2E uses its own port so a developer server on :3000 can never be reused
// with the wrong DATABASE_URL. Playwright must own this server's environment.
const baseURL = "http://127.0.0.1:3100";
const webServerEnv = Object.fromEntries(
  Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
);

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  outputDir: "./test-results/playwright",
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev -- -p 3100",
    url: `${baseURL}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: webServerEnv,
  },
});
