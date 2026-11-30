# CareerOS Architecture Review

**Audit date:** 2026-11-29 · **Scope:** working tree, read-only · **Companion:** [`BUG-REPORT.md`](./BUG-REPORT.md)

---

## 1. System shape

CareerOS is a single Next.js 16 App Router application with a PostgreSQL database accessed through Prisma. There is no separate backend service; all server logic lives in React Server Components, Server Actions and Route Handlers under `src/app/api/`.

| Layer | Implementation | Notes |
|---|---|---|
| Presentation | `src/app/(auth)`, `src/app/(app)`, `src/components/**` | Server components for data loading; Radix-based client components for interaction |
| Auth/session | `src/lib/session.ts`, `(auth)/login/actions.ts`, `(auth)/signup/actions.ts` | JWT in httpOnly cookie, bcrypt passwords, server-side `requireUser()` in layouts |
| API | 38 route handlers under `src/app/api/**` | JSON responses; mostly `getSessionUserId()` scoped by `userId` |
| Domain logic | `src/lib/dashboard.ts`, `job-radar.ts`, `gmail-*.ts`, `application-dedupe.ts`, etc. | Business rules split across lib modules; some duplication between UI and server |
| Data | `prisma/schema.prisma` (25 models, 19 enums), `prisma/seed.ts` | `db push` workflow; no migration history |
| Integrations | Gmail API + Pub/Sub webhook, Google OAuth, bookmarklet ingest, location autocomplete APIs | Durable DB-backed job queue for Gmail sync |
| Deployment config | `docker-compose.yml`, `next.config.ts`, `package.json` | No Dockerfile, CI, or production deployment manifest |

---

## 2. Request flows

### 2.1 Web UI
1. `(app)/layout.tsx` calls `requireUser()`, which verifies the JWT and loads the user row (`session.ts:53-74`).
2. Pages call server-side loaders (e.g. `getDashboardData`) directly against Prisma.
3. Client components mutate via `postJson`/`patchJson`/`deleteJson` (`client-api.ts`) and `router.refresh()`.
4. Drafts are persisted server-side via `/api/drafts` keyed by `(userId, key)`.

**Weaknesses:** auth policy is duplicated between layouts/pages and APIs (BUG-010, BUG-032); dashboard loaders fetch full per-user tables into memory (BUG-019); some client state is recomputed with different semantics (BUG-021, BUG-061, BUG-063, BUG-064).

### 2.2 Bookmarklet / job ingest
1. `/jobs` builds a `javascript:` bookmarklet from a token and a header-derived base URL (`jobs/page.tsx:23-26`, `job-portals.ts:172-201`).
2. The bookmarklet scrapes job cards and POSTs to `/api/jobs/ingest` with `Authorization: Bearer <token>`.
3. `resolveApiUser` looks up `User.apiToken` raw, falling back to the session cookie (`job-radar.ts:98-110`).
4. `ingestCapturedJobs` loops jobs sequentially, creating/updating companies, applications and captures (`job-radar.ts:171-360`).

**Weaknesses:** long-lived plaintext token in a shareable bookmark (BUG-011, BUG-031), header-derived JS injection surface (BUG-065), unbounded payloads (BUG-016), sequential work (BUG-029), status regression on re-ingest (BUG-030), and a broad portal-subdomain CORS allowlist that permits the `Authorization` header (BUG-071).

### 2.3 Gmail OAuth and sync
1. `/api/gmail/connect` creates an HS256 state JWT signed with `AUTH_SECRET` and stores it in a cookie.
2. `/api/gmail/callback` verifies state equality, exchanges the code, encrypts tokens with AES-GCM and upserts `GmailConnection`.
3. Pub/Sub pushes are verified with Google OIDC (`pubsub.ts`), enqueue `BackgroundJob` rows, and `/api/cron/process-jobs` runs a DB-backed worker.
4. Message analysis may auto-confirm applications into the main pipeline.

**Weaknesses:** state/session token confusion (BUG-001), no PKCE (BUG-012), callback not session-bound (BUG-017), auto-confirm from spoofable email (BUG-007), replay/history-order issues (BUG-013, BUG-014), and no Google-side revocation on disconnect (BUG-037).

---

## 3. Data model assessment

**Strengths:** clear `User` tenant root with cascading relations on most child tables; rich enums; useful indexes on common filters; append-only-style `ApplicationEvent` history; durable `BackgroundJob` queue; dedupe-oriented unique constraints on applications and captures.

**Structural gaps:**
- `Application.resumeId` FK is not tenant-scoped → cross-user link possible (BUG-008).
- `JobCapture.savedSearchId` has no relation/FK (BUG-026).
- PostgreSQL unique constraints allow multiple NULLs, so identity-free applications duplicate (BUG-024).
- `isDefault` on `Resume`/`EmailTemplate` has no partial unique constraint (BUG-046); seed creates seven defaults (BUG-047).
- Indexes missing/mismatched for common sorts (`userId, updatedAt`; event ordering; name lookups) — BUG-041, BUG-042, BUG-043, BUG-044.
- `User.email` has a redundant explicit index (BUG-045).
- `apiToken` is a raw unique string with no expiry metadata (BUG-011).
- No migration history; `db push` makes schema evolution unversioned (BUG-054).

---

## 4. Cross-cutting themes

### 4.1 Trust boundaries are inconsistently enforced
Most APIs scope reads by `userId`, but several paths accept relation IDs without checking they belong to the same tenant (BUG-008, BUG-053) or trust external data too strongly (BUG-007, BUG-065, BUG-070, BUG-071). The session verifier treats all `AUTH_SECRET` JWTs as sessions (BUG-001).

### 4.2 Server/client duplication of business rules
Dashboard percentages are computed server-side and partly recomputed in `TodayFocus` (BUG-021, BUG-061). Application verification status is sent by the form but stripped by Zod and derived in the route (BUG-062). Draft-backed list search competes with URL state (BUG-064). These duplications cause silent divergence rather than crashes.

### 4.3 Mutation atomicity and concurrency
Several POST handlers write a record then an activity log as separate statements (BUG-025); duplicate checks are check-then-create (BUG-024); optimism rollback uses whole-object snapshots (BUG-063); default-flag updates are manually coordinated (BUG-046); background job claiming is the notable exception and is implemented correctly with a conditional claim.

### 4.4 Operational readiness
`package.json` provides dev/build/lint/DB scripts but no test script, no CI, no migrations, no production deployment manifest, and a destructive seed wired into `setup` (BUG-009, BUG-054). `npm audit` reports four high advisories confined to the dev Prisma toolchain.

---

## 5. Architecture positives to preserve

- Server-side route protection in the `(app)` layout/pages rather than client-only guards.
- User-scoped draft storage on the server (`userId_key`), avoiding browser-local cross-user leakage.
- AES-256-GCM encryption for Google tokens and a durable, claim-based background job queue.
- Strong Pub/Sub OIDC verification and timing-safe cron secret comparison.
- Layered resume upload validation (size, MIME, extension, `%PDF-` magic bytes, path containment).
- Consistent JSON error envelopes on most API routes; no `dangerouslySetInnerHTML` found.

---

## 6. Architectural recommendations (mapped to roadmap)

| Priority | Change | Bug IDs |
|---|---|---|
| P0 | Separate token purposes/secrets and add strict claim verification | BUG-001 |
| P0 | Introduce `requireApiUser()` and use it across all API routes | BUG-004, BUG-010, BUG-032 |
| P0 | Add shared-store rate limiting and demo/production guards | BUG-002, BUG-003, BUG-005, BUG-009 |
| P1 | Make tenant ownership explicit at the DB layer (composite FKs / partial indexes) | BUG-008, BUG-024, BUG-026, BUG-046 |
| P1 | Move Gmail trust decisions behind verified sender identity or manual review | BUG-007, BUG-017, BUG-013, BUG-014, BUG-037 |
| P1 | Redesign bookmarklet credentials, origin derivation and CORS allowlist | BUG-011, BUG-031, BUG-065, BUG-070, BUG-071 |
| P2 | Consolidate client/server state models (dashboard focus, verification, list search, optimistic rollback) | BUG-021, BUG-061, BUG-062, BUG-063, BUG-064 |
| P2 | Add versioned Prisma migrations and a test/CI pipeline | BUG-054, Testing Report |
| P3 | Index alignment, query bounding and dependency upgrade | BUG-019, BUG-041..045, dependency advisories |
