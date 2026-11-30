# CareerOS Bug Report

**Audit date:** 2026-11-29 · **Scope:** working tree audited as-is · **Total findings:** 71

Legend: **Confirmed** = proven from code; **Potential** = conditional/runtime-dependent; **Recommendation** = hardening. Severity: Critical / High / Medium / Low.

| Severity | Confirmed | Potential | Recommendation | Total |
|---|---:|---:|---:|---:|
| Critical | 1 | 0 | 0 | 1 |
| High | 8 | 0 | 0 | 8 |
| Medium | 22 | 6 | 2 | 30 |
| Low | 16 | 13 | 3 | 32 |
| **Total** | **47** | **19** | **5** | **71** |

---

## Critical

### BUG-001 — Critical / Confirmed — OAuth state JWT is accepted as a session JWT
- **Files/lines:** `src/lib/session.ts:16-21,38-50`; `src/lib/gmail.ts:100-113`
- **Function/component:** `createSession`, `getSessionUserId`; `createGmailState`, `gmailStateSecret`
- **Exact code/line:** session token `new SignJWT({ sub: userId })...sign(getSecret())` and verify `return typeof payload.sub === "string" ? payload.sub : null;`; Gmail state `new SignJWT({ purpose: "gmail-oauth" }).setProtectedHeader({ alg: "HS256" }).setSubject(userId)...sign(gmailStateSecret())`, where `gmailStateSecret()` returns `AUTH_SECRET`.
- **Why:** Both token types use the same secret, algorithm and `sub` claim. Session verification checks no type/audience/purpose, so a Gmail state token satisfies it.
- **Reproduction:** Capture the `state` value from `/api/gmail/connect` redirect; set cookie `careeros_session=<state>` in another browser; call `GET /api/gmail/status`.
- **Expected:** Only session-issued tokens authenticate.
- **Actual:** Request authenticates as the state's subject for up to 10 minutes.
- **Recommended fix:** Use separate secrets for session and OAuth state; add strict `aud`/`purpose` checks in both verifiers; add `jti` and verify subject existence.

---

## High

### BUG-002 — High / Confirmed — Login account enumeration and timing oracle
- **Files/lines:** `src/app/(auth)/login/actions.ts:32-49`; `src/app/(auth)/signup/actions.ts:49-58`
- **Function/component:** `loginAction`, `signupAction`
- **Exact code/line:** `if (!user) return { error: "No account found with that email address." }` (line 37-42); wrong password returns `"That password doesn't match. Try again."` (45-49); `bcrypt.compare` is skipped entirely for unknown users.
- **Why:** Distinct messages and measurable work difference reveal whether an email is registered; signup also confirms existing accounts.
- **Reproduction:** Submit login for random vs known email with wrong password; compare messages/response times.
- **Expected:** Uniform error and comparable work for all invalid credentials.
- **Actual:** Account existence is disclosed.
- **Recommended fix:** Return one generic message; perform a dummy bcrypt compare for absent users; add rate limiting (BUG-003).

### BUG-003 — High / Confirmed — No rate limiting or brute-force protection
- **Files/lines:** `login/actions.ts:19-54`; `signup/actions.ts:27-87`; `src/app/api/integration-token/route.ts:8-17`; `src/app/api/cron/process-jobs/route.ts:6-28`; no `middleware.*` exists.
- **Function/component:** all unauthenticated/auth endpoints
- **Exact code/line:** no attempt counter, IP/email throttle, lockout, CAPTCHA or `429` response appears in any auth path (repo-wide search).
- **Why:** Unlimited password guessing, credential stuffing, signup spam and token-regeneration floods are possible.
- **Reproduction:** Repeatedly POST login with different passwords; no throttling occurs.
- **Expected:** Per-IP and per-account throttling with exponential backoff.
- **Actual:** Unlimited attempts.
- **Recommended fix:** Add shared-store rate limiting (Redis/DB) and 429 responses; alert on repeated failures.

### BUG-004 — High / Confirmed — Stateless JWT sessions have no revocation or subject-validity check
- **Files/lines:** `src/lib/session.ts:8,16-36,38-50`; `src/app/api/auth/signout/route.ts:4-9`
- **Function/component:** `createSession`, `destroySession`, `getSessionUserId`
- **Exact code/line:** `const SESSION_AGE = 60 * 60 * 24 * 7;`; `destroySession()` only deletes the cookie; `jwtVerify(...)` returns `payload.sub` without checking the user row.
- **Why:** A copied/stolen JWT stays valid for 7 days after logout, password change or user deletion; `getSessionUserId()` yields IDs for deleted users on most APIs.
- **Reproduction:** Capture cookie, log out, replay cookie against any API — still authenticated.
- **Expected:** Session invalidated server-side on logout/password change/deletion.
- **Actual:** Cookie-only logout; no server-side revocation.
- **Recommended fix:** Add session records keyed by `jti` with revocation, or at minimum a `tokenVersion` claim checked against the user row on every request.

### BUG-005 — High / Confirmed — Unauthenticated demo login plus hardcoded seeded credentials
- **Files/lines:** `src/app/(auth)/login/actions.ts:56-67`; `prisma/seed.ts:25-26,93,98-99,1173`; `src/app/(auth)/login/login-form.tsx:20-23`
- **Function/component:** `demoLoginAction`, seed bootstrap
- **Exact code/line:** `const user = await prisma.user.findUnique({ where: { email: "demo@careeros.app" } }); ... await createSession(user.id);`; `const DEMO_PASSWORD = "careeros123";`; `console.log(\`Demo account: ${DEMO_EMAIL} / ${DEMO_PASSWORD}\`)`.
- **Why:** Any visitor can obtain a real session with one form submission; the password is fixed and printed.
- **Reproduction:** Visit `/login`, click the demo login button.
- **Expected:** Demo access gated and disabled in production.
- **Actual:** Unconditional login path to a known account.
- **Recommended fix:** Gate behind `ENABLE_DEMO_LOGIN=false` default in production; generate the demo password from env; stop logging it.

### BUG-006 — High / Confirmed — Weak committed database credentials and host exposure
- **Files/lines:** `docker-compose.yml:6-11`
- **Function/component:** Postgres service configuration
- **Exact code/line:** `POSTGRES_USER: careeros`, `POSTGRES_PASSWORD: careeros`, `POSTGRES_DB: careeros`, `ports: - "5433:5432"`.
- **Why:** Trivial guessable credential published on all host interfaces; DB contains password hashes, encrypted Gmail tokens and API tokens.
- **Reproduction:** `psql postgresql://careeros:careeros@localhost:5433/careeros`.
- **Expected:** Secrets from environment, bound to loopback for local dev.
- **Actual:** Known credential reachable externally if host firewall permits.
- **Recommended fix:** Use `${POSTGRES_PASSWORD:?}` with no default; bind `127.0.0.1:5433:5432`; document production secret management.

### BUG-007 — High / Confirmed — Gmail auto-confirm trusts attacker-controllable email content
- **Files/lines:** `src/lib/gmail-detection.ts:258-298`; `src/lib/gmail-sync.ts:73-105`
- **Function/component:** `analyzeGmailMessage`, `processGmailMessage`
- **Exact code/line:** `if (urlMatch) { ... confidence += 20; autoConfirmEligible = true; }`; `if (normalizedCompany) confidence += 12; ... if (ATS_HOST_PATTERNS.some(...from.email...)) confidence += 5; ...`; `if (analysis.autoConfirmEligible && analysis.confidence >= 80) applyGmailDetection({ mode: "auto" })`.
- **Why:** `From`, `Subject` and body URLs are unauthenticated SMTP data; confidence ≥80 is reachable purely from sender-controlled values matched to a discoverable posting URL. No DKIM/SPF/DMARC or verified-domain binding.
- **Reproduction:** Send a crafted "application received" email from `careers@greenhouse.io` containing a victim's existing posting URL; next sync auto-confirms it as `APPLIED`/`EMAIL_VERIFIED`.
- **Expected:** Auto-confirmation only with authenticated sender alignment or explicit user review.
- **Actual:** False application state and activity log entries can be injected by any sender.
- **Recommended fix:** Require verified sender-domain/DKIM alignment with the matched company, or remove auto-confirm in favour of manual review.

### BUG-008 — High / Confirmed — Cross-user `resumeId` assignment on application update
- **Files/lines:** `src/lib/validations.ts:81`; `src/app/api/applications/[id]/route.ts:40,60-66,102-129`; `prisma/schema.prisma:342,354`; `src/components/applications/application-form-dialog.tsx:147,157`
- **Function/component:** `PATCH /api/applications/[id]`
- **Exact code/line:** `resumeId: optionalText` in `applicationUpdateSchema`; ownership is checked for `companyId` only (line 60-66); `data: { ...data, dateApplied: appliedDate, ... }` spreads `resumeId` unvalidated into `tx.application.update`.
- **Why:** The FK is `Resume.id` only with no `(userId, resumeId)` constraint, so user A can link user B's resume. `GET` returns `resume: { id, name }` (line 25), leaking B's resume name.
- **Reproduction:** `PATCH /api/applications/<A-app>` with `{ "resumeId": "<B-resume-id>" }`; then GET returns B's resume metadata.
- **Expected:** 400/404 unless the resume belongs to the session user.
- **Actual:** Cross-user link persists.
- **Recommended fix:** Validate `resumeId` with `prisma.resume.findFirst({ where: { id, userId } })` or remove it from the PATCH schema; add a composite tenant FK.

### BUG-009 — High / Confirmed — Destructive, unguarded seed
- **Files/lines:** `prisma/seed.ts:25-26,80-91,145-152,1172-1173`; `package.json:12,14`
- **Function/component:** seed `main()`
- **Exact code/line:** `await prisma.user.deleteMany();` (and companies, applications, resumes, etc.); `await rm(resumeStorageRoot, { recursive: true, force: true });`; fixed demo credentials logged at line 1173.
- **Why:** Running `npm run db:seed` against any populated environment deletes all users/business data and every stored resume with no confirmation or environment guard.
- **Reproduction:** Populate DB, run `npm run db:seed`; all data is wiped.
- **Expected:** Dev-only, explicitly confirmed, scoped seed.
- **Actual:** Full destructive reset, not in a transaction.
- **Recommended fix:** Guard with `NODE_ENV !== "production"` plus `--force`; scope deletes to demo records; never delete the shared resume root.

---

## Medium

### BUG-010 — Medium / Confirmed — API auth responses inconsistent (redirect instead of 401)
- **Files/lines:** `src/lib/session.ts:38-51,70-73`; `src/app/api/saved-searches/route.ts:13,22`; `src/app/api/saved-searches/[id]/route.ts:15,63`; `src/app/api/job-captures/[id]/route.ts:13,38`; `src/lib/client-api.ts:11-12`
- **Function/component:** `requireUser`, API route guards, `request`
- **Exact code/line:** `if (!user) redirect("/login");`; clients do `const data = (await response.json().catch(() => ({}))) ... throw new Error(data.error ?? "Something went wrong...")`.
- **Why:** Route handlers using `requireUser()` return `307` HTML redirects; other APIs return JSON 401. `getSessionUserId()` also never verifies the user exists.
- **Reproduction:** Clear cookie; `GET /api/saved-searches` → 307; `GET /api/applications` → 401 JSON.
- **Expected:** Uniform `401 { "error": "Unauthorized" }`.
- **Actual:** Mixed 307/401/empty-data behaviour.
- **Recommended fix:** Introduce `requireApiUser()` that verifies the JWT and loads the user, returning JSON 401; use in all route handlers.

### BUG-011 — Medium / Confirmed — API integration tokens stored in plaintext and non-expiring
- **Files/lines:** `src/lib/job-radar.ts:20-40,98-110`; `prisma/schema.prisma:213`; `src/app/api/integration-token/route.ts:8-17`
- **Function/component:** `ensureIntegrationToken`, `regenerateIntegrationToken`, `resolveApiUser`
- **Exact code/line:** `return randomBytes(32).toString("hex");`; `data: { apiToken: token }`; lookup `where: { apiToken: token }`; `apiToken String? @unique`.
- **Why:** DB read access yields all ingest credentials; no expiry, `lastUsedAt` or rotation metadata.
- **Reproduction:** Inspect DB row for any user after visiting `/jobs` — raw token is stored.
- **Expected:** Store a SHA-256/HMAC digest with expiry metadata.
- **Actual:** Raw long-lived bearer token.
- **Recommended fix:** Hash tokens at rest, add `expiresAt`/`lastUsedAt`, and support overlapping rotation.

### BUG-012 — Medium / Recommendation — Gmail OAuth flow lacks PKCE
- **Files/lines:** `src/lib/gmail.ts:146-159,185-197`
- **Function/component:** `buildGmailAuthorizationUrl`, `exchangeGmailCode`
- **Exact code/line:** authorize params contain `client_id`, `redirect_uri`, `response_type`, `scope`, `state` but no `code_challenge`; token exchange sends `code` and `grant_type` but no `code_verifier`.
- **Why:** OAuth 2.1 defence-in-depth against authorization-code interception is missing; CSRF relies solely on the state cookie.
- **Reproduction:** Inspect the redirect URL to Google — no PKCE parameters.
- **Expected:** S256 PKCE challenge/verifier bound to the state cookie.
- **Actual:** No PKCE.
- **Recommended fix:** Generate verifier at connect time, store it in the httpOnly state cookie, send challenge and verifier.

### BUG-013 — Medium / Confirmed — Webhook ignores Pub/Sub `messageId`; no replay dedupe
- **Files/lines:** `src/app/api/gmail/webhook/route.ts:8-13,28-50`; `src/lib/pubsub.ts:31-45`
- **Function/component:** `POST /api/gmail/webhook`
- **Exact code/line:** `messageId: z.string().optional()` is parsed but never used; loop enqueues `GMAIL_HISTORY_SYNC` for each connection using only `{ historyId }`.
- **Why:** Pub/Sub is at-least-once; duplicates enqueue duplicate sync jobs and waste Gmail quota.
- **Reproduction:** Deliver the same signed push twice; two jobs are enqueued.
- **Expected:** Idempotent handling keyed by `messageId`/OIDC `jti`.
- **Actual:** Duplicate work.
- **Recommended fix:** Persist processed IDs with TTL and short-circuit; add per-user sync cooldown.

### BUG-014 — Medium / Confirmed — Stale webhook payload can rewind `historyId`
- **Files/lines:** `src/lib/gmail-sync.ts:168-177,202-220`
- **Function/component:** `historySync`
- **Exact code/line:** `const startHistoryId = payload.historyId ?? connection.historyId; let latestHistoryId = startHistoryId;` — no `max(payload, stored)`; later writes `historyId: latestHistoryId`.
- **Why:** Out-of-order Pub/Sub delivery can move stored history backwards, causing reprocessing and delayed catch-up.
- **Reproduction:** Deliver an older `historyId` after a newer one; connection state regresses.
- **Expected:** Monotonic `historyId`.
- **Actual:** May decrease.
- **Recommended fix:** Initialize with `compareHistoryId`-based maximum and skip jobs older than stored state.

### BUG-015 — Medium / Potential — Unbounded Gmail pagination and per-message API calls
- **Files/lines:** `src/lib/gmail.ts:315-343`; `src/lib/gmail-sync.ts:52-64,178-210`
- **Function/component:** `listRecentGmailMessages`, `listGmailHistory`, `historySync`
- **Exact code/line:** `maxResults: "500"` / `"100"` with `do { ... pageToken = data.nextPageToken } while (pageToken);` and `for (const id of ids) await processGmailMessage(connection, id);`
- **Why:** No page cap, batching or per-job API budget; large mailboxes can exceed serverless timeouts and quotas.
- **Reproduction:** Connect a mailbox with thousands of unprocessed messages; observe thousands of sequential calls in one job.
- **Expected:** Bounded pages with continuation tokens.
- **Actual:** Potentially unbounded sequential work.
- **Recommended fix:** Cap pages per job, persist continuation tokens, use Gmail batch APIs and enforce call budgets.

### BUG-016 — Medium / Potential — `jobs/ingest` accepts unbounded free-text fields
- **Files/lines:** `src/lib/validations.ts:20-23,264-287`; `src/app/api/jobs/ingest/route.ts:27-30`
- **Function/component:** `capturedJobSchema`, `jobIngestSchema`, `POST /api/jobs/ingest`
- **Exact code/line:** `optionalText` has no `.max()`; `description: optionalText, salaryText: optionalText, externalId: optionalText`; array allows `.max(100)`; route calls `request.json()` with no body-size cap.
- **Why:** Up to 100 multi-megabyte strings per request can be persisted into `JobCapture.raw`.
- **Reproduction:** POST 100 jobs with 5 MB descriptions using a valid token.
- **Expected:** Bounded field/body sizes.
- **Actual:** Large payloads accepted.
- **Recommended fix:** Add `.max()` limits (e.g. 50 KB descriptions, 200 char IDs) and enforce a request body size limit.

### BUG-017 — Medium / Confirmed — OAuth callback does not bind state to the current session
- **Files/lines:** `src/app/api/gmail/callback/route.ts:25-28,37-69`; `src/lib/gmail.ts:115-127`
- **Function/component:** `GET /api/gmail/callback`, `verifyGmailState`
- **Exact code/line:** `const userId = await verifyGmailState(params.get("state"), request.cookies.get(GMAIL_STATE_COOKIE)?.value ?? null);` — no `getSessionUserId()` comparison; then `prisma.gmailConnection.upsert({ where: { userId } ... })`.
- **Why:** A connect flow started as A can be completed while logged in as B, attaching Gmail tokens to A; state is not single-use until late.
- **Reproduction:** Start connect as A, log out, log in as B, complete callback with the retained state cookie.
- **Expected:** Callback requires active session matching the state subject.
- **Actual:** State subject alone authorizes the connection.
- **Recommended fix:** Verify session ID equals state ID, delete state cookie immediately and make it single-use.

### BUG-018 — Medium / Confirmed — Raw internal errors returned to clients
- **Files/lines:** `src/app/api/gmail/detections/[id]/confirm/route.ts:16-21`
- **Function/component:** `POST /api/gmail/detections/[id]/confirm`
- **Exact code/line:** `{ error: error instanceof Error ? error.message : "Could not confirm detection" }`.
- **Why:** Prisma/DB/internal messages can leak schema details and detection metadata.
- **Reproduction:** Trigger an internal error in detection confirmation; response contains the raw message.
- **Expected:** Generic client error with server-side correlation ID.
- **Actual:** Internal message serialized.
- **Recommended fix:** Log details server-side; return a fixed message.

### BUG-019 — Medium / Confirmed — Dashboard performs unbounded `findMany` queries
- **Files/lines:** `src/lib/dashboard.ts:117-139`
- **Function/component:** `getDashboardData`
- **Exact code/line:** `prisma.application.findMany({ where: { userId }, ... })`, `calendarEvent.findMany`, `task.findMany` with no `take` or date window; filtering happens in JS at lines 158-239.
- **Why:** Latency and memory scale with the user's entire history; counts could be computed in Postgres.
- **Reproduction:** Create thousands of applications/events/tasks and load `/`.
- **Expected:** Bounded queries plus DB aggregation.
- **Actual:** Full per-user scans.
- **Recommended fix:** Add `take`/date filters; use `count`/`groupBy` for stats.

### BUG-020 — Medium / Confirmed — `responseRate` denominator mismatch can exceed 100%
- **Files/lines:** `src/lib/dashboard.ts:158,225-232,261`
- **Function/component:** `getDashboardData`
- **Exact code/line:** `const submitted = applications.filter(app => app.dateApplied !== null);` vs `responseCount = applications.filter(app => status not in [INTERESTED, OPENED, PREPARING, APPLIED, WITHDRAWN]).length;` and `responseRate: Math.round((responseCount / submitted.length) * 100)`.
- **Why:** `responseCount` includes applications with no `dateApplied`, so numerator can exceed denominator.
- **Reproduction:** One submitted `INTERESTED` app plus two `HR_CONTACTED` apps with null `dateApplied` → 200%.
- **Expected:** Rate computed only over submitted applications.
- **Actual:** >100% possible.
- **Recommended fix:** Filter `responseCount` by `app.dateApplied !== null`.

### BUG-021 — Medium / Confirmed — `focusProgress` percentage can exceed 100% and uses a mismatched UI denominator
- **Files/lines:** `src/lib/dashboard.ts:234-239,275-279`; `src/components/dashboard/today-focus.tsx:81-87`
- **Function/component:** `getDashboardData`, `TodayFocus`
- **Exact code/line:** `completedFocusItems = tasks.filter(t => t.status === COMPLETED && isToday(t.completedAt)).length` while `totalFocusItems` counts follow-ups, today tasks and today interviews; UI computes `pendingCount ? Math.min(100, Math.round(completed / (pendingCount + completed) * 100)) : 0`.
- **Why:** Numerator and denominator describe different sets; completed events/follow-ups are not represented.
- **Reproduction:** One follow-up due; complete three unrelated tasks today → server reports 300%, UI shows a different value capped at 100%.
- **Expected:** One consistent focus model.
- **Actual:** Inflated/inconsistent progress.
- **Recommended fix:** Compute completed items from the same filtered sets in `getDashboardData()` and render that value directly.

### BUG-022 — Medium / Confirmed — Topbar notifications surface oldest past events first
- **Files/lines:** `src/lib/dashboard.ts:356-361`
- **Function/component:** `getNavCounts`/notifications query
- **Exact code/line:** `where: { userId, completed: false, startAt: { lte: todayEnd } }, orderBy: { startAt: "asc" }, take: 3`.
- **Why:** No lower bound; ascending order prioritizes the oldest overdue item forever.
- **Reproduction:** Create an uncompleted event a year ago plus one today; the year-old event occupies a slot.
- **Expected:** Near-term/recent overdue items.
- **Actual:** Oldest wins.
- **Recommended fix:** Add `startAt: { gte: startOfDay(subDays(now, 7)) }` or order by proximity to now.

### BUG-023 — Medium / Confirmed — Confirm endpoint is non-idempotent and emits incomplete history
- **Files/lines:** `src/app/api/applications/[id]/confirm/route.ts:36-70`; `src/app/api/applications/[id]/route.ts:131-153`
- **Function/component:** `POST /api/applications/[id]/confirm`
- **Exact code/line:** No guard for `existing.status === APPLIED`; always creates `APPLICATION_SUBMITTED` activity and `MARKED_APPLIED` event; PATCH additionally writes `STATUS_CHANGED`.
- **Why:** A repeated confirm is a common client retry and produces duplicate audit entries with a meaningless status transition, corrupting the activity timeline and event history.
- **Reproduction:** POST `/confirm` twice on an already-applied application → duplicate activity/event with `oldStatus = newStatus = APPLIED`.
- **Expected:** Idempotent confirmation with full status history.
- **Actual:** Duplicate/incomplete audit trail.
- **Recommended fix:** Early-return when already applied; emit `STATUS_CHANGED` like PATCH.

### BUG-024 — Medium / Confirmed — Duplicate detection is racy and NULL-permissive
- **Files/lines:** `src/lib/application-dedupe.ts:55-79`; `src/app/api/applications/route.ts:133-144`; `src/app/api/applications/[id]/route.ts:68-80`; `prisma/schema.prisma:363-364`
- **Function/component:** `findDuplicateApplication`, application create/update
- **Exact code/line:** `if (or.length === 0) return Promise.resolve(null);`; check happens outside the create transaction; `@@unique([userId, portal, externalJobId])` and `@@unique([userId, normalizedPostingUrl])` allow multiple NULLs.
- **Why:** Applications without URL/external ID can be duplicated freely; concurrent requests can race.
- **Reproduction:** POST two applications with `postingUrl: null` and identical titles — both succeed.
- **Expected:** DB-enforced uniqueness per user/job identity.
- **Actual:** Duplicates persisted.
- **Recommended fix:** Move lookup into the transaction; add partial unique indexes for non-null identities.

### BUG-025 — Medium / Confirmed — Main record and ActivityLog writes are not atomic
- **Files/lines:** `src/app/api/companies/route.ts:16-28`; `contacts/route.ts:26-43`; `events/route.ts:48-76`; `tasks/route.ts:45-71`; `outreach/route.ts:33-62`
- **Function/component:** CRUD POST handlers
- **Exact code/line:** `const company = await prisma.company.create({...}); await prisma.activityLog.create({...});` as separate statements.
- **Why:** A failed log write leaves the primary record but returns 500; retry creates a duplicate (no suitable unique constraints).
- **Reproduction:** Force the activity log insert to fail; primary record remains.
- **Expected:** Both writes or neither.
- **Actual:** Partial writes possible.
- **Recommended fix:** Wrap each pair in `prisma.$transaction` as the PATCH handlers do.

### BUG-026 — Medium / Confirmed — `JobCapture.savedSearchId` is a dangling scalar
- **Files/lines:** `prisma/schema.prisma:685,692-694`; `src/app/api/saved-searches/route.ts`
- **Function/component:** `JobCapture` model
- **Exact code/line:** `savedSearchId String?` with relations only for `user`, `company`, `application`; no `savedSearch` relation or backrelation on `SavedSearch`.
- **Why:** No referential integrity or cascade; ID can point to a nonexistent or another user's search.
- **Reproduction:** Delete a saved search; captures retain the stale ID.
- **Expected:** FK with `onDelete: SetNull` and ownership validation.
- **Actual:** Plain nullable string.
- **Recommended fix:** Add relation/backrelation and validate ownership on write.

### BUG-027 — Medium / Confirmed — User-controlled `fileUrl` becomes an external 302 redirect
- **Files/lines:** `src/app/api/resumes/route.ts:7-14,31-44`; `src/app/api/profile/resume/route.ts:37-39`
- **Function/component:** `POST /api/resumes`, `GET /api/profile/resume`
- **Exact code/line:** `fileUrl: z.string().trim().url(...)`; created resume has no `storagePath`; `if (!resume.storagePath) { if (/^https?:\/\//i.test(resume.fileUrl)) return Response.redirect(resume.fileUrl, 302); }`.
- **Why:** An authenticated user can store an attacker URL and have the app redirect victims to it.
- **Reproduction:** POST a resume with `fileUrl: "https://evil.example/phish"`, then GET `/api/profile/resume?id=<id>` → 302 to evil.example.
- **Expected:** Only internally owned URLs redirect; external links returned as data.
- **Actual:** Open redirect from an app endpoint.
- **Recommended fix:** Restrict redirects to own storage; store external links in a separate field.

### BUG-028 — Medium / Confirmed — Create application silently ignores selected resume
- **Files/lines:** `src/components/applications/application-form-dialog.tsx:147,158`; `src/app/api/applications/route.ts:146-150,162-176`
- **Function/component:** application form dialog, `POST /api/applications`
- **Exact code/line:** frontend sends `resumeId: resumeId === "none" ? null : resumeId`; server finds the default resume and writes `resumeId: resume?.id`, overwriting `data` via `...data` then explicit `resumeId`.
- **Why:** User selection is discarded without error.
- **Reproduction:** Select a non-default resume in Add Application; saved application points to default.
- **Expected:** Selected resume saved.
- **Actual:** Default resume saved silently.
- **Recommended fix:** Validate supplied `resumeId` against the session user and use it; fall back to default only when absent.

### BUG-029 — Medium / Confirmed — Sequential, unbatched job ingest
- **Files/lines:** `src/lib/job-radar.ts:171-360`
- **Function/component:** `ingestCapturedJobs`
- **Exact code/line:** `for (const job of input.jobs) { ... await findOrCreateCompany(...); await prisma.application.findFirst(...); await prisma.$transaction(...); await prisma.jobCapture.findUnique(...); ... }`
- **Why:** Up to 100 jobs produce hundreds of sequential DB round-trips with no batching or outer transaction.
- **Reproduction:** Ingest 100 jobs; observe linear latency and partial state if a later job fails.
- **Expected:** Batched lookups/upserts inside bounded concurrency.
- **Actual:** Sequential and partially atomic per job.
- **Recommended fix:** Pre-load companies/captures, use `createMany`/grouped transactions, bound concurrency.

### BUG-030 — Medium / Confirmed — Re-ingest resets `JobCapture.status` to `TRACKED`
- **Files/lines:** `src/lib/job-radar.ts:323-355`
- **Function/component:** `ingestCapturedJobs`
- **Exact code/line:** `const captureData = { ..., status: JobCaptureStatus.TRACKED, ... };` then `await prisma.jobCapture.update({ where: { id: existingCapture.id }, data: captureData });`
- **Why:** Every re-capture overwrites user workflow state (e.g. `APPLIED`, `DISMISSED`) with `TRACKED`.
- **Reproduction:** Mark a capture `APPLIED`, re-run the same bookmarklet, observe `TRACKED`.
- **Expected:** Preserve user-managed status on update.
- **Actual:** Status regresses.
- **Recommended fix:** Omit `status` from `captureData` on update, or preserve the existing value.

### BUG-031 — Medium / Confirmed — Long-lived API token embedded in a `javascript:` bookmarklet
- **Files/lines:** `src/lib/job-portals.ts:165-201`; `src/components/jobs/jobs-workspace.tsx:163-168,353-377,521-522`
- **Function/component:** `buildBookmarklet`, jobs workspace token UI
- **Exact code/line:** `var TOKEN='__TOKEN__';` … `return \`javascript:${encodeURIComponent(code.replaceAll("__TOKEN__", token) ...)}\``; fetch sends `Authorization: 'Bearer '+TOKEN`.
- **Why:** The non-expiring bearer token becomes part of a bookmark URL stored in browser bookmarks, sync/history and clipboard; anyone with the bookmark can act as the user.
- **Reproduction:** Copy the bookmarklet and decode it; the raw token is visible.
- **Expected:** Short-lived/scoped credentials, not embedded in shareable URLs.
- **Actual:** Permanent token in a `javascript:` URL.
- **Recommended fix:** Use short-lived scoped tokens or a same-origin extension/message channel; add rotation and display warnings (already partly present).

### BUG-032 — Medium / Potential — No middleware-based route protection
- **Files/lines:** `src/app/(app)/layout.tsx:12-14,32-44`; `src/app/(app)/page.tsx:29-31`; `src/lib/session.ts:70-74`; no `src/middleware.*`.
- **Function/component:** app layout/page guards
- **Exact code/line:** `const user = await requireUser();` in server layout/pages; `if (!user) redirect("/login");`.
- **Why:** Protection is per-layout/page rather than a centralized policy gate; new routes can omit it.
- **Reproduction:** Add a new route outside the `(app)` layout; no automatic protection.
- **Expected:** Centralized matcher plus server-side fallback.
- **Actual:** Protection works in audited pages but is distributed.
- **Recommended fix:** Add `middleware.ts` for protected path patterns while keeping `requireUser()` authoritative.

### BUG-033 — Medium / Potential — Sign-out endpoint lacks CSRF/origin check
- **Files/lines:** `src/components/auth/sign-out.tsx:13-33`; `src/app/api/auth/signout/route.ts:4-9`
- **Function/component:** `SignOutButton`, `POST /api/auth/signout`
- **Exact code/line:** `fetch("/api/auth/signout", { method: "POST", headers: { "Content-Type": "application/json" } })`; handler `await destroySession(); return NextResponse.json({ ok: true })` with no origin/referrer validation.
- **Why:** Cross-site logout CSRF is possible; client redirect only happens on a successful fetch response.
- **Reproduction:** Trigger a cross-site POST while authenticated; the cookie is cleared.
- **Expected:** Origin/same-site validation and robust post-logout navigation.
- **Actual:** Any POST clears the session.
- **Recommended fix:** Validate `Origin`/`Sec-Fetch-Site`; prefer a Server Action; call `router.refresh()` after navigation.

### BUG-034 — Medium / Potential — `useFormDraft` restore relies on synthetic DOM events
- **Files/lines:** `src/lib/use-form-draft.ts:68-131,165-191`
- **Function/component:** `useFormDraft` restore logic
- **Exact code/line:** `if (control.checked !== desired) control.click();` and `for (const type of ["input", "change"]) { const event = new Event(type, { bubbles: true }); ... control.dispatchEvent(event); }`.
- **Why:** Synthetic click/change dispatch can trigger unintended handlers in custom/controlled widgets; restore events are marked but rely on target identity.
- **Reproduction:** Use a custom Radix control that reacts to click beyond value sync; restore a draft and observe side effects.
- **Expected:** Value restoration without side effects.
- **Actual:** Brittle for complex widgets.
- **Recommended fix:** Restore through React state where possible; persist/restore controlled select state separately.

### BUG-035 — Medium / Recommendation — Defensive URL scheme guard on rendered external links
- **Files/lines:** `src/lib/validations.ts:26-37,209-228`; `src/app/(app)/profile/page.tsx:129-144,174-200`; `src/components/settings/gmail-integration.tsx:175-183`
- **Function/component:** profile links, detection links
- **Exact code/line:** write-side `refine((value) => new URL(value).protocol === "http:" || "https:")`; render-side `<a href={detection.postingUrl} target="_blank" rel="noreferrer">`.
- **Why:** Profile URLs are validated on write, but Gmail detection URLs come from external data and should be sanitized at render time.
- **Reproduction:** If any ingestion path stores a non-http(s) URL, the anchor renders it.
- **Expected:** Only safe http(s) links rendered.
- **Actual:** No render-time guard.
- **Recommended fix:** Add `safeExternalHttpUrl()` used for all externally sourced links.

---

## Low

### BUG-036 — Low / Confirmed — Cron endpoint has no rate limiting (auth itself is sound)
- **Files/lines:** `src/lib/cron-auth.ts:3-14`; `src/app/api/cron/process-jobs/route.ts:6-28`
- **Function/component:** `isCronAuthorized`, `processJobs`
- **Exact code/line:** `expected.length === provided.length && timingSafeEqual(expected, provided)` with fail-closed `if (!secret) return false;`; no throttle around GET/POST.
- **Why:** Unlimited authentication attempts on a public endpoint (mitigated by high-entropy secret).
- **Reproduction:** Send repeated unauthenticated requests; each returns 401 with no throttling.
- **Expected:** Per-IP 429 after a threshold.
- **Actual:** Unlimited attempts.
- **Recommended fix:** Add rate limiting; consider POST-only unless Vercel Cron GET is required.

### BUG-037 — Low / Confirmed — Disconnect does not revoke Google tokens or purge detection PII
- **Files/lines:** `src/app/api/gmail/disconnect/route.ts:10-25`; `src/lib/gmail.ts:199-227`
- **Function/component:** `POST /api/gmail/disconnect`
- **Exact code/line:** transaction deletes `gmailConnection`, `gmailMessage` and Gmail background jobs only; no `oauth2.googleapis.com/revoke` call; `ApplicationDetection.metadata` retains `from`/`subject`/`snippet`.
- **Why:** Stolen refresh tokens remain usable at Google and email PII persists after disconnect.
- **Reproduction:** Disconnect, then inspect detection metadata / attempt token use.
- **Expected:** Server-side revocation and PII purge.
- **Actual:** Local-only cleanup.
- **Recommended fix:** Call Google revocation; purge Gmail detection metadata.

### BUG-038 — Low / Potential — Token encryption lacks AAD binding and key rotation
- **Files/lines:** `src/lib/token-encryption.ts:3-15,23-33,35-50`
- **Function/component:** `encryptSecret`, `decryptSecret`
- **Exact code/line:** `const VERSION = "v1";`, `createCipheriv(ALGORITHM, getKey(), iv)`, `value.split(".")` with a single key; no `setAAD`.
- **Why:** AES-GCM is correct, but ciphertext is not bound to a user/connection and rotating the key breaks all stored tokens.
- **Reproduction:** Copy a ciphertext from one connection row to another; it still decrypts.
- **Expected:** AAD-bound records with key-ID rotation support.
- **Actual:** Portable ciphertext, single key version.
- **Recommended fix:** Pass user/connection ID as AAD; support multi-key decryption by key ID.

### BUG-039 — Low / Confirmed — Non-Zod errors silently swallowed as generic 500
- **Files/lines:** `companies/[id]/route.ts:48-52`; `contacts/[id]/route.ts:56-60`; `events/[id]/route.ts:73-77`; `tasks/route.ts:74-78`; `tasks/[id]/route.ts:107-111`; `outreach/route.ts:65-69`; `outreach/[id]/route.ts:79-83`; `resumes/route.ts:45-49`; `resumes/[id]/route.ts:58-62`; `profile/route.ts:25-29`; `job-captures/[id]/route.ts:29-33`
- **Function/component:** multiple API error handlers
- **Exact code/line:** `return NextResponse.json({ error: firstZodMessage(error, "Could not update ...") }, { status: isZodError(error) ? 400 : 500 });` with no `console.error` in the non-Zod branch.
- **Why:** Unexpected failures leave no server-side diagnostic (clients do not receive stack traces).
- **Reproduction:** Force a DB error; check server logs — no entry.
- **Expected:** Logged unexpected errors.
- **Actual:** Silent 500.
- **Recommended fix:** Add `if (!isZodError(error)) console.error(...)` with correlation IDs.

### BUG-040 — Low / Confirmed — Dead inner condition in normalized URL update
- **Files/lines:** `src/app/api/applications/[id]/route.ts:120-125`
- **Function/component:** PATCH application
- **Exact code/line:** `data.postingUrl !== undefined ? normalizeJobUrl(data.postingUrl !== undefined ? data.postingUrl : existing.postingUrl) : undefined`
- **Why:** Inner ternary's else branch is unreachable.
- **Reproduction:** Static inspection; no runtime difference.
- **Expected:** `normalizeJobUrl(data.postingUrl)`.
- **Actual:** Redundant condition.
- **Recommended fix:** Simplify to `normalizeJobUrl(data.postingUrl)`.

### BUG-041 — Low / Confirmed — ApplicationEvent index does not match query ordering
- **Files/lines:** `prisma/schema.prisma:389`; `src/app/api/applications/[id]/events/route.ts:25`
- **Function/component:** ApplicationEvent model, events list query
- **Exact code/line:** `@@index([userId, applicationId, createdAt])` vs `orderBy: [{ eventDate: "desc" }, { createdAt: "desc" }]`.
- **Why:** Query cannot use the index for its primary sort key.
- **Reproduction:** Query many events; sort is not index-backed.
- **Expected:** Matching composite index.
- **Actual:** Potential sequential scan/sort.
- **Recommended fix:** Add `@@index([userId, applicationId, eventDate, createdAt])`.

### BUG-042 — Low / Recommendation — Missing index for default application sort
- **Files/lines:** `prisma/schema.prisma:365-369`; `src/app/api/applications/route.ts:92-95`; `src/lib/dashboard.ts:117-121`
- **Function/component:** Application model, list queries
- **Exact code/line:** default `orderBy: { updatedAt: "desc" }` with `where: { userId, ... }` but no `@@index([userId, updatedAt])`.
- **Why:** Default list/dashboard sorts are not index-supported.
- **Reproduction:** Large application tables show sort cost.
- **Expected:** Composite index.
- **Actual:** Missing.
- **Recommended fix:** Add `@@index([userId, updatedAt])`.

### BUG-043 — Low / Potential — Job-title autocomplete uses unindexed `contains` filters
- **Files/lines:** `prisma/schema.prisma:648-660`; `src/app/api/job-titles/autocomplete/route.ts:63-77`
- **Function/component:** autocomplete query
- **Exact code/line:** `AND: tokens.map((token) => ({ normalizedTitle: { contains: token } }))`; only `@@index([usageCount])` exists.
- **Why:** B-tree indexes do not help `%term%` searches; sequential scan grows with vocabulary.
- **Reproduction:** Seed a large job-title vocabulary and type a query.
- **Expected:** Trigram/GIN or prefix search.
- **Actual:** Sequential scan.
- **Recommended fix:** Add a PostgreSQL trigram GIN index or prefix-only matching.

### BUG-044 — Low / Potential — Company lookup by name has no index or uniqueness
- **Files/lines:** `prisma/schema.prisma:266-294`; `src/lib/portal-open.ts:121-133`; `src/lib/job-radar.ts:119-122`
- **Function/component:** `findOrCreateCompany`, portal-open company lookup
- **Exact code/line:** `where: { userId, name: { equals: capture.companyName, mode: "insensitive" } }` followed by `company.create(...)`; no unique/index on `(userId, lower(name))`.
- **Why:** Sequential scan and races can create duplicate companies.
- **Reproduction:** Concurrent ingest of two jobs for the same new company.
- **Expected:** Case-insensitive unique constraint.
- **Actual:** Duplicates possible.
- **Recommended fix:** Add a functional unique index on `(userId, lower(name))` with conflict handling.

### BUG-045 — Low / Confirmed — Redundant index on `User.email`
- **Files/lines:** `prisma/schema.prisma:210,236`
- **Function/component:** User model
- **Exact code/line:** `email String @unique` plus `@@index([email])`.
- **Why:** `@unique` already creates an index; duplicate index adds write overhead.
- **Reproduction:** Schema inspection.
- **Expected:** Single index.
- **Actual:** Two indexes.
- **Recommended fix:** Remove `@@index([email])`.

### BUG-046 — Low / Confirmed — `isDefault` is not constrained; multiple defaults possible
- **Files/lines:** `prisma/schema.prisma:502,547`; `src/app/api/resumes/route.ts:24-29`; `src/app/api/resumes/[id]/route.ts:35-49`; `src/app/api/profile/resume/route.ts:111-117`
- **Function/component:** Resume/EmailTemplate models, default-setting handlers
- **Exact code/line:** `isDefault Boolean @default(false)` with manual `updateMany` resets instead of a partial unique index.
- **Why:** Concurrent requests can both set `isDefault: true`.
- **Reproduction:** Two simultaneous "make default" requests.
- **Expected:** At most one default per user.
- **Actual:** Multiple defaults possible; selection becomes nondeterministic.
- **Recommended fix:** Add partial unique indexes `WHERE isDefault` per `userId`.

### BUG-047 — Low / Confirmed — Seed marks all seven email templates as default
- **Files/lines:** `prisma/seed.ts:1008,1022,1036,1043,1050,1064,1076`
- **Function/component:** seed templates
- **Exact code/line:** every template object contains `isDefault: true`.
- **Why:** Consumers selecting "the default template" get nondeterministic results.
- **Reproduction:** Run seed and inspect templates.
- **Expected:** One default (or no default flag).
- **Actual:** Seven defaults.
- **Recommended fix:** Mark a single template as default.

### BUG-048 — Low / Potential — `keepalive: true` draft writes can exceed browser limits
- **Files/lines:** `src/lib/use-draft.ts:9-16`; `src/app/api/drafts/route.ts:8,35`
- **Function/component:** `saveDraft`, draft API
- **Exact code/line:** `fetch(..., { keepalive: true, body: JSON.stringify({ key, data }) })` with `MAX_DRAFT_LENGTH = 100_000`; errors are swallowed (`catch {}`).
- **Why:** Browsers commonly cap keepalive bodies at ~64 KB; larger drafts silently fail.
- **Reproduction:** Type >64 KB into a persisted form field and navigate away.
- **Expected:** Reliable persistence or a clear warning.
- **Actual:** Silent failure.
- **Recommended fix:** Lower server limit below browser cap or drop `keepalive` for large payloads.

### BUG-049 — Low / Confirmed — Draft key is read from different sources across methods
- **Files/lines:** `src/app/api/drafts/route.ts:42-46,81-89,100-107`
- **Function/component:** drafts GET/PUT/DELETE
- **Exact code/line:** GET/DELETE use `readKey(request)` (query string); PUT uses `parsed.data.key` (body).
- **Why:** Mismatched `?key=a` and `{key:b}` writes go to `b` while reads/deletes target `a`.
- **Reproduction:** PUT with body key `b` and query `?key=a`, then GET `?key=a`.
- **Expected:** One canonical key source.
- **Actual:** Latent inconsistency (current frontend sends both consistently).
- **Recommended fix:** Read the key from one location for all methods.

### BUG-050 — Low / Confirmed — Unbounded saved-search listing
- **Files/lines:** `src/app/api/saved-searches/route.ts:12-18`
- **Function/component:** `GET /api/saved-searches`
- **Exact code/line:** `findMany({ where: { userId }, orderBy: { createdAt: "desc" } })` with no `take`.
- **Why:** Response grows with all saved searches.
- **Reproduction:** Create hundreds of saved searches; observe payload size.
- **Expected:** Pagination.
- **Actual:** Full list.
- **Recommended fix:** Add `take`/cursor pagination.

### BUG-051 — Low / Confirmed — Event `endAt` not validated against `startAt`
- **Files/lines:** `src/lib/validations.ts:102-113`; `src/app/api/events/route.ts:16-20`; `src/app/api/events/[id]/route.ts:24-26,49-50`
- **Function/component:** `eventFields`, event create/update
- **Exact code/line:** `startAt: z.string().min(1, "Choose a date and time")`; only `Number.isNaN` checks; no `endAt >= startAt`.
- **Why:** Invalid calendar strings and inverted intervals are accepted.
- **Reproduction:** POST an event with `endAt` before `startAt`.
- **Expected:** `z.string().datetime({ offset: true })` plus ordering refine.
- **Actual:** Accepted.
- **Recommended fix:** Use strict datetime validation and add a refine for ordering.

### BUG-052 — Low / Confirmed — Related IDs are validated individually but not mutually consistent
- **Files/lines:** `src/app/api/events/route.ts:22-46`; `tasks/route.ts:18-38`; `outreach/route.ts:14-29`; `outreach/[id]/route.ts:30-44`
- **Function/component:** relation ownership checks
- **Exact code/line:** each `companyId`, `contactId`, `applicationId` is checked for ownership, but nothing verifies `contact.companyId === companyId`.
- **Why:** Records can link a contact from company A with company B, corrupting reports.
- **Reproduction:** Create outreach with company A and contact B.
- **Expected:** Consistency validation or composite FKs.
- **Actual:** Accepted.
- **Recommended fix:** Add consistency checks at write time.

### BUG-053 — Low / Confirmed — `POST /api/resumes` returns raw Prisma object
- **Files/lines:** `src/app/api/resumes/route.ts:44`; `src/app/api/resumes/[id]/route.ts:57`; `src/app/api/profile/resume/route.ts:121`
- **Function/component:** resume create response
- **Exact code/line:** `return NextResponse.json({ resume }, { status: 201 });`
- **Why:** Includes internal scalars (`userId`, `storagePath`) and differs from the `serializeResume()` DTO used elsewhere.
- **Reproduction:** POST a resume and inspect the response.
- **Expected:** Serialized DTO.
- **Actual:** Raw model.
- **Recommended fix:** Return `serializeResume(resume)`.

### BUG-054 — Low / Confirmed — No Prisma migration history
- **Files/lines:** `package.json:11-14`; `prisma/` contains only `schema.prisma` and `seed.ts`
- **Function/component:** database deployment
- **Exact code/line:** `db:push: prisma db push`; `setup: npm run db:generate && npm run db:push && npm run db:seed`.
- **Why:** Constraints/indexes are not versioned or reviewable; environments can drift.
- **Reproduction:** Inspect `prisma/` — no `migrations/` directory.
- **Expected:** Versioned migrations with `prisma migrate deploy`.
- **Actual:** Schema pushed directly.
- **Recommended fix:** Introduce migrations and use `migrate deploy` in deployment.

### BUG-055 — Low / Potential — Quick-add controlled select state not fully reset
- **Files/lines:** `src/components/quick-add/quick-add-provider.tsx:35-58`; `src/components/quick-add/quick-add-dialog.tsx:130-137,219-252,336-556`
- **Function/component:** `QuickAddProvider`, `QuickAddDialog`
- **Exact code/line:** remount key `${open ? "open" : "closed"}-${tab}-...`; `form.reset()` and `setContactCompanyId("all")` occur only in `createContact`; other local select states lack explicit resets.
- **Why:** Stale controlled values can survive a successful submit if the remount key is unchanged.
- **Reproduction:** Submit a follow-up with a changed company select, reopen the same tab in the same context.
- **Expected:** Full state reset after success.
- **Actual:** Possible stale controlled state.
- **Recommended fix:** Centralize reset of all local state or increment a remount key on success.

### BUG-056 — Low / Potential — Static draft keys restore stale same-user context
- **Files/lines:** `src/lib/use-draft.ts:9-31,73-109`; `src/components/quick-add/quick-add-dialog.tsx:284,335,416,498`; `src/app/api/drafts/route.ts:48-108`
- **Function/component:** draft hooks and keys
- **Exact code/line:** `draftKey="quick-add:application"` etc.; server lookup `where: { userId_key: { userId, key } }`.
- **Why:** Server scoping prevents cross-user leaks, but a draft saved in one context can be restored in another.
- **Reproduction:** Enter quick-add application data, close, open in a different company context.
- **Expected:** Context-aware or explicitly confirmed restore.
- **Actual:** Old values reappear.
- **Recommended fix:** Include entity context in keys or clear drafts on context change; add a visible "restore draft" affordance.

### BUG-057 — Low / Potential — Legacy `ResumeUpload` component conflicts with PDF-only API
- **Files/lines:** `src/components/profile/resume-upload.tsx:17-45,86-121`; `src/app/api/profile/resume/route.ts:26-127`; `src/lib/resume-utils.ts:1-52`
- **Function/component:** `ResumeUpload` (unused)
- **Exact code/line:** `const ACCEPTED_EXTENSIONS = ["pdf", "docx"];` while the active API calls `validatePdfUpload(file)` and checks `%PDF-` magic bytes.
- **Why:** Dead component advertises DOCX support that the server rejects.
- **Reproduction:** Static search shows no usages of `ResumeUpload`.
- **Expected:** One canonical upload path.
- **Actual:** Contradictory legacy code.
- **Recommended fix:** Remove or update the legacy component; add schema validation for upload `name`.

### BUG-058 — Low / Potential — Accessibility semantics gaps in custom controls
- **Files/lines:** `src/components/settings/appearance-settings.tsx:23-51`; `src/components/profile/resume-manager.tsx:226-242`; `src/components/dashboard/pipeline-card.tsx:80-90`; `src/components/app-shell/mobile-sidebar.tsx:28-49`
- **Function/component:** theme selector, upload progress, chart bars, mobile drawer
- **Exact code/line:** `<button onClick={() => setTheme(option.value)}>` without `aria-pressed`; `<div style={{ width: \`${uploadState.progress}%\` }} />` without `role="progressbar"`; `<div title={...} />` for chart counts.
- **Why:** State/values are not exposed to assistive technology.
- **Reproduction:** Screen-reader/keyboard inspection.
- **Expected:** ARIA semantics and text alternatives.
- **Actual:** Visual-only state for several controls.
- **Recommended fix:** Use radiogroup/`aria-pressed`, progressbar roles/values and sr-only data text.

### BUG-059 — Low / Potential — `ScrollRestoration` may fight browser restoration
- **Files/lines:** `src/components/scroll-restoration.tsx:55-88`
- **Function/component:** `ScrollRestoration`
- **Exact code/line:** mount effect calls `scrollToTop(); requestAnimationFrame(scrollToTop); requestAnimationFrame(() => scrollToTop());`; pathname effect skips traversal transitions.
- **Why:** Manual RAF scrolling can override browser expectations for reload/deep-link/back-forward.
- **Reproduction:** Vary navigation types in a real browser and observe jumps.
- **Expected:** Predictable, navigation-type-aware restoration.
- **Actual:** Runtime behaviour unverified; potential jank.
- **Recommended fix:** Validate against App Router scroll behaviour and add browser-case tests.

### BUG-060 — Low / Recommendation — Dead/unused components increase maintenance surface
- **Files/lines:** `src/components/profile/resume-upload.tsx:43-252`; `src/components/module-preview.tsx:27-137`; `src/components/app-shell/sidebar.tsx:234-246`
- **Function/component:** `ResumeUpload`, `ModulePreview`, `MobileSidebarTrigger`
- **Exact code/line:** definitions only; no imports/usages found.
- **Why:** Dead code drifts from current contracts (see BUG-057).
- **Reproduction:** Static search for component names.
- **Expected:** Removed or clearly deprecated.
- **Actual:** Present and unused.
- **Recommended fix:** Delete unused exports or isolate under a deprecated folder with tests.

### BUG-061 — Low / Potential — `TodayFocus` computes a separate progress denominator
- **Files/lines:** `src/components/dashboard/today-focus.tsx:81-87`; `src/lib/dashboard.ts:234-239,275-279`
- **Function/component:** `TodayFocus`
- **Exact code/line:** `const pendingCount = data.today.events.length + data.today.tasks.length + overdueItems.length;` and `Math.round((data.focusProgress.completed / (pendingCount + data.focusProgress.completed)) * 100)`, while the server returns `focusProgress.percentage` from a different set.
- **Why:** The UI derives its own denominator from displayed pending items, which does not match the server's `totalFocusItems` definition and ignores completed events/follow-ups.
- **Reproduction:** Complete a follow-up or event; progress bar and server percentage disagree.
- **Expected:** Render the single `focusProgress.percentage` computed in `getDashboardData()`.
- **Actual:** Inconsistent progress semantics (see also BUG-021).
- **Recommended fix:** Remove the client-side recalculation and display the server-provided value after fixing BUG-021.

### BUG-062 — Medium / Confirmed — Application "Verification" selector is a no-op
- **Files/lines:** `src/components/applications/application-form-dialog.tsx:150,231-244`; `src/lib/validations.ts:68-86,164-169`; `src/app/api/applications/route.ts:157-173`; `src/app/api/applications/[id]/route.ts:91-95,126`
- **Function/component:** `ApplicationFormDialog`, application create/update schemas
- **Exact code/line:** form sends `verificationStatus: fd.get("verificationStatus")`; `applicationFields` has no `verificationStatus` key so Zod strips it; routes overwrite with `verificationStatus = status === APPLIED ? USER_CONFIRMED : UNVERIFIED` (create) or preserve/derive from status (update).
- **Why:** The editable UI control has no effect; user intent is silently discarded.
- **Reproduction:** Open an `APPLIED`/`USER_CONFIRMED` application, change Verification to `UNVERIFIED`, save and refresh — value unchanged.
- **Expected:** Selected value saved, or no editable selector shown.
- **Actual:** Value derived from status.
- **Recommended fix:** Remove the field, or add it to the schemas with explicit state-transition rules and stop overwriting it in routes.

### BUG-063 — Medium / Confirmed — Optimistic rollback restores stale whole-object snapshots
- **Files/lines:** `src/components/applications/applications-workspace.tsx:294-355`
- **Function/component:** `changeStatus`, `confirmApplied`
- **Exact code/line:** `const previous = overrides;` captured before the request; on error `setOverrides(previous)`; `movingId` is a single ID.
- **Why:** Concurrent optimistic mutations on different rows can overwrite each other; a single pending marker is cleared when any one request finishes.
- **Reproduction:** Move A (pending), move/confirm B (succeeds), make A fail — A's rollback wipes B's override.
- **Expected:** Only the failed row is rolled back.
- **Actual:** B's change can be lost; pending state cleared prematurely.
- **Recommended fix:** Roll back only the affected ID with a functional update; track pending IDs in a `Set`/map.

### BUG-064 — Medium / Confirmed — Persisted list-search draft can override URL `q`
- **Files/lines:** `src/components/modules/list-toolbar.tsx:40-51,68-72`; `src/lib/use-draft.ts:73-86`
- **Function/component:** `ListToolbar`, `useDraft`
- **Exact code/line:** `useDraft(\`list-search:${pathname}\`, paramSearch)`; hydration sets `value: dirtyRef.current ? previous.value : data`; debounce effect calls `updateParam("q", search.trim())`.
- **Why:** URL `q` is only the initial value; a server draft replacing it triggers a `router.replace` that pushes stale text back into the URL.
- **Reproduction:** Search `bar` on `/jobs`, then navigate to `/jobs?q=foo`; after hydration the URL becomes `?q=bar`.
- **Expected:** URL parameter remains the source of truth.
- **Actual:** Stale draft wins.
- **Recommended fix:** Do not persist list `q` in drafts, or reconcile on hydration by re-syncing to `paramSearch` and updating `lastParamSearch`.

### BUG-065 — Medium / Potential — Bookmarklet origin derived from request headers and injected unescaped into JS
- **Files/lines:** `src/app/(app)/jobs/page.tsx:23-26`; `src/components/jobs/jobs-workspace.tsx:162-168,315-336,521-526`; `src/lib/job-portals.ts:173-177,195-201`
- **Function/component:** jobs page, `buildBookmarklet`
- **Exact code/line:** `const host = headerStore.get("x-forwarded-host") ?? headerStore.get("host") ...; const baseUrl = \`${protocol}://${host}\`;` then `code.replaceAll("__API__", apiBase.replace(/\/$/, ""))` inside a `javascript:` URL, with `encodeURIComponent` applied after substitution.
- **Why:** Header-derived text is placed raw into a JavaScript string literal; if those headers are attacker-influenced, quotes/semicolons decode back into executable code in the bookmarklet.
- **Reproduction:** In an environment trusting hostile `x-forwarded-host`, request `/jobs` and copy the generated bookmarklet; injected text appears in executable JS.
- **Expected:** API origin from trusted config, placeholders escaped for JS-string context.
- **Actual:** Header text embedded directly.
- **Recommended fix:** Use a validated `APP_URL`/`NEXT_PUBLIC_APP_URL`, enforce `http(s)`, `JSON.stringify` placeholder values, and prefer a copy button over an attacker-influenced `href`.

### BUG-066 — Low / Confirmed — Calendar "Add event" on an empty day ignores the selected day
- **Files/lines:** `src/components/calendar/calendar-workspace.tsx:351-361`; `src/components/calendar/event-form-dialog.tsx:57-59,186`
- **Function/component:** `CalendarWorkspace`, `EventFormDialog`
- **Exact code/line:** empty-day button only calls `setEditing(null); setFormOpen(true);`; dialog uses `defaultDateTime()` = now + 1 hour.
- **Why:** `selectedDay` is never passed to the dialog.
- **Reproduction:** Select a day 10 days ahead, click "Add event" — start defaults to today + 1 hour.
- **Expected:** Default start on the selected day.
- **Actual:** Default is today + 1 hour.
- **Recommended fix:** Add a `defaultStart?: Date` prop derived from `selectedDay`.

### BUG-067 — Low / Potential — Calendar `upcoming` list is time-stale
- **Files/lines:** `src/components/calendar/calendar-workspace.tsx:133-139`
- **Function/component:** `CalendarWorkspace`
- **Exact code/line:** `const now = new Date();` inside `React.useMemo(..., [items])`.
- **Why:** The clock is not a memo dependency; past events remain "upcoming" until `items` changes.
- **Reproduction:** Leave the page open past an event's start time without refreshing.
- **Expected:** Past events drop out.
- **Actual:** They remain listed.
- **Recommended fix:** Add a 30–60 s tick state to the memo deps or compute without memoising against a changing clock.

### BUG-068 — Low / Potential — Task date helpers mutate `Date` objects during render
- **Files/lines:** `src/components/tasks/tasks-workspace.tsx:81-113`
- **Function/component:** `isOverdue` and related date helpers
- **Exact code/line:** `const date = task.dueDate instanceof Date ? task.dueDate : new Date(task.dueDate); ... date.setHours(0,0,0,0);` mutates the source `Date`.
- **Why:** Render helpers must be pure; subsequent date logic reads the mutated value.
- **Reproduction:** Load tasks where `dueDate` arrives as a `Date`; inspect after render.
- **Expected:** Source data unchanged.
- **Actual:** Task date normalized to local midnight in place.
- **Recommended fix:** Always clone with `new Date(task.dueDate)`.

### BUG-069 — Low / Confirmed — Invalid saved-search numbers silently become `null`
- **Files/lines:** `src/components/jobs/jobs-workspace.tsx:189-204,423-444`; `src/lib/validations.ts:237-239`
- **Function/component:** `submitSearch`, saved-search schema
- **Exact code/line:** `const number = (value) => { const trimmed = value.trim(); return trimmed ? Number(trimmed) : null; }; ... postedWithinHours: number(postedWithinHours) ?? 24`.
- **Why:** `Number("abc")` is `NaN`; `JSON.stringify` turns `NaN` into `null`, and `NaN ?? 24` does not apply the default.
- **Reproduction:** Autofill a non-numeric value into a numeric saved-search field and submit.
- **Expected:** Field-level validation error or default 24.
- **Actual:** `null` persisted as "no filter".
- **Recommended fix:** Parse with `Number.isFinite`/`Number.isInteger` and range checks; reject invalid input client-side.

### BUG-070 — Low / Recommendation — `launchTrackedPortalUrl` has no protocol allowlist
- **Files/lines:** `src/lib/portal-launch-client.ts:10-17`
- **Function/component:** `launchTrackedPortalUrl`
- **Exact code/line:** `tab.location.href = url;` with no scheme check.
- **Why:** A future unvalidated caller passing `javascript:`/`data:` would execute code in the opened tab. Current callers use `httpUrl`-validated URLs, so this is hardening only.
- **Reproduction:** Static inspection; no live exploit found.
- **Expected:** Only `http:`/`https:` URLs accepted.
- **Actual:** Any string accepted.
- **Recommended fix:** Parse with `new URL(url)` and allow only http(s) before assignment.

### BUG-071 — Low / Potential — Broad portal-subdomain CORS allows `Authorization` requests
- **Files/lines:** `src/lib/job-radar.ts:45-64,66-96`; `src/app/api/jobs/ingest/route.ts:27-30`
- **Function/component:** `portalCorsHeaders`, `POST /api/jobs/ingest`
- **Exact code/line:** `allowed = PORTAL_HOSTS.includes(hostname) || hostname.endsWith(".linkedin.com") || ... || hostname.endsWith(".angellist.com");` followed by `"Access-Control-Allow-Origin": origin` and `"Access-Control-Allow-Headers": "Content-Type, Authorization"`.
- **Why:** Any host under the allowed job-portal parent domains is trusted for cross-origin requests that carry the long-lived ingest bearer token. If an attacker can serve content from one of those subdomains, scripted requests can read responses from the ingest API. The direct `PORTAL_HOSTS.includes(origin)` check at line 70 is also ineffective because `origin` includes the scheme while the list contains hostnames.
- **Reproduction:** In a staging environment where a permitted subdomain can host attacker script, run `fetch("https://<app>/api/jobs/ingest", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer <token>" }, body: ... })`; permissive CORS headers are returned.
- **Expected:** Exact, explicitly configured origins; no wildcard subdomain trust for credentialed/token-bearing requests.
- **Actual:** Broad suffix matching returns the requesting origin and permits the `Authorization` header.
- **Recommended fix:** Use an exact-origin allowlist sourced from configuration, remove subdomain suffix matching, and cap allowed methods/headers to the minimum required.
