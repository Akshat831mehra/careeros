# Testing

CareerOS uses three isolated test layers. Do not use the development/production `.env` for any of them.

## 1. Unit tests (no database)

```bash
npm run test:unit
```

`vitest.config.ts` only includes `tests/unit/**`. Database modules are mocked where needed. These tests cover session JWT state binding, Gmail OAuth state/PKCE, token encryption/rotation, fail-closed/fail-open rate limiting, trusted-proxy IP resolution and normalization, non-shared fallback identity, separate auth/API policies, read-only preflight, reset-on-success, progressive delay math, single-submit guards, security-log redaction, login failure accounting and no-enumeration, first/second legitimate registrations, validation-before-rate-limit, duplicate-email handling, and dedupe/CORS/bookmarklet escaping, focus-progress math, safe external URLs, ingest body/field limits, bounded concurrency, event windows, confirmation idempotency, and saved-search pagination response shaping.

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

The suite verifies tenant scoping, SQL-side dashboard counts with bounded list queries, server-owned focus progress, confirmation event idempotency, cursor pagination, event PATCH window validation, ingest concurrency/capture status preservation, and atomic DB rate limiting. The rate-limit specs cover concurrent increments, TTL expiry, visibility from a second Prisma client, reset-on-success, and account-bucket consistency across IP changes. `auth-rate-limit.integration.test.ts` is named against the required scenarios: first/second registration, successful-login preflight, single and repeated failures, cooldown creation and expiry, registration after cooldown, users sharing an IP, and concurrent API requests.

## 3. Playwright E2E

```bash
npx playwright install --with-deps chromium
npm run test:e2e
```

`playwright.config.ts` reuses the dedicated test DB contract, starts its own dev server on port 3100 with test-only env values and an isolated `.next-e2e` build/lock directory, and runs Chromium serially. It never reuses the developer server on port 3000, which would point at the development database. The specs exercise signup/dashboard rendering, URL-owned list search, system-managed verification plus idempotent confirmation through the real API, and theme-control accessibility semantics. `auth-rate-limit.spec.ts` additionally verifies that auth screens show no cooldown before submission, validation consumes no attempt, two users can register from one IP, double clicks send exactly one POST, and genuine repeated failures show a cooldown without automatic retries. `job-title-autocomplete.spec.ts` verifies first-character suggestions from the real API, dynamic refresh on each keystroke, mouse and keyboard selection, Escape behavior, custom-title fallback, comma-separated roles, and persisted values in the saved-search, application, profile, contact, and quick-add forms. Scenarios explicitly clear `RateLimitCounter` in the test DB before submission so a shared local IP cannot exhaust the registration allowance between tests.

To run everything locally:

```bash
npm run test:all
```

## CI

`.github/workflows/ci.yml` runs dependency validation, TypeScript, ESLint, unit tests, a production build, and an informational `npm audit --omit=dev --audit-level=high`. Integration and E2E jobs each get a fresh PostgreSQL service with a `careeros_test` database; E2E installs Chromium, applies migrations, and loads the curated job-title vocabulary before starting the app so first-character autocomplete scenarios exercise real seed data.

The security audit is informational rather than blocking because the current Prisma 6 CLI dependency chain has known advisories whose remediation requires a breaking Prisma 7 upgrade. The runtime `@prisma/client` package does not carry that advisory. See `audit-report/FIX-VERIFICATION.md` for the recorded result and recommendation.
