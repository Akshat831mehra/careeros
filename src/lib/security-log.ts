import { createHash } from "node:crypto";

type SecurityLogValue = string | number | boolean | null | undefined;

export type SecurityLogFields = Record<string, SecurityLogValue>;

const SENSITIVE_KEY = /password|token|otp|secret|email|phone|authorization|cookie|credential/i;

export function hashSecurityValue(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function redactSecurityFields(fields: SecurityLogFields): SecurityLogFields {
  const safe: SecurityLogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (SENSITIVE_KEY.test(key)) continue;
    if (typeof value === "string" && value.length > 128) {
      safe[key] = "[redacted-long-value]";
      continue;
    }
    safe[key] = value;
  }
  return safe;
}

/** Structured, low-cardinality security events. Never pass raw credentials here. */
export function logSecurityEvent(event: string, fields: SecurityLogFields = {}): void {
  const payload = {
    timestamp: new Date().toISOString(),
    event,
    ...redactSecurityFields(fields),
  };
  console.warn(JSON.stringify(payload));
}
