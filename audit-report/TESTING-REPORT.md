# CareerOS Testing Report

**Audit date:** 2026-11-29 · **Scope:** working tree, read-only

---

## 1. Test inventory

| Item | Result |
|---|---|
| `*.test.*`, `*.spec.*`, `__tests__/`, `tests/`, `e2e/` | **None found** under `src/`, `prisma/` or repo root |
| `vitest.config.*` / `jest.config.*` / `playwright.config.*` / `cypress.config.*` | **None found** |
| `test` script in `package.json` | **Absent** (scripts: dev, build, start, lint, db:generate, db:push, db:seed, db:studio, setup) |
| CI configuration (`.github/`, other workflow files) | **None found** |
| Test dependencies in `package.json` | **None** |
| Existing assertions/snapshots | **None** |

**Conclusion:** the project currently has no automated test suite and no CI enforcement. Any correctness claim rests on static inspection and manual checks.

---

## 2. Static checks executed (safe, non-mutating)

| Command | Outcome |
|---|---|
| `npx tsc --noEmit --incremental false --pretty false` | Clean — no diagnostics |
| `npm run lint` | Clean — no errors |
| `npm audit --json` | Exit 1 — 4 high advisories in dev-only Prisma CLI chain (`prisma`, `@prisma/config`, `deepmerge-ts`, `effect`); fix only via `prisma@7.10.1` major upgrade |

Additional read-only checks: file/glob inventories, secret **name** inspection of `.env` (no values printed), Prisma schema grep, and targeted source reads. No build, database write, dependency install or destructive command was run.

---

## 3. Risks created by the test gap

The confirmed defects that automated tests would most likely have caught include:

- Dashboard percentage math above 100% (BUG-020, BUG-021) and mismatched UI model (BUG-061).
- Cross-user `resumeId` assignment (BUG-008) and open redirect (BUG-027).
- Non-idempotent confirm endpoint (BUG-023), racy duplicate detection (BUG-024), non-atomic audit writes (BUG-025).
- Re-ingest status regression (BUG-030), no-op Verification selector (BUG-062), stale optimistic rollback (BUG-063), draft-vs-URL filter override (BUG-064).
- Invalid numeric saved-search inputs silently becoming `null` (BUG-069).
- Calendar empty-day "Add event" default ignoring selected day (BUG-066) and time-stale upcoming list (BUG-067).

Because no tests exist, **none** of these were detected by the project's own tooling; they were found by manual code inspection.

---

## 4. Manual verification plan (not yet executed)

### 4.1 Authentication and sessions
1. Verify cookie flags (`httpOnly`, `secure` in production, `sameSite=lax`) using browser dev tools / `Set-Cookie` inspection.
2. Attempt session replay after logout, password change and user deletion (BUG-004).
3. Try a Gmail OAuth `state` value as `careeros_session` (BUG-001) in a staging environment only.
4. Compare error text and response time for unknown vs known email (BUG-002).
5. Attempt repeated login/signup/token regeneration to confirm absence of throttling (BUG-003).

### 4.2 Multi-tenant data integrity
1. Create two users; from A, PATCH an application with B's `resumeId` (BUG-008).
2. Create applications with null URL/external ID and attempt duplicates (BUG-024).
3. POST a resume with external `fileUrl`, then GET the download route (BUG-027).
4. Create outreach with mismatched company/contact (BUG-053).

### 4.3 Gmail / webhook (requires Google credentials absent from `.env`)
1. Complete a live OAuth connect and inspect token encryption at rest.
2. Verify callback behaviour when switching accounts mid-flow (BUG-017).
3. Replay a signed Pub/Sub push twice and count enqueued jobs (BUG-013).
4. Deliver an out-of-order `historyId` and inspect stored state (BUG-014).
5. Send a crafted confirmation email from an untrusted sender and observe auto-confirm (BUG-007).

### 4.4 Frontend behaviour
1. Application form: change Verification and save; confirm no-op (BUG-062).
2. Applications workspace: concurrent optimistic status changes with one forced failure (BUG-063).
3. List toolbar: persist `?q=bar`, navigate to `?q=foo`, wait for hydration (BUG-064).
4. Calendar: select a future empty day and click "Add event" (BUG-066); leave page open past an event start (BUG-067).
5. Tasks: inspect `dueDate` mutation in React DevTools (BUG-068).
6. Saved search: autofill non-numeric value into numeric field (BUG-069).
7. Keyboard/screen-reader pass for theme selector, upload progress and chart data (BUG-058).
8. Bookmarklet copy/drag and header manipulation in a staging proxy (BUG-065); verify exact-origin CORS behaviour for ingest preflight (BUG-071).

### 4.5 Performance / deployment
1. Load-test dashboard with large datasets (BUG-019).
2. Time 100-job ingest and inspect query counts (BUG-029).
3. Confirm `db push` behaviour and absence of migration history (BUG-054).
4. Inspect production response headers (CSP, HSTS, X-Frame-Options, Referrer-Policy) — no explicit config exists in `next.config.ts`.
5. Confirm `.env` was never committed; rotate secrets if ever shared.

---

## 5. Recommended test strategy

### Tooling
- **Unit:** Vitest for pure logic — `dashboard.ts` percentage math, `application-dedupe.ts`, `job-title-utils.ts`, `gmail-detection.ts` scoring, `validations.ts` schemas.
- **Integration:** Vitest + Prisma test database (transaction per test) for API route handlers and tenant ownership checks. Use a dedicated test DB and reset between tests; never point tests at development/production data.
- **E2E:** Playwright for auth flows, dashboard, application CRUD, calendar, jobs workspace and bookmarklet copy flow against a seeded staging instance.
- **Static/API contract:** keep `tsc --noEmit` and `eslint` in CI; add `npm audit --omit=dev` plus a separate tracked dev-advisory review.

### Priority test cases (minimum viable suite)
| Priority | Test | Covers |
|---|---|---|
| P0 | Session token cannot be replaced by an OAuth state JWT | BUG-001 |
| P0 | Login error text/timing is uniform; throttling returns 429 | BUG-002, BUG-003 |
| P0 | User A cannot link user B's resume | BUG-008 |
| P0 | `responseRate` and `focusProgress` never exceed 100% | BUG-020, BUG-021 |
| P0 | Confirm endpoint is idempotent | BUG-023 |
| P1 | Pub/Sub push dedupe and monotonic `historyId` | BUG-013, BUG-014 |
| P1 | Auto-confirm requires verified sender or manual review | BUG-007 |
| P1 | Ingest preserves `JobCapture.status` on re-ingest | BUG-030 |
| P1 | Verification selector persists or is removed | BUG-062 |
| P1 | Optimistic rollback affects only the failed row | BUG-063 |
| P1 | URL `q` wins over stale draft | BUG-064 |
| P2 | Invalid numeric saved-search input rejected | BUG-069 |
| P2 | Calendar empty-day add uses selected day | BUG-066 |

### Coverage goals
- 100% branch coverage on auth/session verification and dashboard percentage calculations.
- Ownership assertions on every API route that accepts an external ID.
- E2E smoke test for every primary navigation item and every form dialog.
- CI must run `tsc`, `eslint`, unit/integration tests, and fail on new advisories above an agreed threshold.

**Acceptance criteria for closing the testing gap:** a `test` script exists, CI runs on every pull request, the priority table above is green, and each new bug fix lands with a regression test.
