import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolveTestDatabaseUrl } from "./test-db";

/** Applies versioned migrations to the dedicated test DB; never touches .env or the dev DB. */
export async function setup() {
  const databaseUrl = resolveTestDatabaseUrl();
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const schema = fileURLToPath(new URL("../../prisma/schema.prisma", import.meta.url));
  const prismaCli = fileURLToPath(new URL("../../node_modules/prisma/build/index.js", import.meta.url));

  const result = spawnSync(process.execPath, [prismaCli, "migrate", "deploy", "--schema", schema], {
    cwd: root,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: "inherit",
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Test database migrations failed with exit code ${result.status ?? "unknown"}.`);
  }
}
