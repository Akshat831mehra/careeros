import { createHash, createHmac, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { resolveClientIp, type ClientIdentity } from "@/lib/client-ip";
import { prisma } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/security-log";

export const RATE_LIMIT_WINDOW_SHORT = 15 * 60 * 1000;
export const RATE_LIMIT_WINDOW_LONG = 60 * 60 * 1000;

export type RateLimitDecision = {
  allowed: boolean;
  retryAfter: number;
  scope: string;
};

export type RateLimitRule = {
  key: string;
  limit: number;
  windowMs: number;
  scope?: string;
};

export type RateLimitCheck = RateLimitDecision & {
  counts: Record<string, number>;
};

function keyMetadata(key: string) {
  const separator = key.indexOf(":");
  if (separator <= 0) {
    return { scope: "rate-limit", keyHash: createHash("sha256").update(key).digest("hex") };
  }
  return { scope: key.slice(0, separator), keyHash: key.slice(separator + 1) };
}

function ruleScope(rule: RateLimitRule): string {
  return rule.scope ?? keyMetadata(rule.key).scope;
}

function windowStart(now: Date, windowMs: number): Date {
  return new Date(Math.floor(now.getTime() / windowMs) * windowMs);
}

function retryAfterFor(expiresAt: Date, now: Date): number {
  return Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000));
}

function rateLimitSecret(): string {
  return process.env.RATE_LIMIT_KEY_SECRET || process.env.AUTH_SECRET || "careeros-local-rate-limit-key";
}

export function hashRateLimitValue(value: string): string {
  return createHmac("sha256", rateLimitSecret()).update(value).digest("hex");
}

export function rateLimitKey(scope: string, identifier: string): string {
  return `${scope}:${hashRateLimitValue(identifier)}`;
}

export async function getClientIdentity(source?: Headers): Promise<ClientIdentity> {
  return resolveClientIp(source ?? (await headers()));
}

export async function getRequestIp(source?: Headers): Promise<string> {
  return (await getClientIdentity(source)).ip;
}

/** Read-only preflight: never mutates a counter, so failed and successful logins differ. */
export async function readRateLimit(rule: RateLimitRule, failClosed = true): Promise<RateLimitDecision & { count: number }> {
  const now = new Date();
  const start = windowStart(now, rule.windowMs);
  const scope = ruleScope(rule);

  try {
    const row = await prisma.rateLimitCounter.findUnique({ where: { key: rule.key } });
    const currentWindow = row && row.windowStart >= start;
    const count = currentWindow ? Number(row.count) : 0;
    const expiresAt = currentWindow ? row.expiresAt : new Date(start.getTime() + rule.windowMs);
    const allowed = count < rule.limit;

    return {
      allowed,
      retryAfter: allowed ? 0 : retryAfterFor(expiresAt, now),
      scope,
      count,
    };
  } catch (error) {
    logSecurityEvent("rate_limit.read_unavailable", {
      scope,
      keyHash: keyMetadata(rule.key).keyHash,
      outcome: failClosed ? "deny" : "allow",
      error: error instanceof Error ? error.message : "unknown error",
    });
    return { allowed: !failClosed, retryAfter: failClosed ? 60 : 0, scope, count: 0 };
  }
}

export async function checkRateLimit(rules: RateLimitRule[], failClosed = true): Promise<RateLimitCheck> {
  const counts: Record<string, number> = {};
  for (const rule of rules) {
    const state = await readRateLimit(rule, failClosed);
    counts[rule.key] = state.count;
    if (!state.allowed) return { allowed: false, retryAfter: state.retryAfter, scope: state.scope, counts };
  }
  return { allowed: true, retryAfter: 0, scope: "ok", counts };
}

async function consumeRateLimit(rule: RateLimitRule, failClosed: boolean): Promise<RateLimitDecision & { count: number }> {
  const now = new Date();
  const start = windowStart(now, rule.windowMs);
  const expiresAt = new Date(start.getTime() + rule.windowMs);
  const scope = ruleScope(rule);
  const metadata = keyMetadata(rule.key);

  try {
    // One atomic upsert per key. Concurrent requests cannot lose increments.
    const rows = await prisma.$queryRaw<Array<{ count: number; expiresAt: Date }>>(Prisma.sql`
      INSERT INTO "RateLimitCounter" ("id", "key", "windowStart", "count", "expiresAt")
      VALUES (${randomUUID()}, ${rule.key}, ${start}, 1, ${expiresAt})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimitCounter"."windowStart" < ${start}
          THEN 1 ELSE "RateLimitCounter"."count" + 1 END,
        "windowStart" = CASE WHEN "RateLimitCounter"."windowStart" < ${start}
          THEN ${start} ELSE "RateLimitCounter"."windowStart" END,
        "expiresAt" = CASE WHEN "RateLimitCounter"."windowStart" < ${start}
          THEN ${expiresAt} ELSE "RateLimitCounter"."expiresAt" END
      RETURNING "count", "expiresAt"
    `);

    const row = rows[0];
    const count = Number(row.count);
    const allowed = count <= rule.limit;
    const decision: RateLimitDecision & { count: number } = {
      allowed,
      retryAfter: allowed ? 0 : retryAfterFor(row.expiresAt, now),
      scope,
      count,
    };

    if (!allowed) {
      logSecurityEvent("rate_limit.denied", {
        scope,
        keyHash: metadata.keyHash,
        retryAfter: decision.retryAfter,
        outcome: "deny",
      });
    }

    // Expired rows are inert because the upsert resets stale windows. This is
    // opportunistic storage maintenance, not part of correctness.
    if (Math.random() < 0.01) {
      await prisma.rateLimitCounter.deleteMany({ where: { expiresAt: { lt: now } } }).catch(() => undefined);
    }

    return decision;
  } catch (error) {
    logSecurityEvent("rate_limit.store_unavailable", {
      scope,
      keyHash: metadata.keyHash,
      outcome: failClosed ? "deny" : "allow",
      error: error instanceof Error ? error.message : "unknown error",
    });
    return {
      allowed: !failClosed,
      retryAfter: failClosed ? 60 : 0,
      scope,
      count: 0,
    };
  }
}

export async function enforceRateLimit(rules: RateLimitRule[], failClosed = true): Promise<RateLimitDecision> {
  for (const rule of rules) {
    const decision = await consumeRateLimit(rule, failClosed);
    if (!decision.allowed) return decision;
  }
  return { allowed: true, retryAfter: 0, scope: "ok" };
}

/** Explicitly clear failure counters after a verified login. */
export async function resetRateLimits(keys: string[]): Promise<boolean> {
  if (keys.length === 0) return true;
  try {
    await prisma.rateLimitCounter.deleteMany({ where: { key: { in: keys } } });
    return true;
  } catch (error) {
    logSecurityEvent("rate_limit.reset_failed", {
      scope: "login",
      outcome: "error",
      error: error instanceof Error ? error.message : "unknown error",
    });
    return false;
  }
}

export function tooManyRequests(decision: RateLimitDecision, extraHeaders?: HeadersInit) {
  const responseHeaders = new Headers({
    "Retry-After": String(Math.max(1, decision.retryAfter)),
    "Cache-Control": "no-store",
  });
  if (extraHeaders) {
    new Headers(extraHeaders).forEach((value, key) => responseHeaders.set(key, value));
  }
  return NextResponse.json(
    { error: "Too many requests. Please try again shortly.", retryAfter: Math.max(1, decision.retryAfter) },
    { status: 429, headers: responseHeaders },
  );
}
