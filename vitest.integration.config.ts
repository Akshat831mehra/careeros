import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { configureIntegrationEnv } from "./tests/integration/test-db";

// Set before config/test module evaluation so PrismaClient sees the test URL.
configureIntegrationEnv();

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/integration/**/*.integration.test.ts"],
    exclude: ["node_modules/**", ".next/**"],
    globalSetup: ["./tests/integration/global-setup.ts"],
    setupFiles: ["./tests/integration/setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    clearMocks: true,
  },
});
