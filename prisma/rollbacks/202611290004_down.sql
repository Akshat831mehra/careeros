-- Rollback for 202611290004_tenant_integrity_indexes.
-- Removes only objects introduced by the forward migration. Existing business
-- rows are preserved; new token metadata and dedupe keys are intentionally lost.
DROP INDEX IF EXISTS "JobTitleSuggestion_normalizedTitle_trgm_idx";
-- pg_trgm is left installed because it may predate this migration or be shared.
DROP INDEX IF EXISTS "EmailTemplate_userId_default_key";
DROP INDEX IF EXISTS "Resume_userId_default_key";
DROP INDEX IF EXISTS "Company_userId_lower_name_key";
ALTER TABLE "JobCapture" DROP CONSTRAINT IF EXISTS "JobCapture_savedSearchId_fkey";
DROP INDEX IF EXISTS "ApplicationEvent_userId_applicationId_eventDate_createdAt_idx";
CREATE INDEX "ApplicationEvent_userId_applicationId_createdAt_idx"
  ON "ApplicationEvent"("userId", "applicationId", "createdAt");
DROP INDEX IF EXISTS "Application_userId_updatedAt_idx";
DROP INDEX IF EXISTS "Application_userId_dedupeKey_key";
ALTER TABLE "Application" DROP COLUMN IF EXISTS "dedupeKey";
DROP INDEX IF EXISTS "User_apiTokenHash_key";
ALTER TABLE "User" DROP COLUMN IF EXISTS "apiTokenLastUsedAt";
ALTER TABLE "User" DROP COLUMN IF EXISTS "apiTokenExpiresAt";
ALTER TABLE "User" DROP COLUMN IF EXISTS "apiTokenHash";
ALTER TABLE "User" DROP COLUMN IF EXISTS "apiTokenEncrypted";
-- The redundant User_email_idx is intentionally NOT recreated: @unique already
-- supplies the index and recreating it would restore BUG-045.
