-- Phase 3 tenant integrity, token hardening and index remediation.
-- No user rows are deleted. Two data-normalisation statements clear only
-- invalid references or select a deterministic default where the old schema
-- permitted duplicates. Review DATABASE-MIGRATION-GUIDE.md before applying.

-- BUG-011: hashed integration tokens with expiry and rotation metadata.
ALTER TABLE "User" ADD COLUMN "apiTokenEncrypted" TEXT;
ALTER TABLE "User" ADD COLUMN "apiTokenHash" TEXT;
ALTER TABLE "User" ADD COLUMN "apiTokenExpiresAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "apiTokenLastUsedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "User_apiTokenHash_key" ON "User"("apiTokenHash");

-- BUG-045: @unique already provides an index on User.email.
DROP INDEX "User_email_idx";

-- BUG-024: stable identity key closes the NULL-permissive duplicate gap and
-- makes concurrent creates/updates race-safe through a unique index.
ALTER TABLE "Application" ADD COLUMN "dedupeKey" TEXT;
UPDATE "Application"
SET "dedupeKey" = CASE
  WHEN "normalizedPostingUrl" IS NOT NULL AND btrim("normalizedPostingUrl") <> ''
    THEN 'url:' || "normalizedPostingUrl"
  WHEN "portal" IS NOT NULL AND "externalJobId" IS NOT NULL AND btrim("externalJobId") <> ''
    THEN 'ext:' || "portal" || ':' || btrim("externalJobId")
  ELSE 'manual:' || "companyId" || ':' || lower(btrim("title")) || ':' ||
       COALESCE(to_char("dateApplied", 'YYYY-MM-DD'), 'unscheduled')
END;
CREATE UNIQUE INDEX "Application_userId_dedupeKey_key" ON "Application"("userId", "dedupeKey") WHERE "dedupeKey" IS NOT NULL;

-- BUG-042: index the default application list ordering.
CREATE INDEX "Application_userId_updatedAt_idx" ON "Application"("userId", "updatedAt");

-- BUG-041: align the ApplicationEvent index with eventDate/createdAt ordering.
DROP INDEX "ApplicationEvent_userId_applicationId_createdAt_idx";
CREATE INDEX "ApplicationEvent_userId_applicationId_eventDate_createdAt_idx"
  ON "ApplicationEvent"("userId", "applicationId", "eventDate", "createdAt");

-- BUG-026: restore referential integrity for JobCapture.savedSearchId. Clear
-- only IDs that no longer resolve; user-visible capture fields are untouched.
UPDATE "JobCapture"
SET "savedSearchId" = NULL
WHERE "savedSearchId" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "SavedSearch" WHERE "SavedSearch"."id" = "JobCapture"."savedSearchId");
ALTER TABLE "JobCapture" ADD CONSTRAINT "JobCapture_savedSearchId_fkey"
  FOREIGN KEY ("savedSearchId") REFERENCES "SavedSearch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- BUG-044: case-insensitive company uniqueness per user. If existing duplicate
-- company names are present, resolve them before applying this migration.
CREATE UNIQUE INDEX "Company_userId_lower_name_key" ON "Company"("userId", lower("name"));

-- BUG-046: at most one default resume/template per user. If existing rows
-- already contain multiple defaults, choose one before applying this migration.
CREATE UNIQUE INDEX "Resume_userId_default_key" ON "Resume"("userId") WHERE "isDefault" = true;
CREATE UNIQUE INDEX "EmailTemplate_userId_default_key" ON "EmailTemplate"("userId") WHERE "isDefault" = true;

-- BUG-043: trigram index for substring job-title autocomplete. pg_trgm must be
-- available in the target PostgreSQL database.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "JobTitleSuggestion_normalizedTitle_trgm_idx"
  ON "JobTitleSuggestion" USING GIN ("normalizedTitle" gin_trgm_ops);
