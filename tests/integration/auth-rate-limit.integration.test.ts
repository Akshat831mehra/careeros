import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { apiRateLimitRule } from "@/lib/api-rate-limit";
import { loginRules, signupRules } from "@/lib/auth-rate-limit";
import { enforceRateLimit, rateLimitKey, type RateLimitRule } from "@/lib/rate-limit";

const keys: string[] = [];

afterAll(async () => {
  if (keys.length) await prisma.rateLimitCounter.deleteMany({ where: { key: { in: keys } } });
});

function uniqueRule(scope: string, limit: number, windowMs: number): RateLimitRule {
  const key = rateLimitKey(scope, randomUUID());
  keys.push(key);
  return { key, limit, windowMs, scope };
}

async function alignToFreshWindow(windowMs: number) {
  const delay = windowMs - (Date.now() % windowMs) + 25;
  await new Promise((resolve) => setTimeout(resolve, delay));
}

async function storedCount(key: string) {
  const row = await prisma.rateLimitCounter.findUniqueOrThrow({ where: { key } });
  return Number(row.count);
}

describe("required auth rate-limit scenarios", () => {
  it("1. allows a first legitimate registration", async () => {
    const rules = signupRules("203.0.113.9", `first-${randomUUID()}@example.com`);
    keys.push(...rules.map((rule) => rule.key));

    const decision = await enforceRateLimit(rules, true);

    expect(decision.allowed).toBe(true);
    expect(await storedCount(rules[0].key)).toBe(1);
    expect(await storedCount(rules[1].key)).toBe(1);
  });

  it("2. allows a second legitimate registration from another email", async () => {
    const first = signupRules("203.0.113.9", `second-a-${randomUUID()}@example.com`);
    const second = signupRules("203.0.113.9", `second-b-${randomUUID()}@example.com`);
    keys.push(...first.map((rule) => rule.key), ...second.map((rule) => rule.key));

    expect(first[1].key).not.toBe(second[1].key);
    expect((await enforceRateLimit(first, true)).allowed).toBe(true);
    expect((await enforceRateLimit(second, true)).allowed).toBe(true);
  });

  it("3. allows a successful login preflight without consuming a failure", async () => {
    const rule = uniqueRule("login-account", 6, 60_000);
    await enforceRateLimit([rule], true);
    await enforceRateLimit([rule], true);
    expect(await storedCount(rule.key)).toBe(2);

    // A verified success only reads and resets; it must not add another failure.
    const { checkRateLimit, resetRateLimits } = await import("@/lib/rate-limit");
    const preflight = await checkRateLimit([rule], true);
    expect(preflight.allowed).toBe(true);
    expect(preflight.counts[rule.key]).toBe(2);
    expect(await resetRateLimits([rule.key])).toBe(true);
    expect(await prisma.rateLimitCounter.findUnique({ where: { key: rule.key } })).toBeNull();
  });

  it("4. counts an incorrect password as one failure", async () => {
    const rule = uniqueRule("login-account", 6, 60_000);

    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    expect(await storedCount(rule.key)).toBe(1);
  });

  it("5. turns multiple failed logins into a temporary cooldown", async () => {
    const rule = uniqueRule("login-account", 6, 60_000);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    }
    const denied = await enforceRateLimit([rule], true);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfter).toBeGreaterThan(0);
  });

  it("6. permits login again after the cooldown expires", async () => {
    await alignToFreshWindow(1000);
    const rule = uniqueRule("login-account", 2, 1000);

    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    expect((await enforceRateLimit([rule], true)).allowed).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    expect(await storedCount(rule.key)).toBe(1);
  });

  it("7. permits registration again after the cooldown expires", async () => {
    await alignToFreshWindow(1000);
    const rule = uniqueRule("signup-account", 1, 1000);

    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    expect((await enforceRateLimit([rule], true)).allowed).toBe(false);

    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
  });

  it("8. keeps separate account counters for users sharing an IP", async () => {
    const [ipRule, accountRuleA] = loginRules("198.51.100.4", `shared-a-${randomUUID()}@example.com`);
    const [, accountRuleB] = loginRules("198.51.100.4", `shared-b-${randomUUID()}@example.com`);
    keys.push(ipRule.key, accountRuleA.key, accountRuleB.key);

    expect(accountRuleA.key).not.toBe(accountRuleB.key);

    for (let attempt = 0; attempt < 6; attempt += 1) {
      expect((await enforceRateLimit([accountRuleA], true)).allowed).toBe(true);
    }
    expect((await enforceRateLimit([accountRuleA], true)).allowed).toBe(false);
    expect((await enforceRateLimit([accountRuleB], true)).allowed).toBe(true);
  });

  it("9. counts concurrent API requests atomically", async () => {
    const rule = { ...apiRateLimitRule("jobs-ingest-ip", randomUUID()), limit: 5 };
    keys.push(rule.key);

    const decisions = await Promise.all(
      Array.from({ length: 20 }, () => enforceRateLimit([rule], true)),
    );

    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(5);
    expect(await storedCount(rule.key)).toBe(20);
  });
});
