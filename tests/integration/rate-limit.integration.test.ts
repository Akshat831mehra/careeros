import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { loginRules } from "@/lib/auth-rate-limit";
import {
  enforceRateLimit,
  rateLimitKey,
  RATE_LIMIT_WINDOW_SHORT,
  resetRateLimits,
} from "@/lib/rate-limit";

const keys: string[] = [];
const secondInstance = new PrismaClient({
  datasources: { db: { url: process.env.TEST_DATABASE_URL } },
});

afterAll(async () => {
  if (keys.length) await prisma.rateLimitCounter.deleteMany({ where: { key: { in: keys } } });
  await secondInstance.$disconnect();
});

function uniqueRule(scope = "integration") {
  const key = rateLimitKey(scope, randomUUID());
  keys.push(key);
  return { key, limit: 2, windowMs: RATE_LIMIT_WINDOW_SHORT };
}

describe("BUG-003 DB-backed rate limit", () => {
  it("enforces an atomic fixed-window counter", async () => {
    const rule = uniqueRule();

    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    const denied = await enforceRateLimit([rule], true);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfter).toBeGreaterThan(0);

    const stored = await prisma.rateLimitCounter.findUniqueOrThrow({ where: { key: rule.key } });
    expect(stored.count).toBe(3);
  });

  it("does not lose increments under concurrent requests", async () => {
    const rule = { ...uniqueRule("integration-concurrent"), limit: 5 };
    const decisions = await Promise.all(
      Array.from({ length: 20 }, () => enforceRateLimit([rule], true)),
    );

    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(5);
    const stored = await prisma.rateLimitCounter.findUniqueOrThrow({ where: { key: rule.key } });
    expect(stored.count).toBe(20);
  });

  it("expires counters so lockouts are temporary", async () => {
    const key = rateLimitKey("integration-ttl", randomUUID());
    keys.push(key);
    const rule = { key, limit: 1, windowMs: 1000 };

    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    expect((await enforceRateLimit([rule], true)).allowed).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);

    const stored = await prisma.rateLimitCounter.findUniqueOrThrow({ where: { key } });
    expect(stored.count).toBe(1);
  });

  it("shares counter state with another application instance", async () => {
    const rule = uniqueRule("integration-shared");
    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);

    const seenBySecondInstance = await secondInstance.rateLimitCounter.findUniqueOrThrow({
      where: { key: rule.key },
    });
    expect(seenBySecondInstance.count).toBe(1);

    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    const seenAgain = await secondInstance.rateLimitCounter.findUniqueOrThrow({
      where: { key: rule.key },
    });
    expect(seenAgain.count).toBe(2);
    expect((await enforceRateLimit([rule], true)).allowed).toBe(false);
  });

  it("clears failure counters after a verified login", async () => {
    const rule = uniqueRule("integration-reset");
    await enforceRateLimit([rule], true);
    await enforceRateLimit([rule], true);

    expect(await resetRateLimits([rule.key])).toBe(true);
    expect(await prisma.rateLimitCounter.findUnique({ where: { key: rule.key } })).toBeNull();
    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
  });

  it("cannot be bypassed by changing the client IP for the same account", async () => {
    const [, accountRuleFromFirstIp] = loginRules("203.0.113.9", "User@Example.com");
    const [, accountRuleFromSecondIp] = loginRules("198.51.100.4", "user@example.com");
    keys.push(accountRuleFromFirstIp.key);
    expect(accountRuleFromFirstIp.key).toBe(accountRuleFromSecondIp.key);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect((await enforceRateLimit([accountRuleFromFirstIp], true)).allowed).toBe(true);
    }
    expect((await enforceRateLimit([accountRuleFromSecondIp], true)).allowed).toBe(false);
  });
});
