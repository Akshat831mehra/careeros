import { beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    $queryRaw: vi.fn(),
    rateLimitCounter: { deleteMany: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { enforceRateLimit, tooManyRequests } from "@/lib/rate-limit";

const now = Date.now();
const rule = { key: "test:key", limit: 5, windowMs: 60_000 };

describe("BUG-003 shared-store rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.rateLimitCounter.deleteMany.mockResolvedValue({ count: 0 });
  });

  it("allows a request below the limit", async () => {
    prismaMock.$queryRaw.mockResolvedValue([
      { count: 3, windowStart: new Date(now), expiresAt: new Date(now + 30_000) },
    ]);

    expect(await enforceRateLimit([rule], true)).toMatchObject({ allowed: true });
  });

  it("denies a request above the limit with a retry window", async () => {
    prismaMock.$queryRaw.mockResolvedValue([
      { count: 6, windowStart: new Date(now), expiresAt: new Date(now + 30_000) },
    ]);

    const decision = await enforceRateLimit([rule], true);
    expect(decision.allowed).toBe(false);
    expect(decision.retryAfter).toBeGreaterThan(0);
  });

  it("fails closed for authentication rules when the store is unavailable", async () => {
    prismaMock.$queryRaw.mockRejectedValue(new Error("store unavailable"));

    const decision = await enforceRateLimit([rule], true);
    expect(decision).toMatchObject({ allowed: false, retryAfter: 60 });
  });

  it("returns HTTP 429 with Retry-After", async () => {
    const response = tooManyRequests({ allowed: false, retryAfter: 17, scope: "login" });

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("17");
    await expect(response.json()).resolves.toMatchObject({ error: expect.any(String) });
  });
});
