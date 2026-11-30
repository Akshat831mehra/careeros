# CareerOS Database Migration Guide

**Created:** 2026-11-29
**Status:** Migration SQL generated and reviewed; **not executed** against any database during remediation.

## 1. Safety contract

- Provider: PostgreSQL (`prisma/migrations/migration_lock.toml`).
- No `prisma db push --force-reset`, `TRUNCATE`, wildcard `DELETE`, or destructive seed was used.
- No `.env` value was changed or recorded.
- Migrations are additive except for two deliberate, narrowly scoped normalizations in `202611290004`:
  - backfill `Application.dedupeKey` from existing columns;
  - clear `JobCapture.savedSearchId` only when the referenced `SavedSearch` row does not exist.
- Back up the database before applying anything. Verify the backup is restorable.
- Apply migrations in a maintenance window with the application stopped or in dual-compatible rollout order.

## 2. Migration inventory

| Migration | Purpose | User-data effect |
|---|---|---|
| `202611290001_initial_baseline` | Baseline of the schema that existed before remediation, including `UserSession` | None; treated as already applied on existing databases |
| `202611290002_rate_limit_counter` | Shared DB-backed rate-limit counter | Adds a new operational table only |
| `202611290003_webhook_event` | Pub/Sub `messageId` replay dedupe | Adds a new operational table only |
| `202611290004_tenant_integrity_indexes` | Token hashing metadata, tenant/index constraints, relation repair | Adds columns/indexes/FK; backfills `dedupeKey`; clears only dangling `savedSearchId` values |

Companion rollback SQL is in `prisma/rollbacks/`. The baseline has no rollback because it represents pre-existing business tables.

## 3. Preflight checks (read-only)

Run these before `migrate deploy`. Resolve any reported rows manually; the migration intentionally does **not** delete or merge business records.

```sql
-- Duplicate application identities that would violate the new partial unique index.
WITH identity AS (
  SELECT "userId",
         CASE
           WHEN "normalizedPostingUrl" IS NOT NULL AND btrim("normalizedPostingUrl") <> ''
             THEN 'url:' || "normalizedPostingUrl"
           WHEN "portal" IS NOT NULL AND "externalJobId" IS NOT NULL AND btrim("externalJobId") <> ''
             THEN 'ext:' || "portal" || ':' || btrim("externalJobId")
           ELSE 'manual:' || "companyId" || ':' || lower(btrim("title")) || ':' ||
                COALESCE(to_char("dateApplied", 'YYYY-MM-DD'), 'unscheduled')
         END AS dedupe_key
  FROM "Application"
)
SELECT "userId", dedupe_key, COUNT(*) AS rows
FROM identity
GROUP BY "userId", dedupe_key
HAVING COUNT(*) > 1;
```

```sql
-- Case-insensitive duplicate company names per user (BUG-044).
SELECT "userId", lower("name") AS normalized_name, COUNT(*) AS rows
FROM "Company"
GROUP BY "userId", lower("name")
HAVING COUNT(*) > 1;
```

```sql
-- Users with more than one default resume/template (BUG-046).
SELECT 'Resume' AS entity, "userId", COUNT(*) AS defaults
FROM "Resume" WHERE "isDefault" GROUP BY "userId" HAVING COUNT(*) > 1
UNION ALL
SELECT 'EmailTemplate', "userId", COUNT(*)
FROM "EmailTemplate" WHERE "isDefault" GROUP BY "userId" HAVING COUNT(*) > 1;
```

```sql
-- Dangling saved-search references that migration 004 will set to NULL (review only).
SELECT jc."id", jc."savedSearchId"
FROM "JobCapture" jc
LEFT JOIN "SavedSearch" ss ON ss."id" = jc."savedSearchId"
WHERE jc."savedSearchId" IS NOT NULL AND ss."id" IS NULL;
```

```sql
-- pg_trgm availability for the autocomplete index (BUG-043).
SELECT name FROM pg_available_extensions WHERE name = 'pg_trgm';
```

If `pg_trgm` is unavailable or the role cannot create extensions, grant the privilege or replace the GIN index with a prefix-search strategy before applying `202611290004`.

## 4. Apply procedure

For an **existing** database whose schema matches the pre-remediation state:

```bash
npx prisma migrate resolve --applied 202611290001_initial_baseline
npx prisma migrate status
npx prisma migrate deploy
npx prisma generate
npm run build
```

For a **new** database:

```bash
npx prisma migrate deploy
npx prisma generate
```

`npm run setup` now runs `prisma migrate deploy` followed by `prisma generate`; it no longer uses `prisma db push`. A standalone `npm run db:push` script remains for local experimentation only and must not be used for deployment or shared databases. Take a backup and review the preflight queries before running setup against a populated environment.

## 5. Post-apply verification

```sql
SELECT column_name FROM information_schema.columns
WHERE table_name = 'User'
  AND column_name IN ('apiTokenEncrypted','apiTokenHash','apiTokenExpiresAt','apiTokenLastUsedAt')
ORDER BY column_name;
```

```sql
SELECT indexname FROM pg_indexes
WHERE indexname IN (
  'Application_userId_dedupeKey_key',
  'Application_userId_updatedAt_idx',
  'ApplicationEvent_userId_applicationId_eventDate_createdAt_idx',
  'Company_userId_lower_name_key',
  'Resume_userId_default_key',
  'EmailTemplate_userId_default_key',
  'JobTitleSuggestion_normalizedTitle_trgm_idx'
)
ORDER BY indexname;
```

```sql
SELECT conname FROM pg_constraint WHERE conname = 'JobCapture_savedSearchId_fkey';
```

Application smoke checks after deployment:

1. Sign in; verify existing sessions are invalidated only by explicit logout/revocation.
2. Open Applications, Companies, Contacts, Calendar, Tasks, Outreach and Jobs; confirm existing rows are visible.
3. Download an existing stored resume and confirm the file is unchanged.
4. Generate a bookmarklet once; confirm the token has an expiry and that regeneration invalidates the previous token.
5. Run one controlled job ingest; confirm `JobCapture.status` is preserved on re-ingest (BUG-030 has an automated integration test, but it has not been executed without the dedicated test DB).

## 6. Rollback procedure

1. Stop the application and take a fresh backup.
2. Roll back in reverse order: `004`, then `003`, then `002`.
3. Execute the matching `prisma/rollbacks/<migration>_down.sql` file.
4. Mark migration state:

```bash
npx prisma migrate resolve --rolled-back 202611290004_tenant_integrity_indexes
npx prisma migrate resolve --rolled-back 202611290003_webhook_event
npx prisma migrate resolve --rolled-back 202611290002_rate_limit_counter
npx prisma generate
```

Rollback consequences: hashed integration tokens can no longer authenticate; users must regenerate tokens. Replay dedupe and rate-limit counters are discarded. No resume, application, company, contact, event, task, outreach, draft or Gmail message row is deleted.

## 7. Manual actions still required

- Apply the migrations to the target environment with proper credentials and backup approval.
- Rotate `AUTH_SECRET`, `GMAIL_STATE_SECRET`, `TOKEN_ENCRYPTION_KEY` and any previously committed PostgreSQL password using the operator's secret process; no values were touched here. During token-key rotation set `TOKEN_ENCRYPTION_KEY_PREVIOUS` for one deployment, verify old tokens decrypt, then remove it.
- Configure `APP_ORIGIN`, Google OAuth, Gmail Pub/Sub and portal CORS origins for the deployed environment.
- Verify live Gmail connect/sync/webhook flows with real credentials.
