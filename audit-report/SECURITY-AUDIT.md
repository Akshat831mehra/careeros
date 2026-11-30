# CareerOS Security Audit

**Audit date:** 2026-11-29 · **Classification:** Confirmed / Potential / Recommendation · **Scope:** working tree, read-only

This report focuses on authentication, authorization, secrets, external integrations and data exposure. Full reproduction details for every ID are in [`BUG-REPORT.md`](./BUG-REPORT.md).

---

## 1. Security posture at a glance

| Area | Assessment |
|---|---|
| Session management | **Weak** — stateless JWT with no revocation and a token-confusion flaw |
| Authentication | **Weak** — enumeration, no throttling, unconditional demo login |
| Authorization / tenancy | **Mixed** — most CRUD routes scope by `userId`, but `resumeId` is unchecked and relation IDs are not mutually consistent |
| Secrets handling | **Mixed** — AES-GCM for Gmail tokens, but plaintext API tokens, weak committed DB credentials and hardcoded demo password |
| External integrations | **Mixed** — Pub/Sub OIDC verification is strong; Gmail auto-confirm trusts spoofable email content; OAuth state is not type-isolated and lacks PKCE |
| Dependency risk | **Moderate** — 4 high advisories in dev-only Prisma CLI chain |
| Transport / headers | **Unverified / weak** — no explicit security headers in `next.config.ts`; runtime not tested |

Single **Critical** finding: **BUG-001**.

---

## 2. Critical: token confusion (BUG-001)

**Confirmed.** `src/lib/session.ts:16-21,38-50` and `src/lib/gmail.ts:100-113` both sign HS256 JWTs with `AUTH_SECRET` and a `sub` claim. Session verification checks only `payload.sub`; OAuth state tokens carry `purpose: "gmail-oauth"` but that claim is not checked by the session verifier. A captured Gmail `state` value therefore authenticates as the user for up to 10 minutes.

**Impact:** Full session impersonation across every API that calls `getSessionUserId()` (applications, resumes, drafts, Gmail, job ingest). The state value is exposed in the OAuth redirect URL and may appear in browser history, proxy logs and referrers.

**Fix (priority 1):** separate secrets per token purpose; add and strictly verify `aud` and `purpose`; add `jti`; verify the subject still exists.

---

## 3. Authentication and session findings

| ID | Severity | Class | Issue |
|---|---|---|---|
| BUG-001 | Critical | Confirmed | OAuth state JWT usable as session JWT |
| BUG-002 | High | Confirmed | Login enumeration + timing oracle (distinct errors; bcrypt skipped for unknown users) |
| BUG-003 | High | Confirmed | No rate limiting on login, signup, token regeneration or cron |
| BUG-004 | High | Confirmed | 7-day JWTs cannot be revoked; no `jti`/subject validity check |
| BUG-005 | High | Confirmed | Unauthenticated demo login + hardcoded seeded credentials |
| BUG-006 | High | Confirmed | Weak committed Postgres password published on host port 5433 |
| BUG-009 | High | Confirmed | Seed wipes all data and resumes with no guard (availability/integrity) |
| BUG-010 | Medium | Confirmed | API auth returns 307 redirects from `requireUser()` instead of JSON 401 |
| BUG-012 | Medium | Recommendation | Gmail OAuth lacks PKCE |
| BUG-017 | Medium | Confirmed | Callback does not bind state to the active session |
| BUG-032 | Medium | Potential | No centralized middleware protection |
| BUG-033 | Medium | Potential | Sign-out endpoint lacks CSRF/origin validation |

Positive controls: bcrypt cost 12 (`signup/actions.ts:60`), httpOnly/secure-in-prod/sameSite=lax cookies (`session.ts:24-30`), generic 401 JSON on most API routes, and fail-closed cron secret comparison (`cron-auth.ts:3-14`).

---

## 4. Authorization and tenant isolation

- **BUG-008 (High, Confirmed):** `PATCH /api/applications/[id]` accepts `resumeId` and writes it without ownership validation. The FK in `prisma/schema.prisma:354` references `Resume.id` only, so user A can link user B's resume and read its name via `GET`.
- **BUG-027 (Medium, Confirmed):** `/api/resumes` accepts an arbitrary http(s) `fileUrl` with no `storagePath`; `/api/profile/resume` redirects to it with 302 — an authenticated open redirect.
- **BUG-053 (Low, Confirmed):** `companyId`, `contactId` and `applicationId` are ownership-checked individually but not for mutual consistency; cross-company links are accepted.
- **BUG-024 (Medium, Confirmed):** duplicate detection is check-then-create outside a transaction; unique constraints permit NULL duplicates.
- **BUG-026 (Medium, Confirmed):** `JobCapture.savedSearchId` has no FK/relation, so stale or foreign IDs are possible.
- **BUG-011 (Medium, Confirmed):** `User.apiToken` stores raw bearer tokens (`job-radar.ts:20-40`, `schema.prisma:213`) with no expiry or rotation metadata.
- **BUG-031 (Medium, Confirmed):** the long-lived token is embedded verbatim in a `javascript:` bookmarklet (`job-portals.ts:172-201`), exposing it to bookmarks, clipboard and history.
- **BUG-065 (Medium, Potential):** the bookmarklet's API origin is derived from `x-forwarded-host`/`host` headers and interpolated raw into a JS string literal before `encodeURIComponent`, so hostile header values in a trusting environment can become executable code.
- **BUG-071 (Low, Potential):** `portalCorsHeaders` trusts every subdomain of several job-portal parents and returns `Access-Control-Allow-Headers: Content-Type, Authorization`; the direct `PORTAL_HOSTS.includes(origin)` check is ineffective because `origin` includes the scheme.
- **BUG-070 (Low, Recommendation):** `launchTrackedPortalUrl` assigns `tab.location.href = url` with no http(s) allowlist (current callers are validated, so hardening only).
- **BUG-038 (Low, Potential):** AES-GCM encryption of Gmail tokens is correct but lacks AAD binding and key rotation.

Positive controls: nearly all 38 API routes call `getSessionUserId()` or `requireUser()` before data access; primary record lookups include `userId`; `GET` endpoints for detections and drafts are user-scoped; resume storage uses `path.resolve` prefix checks and UUID filenames.

---

## 5. Gmail / Google integration security

| ID | Severity | Class | Issue |
|---|---|---|---|
| BUG-007 | High | Confirmed | Auto-confirm trusts spoofable `From`/`Subject`/body URL; can inject `APPLIED` status |
| BUG-013 | Medium | Confirmed | Pub/Sub `messageId` ignored; no replay dedupe |
| BUG-014 | Medium | Confirmed | Stale webhook payload can rewind stored `historyId` |
| BUG-015 | Medium | Potential | Unbounded history pagination and per-message API calls |
| BUG-017 | Medium | Confirmed | Callback not bound to active session |
| BUG-018 | Medium | Confirmed | Raw internal error messages returned to clients |
| BUG-035 | Medium | Recommendation | Externally sourced URLs rendered without a safe-scheme guard |
| BUG-037 | Low | Confirmed | Disconnect does not revoke Google tokens or purge detection PII |

**Strong controls retained:**
- `src/lib/pubsub.ts:15-45` verifies Google-signed RS256 OIDC JWTs with configured audience, issuer allowlist and service-account email/`email_verified` checks; optional constant-time shared-token check.
- `src/lib/token-encryption.ts:23-50` uses AES-256-GCM with a fresh 12-byte IV and authentication tag on every encryption.
- `src/lib/background-jobs.ts:34-64` uses a conditional `updateMany` claim with stale-lock recovery, avoiding double processing under normal conditions.
- `src/lib/cron-auth.ts:3-14` uses length-checked `timingSafeEqual` and fails closed when `CRON_SECRET` is absent.

**Live verification gap:** `.env` contains only `AUTH_SECRET`, `CRON_SECRET`, `DATABASE_URL`, `PUBSUB_VERIFICATION_TOKEN` and `TOKEN_ENCRYPTION_KEY` (names only; values not reproduced). `docs/gmail-live-setup.md` requires Google OAuth/Pub/Sub variables that are absent, so no live OAuth, sync or webhook flow was exercised.

---

## 6. Secret inventory and dependency risk

**Repository secret handling:**
- `.env` is gitignored (`.gitignore:34`) and untracked; variable **names only** were inspected. Values appear to be real generated values, not placeholders. No values are reproduced in this report.
- `docker-compose.yml:6-11` contains a trivial hardcoded database password — **BUG-006**.
- `prisma/seed.ts:25-26,1173` contains and prints a fixed demo password — **BUG-005**.
- `docs/gmail-live-setup.md` uses placeholders only; no secret literals found in tracked source.
- A scan for API/private-key patterns and `NEXT_PUBLIC_*SECRET/TOKEN/KEY/PASSWORD` returned no matches.

**Dependency advisories (`npm audit --json`, exit 1):**

| Package | Severity | Advisory scope | Fix |
|---|---|---|---|
| `prisma` | High | dev CLI | `prisma@7.10.1` (major) |
| `@prisma/config` | High | dev CLI | via Prisma 7 |
| `deepmerge-ts` | High | transitive dev | via Prisma 7 |
| `effect` | High | transitive dev | via Prisma 7 |

No runtime `@prisma/client` advisory was reported. Upgrade is a major-version change and should be treated as a planned migration, not an emergency patch (see Roadmap Phase 5).

**Transport/config:** `next.config.ts:1-24` defines no explicit `headers()` security policy (CSP, HSTS, X-Frame-Options, Referrer-Policy). Actual response headers require runtime verification.

---

## 7. Recommended security sequence

1. **Immediately:** fix BUG-001; rotate `AUTH_SECRET` if any Gmail `state` value may have leaked.
2. **Phase 1:** BUG-002/003/004/005/006/009 — auth, throttling, session revocation, demo gating, DB credentials, seed guard.
3. **Phase 2:** BUG-007/017/013/014/012/018/037 — Gmail trust boundaries, PKCE, replay protection, error sanitisation, token revocation.
4. **Phase 3:** BUG-008/011/027/031/035/065/070/071 — tenant isolation, token hashing/bookmarklet redesign, open redirect, URL guards and trusted bookmarklet/CORS origins.
5. **Phase 4+:** BUG-038/039/033 and header/CSP hardening, then dependency upgrade with regression testing.
