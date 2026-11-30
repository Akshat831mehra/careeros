# Rollback policy

- `202611290001_initial_baseline` is a **baseline**, not a feature migration. On an existing database, apply it with `prisma migrate resolve --applied 202611290001_initial_baseline` after verifying the schema already matches. It must not be rolled back on a populated database because its forward SQL creates the existing user tables.
- Feature migrations `002`, `003`, and `004` each have a hand-reviewed `*_down.sql` companion in this directory. They remove only objects introduced by the matching forward migration and never delete business rows.
- Rollbacks delete operational state (`RateLimitCounter`, `WebhookEvent`, integration-token metadata, application dedupe keys). Plan a controlled re-onboarding/rotation window before rolling back.
- No rollback script uses `TRUNCATE`, `DROP TABLE` on pre-existing business tables, or wildcard deletes.
