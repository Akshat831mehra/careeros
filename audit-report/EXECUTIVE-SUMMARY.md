# CareerOS Code Audit — Executive Summary

**Audit date:** 2026-11-29
**Working tree:** `C:\careeros` (audited as-is, including existing uncommitted user changes; no application files were modified)
**Stack:** Next.js 16.4.6 App Router, React 19.3, Prisma 6.19, PostgreSQL 16, Zod 4, `jose` 6, `bcryptjs` 3
**Method:** Read-only static inspection of source, schema, configuration and dependencies; safe non-mutating checks only. No production database, live Gmail/Google flow, or browser runtime testing was performed.

---

## 1. Verification baseline

| Check | Result |
|---|---|
| `npx tsc --noEmit --incremental false --pretty false` | Clean (no diagnostics) |
| `npm run lint` | Clean (no errors) |
| `npm audit --json` | Exit 1 — 4 **high** advisories in the dev-only Prisma CLI toolchain (`prisma`, `@prisma/config`, `deepmerge-ts`, `effect`); fix offered only via `prisma@7.10.1` (major). No runtime `@prisma/client` advisory reported. |
| Source inventory | ≈150 files under `src/`, 38 API route handlers, 25 Prisma models, 19 enums |
| Test tooling | **No** test/spec files, **no** `vitest`/`jest`/`playwright`/`cypress` config |
| CI / deployment | **No** `.github/`, Dockerfile, Kubernetes manifests or `vercel.json`; only `docker-compose.yml` |
| Other gaps | **No** `middleware.*`, **no** `prisma/migrations/`, **no** `.env.example` |

Positive static controls observed: AES-256-GCM token encryption with random IV/auth tag, timing-safe cron and Pub/Sub secret comparison, Google OIDC verification for Pub/Sub, PDF magic-byte/size/path-containment checks for resume uploads, bcrypt cost 12, user-scoped draft storage, and generic client error messages on most CRUD APIs.

---

## 2. Findings summary

**Total findings: 71** — every finding is classified as **Confirmed** (code-level proof), **Potential** (conditional/runtime-dependent) or **Recommendation** (hardening).

| Severity | Confirmed | Potential | Recommendation | Total |
|---|---:|---:|---:|---:|
| Critical | 1 | 0 | 0 | **1** |
| High | 8 | 0 | 0 | **8** |
| Medium | 22 | 6 | 2 | **30** |
| Low | 16 | 13 | 3 | **32** |
| **Total** | **47** | **19** | **5** | **71** |

Full details, including exact code/lines, reproduction, expected vs actual and fixes, are in [`BUG-REPORT.md`](./BUG-REPORT.md). Security-specific analysis is in [`SECURITY-AUDIT.md`](./SECURITY-AUDIT.md).

---

## 3. Critical security finding

### BUG-001 — Critical / Confirmed — OAuth state JWT is accepted as an authenticated session JWT
- `src/lib/session.ts:16-21,38-50` signs and verifies session JWTs with `AUTH_SECRET`, HS256, and checks only `payload.sub`.
- `src/lib/gmail.ts:100-113` signs the Gmail OAuth `state` JWT with the **same** secret, same algorithm, and also includes `sub` (plus `purpose: "gmail-oauth"`).
- Session verification never checks `aud`, `purpose` or token type. Any captured Gmail `state` value (present in the OAuth redirect URL, browser history, logs) can be set as the `careeros_session` cookie and acts as a valid session for up to 10 minutes across every API using `getSessionUserId()`.
- **Fix:** separate secrets for sessions and OAuth state, and strict `aud`/`purpose` validation on both verify paths; add `jti` and verify the user still exists.

This is the single Critical issue. It should be fixed before any further hardening work.

---

## 4. High-priority risks (all Confirmed)

| ID | Risk |
|---|---|
| BUG-002 | Login account enumeration and timing oracle (distinct errors; no bcrypt work for unknown users) |
| BUG-003 | No rate limiting / brute-force protection on login, signup, token regeneration or cron |
| BUG-004 | Stateless 7-day JWT sessions have no revocation, `jti`, or subject-validity check |
| BUG-005 | Unauthenticated demo login plus hardcoded seeded demo credentials |
| BUG-006 | Weak committed Postgres credentials in `docker-compose.yml`, published to host port 5433 |
| BUG-007 | Gmail auto-confirm trusts spoofable email headers/body; can silently mark applications `APPLIED` |
| BUG-008 | Cross-user `resumeId` can be attached to an application (tenant-boundary leak) |
| BUG-009 | `npm run db:seed` destructively wipes all users/data and `.data/resumes` with no environment guard |

---

## 5. Material Medium risks

Notable confirmed Medium findings include plaintext non-expiring API tokens (BUG-011), webhook replay with no `messageId` dedupe (BUG-013), stale webhook `historyId` rewind (BUG-014), OAuth callback not bound to the active session (BUG-017), open redirect via user-controlled `fileUrl` (BUG-027), racy/NULL-permissive duplicate detection (BUG-024), non-atomic record+audit-log writes (BUG-025), dashboard percentage math that can exceed 100% (BUG-020, BUG-021), sequential per-job ingest (BUG-029), and re-ingest overwriting `JobCapture.status` (BUG-030). The long-lived ingest token is also embedded directly in a `javascript:` bookmarklet (BUG-031). Confirmed frontend defects include a no-op application Verification selector (BUG-062), stale optimistic rollback snapshots (BUG-063), and a persisted list-search draft that can override the URL `q` filter (BUG-064).

---

## 6. Areas requiring manual verification

These were **not** executed and are explicitly not reported as confirmed:

1. Runtime HTTP behaviour: status codes, CORS preflight, cookie attributes, redirect handling.
2. Live PostgreSQL behaviour: constraint/index performance, transaction isolation, migration drift.
3. Google OAuth / Gmail Pub/Sub end-to-end: `.env` lacks the Google variables documented in `docs/gmail-live-setup.md`.
4. Browser/visual checks: responsive layouts, keyboard navigation, screen-reader semantics, scroll restoration, draft restore interactions.
5. Load/soak testing: dashboard at scale, 100-job ingest batches, large Gmail history syncs.
6. Secret history: confirm `.env` was never committed and rotate values if ever shared.

---

## 7. Report index

- [`BUG-REPORT.md`](./BUG-REPORT.md) — all 71 findings with full evidence and fixes
- [`SECURITY-AUDIT.md`](./SECURITY-AUDIT.md) — threat model, auth/token/webhook analysis, secret inventory
- [`ARCHITECTURE-REVIEW.md`](./ARCHITECTURE-REVIEW.md) — layers, data model, flows, strengths and weaknesses
- [`PERFORMANCE-REPORT.md`](./PERFORMANCE-REPORT.md) — query, ingest, pagination and caching analysis
- [`TESTING-REPORT.md`](./TESTING-REPORT.md) — test gap, static check results, manual verification plan
- [`IMPROVEMENT-ROADMAP.md`](./IMPROVEMENT-ROADMAP.md) — phased remediation plan (Phases 1–6)
