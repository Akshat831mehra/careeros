# Testing

CareerOS uses three isolated test layers. Do not use the development/production `.env` for any of them.

## 1. Unit tests (no database)

```bash
npm run test:unit
```

`vitest.config.ts` only includes `tests/unit/**`. Database modules are mocked where needed. These tests cover session JWT state binding, Gmail OAuth state/PKCE, token encryption/rotation, fail-closed rate limiting, dedupe/CORS/bookmarklet escaping, focus-progress math, safe external URLs, ingest body/field limits, bounded concurrency, event windows, confirmation idempotency, and saved-search pagination response shaping.

## 2. Integration tests (dedicated database only)

Create a disposable PostgreSQL database and role whose names include `test`, for example:

```bash
createdb -U postgres careeros_test
createuser -U postgres careeros_test
```

Then set `TEST_DATABASE_URL` (see `.env.test.example`) and run:

```bash
npm run test:integration
```

Safety guards:

- `TEST_DATABASE_URL` is mandatory and must use `postgres:`/`postgresql:`.
- The database name must be `careeros_test` or `careeros_test_*`.
- The host must be `localhost`, `127.0.0.1`, or `::1`, and the connected role must contain `test`.
- `process.env.DATABASE_URL` is replaced with `TEST_DATABASE_URL` before any Prisma client is imported; the original `.env` is never edited.
- Migrations are applied with `prisma migrate deploy` only. `prisma db push`, `db push --force-reset`, and destructive seed commands are never used.
- Tests create uniquely named users and delete only those users (cascading to their rows) plus their own rate-limit keys.

The suite verifies tenant scoping, SQL-side dashboard counts with bounded list queries, server-owned focus progress, confirmation event idempotency, cursor pagination, event PATCH window validation, ingest concurrency/capture status preservation, and atomic DB rate limiting.

## 3. Playwright E2E

```bash
npx playwright install --with-deps chromium
npm run test:e2e
```

`playwright.config.ts` reuses the dedicated test DB contract, starts `npm run dev` with test-only env values, and runs Chromium serially. The specs exercise signup/dashboard rendering, URL-owned list search, system-managed verification plus idempotent confirmation through the real API, and theme-control accessibility semantics.

To run everything locally:

```bash
npm run test:all
```

## CI

`.github/workflows/ci.yml` runs dependency validation, TypeScript, ESLint, unit tests, a production build, and an informational `npm audit --omit=dev --audit-level=high`. Integration and E2E jobs each get a fresh PostgreSQL service with a `careeros_test` database; E2E installs Chromium and applies migrations before starting the app.

The security audit is informational rather than blocking because the current Prisma 6 CLI dependency chain has known advisories whose remediation requires a breaking Prisma 7 upgrade. The runtime `@prisma/client` package does not carry that advisory. See `audit-report/FIX-VERIFICATION.md` for the recorded result and recommendation.
