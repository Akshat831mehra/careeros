# CareerOS Fix Verification Record

**Updated:** 2026-11-29
**Rule:** this file records only checks that were actually executed. Manual-only checks are listed separately and are not claimed as passed.

## Historical phase evidence

These commands were executed earlier in the remediation. Their results are not a substitute for the final current-tree run below.

| Phase | Check | Command | Result |
|---|---|---|---|
| Baseline | TypeScript | `npx tsc --noEmit --incremental false --pretty false` | exit 0 (before remediation) |
| Baseline | ESLint | `npm run lint` | exit 0 (before remediation) |
| Phase 1 | Unit tests | `npm run test:run` | passed, including `session-tokens.test.ts` and `session.test.ts` |
| Phase 1 | TypeScript / ESLint | `npm run typecheck`, `npm run lint` | exit 0 |
| Phase 2 | Unit tests | `npm run test:run` | 20/20 passed |
| Phase 2 | Prisma | `npx prisma validate`, `npx prisma generate` | exit 0 |
| Phase 3 | Unit tests | `npm run test:run` | 26/26 passed across 6 files |
| Phase 3 | Migration SQL | manual read of `prisma/migrations/*/migration.sql` | No `DROP TABLE`, `TRUNCATE`, or user-data `DELETE`; two narrow normalization `UPDATE`s documented |
| Phase 3 | Next.js proxy convention | read `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md` | `src/proxy.ts` is the correct Next.js 16 file convention |
| Phase 3 | Production build | `npm run build` | exit 0 on the Phase 3 tree; 41 static pages generated |

## Final executed checks on the current tree

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | exit 0 |
| ESLint | `npm run lint` | exit 0 |
| Unit tests | `npm run test:run` | **8 files / 44 tests passed** |
| Prisma schema | `npx prisma validate` | exit 0; schema valid |
| Prisma client | `npx prisma generate` | exit 0; Prisma Client v6.19.0 generated |
| Production build | `npm run build` | exit 0; compiled successfully, TypeScript passed, 41 static pages generated, `src/proxy.ts` recognized as middleware |
| Dependency tree | `npm ls --depth=0` | exit 0; direct dependency tree resolved |
| Security audit | `npm audit --omit=dev --audit-level=high` | **exit 1** — 4 high advisories in the Prisma 6 CLI chain (`deepmerge-ts`, `effect`, `@prisma/config`, `prisma`). CLI fix requires breaking Prisma 7 upgrade; runtime `@prisma/client` is not the advisory package. CI records this as informational, not passing. |
| Playwright discovery | `npx playwright test --list` with guarded `TEST_DATABASE_URL` | exit 0; 4 tests discovered in 3 spec files |

### Unit test composition

- `tests/unit/token-encryption.test.ts` — 3 tests (BUG-038).
- `tests/unit/session-tokens.test.ts` — 6 tests (BUG-001/004).
- `tests/unit/session.test.ts` — 4 tests (BUG-004).
- `tests/unit/rate-limit.test.ts` — 4 tests (BUG-003/036).
- `tests/unit/gmail-oauth.test.ts` — 3 tests (BUG-012/014/017).
- `tests/unit/phase3-hardening.test.ts` — 6 tests (BUG-011/024/031/033/044/065/070/071).
- `tests/unit/phase4-api-behavior.test.ts` — 5 tests (BUG-023/049/062).
- `tests/unit/phase4-5-hardening.test.ts` — 13 tests (BUG-016/020/021/022/029/030/050/051/061/069 and shared helpers).

### Integration test status

Six dedicated-DB spec files are present with ten test cases:

- `tests/integration/dashboard.integration.test.ts` — aggregation, tenant scoping, focus progress, overdue lower bound.
- `tests/integration/confirm-application.integration.test.ts` — idempotent confirmation and event history.
- `tests/integration/saved-search-pagination.integration.test.ts` — stable cursor pages.
- `tests/integration/event-window.integration.test.ts` — invalid and valid PATCH windows.
- `tests/integration/job-ingest.integration.test.ts` — bounded ingest and capture-status preservation.
- `tests/integration/rate-limit.integration.test.ts` — atomic fixed-window counter.

They were **not executed** because no local dedicated PostgreSQL database was available. An attempted `npx vitest list --config vitest.integration.config.ts` correctly reached `prisma migrate deploy` for `careeros_test` and stopped with `P1001: Can't reach database server at 127.0.0.1:5432`. No development or production database was contacted.

### E2E status

Four Playwright tests are present but were **not executed**: signup/dashboard smoke, URL-owned list search, system-managed verification plus idempotent confirm via the API, and theme-control accessibility semantics. Browser discovery passed; Chromium installation and a running dedicated test DB are required to execute them.

## Implemented but not behaviorally verified

The following are implemented in source and covered by the final static/unit checks where noted, but still require browser, live-service, migration, or measurement checks:

- **Browser interaction:** BUG-034 draft restoration, BUG-048 draft-size handling, BUG-055/056 quick-add reset and isolation, BUG-059 scroll/back-forward behavior, BUG-063 optimistic rollback, BUG-064 URL `q` hydration, BUG-066/067 calendar defaults and stale upcoming list, BUG-068 task date editing, BUG-070 portal launch.
- **Accessibility:** BUG-058 screen-reader and keyboard pass in addition to the written Playwright smoke spec.
- **Performance:** BUG-019 dashboard aggregation and BUG-029 bounded ingest have no measured before/after timing or load-test evidence; only code/unit/integration-test structure exists.
- **Database:** all migrations remain unapplied to any real database. `prisma migrate deploy`, `prisma migrate status`, preflight duplicate resolution, `pg_trgm` extension privileges and `EXPLAIN ANALYZE` are operator actions.
- **Live external services:** Google OAuth, token revocation, Gmail sync, Pub/Sub watch/webhook verification and token-key rotation with real credentials.
- **Operational:** secret rotation, deployment, production smoke tests and Postgres password history review.

## Data-preservation checks

- No `prisma db push`, `db push --force-reset`, `migrate reset`, destructive seed, `.env` overwrite, commit, push, or live Google/Gmail call was performed.
- Migration SQL was manually reviewed; it contains no `DROP TABLE`, `TRUNCATE`, or user-data `DELETE` and only two narrow normalization `UPDATE`s.
- Integration tests create uniquely named `test_*` users and delete only those users and their own rate-limit keys. They were not executed locally.
- The pre-remediation backup and saved Git status remain at `C:\Users\hites\AppData\Local\Temp\opencode\careeros-backup-20261129-001`.

## Acceptance notes

- `npm audit --omit=dev --audit-level=high` is non-gating in CI because the only available fix is a breaking Prisma 7 CLI upgrade. It is documented as a recommendation, not a passed security check.
- BUG-031's permanent bearer-token removal is an accepted architectural recommendation requiring a browser extension or message channel; the implemented state is hashed, expiring and rotatable.
- BUG-007 uses manual review rather than auto-confirm because sender-controlled mail content lacks verified DKIM/SPF/DMARC alignment.
