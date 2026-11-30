import type { PrismaClient } from "@prisma/client";

const TEST_DATABASE_NAME = /^careeros_test(?:_[a-z0-9]+)?$/i;
const TEST_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

const TEST_ONLY_ENV = {
  AUTH_SECRET: "integration-only-auth-secret-not-for-production",
  GMAIL_STATE_SECRET: "integration-only-gmail-state-secret-not-for-production",
  TOKEN_ENCRYPTION_KEY: "Y2FyZWVyb3MtaW50ZWdyYXRpb24tdGVzdC1rZXktMDA=",
  APP_ORIGIN: "http://127.0.0.1:3000",
} as const;

/** Requires a dedicated, locally addressable PostgreSQL database named careeros_test*. */
export function resolveTestDatabaseUrl() {
  const value = process.env.TEST_DATABASE_URL?.trim();
  if (!value) {
    throw new Error(
      "Integration tests require TEST_DATABASE_URL pointing at a dedicated careeros_test database.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("TEST_DATABASE_URL is not a valid PostgreSQL URL.");
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("TEST_DATABASE_URL must use postgres: or postgresql:.");
  }
  if (!TEST_DATABASE_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing integration tests against host ${parsed.hostname}; use localhost.`);
  }
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!TEST_DATABASE_NAME.test(databaseName)) {
    throw new Error(
      `Refusing integration tests against database ${databaseName}; expected careeros_test or careeros_test_*.`,
    );
  }

  return value;
}

/** Applies test-only env before any Prisma client or route module is imported. */
export function configureIntegrationEnv() {
  const url = resolveTestDatabaseUrl();
  (process.env as Record<string, string | undefined>).NODE_ENV = "test";
  process.env.DATABASE_URL = url;

  for (const [key, value] of Object.entries(TEST_ONLY_ENV)) process.env[key] = value;
  delete process.env.ALLOW_LEGACY_SESSION_MIGRATION;
  delete process.env.TOKEN_ENCRYPTION_KEY_PREVIOUS;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
  delete process.env.GOOGLE_REDIRECT_URI;
  delete process.env.GMAIL_PUBSUB_TOPIC;
  delete process.env.GMAIL_PUBSUB_AUDIENCE;
  delete process.env.GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL;

  return url;
}

/** Runtime second layer: confirms the live connection is the guarded test DB. */
export async function assertTestDatabaseConnection(client: PrismaClient) {
  const rows = await client.$queryRaw<
    Array<{ database: string; user: string; address: string | null }>
  >`SELECT current_database() AS "database", current_user AS "user", inet_server_addr()::text AS "address"`;

  const row = rows[0];
  if (!row || !TEST_DATABASE_NAME.test(row.database)) {
    throw new Error(`Refusing integration tests against database ${row?.database ?? "unknown"}.`);
  }
  if (!/test/i.test(row.user)) {
    throw new Error(`Refusing integration tests against role ${row.user}; use a test-specific role.`);
  }
  return row;
}
