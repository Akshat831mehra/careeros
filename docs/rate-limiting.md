# Rate limiting and login cooldowns

## Root cause of the `/login` "Too many requests" error

`getRequestIp()` previously returned the literal string `unknown` unless `TRUST_PROXY=true`. No environment in this repository set `TRUST_PROXY`, so every login, demo-login, and signup request shared one IP bucket per scope. Once that single bucket was exhausted, every user saw `Too many requests. Please try again shortly.` — an application-wide denial of service caused by unrelated clients.

Three secondary issues made this worse:

- The login action incremented IP and account counters **before** password verification and never cleared them, so one correct login did not recover an IP that had earlier failures.
- When `TRUST_PROXY=true`, the first `x-forwarded-for` value was trusted blindly, allowing a client-supplied header to choose its bucket.
- A UTF-8 BOM in `202611290001_initial_baseline/migration.sql` made `prisma migrate deploy` fail with `P3018 ... syntax error at or near "﻿"`. Environments that had only been `db push`-ed therefore lacked `RateLimitCounter`; every auth attempt failed closed with the hard-coded 60-second fallback and showed the exact `Too many requests...` message. The BOM is removed and a clean four-migration deploy is verified.

## Architecture

All limiters use the existing `RateLimitCounter` Postgres table. It is already shared by every application instance and has a unique key plus an `expiresAt` index. Counters are updated with a single atomic `INSERT ... ON CONFLICT DO UPDATE`, so concurrent requests cannot lose increments. Expired windows reset on the next write; cleanup is opportunistic and not required for correctness.

Two new helpers separate concerns:

- `src/lib/client-ip.ts` resolves the client identity. It canonicalizes IPv4/IPv6 (including IPv4-mapped IPv6 and zones), only trusts forwarded headers when the deployment explicitly configures trusted proxy CIDRs or a trusted edge header, and otherwise uses a non-shared `untrusted:<hash>` fallback instead of `unknown`.
- `src/lib/rate-limit.ts` owns atomic counters, read-only preflight checks, explicit resets, fail-closed decisions, and HTTP 429 responses for route handlers.

`src/lib/auth-rate-limit.ts` and `src/lib/api-rate-limit.ts` define isolated policies. Login failures cannot consume signup, password-reset, OTP, Gmail, cron, ingest, or integration-token allowances.

### Login flow

1. Normalize the email and client IP.
2. Read (without incrementing) the IP and account counters.
3. If either is full, return a temporary cooldown; no password is checked.
4. Otherwise apply a bounded progressive delay based on recent failures, then run exactly one bcrypt comparison. Unknown accounts use a dummy bcrypt hash to preserve timing.
5. Only a failed verification increments both counters. A success clears the IP and account failure counters and creates the session.
6. The account bucket is keyed by normalized email and is independent of IP, so changing IP cannot bypass it. The IP bucket prevents one source from spraying many accounts.

Server Actions cannot set an HTTP status directly. Login/signup actions therefore return `status: "rate_limited"` plus `retryAfter` seconds, which the forms render as a countdown. Route handlers return HTTP 429 with `Retry-After`; CORS headers are preserved for `/api/jobs/ingest`.

## Policies

Values are defined in code so they are reviewable and testable:

| Flow | Scope | Limit / window |
| --- | --- | --- |
| Login | `login-ip`, `login-account` | 12 / 15 min, 6 / 15 min |
| Demo login | `demo-login-ip` | 8 / 1 hour |
| Registration | `signup-ip`, `signup-account` | 5 / 1 hour, 3 / 1 hour |
| Password reset request | `password-reset-request-ip`, `password-reset-request-account` | 5 / 1 hour, 3 / 1 hour |
| Password reset verify | `password-reset-verify-ip`, `password-reset-verify-token` | 10 / 15 min, 5 / 15 min |
| OTP send | `otp-send-ip`, `otp-send-account` | 5 / 1 hour, 3 / 1 hour |
| OTP verify | `otp-verify-ip`, `otp-verify-account` | 10 / 15 min, 5 / 15 min |
| APIs | per-endpoint scopes | see `src/lib/api-rate-limit.ts` |

There is no password-reset or OTP endpoint in the current application. Their policies are defined and tested so those flows cannot be added later without throttling.

## Configuration

| Variable | Required | Purpose |
| --- | --- | --- |
| `TRUST_PROXY` | Only behind a trusted proxy | Enables `x-forwarded-for` processing. |
| `TRUSTED_PROXY_CIDRS` | Required when trusting XFF | Comma-separated proxy networks. The rightmost XFF hop must match one of them. |
| `TRUST_PROXY_HOPS` | Optional, default `1` | Number of trusted rightmost XFF hops to strip. Use `0` only if the proxy overwrites XFF with the client address. |
| `TRUSTED_IP_HEADER` | Optional | Exact trusted edge header (for example `cf-connecting-ip`). Takes precedence over XFF. |
| `RATE_LIMIT_KEY_SECRET` | Recommended in production | HMAC secret for stored key hashes. Falls back to `AUTH_SECRET`. |
| `RATE_LIMIT_WINDOW_SHORT` / `RATE_LIMIT_WINDOW_LONG` | No | Not environment variables; values are constants in `src/lib/rate-limit.ts`. |

Deployment requirements:

1. Keep the app behind the configured proxy/edge; do not expose it directly while `TRUST_PROXY=true`.
2. Configure the edge to strip client-supplied copies of `TRUSTED_IP_HEADER`, or to append/overwrite XFF predictably so `TRUST_PROXY_HOPS` is correct.
3. Apply the Prisma migrations (`npm run setup` / `prisma migrate deploy`) so `RateLimitCounter` exists in every environment. Do not rely on `prisma db push` alone: `migrate deploy` is the source of truth for the counter table.
4. Set a stable `RATE_LIMIT_KEY_SECRET` shared by all instances. Changing it changes all bucket keys (safe, but resets active counters).
5. Alert on structured events `rate_limit.store_unavailable` and `rate_limit.read_unavailable`; authentication rules fail closed with a 60-second retry window when the store is unavailable. A spike in these events means the limiter cannot see Postgres, not that users are actually flooding the app.

## Security logging

`logSecurityEvent()` emits JSON with a timestamp, event name, and low-cardinality fields only. Raw IPs, emails, passwords, reset tokens, OTPs, cookies, and authorization headers are never logged. Identity fields are hashed; keys containing `password`, `token`, `otp`, `secret`, `email`, `phone`, `authorization`, `cookie`, or `credential` are dropped by `redactSecurityFields()`.
