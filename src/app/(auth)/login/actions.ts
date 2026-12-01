"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import { INVALID_CREDENTIALS_MESSAGE, RATE_LIMIT_MESSAGE } from "@/lib/auth-messages";
import {
  demoLoginRules,
  loginRules,
  normalizeAccountIdentifier,
  progressiveDelayMs,
  rateLimitKeys,
  retryAfterSeconds,
  sleep,
} from "@/lib/auth-rate-limit";
import { prisma } from "@/lib/prisma";
import {
  checkRateLimit,
  enforceRateLimit,
  getClientIdentity,
  resetRateLimits,
  type RateLimitDecision,
} from "@/lib/rate-limit";
import { hashSecurityValue, logSecurityEvent } from "@/lib/security-log";
import { createSession } from "@/lib/session";

export type LoginState = {
  status?: "idle" | "error" | "rate_limited";
  error?: string;
  retryAfter?: number;
  fields?: { email?: string };
};

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Enter your password"),
});

function safeNextPath(value: FormDataEntryValue | null) {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  if (value.startsWith("//") || value.includes("\\") || /[\r\n]/.test(value)) return "/";
  return value;
}

// A valid bcrypt hash used only to equalize work when an account does not exist.
const DUMMY_PASSWORD_HASH = "$2b$12$gr/eCbo3U.6//CC16ZMC1OIzpl9kX4BIPLrXjoP2hX1lM1CNRUmwO";

function rateLimitedState(decision: RateLimitDecision, email?: string): LoginState {
  const retryAfter = retryAfterSeconds(decision);
  return {
    status: "rate_limited",
    error: `${RATE_LIMIT_MESSAGE} Try again in ${retryAfter} seconds.`,
    retryAfter,
    ...(email ? { fields: { email } } : {}),
  };
}

export async function loginAction(_prevState: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      status: "error",
      error: parsed.error.issues[0]?.message ?? "Check your details and try again.",
      fields: { email: String(formData.get("email") ?? "") },
    };
  }

  const email = normalizeAccountIdentifier(parsed.data.email);
  const identity = await getClientIdentity();
  const rules = loginRules(identity.ip, email);
  const [ipRule, accountRule] = rules;

  // Read-only preflight: a correct password never increments the failure count.
  const preflight = await checkRateLimit(rules, true);
  if (!preflight.allowed) {
    logSecurityEvent("auth.login.rate_limited", {
      scope: preflight.scope,
      accountHash: hashSecurityValue(email),
      ipHash: hashSecurityValue(identity.ip),
      ipSource: identity.source,
      retryAfter: retryAfterSeconds(preflight),
      outcome: "deny",
    });
    return rateLimitedState(preflight, email);
  }

  const recentFailures = Math.max(
    preflight.counts[ipRule.key] ?? 0,
    preflight.counts[accountRule.key] ?? 0,
  );
  if (recentFailures > 0) await sleep(progressiveDelayMs(recentFailures));

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, passwordHash: true },
  });

  // Always run one bcrypt comparison so unknown accounts are indistinguishable.
  const valid = await bcrypt.compare(parsed.data.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!user || !valid) {
    const decision = await enforceRateLimit(rules, true);
    logSecurityEvent("auth.login.invalid_credentials", {
      scope: "login",
      accountHash: hashSecurityValue(email),
      ipHash: hashSecurityValue(identity.ip),
      ipSource: identity.source,
      outcome: "deny",
    });
    if (!decision.allowed) return rateLimitedState(decision, email);
    return {
      status: "error",
      error: INVALID_CREDENTIALS_MESSAGE,
      fields: { email },
    };
  }

  // Verified success: clear earlier failure counters for both signals.
  await resetRateLimits(rateLimitKeys(rules));
  logSecurityEvent("auth.login.success", {
    scope: "login",
    accountHash: hashSecurityValue(email),
    ipHash: hashSecurityValue(identity.ip),
    ipSource: identity.source,
    outcome: "allow",
  });

  await createSession(user.id);
  redirect(safeNextPath(formData.get("next")));
}

export async function demoLoginAction(_prevState: LoginState, formData: FormData): Promise<LoginState> {
  const enabled = process.env.ENABLE_DEMO_LOGIN === "true";
  const demoEmail = process.env.DEMO_EMAIL;
  if (!enabled || !demoEmail) {
    return { status: "error", error: "Demo workspace isn't available right now." };
  }

  const identity = await getClientIdentity();
  const rules = demoLoginRules(identity.ip);
  const decision = await enforceRateLimit(rules, true);
  if (!decision.allowed) {
    logSecurityEvent("auth.demo_login.rate_limited", {
      scope: decision.scope,
      ipHash: hashSecurityValue(identity.ip),
      ipSource: identity.source,
      retryAfter: retryAfterSeconds(decision),
      outcome: "deny",
    });
    return rateLimitedState(decision);
  }

  const user = await prisma.user.findUnique({
    where: { email: normalizeAccountIdentifier(demoEmail) },
    select: { id: true },
  });

  if (!user) {
    return { status: "error", error: "Demo workspace isn't available right now." };
  }

  logSecurityEvent("auth.demo_login.success", {
    scope: "demo-login-ip",
    ipHash: hashSecurityValue(identity.ip),
    ipSource: identity.source,
    outcome: "allow",
  });

  await createSession(user.id);
  redirect(safeNextPath(formData.get("next")));
}
