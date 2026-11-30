import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { enforceRateLimit, rateLimitKey, RATE_LIMIT_WINDOW_SHORT } from "@/lib/rate-limit";

const keys: string[] = [];

afterAll(async () => {
  if (keys.length) await prisma.rateLimitCounter.deleteMany({ where: { key: { in: keys } } });
});

describe("BUG-003 DB-backed rate limit", () => {
  it("enforces an atomic fixed-window counter", async () => {
    const key = rateLimitKey("integration", randomUUID());
    keys.push(key);
    const rule = { key, limit: 2, windowMs: RATE_LIMIT_WINDOW_SHORT };

    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    expect((await enforceRateLimit([rule], true)).allowed).toBe(true);
    const denied = await enforceRateLimit([rule], true);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfter).toBeGreaterThan(0);

    const stored = await prisma.rateLimitCounter.findUniqueOrThrow({ where: { key } });
    expect(stored.count).toBe(3);
  });
});
