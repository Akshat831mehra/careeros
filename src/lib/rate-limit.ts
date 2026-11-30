import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const RATE_LIMIT_WINDOW_SHORT = 15 * 60 * 1000;
export const RATE_LIMIT_WINDOW_LONG = 60 * 60 * 1000;

export type RateLimitDecision = {
  allowed: boolean;
  retryAfter: number;
  scope: string;
};

type LimitRule = {
  key: string;
  limit: number;
  windowMs: number;
};

export function hashRateLimitValue(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

export function rateLimitKey(scope: string, identifier: string) {
  return `${scope}:${hashRateLimitValue(identifier)}`;
}

/** Forwarded headers are only considered when an explicit trusted-proxy flag is set. */
export async function getRequestIp(source?: Headers) {
  const requestHeaders = source ?? (await headers());
  if (process.env.TRUST_PROXY === "true") {
    const forwarded = requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded;
    const realIp = requestHeaders.get("x-real-ip")?.trim();
    if (realIp) return realIp;
  }
  return "unknown";
}

async function consumeRateLimit(rule: LimitRule, failClosed: boolean): Promise<RateLimitDecision> {
  const now = new Date();
  const windowStart = new Date(Math.floor(now.getTime() / rule.windowMs) * rule.windowMs);
  const expiresAt = new Date(windowStart.getTime() + rule.windowMs);

  try {
    const rows = await prisma.$queryRaw<
      Array<{ count: number; windowStart: Date; expiresAt: Date }>
    >(Prisma.sql`
      INSERT INTO "RateLimitCounter" ("id", "key", "windowStart", "count", "expiresAt")
      VALUES (${randomUUID()}, ${rule.key}, ${windowStart}, 1, ${expiresAt})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "RateLimitCounter"."windowStart" < ${windowStart}
          THEN 1 ELSE "RateLimitCounter"."count" + 1 END,
        "windowStart" = CASE WHEN "RateLimitCounter"."windowStart" < ${windowStart}
          THEN ${windowStart} ELSE "RateLimitCounter"."windowStart" END,
        "expiresAt" = CASE WHEN "RateLimitCounter"."windowStart" < ${windowStart}
          THEN ${expiresAt} ELSE "RateLimitCounter"."expiresAt" END
      RETURNING "count", "windowStart", "expiresAt"
    `);

    const row = rows[0];
    const retryAfter = Math.max(1, Math.ceil((row.expiresAt.getTime() - now.getTime()) / 1000));
    const allowed = Number(row.count) <= rule.limit;

    if (Math.random() < 0.01) {
      await prisma.rateLimitCounter
        .deleteMany({ where: { expiresAt: { lt: now } } })
        .catch(() => undefined);
    }

    return { allowed, retryAfter, scope: rule.key.split(":")[0] ?? "rate-limit" };
  } catch (error) {
    console.error("rate_limit_store_unavailable", {
      scope: rule.key.split(":")[0] ?? "rate-limit",
      error: error instanceof Error ? error.message : "unknown error",
    });
    return {
      allowed: !failClosed,
      retryAfter: failClosed ? 60 : 0,
      scope: rule.key.split(":")[0] ?? "rate-limit",
    };
  }
}

export async function enforceRateLimit(rules: LimitRule[], failClosed = true) {
  for (const rule of rules) {
    const decision = await consumeRateLimit(rule, failClosed);
    if (!decision.allowed) return decision;
  }
  return { allowed: true, retryAfter: 0, scope: "ok" } satisfies RateLimitDecision;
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
    { error: "Too many requests. Please try again shortly." },
    { status: 429, headers: responseHeaders },
  );
}
