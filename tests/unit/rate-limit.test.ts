import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prismaMock, headersStore } = vi.hoisted(() => ({
  prismaMock: {
    $queryRaw: vi.fn(),
    rateLimitCounter: { deleteMany: vi.fn(), findUnique: vi.fn() },
  },
  headersStore: { current: new Headers() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("next/headers", () => ({ headers: async () => headersStore.current }));

import {
  checkRateLimit,
  enforceRateLimit,
  getRequestIp,
  hashRateLimitValue,
  resetRateLimits,
  tooManyRequests,
} from "@/lib/rate-limit";
import {
  loginRules,
  otpSendRules,
  otpVerifyRules,
  passwordResetRequestRules,
  passwordResetVerifyRules,
  progressiveDelayMs,
  signupRules,
} from "@/lib/auth-rate-limit";
import { API_RATE_LIMIT_POLICIES, apiRateLimitRule } from "@/lib/api-rate-limit";
import { normalizeIpAddress } from "@/lib/client-ip";
import { logSecurityEvent } from "@/lib/security-log";
import { createSingleSubmitGuard } from "@/lib/single-submit";

const now = Date.now();
const rule = { key: "test:key", limit: 5, windowMs: 60_000 };
const envKeys = [
  "TRUST_PROXY",
  "TRUST_PROXY_HOPS",
  "TRUSTED_IP_HEADER",
  "TRUSTED_PROXY_CIDRS",
  "RATE_LIMIT_KEY_SECRET",
];
const savedEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));

function storedRow(count: number) {
  return {
    count,
    windowStart: new Date(Math.floor(now / rule.windowMs) * rule.windowMs),
    expiresAt: new Date(Math.floor(now / rule.windowMs) * rule.windowMs + rule.windowMs),
  };
}

describe("BUG-003 shared-store rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    headersStore.current = new Headers();
    prismaMock.rateLimitCounter.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.rateLimitCounter.findUnique.mockResolvedValue(null);
  });

  afterEach(() => {
    for (const key of envKeys) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    headersStore.current = new Headers();
  });

  it("allows a request below the limit", async () => {
    prismaMock.$queryRaw.mockResolvedValue([{ count: 3, expiresAt: new Date(now + 30_000) }]);
    expect(await enforceRateLimit([rule], true)).toMatchObject({ allowed: true });
  });

  it("denies a request above the limit with a retry window", async () => {
    prismaMock.$queryRaw.mockResolvedValue([{ count: 6, expiresAt: new Date(now + 30_000) }]);
    const decision = await enforceRateLimit([rule], true);
    expect(decision.allowed).toBe(false);
    expect(decision.retryAfter).toBeGreaterThan(0);
  });

  it("fails closed for authentication rules when the store is unavailable", async () => {
    prismaMock.$queryRaw.mockRejectedValue(new Error("store unavailable"));
    const decision = await enforceRateLimit([rule], true);
    expect(decision).toMatchObject({ allowed: false, retryAfter: 60 });
  });

  it("fails open only when explicitly allowed", async () => {
    prismaMock.$queryRaw.mockRejectedValue(new Error("store unavailable"));
    const decision = await enforceRateLimit([rule], false);
    expect(decision).toMatchObject({ allowed: true, retryAfter: 0 });
  });

  it("returns HTTP 429 with Retry-After", async () => {
    const response = tooManyRequests({ allowed: false, retryAfter: 17, scope: "login" });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("17");
    await expect(response.json()).resolves.toMatchObject({ error: expect.any(String) });
  });

  it("preserves exact-origin CORS headers on 429 responses", async () => {
    const response = tooManyRequests(
      { allowed: false, retryAfter: 5, scope: "jobs-ingest-ip" },
      { "Access-Control-Allow-Origin": "https://example.com", Vary: "Origin" },
    );
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe("https://example.com");
    expect(response.headers.get("Vary")).toBe("Origin");
  });
});

describe("trusted-proxy-aware client identity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    headersStore.current = new Headers();
  });

  afterEach(() => {
    for (const key of envKeys) {
      const value = savedEnv[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    headersStore.current = new Headers();
  });

  it("uses the correct X-Forwarded-For hop when the rightmost proxy is trusted", async () => {
    process.env.TRUST_PROXY = "true";
    process.env.TRUST_PROXY_HOPS = "1";
    process.env.TRUSTED_PROXY_CIDRS = "10.0.0.0/8";
    headersStore.current = new Headers({
      "x-forwarded-for": "203.0.113.9, 10.0.0.1",
    });

    expect(await getRequestIp()).toBe("203.0.113.9");
  });

  it("never trusts a raw X-Forwarded-For without configured proxy CIDRs", async () => {
    process.env.TRUST_PROXY = "true";
    headersStore.current = new Headers({
      "x-forwarded-for": "203.0.113.9, 10.0.0.1",
      "user-agent": "test-agent",
    });

    expect(await getRequestIp()).toMatch(/^untrusted:/);
  });

  it("never falls back to a shared unknown bucket", async () => {
    delete process.env.TRUST_PROXY;
    delete process.env.TRUSTED_IP_HEADER;
    headersStore.current = new Headers({
      "x-forwarded-for": "203.0.113.9",
      "user-agent": "browser-a",
    });
    const first = await getRequestIp();
    headersStore.current = new Headers({
      "x-forwarded-for": "203.0.113.10",
      "user-agent": "browser-a",
    });
    const second = await getRequestIp();

    expect(first).toMatch(/^untrusted:/);
    expect(second).toMatch(/^untrusted:/);
    expect(first).not.toBe(second);
    expect(first).not.toBe("unknown");
  });

  it("normalizes IPv4-mapped and bracketed IPv6 addresses", () => {
    expect(normalizeIpAddress("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(normalizeIpAddress("[2001:0DB8:0000:0000:0000:0000:0000:0001]:443")).toBe("2001:db8::1");
    expect(normalizeIpAddress("fe80::1%eth0")).toBe("fe80::1");
  });

  it("prefers an explicitly configured trusted edge header", async () => {
    process.env.TRUSTED_IP_HEADER = "cf-connecting-ip";
    headersStore.current = new Headers({
      "cf-connecting-ip": "2001:db8::1",
      "x-forwarded-for": "203.0.113.9",
    });

    expect(await getRequestIp()).toBe("2001:db8::1");
  });
});

describe("separate auth and API policies", () => {
  it("keeps login failure signals distinct from signup, reset, OTP, and API scopes", () => {
    const login = loginRules("203.0.113.9", "User@Example.com");
    const signup = signupRules("203.0.113.9", "user@example.com");
    const reset = passwordResetRequestRules("203.0.113.9", "user@example.com");
    const resetVerify = passwordResetVerifyRules("203.0.113.9", "reset-token-hash");
    const otpSend = otpSendRules("203.0.113.9", "user@example.com");
    const otpVerify = otpVerifyRules("203.0.113.9", "user@example.com");
    const api = apiRateLimitRule("jobs-ingest-ip", "203.0.113.9");
    const allScopes = [
      ...login,
      ...signup,
      ...reset,
      ...resetVerify,
      ...otpSend,
      ...otpVerify,
      api,
    ].map((item) => item.scope);

    expect(new Set(allScopes).size).toBe(allScopes.length);
    expect(API_RATE_LIMIT_POLICIES).not.toHaveProperty("login-ip");
  });

  it("shares the account bucket across IPs so changing IP cannot bypass it", () => {
    const first = loginRules("203.0.113.9", "USER@example.com");
    const second = loginRules("198.51.100.4", " user@example.com ");
    expect(first[1].key).toBe(second[1].key);
    expect(first[0].key).not.toBe(second[0].key);
  });

  it("hashes identifiers for storage keys", () => {
    expect(hashRateLimitValue("user@example.com")).not.toContain("user");
    expect(hashRateLimitValue("user@example.com")).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("failure counters and cooldowns", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.rateLimitCounter.deleteMany.mockResolvedValue({ count: 0 });
    prismaMock.rateLimitCounter.findUnique.mockResolvedValue(null);
  });

  it("preflight reads counters without consuming them", async () => {
    prismaMock.rateLimitCounter.findUnique.mockResolvedValue(storedRow(2));
    const decision = await checkRateLimit([rule], true);
    expect(decision).toMatchObject({ allowed: true, counts: { [rule.key]: 2 } });
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("resets only the supplied keys", async () => {
    await resetRateLimits(["login-ip:abc", "login-account:def"]);
    expect(prismaMock.rateLimitCounter.deleteMany).toHaveBeenCalledWith({
      where: { key: { in: ["login-ip:abc", "login-account:def"] } },
    });
  });

  it("progressively delays and caps repeated failures", () => {
    expect(progressiveDelayMs(0)).toBe(0);
    expect(progressiveDelayMs(1)).toBe(0);
    expect(progressiveDelayMs(2)).toBe(200);
    expect(progressiveDelayMs(3)).toBe(400);
    expect(progressiveDelayMs(20)).toBe(3200);
  });

  it("allows only one in-flight client submission until it is released", () => {
    const guard = createSingleSubmitGuard();
    expect(guard.begin()).toBe(true);
    expect(guard.begin()).toBe(false);
    guard.end();
    expect(guard.begin()).toBe(true);
  });
});

describe("structured security logging", () => {
  it("redacts credentials and PII from log fields", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      logSecurityEvent("auth.login.test", {
        password: "super-secret-password",
        email: "user@example.com",
        token: "reset-token",
        otp: "123456",
        accountHash: "hash-only",
        retryAfter: 5,
      });
      const output = String(warn.mock.calls[0]?.[0]);
      expect(output).toContain("hash-only");
      expect(output).toContain("retryAfter");
      expect(output).not.toContain("super-secret-password");
      expect(output).not.toContain("user@example.com");
      expect(output).not.toContain("reset-token");
      expect(output).not.toContain("123456");
    } finally {
      warn.mockRestore();
    }
  });
});
