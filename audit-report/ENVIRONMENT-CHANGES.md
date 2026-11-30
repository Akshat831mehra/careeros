# CareerOS Environment Changes

**Updated:** 2026-11-29
**Rule:** no `.env` file was created or overwritten and no secret value is recorded here. Only variable names and setup intent are documented.

## Existing variables still required

| Variable | Notes |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string used by Prisma |
| `AUTH_SECRET` | Session JWT signing secret; rotate if any old token may have leaked |
| `CRON_SECRET` | Bearer secret for scheduled job endpoints |
| `TOKEN_ENCRYPTION_KEY` | Base64-encoded 32-byte key for Gmail token encryption; rotate by setting the new value plus `TOKEN_ENCRYPTION_KEY_PREVIOUS` |
| `PUBSUB_VERIFICATION_TOKEN` | Shared token accepted by the Gmail webhook |

## New or newly required variables (Phases 1, 3 and 6)

| Variable | Required when | Purpose | Safe default |
|---|---|---|---|
| `GMAIL_STATE_SECRET` | Gmail integration enabled | HS256 secret exclusively for Gmail OAuth state JWTs | **None** — OAuth connect fails fast if absent |
| `ENABLE_DEMO_LOGIN` | Demo login should be available | Explicit opt-in flag for the demo login action | `false` when absent |
| `DEMO_EMAIL` | Demo login or demo seed enabled | Email of the intentionally seeded demo account | **None** — demo action/seed fail closed |
| `DEMO_PASSWORD_HASH` | Demo seed enabled | Bcrypt hash supplied by the operator; no plaintext password is stored in source or logs | **None** |
| `CAREEROS_SEED_DEMO` | Running the demo seed | Must equal `true`; seed never runs otherwise | `false` when absent |
| `POSTGRES_PASSWORD` | Starting the local Compose database | PostgreSQL password; Compose refuses to start without it | **None** |
| `POSTGRES_USER` | Starting the local Compose database | Optional database user | `careeros` |
| `POSTGRES_DB` | Starting the local Compose database | Optional database name | `careeros` |
| `POSTGRES_PORT` | Starting the local Compose database | Optional host port, bound to loopback | `5433` |
| `TRUST_PROXY` | Behind a trusted reverse proxy that sets forwarding headers | When `true`, `x-forwarded-for`/`x-real-ip` are accepted for rate-limit keys | `false` |
| `ALLOW_LEGACY_SESSION_MIGRATION` | One-time transition from stateless JWTs | When `true`, legacy-shaped JWTs are upgraded into DB-backed sessions | `false` |
| `APP_ORIGIN` | Production | Canonical application origin used by bookmarklets and absolute links | **None** in production |
| `NEXT_PUBLIC_APP_URL` | Production, when `APP_ORIGIN` is not set | Alternative canonical origin source | Optional |
| `TRUSTED_ORIGINS` | Cross-origin browser clients | Comma-separated exact origins; reserved for future non-portal clients | Optional |
| `PORTAL_CORS_ORIGINS` | Bookmarklet ingest from portals | Comma-separated **exact** origins allowed for `/api/jobs/ingest`; no wildcard subdomains | Built-in exact portal origins |
| `INTEGRATION_TOKEN_TTL_SECONDS` | Bookmarklet ingest | Lifetime of a capture token; clamped to 1 hour–30 days | `604800` (7 days) |
| `TOKEN_ENCRYPTION_KEY_PREVIOUS` | Gmail token key rotation | Previous base64-encoded 32-byte key; allows old ciphertext to be decrypted and rewritten | Optional; remove after rotation |
| `TEST_DATABASE_URL` | Integration/E2E tests only | Dedicated local PostgreSQL database used by `vitest.integration.config.ts` and `playwright.config.ts` | **None** — suites fail closed without it |

No `RATE_LIMIT_DB_ENABLED` flag was introduced: the shared limiter is always DB-backed, `TRUST_PROXY` controls forwarded-IP trust, and authentication rules fail closed when the store is unavailable.

## Required for live Gmail; not exercised during remediation

| Variable | Purpose |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Gmail OAuth with PKCE |
| `GMAIL_PUBSUB_TOPIC`, `GMAIL_PUBSUB_AUDIENCE`, `GMAIL_PUBSUB_SERVICE_ACCOUNT_EMAIL` | Gmail Pub/Sub watch and webhook verification |

The existing `docs/gmail-live-setup.md` should be updated by the operator with the exact OAuth/Pub/Sub values from Google Cloud; live integrations were not exercised during remediation.

## Generating the demo password hash

Do not put the plaintext password in source, `.env.example`, logs, or chat. Generate a bcrypt hash locally and set only the hash as `DEMO_PASSWORD_HASH`:

```bash
node -e "const b=require('bcryptjs'); const c=require('node:crypto'); console.log(b.hashSync(c.randomUUID(),12))"
```

The printed value is a hash, not a usable password. Choose and store the actual password in your secret manager instead.

## Production rollout order

1. Set `AUTH_SECRET` and a different `GMAIL_STATE_SECRET`.
2. Set `POSTGRES_PASSWORD`; do not reuse development credentials.
3. Leave `ENABLE_DEMO_LOGIN` unset or `false`.
4. Leave `ALLOW_LEGACY_SESSION_MIGRATION` unset except for the single upgrade deployment.
5. Set `TRUST_PROXY=true` only when the platform's forwarding headers are trusted.
6. Set `APP_ORIGIN` to the canonical https origin before serving the Jobs page.
7. Set `PORTAL_CORS_ORIGINS` only if the built-in exact portal origins need to change.
8. Apply reviewed migrations manually before deploying the code that depends on them.
