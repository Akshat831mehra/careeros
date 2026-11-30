-- Rollback for 202611290002_rate_limit_counter.
-- Drops only the shared limiter table introduced by the forward migration.
DROP TABLE IF EXISTS "RateLimitCounter";
