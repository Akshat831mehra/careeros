-- Rollback for 202611290003_webhook_event.
-- Drops only the replay-dedupe table introduced by the forward migration.
DROP TABLE IF EXISTS "WebhookEvent";
