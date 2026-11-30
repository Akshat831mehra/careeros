# CareerOS Remediation Plan

**Created:** 2026-11-29
**Basis:** the 71 findings in `BUG-REPORT.md` and the six required implementation phases
**Working tree:** audited and remediated as-is; pre-existing uncommitted work is preserved

## 0. Baseline and safety record

- Backup taken before edits: `C:\Users\hites\AppData\Local\Temp\opencode\careeros-backup-20261129-001` (195 files; `node_modules`, `.git`, `.next`, `.turbo`, `coverage`, `dist`, and `*.log` excluded).
- Git status snapshot saved as `git-status-porcelain.txt` in the backup directory.
- Baseline checks: `npx tsc --noEmit --incremental false --pretty false` → exit 0; `npm run lint` → exit 0.
- No application source was overwritten or discarded. No database writes, resets, migration applications, commits, pushes, or live Google/Gmail calls were performed by this work. Dev dependencies (`vitest@4.0.18`, `@playwright/test@1.65.1`) were added for Phase 6; no production dependency was upgraded.
- `.env` was inspected only for variable names; no secret values are recorded anywhere in this plan.

## 1. Findings grouped by phase

Every BUG ID is assigned to exactly one implementation phase. IDs marked Recommendation in the audit are tracked as hardening work, not silently treated as confirmed defects.

### Phase 1 — Critical authentication, sessions, credentials, seed safety (P0)

| Bug IDs | Scope |
|---|---|
| BUG-001 | Separate session/OAuth-state secrets; strict issuer/audience/purpose/expiry; `jti`; subject existence; state–session binding; cookie cleanup; migration-safe sessions |
| BUG-002 | Generic login/signup errors and dummy bcrypt comparison |
| BUG-003 | Shared-store rate limiting for login, signup, auth operations, token regeneration, cron and sensitive APIs |
| BUG-004 | DB-backed sessions with revocation, logout invalidation, password-change policy and deleted-user rejection |
| BUG-005 | Demo login disabled by default; no hardcoded/printed credentials |
| BUG-006 | Environment-required PostgreSQL credentials; loopback host bind by default; documentation |
| BUG-009 | Seed production guard, explicit destructive confirmation, demo-scoped deletes, no shared resume wipe |

Dependency order: **BUG-001 first as an isolated change with unit tests**, then BUG-004 (session records), BUG-002/003 (auth paths and limiter), BUG-005/006/009 (credential and seed containment). BUG-001 relies on BUG-004 for subject/session lifecycle completeness, but is verified independently so the critical flaw is closed first.

### Phase 2 — Gmail and external integrations (P0/P1)

| Bug IDs | Scope |
|---|---|
| BUG-007 | Remove content-driven auto-confirm; require authenticated sender alignment or manual review |
| BUG-012 | OAuth 2.1 PKCE S256 bound to the httpOnly state cookie |
| BUG-013 | Pub/Sub `messageId` replay dedupe with persisted TTL records |
| BUG-014 | Monotonic `historyId`; skip stale history jobs |
| BUG-015 | Bounded Gmail pagination, continuation tokens and per-job API budget |
| BUG-017 | Bind callback to active session; single-use state |
| BUG-018 | Safe client errors with server-side correlation IDs |
| BUG-036 | Cron endpoint throttling (reuses Phase 1 limiter) |
| BUG-037 | Google token revocation and retention-aware metadata cleanup on disconnect |
| BUG-038 | Token-encryption AAD binding and documented key-rotation procedure |
| BUG-039 | Stop swallowing non-Zod errors; log with correlation IDs |

Dependencies: BUG-001/004 must land first. BUG-012 depends on BUG-017's state-cookie redesign. BUG-013/014 require the Phase 3 webhook-dedupe table. BUG-037 requires Google credentials configured in the environment. BUG-007 does not require an external service if auto-confirm is disabled by default.

### Phase 3 — Tenant isolation and data integrity (P1)

| Bug IDs | Scope |
|---|---|
| BUG-008 | Validate `resumeId` ownership on application create/update; composite tenant FK |
| BUG-010 | Uniform JSON 401 from all API auth guards; no redirect in route handlers |
| BUG-011 | Hash integration tokens; expiry/last-used metadata; backward-compatible legacy read |
| BUG-024 | Race-safe duplicate prevention; partial DB unique indexes; transactional check-and-create |
| BUG-025 | Atomic primary record + ActivityLog writes via Prisma transactions |
| BUG-026 | `SavedSearch` relation and backrelation for `JobCapture.savedSearchId` |
| BUG-027 | Restrict `fileUrl` redirects to trusted local/application destinations |
| BUG-031 | Hashed, expiring, rotatable bookmarklet/integration tokens; no raw bearer in bookmarklet JS |
| BUG-032 | Next.js 16 `proxy.ts` optimistic route protection (not a replacement for server checks) |
| BUG-033 | Sign-out origin/CSRF check |
| BUG-041–045 | Index corrections: event order, default application sort, title autocomplete, company lookup, redundant user-email index |
| BUG-046 | One default resume per user (partial unique index) |
| BUG-047 | Seed creates exactly one default email template; non-destructive fix for existing rows |
| BUG-052 | Validate relation IDs as mutually consistent sets belonging to the user |
| BUG-053 | Sanitize `POST /api/resumes` response DTO |
| BUG-054 | Introduce Prisma migration history from the current schema without resetting data |
| BUG-065 | Trusted application origin for bookmarklet generation; escaped JS string data |
| BUG-070 | Allowlisted URL protocols for `launchTrackedPortalUrl` |
| BUG-071 | Exact-origin CORS; no wildcard/subdomain trust for credentialed requests |

Dependencies: BUG-054 (migration baseline) precedes all schema changes. BUG-024 and BUG-046 require raw SQL partial indexes because Prisma's portable schema cannot express all required predicates. BUG-011/031 share the token-hash migration. BUG-032 is defense-in-depth only and must not weaken server authorization.

### Phase 4 — Frontend and business logic (P1/P2) — implemented

The items below were implemented in the working tree. Browser-specific behavior remains listed as manual in `FIX-VERIFICATION.md`.

| Bug IDs | Scope |
|---|---|
| BUG-020/021/061 | Dashboard percentages and focus denominator from one server-computed source |
| BUG-022 | Notifications sorted by upcoming relevance, not oldest past events |
| BUG-023 | Idempotent confirm endpoint with complete status history |
| BUG-028 | Selected resume honored during application creation |
| BUG-034/048/049/055/056 | Draft restore, keepalive size, key consistency and controlled-state resets |
| BUG-035 | Render-time http(s) URL guard for external links |
| BUG-040 | Remove dead normalized-URL branch |
| BUG-051 | Validate event `endAt >= startAt` |
| BUG-057/058/059/060 | Legacy component cleanup, accessibility semantics, scroll restoration and dead exports |
| BUG-062 | Verification selector persists through the API and UI |
| BUG-063 | Correct optimistic rollback with field-level merge |
| BUG-064 | URL `q` takes precedence over persisted list drafts |
| BUG-066–069 | Calendar selected date, stale upcoming list, immutable task dates, numeric saved-search validation |

Dependencies: BUG-023/028/062 depend on Phase 3 ownership validation. BUG-020/021/061 share one dashboard calculation contract. BUG-034/048/049/055/056 share the draft utility and are implemented as one group.

### Phase 5 — Performance and scalability (P2) — implemented

The code and limit changes below are present; no before/after timing claims are made.

| Bug IDs | Scope |
|---|---|
| BUG-016 | Request body and field-size limits for job ingest |
| BUG-019 | DB-side dashboard aggregation with `select` and date windows |
| BUG-029 | Bounded-concurrency/batched job ingest |
| BUG-030 | Preserve user-managed `JobCapture.status` during re-ingest |
| BUG-041–045 | Index changes are implemented in Phase 3 schema work and verified here with query-plan review |
| BUG-050 | Paginated saved-search listing |

Dependencies: BUG-019 depends on the dashboard contract from Phase 4. BUG-029/030 depend on BUG-016 limits. No performance claim is made without measured before/after evidence.

### Phase 6 — Automated testing and CI/CD (P2) — implemented

Unit, dedicated-DB integration, Playwright and CI scaffolding are present. Integration/E2E execution requires a dedicated local database and Chromium and is recorded separately in `FIX-VERIFICATION.md`.

| Area | Scope |
|---|---|
| Unit (Vitest) | session tokens, OAuth state/PKCE, dashboard math, dedupe, validation schemas, Gmail scoring, date/numeric utilities |
| Integration (Vitest + dedicated PostgreSQL test DB) | API auth/authorization, tenant isolation, resume ownership, CRUD, transactions, duplicate prevention, Gmail webhook, token revocation |
| E2E (Playwright) | signup/login, logout/expiry, dashboard, applications, resumes, jobs, calendar, draft persistence, Gmail connection when credentials exist |
| CI | dependency validation, TypeScript, ESLint, unit tests, isolated-DB integration tests, production build, dependency/security checks |

Dependencies: test dependencies must be added as dev dependencies; CI secrets supply an isolated `DATABASE_URL`. Tests never connect to production data.

## 2. Required schema changes

All changes are delivered as reviewed Prisma migrations with no destructive data statements:

1. `UserSession`: `id`/`jti`, `userId`, `expiresAt`, `revokedAt`, `createdAt`, `lastUsedAt`, optional user agent. Foreign key cascades on user deletion.
2. `RateLimitCounter`: shared key, window start, count, expiresAt. Used by the DB-backed limiter; expired rows are pruned opportunistically, never user data.
3. `WebhookEvent`: Pub/Sub `messageId` unique, userId, receivedAt, expiresAt for replay dedupe.
4. `OAuthState` is cookie-held, not stored; no schema change for PKCE state beyond cookie payload.
5. `User.apiTokenHash`, `apiTokenExpiresAt`, `apiTokenLastUsedAt`: added alongside `apiToken` for dual-read compatibility. Existing raw tokens remain until rotation; no forced invalidation in the migration.
6. `JobCapture.savedSearchId` FK to `SavedSearch.id` with `onDelete: SetNull`; scoped by user in application logic.
7. Partial unique indexes via reviewed raw SQL:
   - one `Resume.isDefault = true` row per user;
   - one `EmailTemplate.isDefault = true` row per user;
   - non-null `Application.normalizedPostingUrl` per user;
   - keep/replace the existing `(userId, portal, externalJobId)` unique constraint.
8. Index changes: align `ApplicationEvent` with `(userId, applicationId, createdAt DESC)` usage, add default application sort index, expression indexes for lowercased company name and job title autocomplete, remove redundant `User.email` index while retaining `@unique`.
9. `ApplicationVerificationStatus` already exists in the enum; no schema change was required for BUG-062. The create/update routes and form now honor the scalar and treat `EMAIL_VERIFIED` as system-managed.

## 3. Required environment variables

### Existing and still required

`DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`, `TOKEN_ENCRYPTION_KEY`, `PUBSUB_VERIFICATION_TOKEN`.

### New or newly required

| Variable | Purpose | Requirement |
|---|---|---|
| `GMAIL_STATE_SECRET` | HS256 secret exclusively for OAuth state tokens | Required when Gmail integration is enabled; must differ from `AUTH_SECRET` |
| `ENABLE_DEMO_LOGIN` | Explicit opt-in for demo login | Defaults to false; production must opt in deliberately |
| `DEMO_EMAIL` / `DEMO_PASSWORD_HASH` | Demo account identity and bcrypt hash supplied by operator | Required only when demo seeding/login is enabled; no plaintext password in source or logs |
| `POSTGRES_PASSWORD` | PostgreSQL password for `docker-compose.yml` | Required; no committed default |
| `APP_ORIGIN` (or `NEXT_PUBLIC_APP_URL`) | Canonical application origin for bookmarklet generation | Required in production |
| `TRUSTED_ORIGINS` | Reserved for future non-portal browser clients | Optional |
| `PORTAL_CORS_ORIGINS` | Exact origins allowed for `/api/jobs/ingest` | Optional; built-in exact portal origins |
| `INTEGRATION_TOKEN_TTL_SECONDS` | Capture-token lifetime | Optional; defaults to 604800 seconds |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Gmail OAuth with PKCE | Required for Gmail connect |
| `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUBSUB_AUDIENCE`, `GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL` | Gmail Pub/Sub watch and OIDC verification | Required for live Gmail webhook |
| `TRUST_PROXY` | Whether forwarded client-IP headers are trusted | Optional; defaults to false |
| `TOKEN_ENCRYPTION_KEY_PREVIOUS` | Previous AES-GCM key during rotation | Optional; set only while old ciphertext may still be read |
| `CAREEROS_SEED_DEMO` | Explicit confirmation for demo seeding | Must equal `true`; defaults to false |
| `ALLOW_LEGACY_SESSION_MIGRATION` | One-time migration of pre-remediation stateless sessions | Set to `true` for one deployment only |
| `TEST_DATABASE_URL` | Isolated integration/E2E database connection | Required for those suites; must be a local `careeros_test*` PostgreSQL database |

`RATE_LIMIT_DB_ENABLED` is intentionally not implemented: the shared limiter is DB-backed in every environment. Authentication rules fail closed if the store is unavailable.

No `.env` file is created or overwritten by remediation. `ENVIRONMENT-CHANGES.md` records the exact names and rollout order.

## 4. External service and manual requirements

- Google Cloud OAuth client must allow the configured redirect URI and support PKCE S256.
- Gmail Pub/Sub topic and service-account OIDC verification must be configured for live webhook testing.
- Google token revocation endpoint must be reachable during disconnect tests.
- DKIM/SPF/DMARC alignment would require mail-provider metadata not currently modeled; therefore auto-confirm is disabled by default in favor of manual review.
- Migration SQL, production deployment, secret rotation, browser/visual checks, live Gmail flows and load tests are manual operations and are documented, not executed.

## 5. Implementation and verification workflow

1. Implement one logical group at a time; inspect the diff after each group.
2. Run `npx tsc --noEmit --incremental false --pretty false`, `npm run lint`, and relevant tests after each group.
3. Update `REMEDIATION-TRACKER.md` with actual status, files and test evidence.
4. Generate migration SQL with `prisma migrate diff`, review every destructive statement, and store the SQL plus rollback notes in `DATABASE-MIGRATION-GUIDE.md`. Do not execute against production.
5. Verify existing sessions, resumes, applications, drafts, job ingestion, dashboard and Gmail connection data remain intact using an isolated database or read-only checks.
6. Record only checks actually executed in `FIX-VERIFICATION.md`.

## 6. Rollback considerations

- Application code: revert individual commits/groups; the pre-remediation backup is available for comparison or selective restore.
- Schema: each forward migration has a hand-reviewed companion rollback that only drops newly added objects or indexes; no rollback deletes user tables or rows.
- Token secrets: keep the previous `AUTH_SECRET` available for an overlap window only if explicitly required by a documented migration plan; rotate `GMAIL_STATE_SECRET` independently.
- Integration tokens: legacy raw tokens continue to work during a documented transition; removal is a separate opt-in rotation step.
- Demo data: seed changes never delete existing rows; rollback of demo records is not required for production safety.
