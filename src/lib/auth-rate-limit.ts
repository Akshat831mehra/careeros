import {
  RATE_LIMIT_WINDOW_LONG,
  RATE_LIMIT_WINDOW_SHORT,
  rateLimitKey,
  type RateLimitDecision,
  type RateLimitRule,
} from "@/lib/rate-limit";

/**
 * Auth flows deliberately use different scopes and thresholds. A login
 * rejection must never consume a signup, reset, or OTP allowance.
 */
export const AUTH_RATE_LIMIT_POLICIES = {
  login: {
    ip: { limit: 12, windowMs: RATE_LIMIT_WINDOW_SHORT },
    account: { limit: 6, windowMs: RATE_LIMIT_WINDOW_SHORT },
  },
  demoLogin: {
    ip: { limit: 8, windowMs: RATE_LIMIT_WINDOW_LONG },
  },
  registration: {
    ip: { limit: 5, windowMs: RATE_LIMIT_WINDOW_LONG },
    account: { limit: 3, windowMs: RATE_LIMIT_WINDOW_LONG },
  },
  passwordReset: {
    requestIp: { limit: 5, windowMs: RATE_LIMIT_WINDOW_LONG },
    requestAccount: { limit: 3, windowMs: RATE_LIMIT_WINDOW_LONG },
    verifyIp: { limit: 10, windowMs: RATE_LIMIT_WINDOW_SHORT },
    verifyToken: { limit: 5, windowMs: RATE_LIMIT_WINDOW_SHORT },
  },
  otp: {
    sendIp: { limit: 5, windowMs: RATE_LIMIT_WINDOW_LONG },
    sendAccount: { limit: 3, windowMs: RATE_LIMIT_WINDOW_LONG },
    verifyIp: { limit: 10, windowMs: RATE_LIMIT_WINDOW_SHORT },
    verifyAccount: { limit: 5, windowMs: RATE_LIMIT_WINDOW_SHORT },
  },
} as const;

type PolicyRule = { limit: number; windowMs: number };

function rule(scope: string, identifier: string, policy: PolicyRule): RateLimitRule {
  return { key: rateLimitKey(scope, identifier), limit: policy.limit, windowMs: policy.windowMs, scope };
}

export function normalizeAccountIdentifier(value: string): string {
  return value.trim().toLowerCase();
}

export function loginRules(ip: string, email: string): RateLimitRule[] {
  const normalized = normalizeAccountIdentifier(email);
  return [
    rule("login-ip", ip, AUTH_RATE_LIMIT_POLICIES.login.ip),
    rule("login-account", normalized, AUTH_RATE_LIMIT_POLICIES.login.account),
  ];
}

export function demoLoginRules(ip: string): RateLimitRule[] {
  return [rule("demo-login-ip", ip, AUTH_RATE_LIMIT_POLICIES.demoLogin.ip)];
}

export function signupRules(ip: string, email: string): RateLimitRule[] {
  const normalized = normalizeAccountIdentifier(email);
  return [
    rule("signup-ip", ip, AUTH_RATE_LIMIT_POLICIES.registration.ip),
    rule("signup-account", normalized, AUTH_RATE_LIMIT_POLICIES.registration.account),
  ];
}

export function passwordResetRequestRules(ip: string, email: string): RateLimitRule[] {
  const normalized = normalizeAccountIdentifier(email);
  return [
    rule("password-reset-request-ip", ip, AUTH_RATE_LIMIT_POLICIES.passwordReset.requestIp),
    rule("password-reset-request-account", normalized, AUTH_RATE_LIMIT_POLICIES.passwordReset.requestAccount),
  ];
}

export function passwordResetVerifyRules(ip: string, tokenHash: string): RateLimitRule[] {
  return [
    rule("password-reset-verify-ip", ip, AUTH_RATE_LIMIT_POLICIES.passwordReset.verifyIp),
    rule("password-reset-verify-token", tokenHash, AUTH_RATE_LIMIT_POLICIES.passwordReset.verifyToken),
  ];
}

export function otpSendRules(ip: string, account: string): RateLimitRule[] {
  const normalized = normalizeAccountIdentifier(account);
  return [
    rule("otp-send-ip", ip, AUTH_RATE_LIMIT_POLICIES.otp.sendIp),
    rule("otp-send-account", normalized, AUTH_RATE_LIMIT_POLICIES.otp.sendAccount),
  ];
}

export function otpVerifyRules(ip: string, account: string): RateLimitRule[] {
  const normalized = normalizeAccountIdentifier(account);
  return [
    rule("otp-verify-ip", ip, AUTH_RATE_LIMIT_POLICIES.otp.verifyIp),
    rule("otp-verify-account", normalized, AUTH_RATE_LIMIT_POLICIES.otp.verifyAccount),
  ];
}

export function rateLimitKeys(rules: RateLimitRule[]): string[] {
  return rules.map((item) => item.key);
}

export function retryAfterSeconds(decision: RateLimitDecision): number {
  return Math.max(1, Math.ceil(decision.retryAfter));
}

/** Deterministic, bounded backoff based on the current failure count. */
export function progressiveDelayMs(failedAttempts: number): number {
  if (!Number.isFinite(failedAttempts) || failedAttempts <= 1) return 0;
  const exponent = Math.min(Math.floor(failedAttempts) - 2, 4);
  return Math.min(3200, 200 * 2 ** exponent);
}

export function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}
