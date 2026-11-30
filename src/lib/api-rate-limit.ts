import {
  RATE_LIMIT_WINDOW_SHORT,
  rateLimitKey,
  type RateLimitRule,
} from "@/lib/rate-limit";

/**
 * API policies live outside the auth policies so a login attack cannot burn
 * Gmail, cron, ingest, or integration-token allowances (and vice versa).
 */
export const API_RATE_LIMIT_POLICIES = {
  "gmail-connect-ip": { limit: 20, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "gmail-sync-ip": { limit: 30, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "gmail-disconnect-ip": { limit: 20, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "gmail-detection-confirm-ip": { limit: 60, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "gmail-detection-dismiss-ip": { limit: 60, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "integration-token-read-ip": { limit: 120, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "integration-token-regenerate-ip": { limit: 10, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "auth-signout-ip": { limit: 60, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "cron-ip": { limit: 60, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "cron-global": { limit: 120, windowMs: RATE_LIMIT_WINDOW_SHORT },
  "jobs-ingest-ip": { limit: 120, windowMs: RATE_LIMIT_WINDOW_SHORT },
} as const;

export type ApiRateLimitScope = keyof typeof API_RATE_LIMIT_POLICIES;

export function apiRateLimitRule(scope: ApiRateLimitScope, identifier: string): RateLimitRule {
  const policy = API_RATE_LIMIT_POLICIES[scope];
  return { key: rateLimitKey(scope, identifier), limit: policy.limit, windowMs: policy.windowMs, scope };
}
