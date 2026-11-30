# CareerOS Improvement Roadmap

**Audit date:** 2026-11-29 · **Basis:** 71 findings in [`BUG-REPORT.md`](./BUG-REPORT.md)

Phases are ordered by risk reduction. Within a phase, **P0** must ship before **P1**. Complexity: **S** (<1 day), **M** (1–3 days), **L** (>3 days, often cross-cutting).

---

## Phase 1 — Authentication, session and credential containment (P0)

**Goal:** eliminate the Critical token-confusion flaw and the unauthenticated/unguarded access paths.

| Priority | Problem | Solution | Affected files/modules | Dependencies | Complexity | Acceptance criteria |
|---|---|---|---|---|---|---|
| P0 | OAuth state JWT is accepted as a session JWT (BUG-001) | Separate secrets per token purpose; add `aud`/`purpose` claims; strict verification in both paths; add `jti` and subject-existence check | `src/lib/session.ts`, `src/lib/gmail.ts`, `src/app/api/gmail/callback/route.ts` | Rotate `AUTH_SECRET`; staging verification | M | A captured state token returns 401; session token still works; regression test added |
| P0 | No revocation or subject validity for 7-day JWTs (BUG-004) | Add session record keyed by `jti` with revocation on logout/password change/deletion, or a checked `tokenVersion` claim | `src/lib/session.ts`, `src/app/api/auth/signout/route.ts`, `prisma/schema.prisma`, auth actions | DB migration; token format change | L | Replayed cookie after logout fails; deleted user cannot authenticate |
| P0 | Login enumeration and timing oracle (BUG-002) | Generic error message; dummy bcrypt compare for absent users | `src/app/(auth)/login/actions.ts`, `src/app/(auth)/signup/actions.ts` | — | S | Unknown/known-wrong responses indistinguishable in text and approximate timing |
| P0 | No rate limiting (BUG-003, BUG-036) | Shared-store per-IP/per-account throttling with 429 and backoff | login/signup actions, `integration-token/route.ts`, `cron/process-jobs/route.ts`, new middleware/lib | Redis or DB table; deployment decision | L | 11th attempt in a window returns 429; cron endpoint throttled |
| P0 | Demo login and hardcoded credentials (BUG-005, BUG-009) | Gate demo login behind env flag defaulting false in production; random/env demo password; guard seed with `NODE_ENV` + explicit `--force` | `login/actions.ts`, `prisma/seed.ts`, `docs/`, `.env.example` (new) | New env vars | M | Production demo login unavailable; seed refuses populated DB without flag |
| P0 | Weak committed DB credentials (BUG-006) | Source from environment with no defaults; bind to loopback | `docker-compose.yml`, setup docs | Secret management | S | Compose fails without `POSTGRES_PASSWORD`; port not exposed externally |

---

## Phase 2 — Gmail and external integration trust boundaries (P0/P1)

| Priority | Problem | Solution | Affected files/modules | Dependencies | Complexity | Acceptance criteria |
|---|---|---|---|---|---|---|
| P0 | Auto-confirm trusts spoofable email content (BUG-007) | Require verified sender-domain/DKIM alignment with matched company, or disable auto-confirm pending manual review | `src/lib/gmail-detection.ts`, `src/lib/gmail-sync.ts`, settings UI | Decision on sender verification source | L | Crafted email from unaligned sender never auto-confirms |
| P1 | Callback not bound to active session (BUG-017) | Require session; assert equals state subject; delete state cookie immediately | `src/app/api/gmail/callback/route.ts`, `src/lib/gmail.ts` | Phase 1 session changes | S | Cross-account callback fails with generic error |
| P1 | No PKCE (BUG-012) | Generate verifier/challenge, store verifier in httpOnly state cookie, send on exchange | `src/lib/gmail.ts`, `gmail/connect/route.ts`, callback | Google OAuth config | M | Authorize URL contains S256 challenge; exchange includes verifier |
| P1 | Webhook replay and history rewind (BUG-013, BUG-014) | Persist `(messageId/jti)` dedupe with TTL; initialize history at max(payload, stored); per-user cooldown | `src/app/api/gmail/webhook/route.ts`, `src/lib/gmail-sync.ts`, `prisma/schema.prisma` | DB migration | M | Duplicate push enqueues one job; older history ignored |
| P1 | Raw internal errors returned (BUG-018) | Generic client error + server-side correlation ID | `src/app/api/gmail/detections/[id]/confirm/route.ts`, shared error helper | — | S | Response contains no Prisma/internal text |
| P1 | Disconnect does not revoke tokens/PII (BUG-037) | Call Google revocation endpoint; purge Gmail detection metadata | `src/app/api/gmail/disconnect/route.ts`, `src/lib/gmail.ts` | Google revocation configured | M | Refresh token rejected after disconnect; metadata removed |
| P1 | Unbounded Gmail work (BUG-015) | Page caps, continuation tokens, batch APIs, per-job call budget | `src/lib/gmail.ts`, `src/lib/gmail-sync.ts` | — | L | Job completes within budget on large mailbox |

---

## Phase 3 — Tenant integrity, token handling and data model (P1)

| Priority | Problem | Solution | Affected files/modules | Dependencies | Complexity | Acceptance criteria |
|---|---|---|---|---|---|---|
| P1 | Cross-user `resumeId` (BUG-008) | Validate resume ownership on PATCH and create; consider composite tenant constraint | `src/lib/validations.ts`, `src/app/api/applications/**`, `prisma/schema.prisma` | DB migration | M | B's resume cannot be attached by A |
| P1 | Plaintext, non-expiring API tokens and bookmarklet exposure (BUG-011, BUG-031, BUG-065, BUG-070) | Store SHA-256/HMAC digest; add expiry/rotation; derive bookmarklet origin from trusted env; JSON-stringify placeholders; protocol allowlist in navigation helper | `src/lib/job-radar.ts`, `src/lib/job-portals.ts`, `src/app/(app)/jobs/page.tsx`, `src/lib/portal-launch-client.ts`, `prisma/schema.prisma` | New env `APP_URL`; migration; user re-issue of tokens | L | Raw token absent from DB; hostile host header cannot alter bookmarklet JS |
| P1 | Broad portal-subdomain CORS allows `Authorization` (BUG-071) | Replace suffix matching with an exact configured origin allowlist; remove ineffective `PORTAL_HOSTS.includes(origin)` check; restrict methods/headers | `src/lib/job-radar.ts`, `src/app/api/jobs/ingest/route.ts`, config | Trusted origin config | M | Non-allowlisted origins get no CORS headers; no wildcard subdomains accepted |
| P1 | Open redirect via `fileUrl` (BUG-027) | Redirect only to owned storage; return external links as data | `src/app/api/resumes/route.ts`, `src/app/api/profile/resume/route.ts` | — | S | External `fileUrl` never produces a 302 |
| P1 | Duplicate/racy applications, dangling `savedSearchId`, default flags (BUG-024, BUG-026, BUG-046, BUG-047) | Partial unique indexes, in-transaction duplicate checks, real FK, partial unique indexes for defaults, single seed default | `prisma/schema.prisma`, `src/lib/application-dedupe.ts`, application routes, `prisma/seed.ts` | Migration | L | DB rejects duplicates; one default per user; no dangling IDs |
| P1 | Non-atomic audit writes (BUG-025) and inconsistent relation IDs (BUG-052) | Wrap record+log writes in `$transaction`; validate mutual consistency | companies/contacts/events/tasks/outreach routes | — | M | Failed log leaves no record; mismatched company/contact rejected |
| P1 | API auth inconsistency (BUG-010, BUG-032) | Single `requireApiUser()` returning JSON 401; optional middleware for centralized policy | `src/lib/session.ts`, all API routes, `middleware.ts` (new) | Phase 1 session work | M | Every API returns 401 JSON for unauthenticated requests |

---

## Phase 4 — Frontend and business-rule consistency (P1/P2)

| Priority | Problem | Solution | Affected files/modules | Dependencies | Complexity | Acceptance criteria |
|---|---|---|---|---|---|---|
| P1 | No-op Verification selector (BUG-062) | Remove control or add schema field with explicit transition rules | `application-form-dialog.tsx`, `src/lib/validations.ts`, application routes | Product decision | S | Selection persists or control absent |
| P1 | Stale optimistic rollback (BUG-063) | Rollback only affected ID via functional update; per-ID pending state | `applications-workspace.tsx` | — | M | Concurrent mutation failure leaves other rows intact |
| P1 | List-search draft overrides URL `q` (BUG-064) | Make URL the source of truth; stop persisting `q` or reconcile after hydration | `list-toolbar.tsx`, `src/lib/use-draft.ts` | — | M | `?q=foo` survives draft hydration |
| P2 | Dashboard percentage/UI mismatch (BUG-021, BUG-061) | Single server-computed focus model; fix response-rate denominator | `src/lib/dashboard.ts`, `today-focus.tsx` | — | S | Neither percentage exceeds 100%; UI uses server value |
| P2 | Selected resume ignored on create (BUG-028), confirm non-idempotent (BUG-023), event date validation (BUG-051) | Use supplied validated `resumeId`; guard confirm; strict datetime + ordering refine | application routes, `confirm/route.ts`, `src/lib/validations.ts` | Phase 3 ownership checks | M | Correct resume saved; double-confirm is a no-op; inverted dates rejected |
| P2 | Draft/quick-add edge cases (BUG-034, BUG-048, BUG-049, BUG-055, BUG-056) | Centralized reset, context-aware keys, size-aware keepalive, explicit restore control | `quick-add-dialog.tsx`, `use-draft.ts`, `use-form-draft.ts`, drafts route | — | M | No stale controlled state; large drafts fail visibly |
| P2 | Calendar/task/saved-search defects (BUG-066..069) | Pass default start; ticking clock; clone dates; finite-number parser | `calendar-workspace.tsx`, `event-form-dialog.tsx`, `tasks-workspace.tsx`, `jobs-workspace.tsx` | — | M | Listed reproductions all pass |

---

## Phase 5 — Performance, schema evolution and dependency hygiene (P2/P3)

| Priority | Problem | Solution | Affected files/modules | Dependencies | Complexity | Acceptance criteria |
|---|---|---|---|---|---|---|
| P2 | Dashboard full-table loads (BUG-019) | Bounded queries with `take`/date windows; DB-side `count`/`groupBy` | `src/lib/dashboard.ts` | Indexes from BUG-042 | M | p95 dashboard load stable as history grows |
| P2 | Sequential ingest and unbounded payload (BUG-029, BUG-016) | Batch preloads, bounded concurrency, field/body limits | `src/lib/job-radar.ts`, `src/lib/validations.ts`, `jobs/ingest/route.ts` | — | L | 100-job ingest completes within agreed budget; oversized fields rejected |
| P2 | Re-ingest status regression (BUG-030) | Preserve existing `JobCapture.status` on update | `src/lib/job-radar.ts` | — | S | Re-capture keeps user-managed status |
| P2 | Index gaps/mismatch (BUG-041..045) | Add/replace indexes; trigram index for autocomplete; functional unique for company name | `prisma/schema.prisma`, autocomplete routes, `portal-open.ts` | Migration; DB extension for trigram | M | Query plans use intended indexes |
| P2 | No migration history (BUG-054) | Introduce Prisma migrations; replace `db push` in setup/deploy | `prisma/migrations/` (new), `package.json`, deployment docs | DB baseline | M | `prisma migrate deploy` works from empty and existing DBs |
| P3 | 4 high dev advisories | Upgrade Prisma CLI chain to 7.10.1 in a dedicated release with regression tests | `package.json`, lockfile, schema/client usage | Full regression suite from Phase 6 | L | `npm audit` clean or accepted; app builds and tests pass |

---

## Phase 6 — Hardening, accessibility and operational readiness (P3)

| Priority | Problem | Solution | Affected files/modules | Dependencies | Complexity | Acceptance criteria |
|---|---|---|---|---|---|---|
| P3 | Missing response security headers | Add `headers()` in `next.config.ts` for CSP, HSTS, X-Frame-Options, Referrer-Policy, nosniff | `next.config.ts` | CSP policy design | M | Production responses include agreed headers; no CSP violations in E2E |
| P3 | Accessibility semantics gaps (BUG-058) | Radiogroup/`aria-pressed`, progressbar roles, sr-only chart data; keyboard pass | appearance settings, resume manager, pipeline card, mobile sidebar | — | M | Screen-reader smoke test passes |
| P3 | Scroll restoration, dead components and navigation hardening (BUG-059, BUG-060, BUG-070) | Validate against App Router behaviour; remove unused `ResumeUpload`, `ModulePreview`, `MobileSidebarTrigger`; enforce http(s) in shared navigation helper | `scroll-restoration.tsx`, `portal-launch-client.ts`, dead components | Manual browser checks | M | Predictable back/forward; dead code removed; no executable URL sinks |
| P3 | Low-severity error logging and DTO consistency (BUG-039, BUG-053) | Log unexpected errors with correlation IDs; return `serializeResume()` DTO | multiple API handlers, `resumes/route.ts` | — | S | No silent 500s; consistent resume payload |
| P3 | Token encryption portability/rotation (BUG-038) | Add AAD binding and multi-key decryption envelope | `src/lib/token-encryption.ts`, Gmail connection storage | Migration of existing ciphertext | L | Ciphertext bound to connection; old key still decrypts during rotation |
| P3 | Test/CI gap (Testing Report) | Add Vitest + Playwright, `test` script, CI workflow | `package.json`, new test/config files, `.github/workflows/` | Test DB and staging environment | L | PRs run tsc, lint, unit/integration and E2E smoke suite |

---

## Sequencing notes

- Phase 1 must precede Phase 2: OAuth/session changes affect callback and token handling.
- Phase 3 depends on Phase 1's `requireApiUser()` and Phase 2's token decisions.
- Phase 4 bug fixes should each land with the regression tests introduced in Phase 6; if CI is not ready, add tests alongside the fix.
- Phase 5's Prisma 7 upgrade should be last among dependency changes and after the migration baseline exists.
- No application source code was modified during this audit; this roadmap is a proposal only.
