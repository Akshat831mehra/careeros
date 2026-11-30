import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { bcryptMock, createSessionMock, headersStore, prismaMock } = vi.hoisted(() => ({
  bcryptMock: { compare: vi.fn() },
  createSessionMock: vi.fn(),
  headersStore: { current: new Headers() },
  prismaMock: {
    $queryRaw: vi.fn(),
    rateLimitCounter: { deleteMany: vi.fn(), findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("bcryptjs", () => ({ default: { compare: bcryptMock.compare } }));
vi.mock("next/headers", () => ({ headers: async () => headersStore.current }));
vi.mock("@/lib/session", () => ({ createSession: createSessionMock }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

import { loginAction } from "@/app/(auth)/login/actions";
import { INVALID_CREDENTIALS_MESSAGE } from "@/lib/auth-messages";
import { loginRules } from "@/lib/auth-rate-limit";

const email = "User@Example.com";
const normalizedEmail = "user@example.com";
const ip = "203.0.113.9";
const windowMs = 15 * 60 * 1000;

function loginForm() {
  const formData = new FormData();
  formData.set("email", email);
  formData.set("password", "correct horse battery staple");
  return formData;
}

function storedRow(count: number) {
  const start = Math.floor(Date.now() / windowMs) * windowMs;
  return { count, windowStart: new Date(start), expiresAt: new Date(start + windowMs) };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TRUSTED_IP_HEADER = "cf-connecting-ip";
  headersStore.current = new Headers({
    "cf-connecting-ip": ip,
    "user-agent": "login-throttle-test",
  });
  prismaMock.rateLimitCounter.findUnique.mockResolvedValue(null);
  prismaMock.rateLimitCounter.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.$queryRaw.mockResolvedValue([{ count: 1, expiresAt: new Date(Date.now() + 60_000) }]);
  prismaMock.user.findUnique.mockResolvedValue({ id: "user-1", passwordHash: "stored-hash" });
  bcryptMock.compare.mockResolvedValue(true);
});

afterEach(() => {
  delete process.env.TRUSTED_IP_HEADER;
});

describe("login throttling and failure accounting", () => {
  it("does not consume a failure counter when the password is correct and clears prior failures", async () => {
    await expect(loginAction({}, loginForm())).rejects.toThrow("NEXT_REDIRECT");

    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    expect(prismaMock.rateLimitCounter.deleteMany).toHaveBeenCalledWith({
      where: { key: { in: loginRules(ip, normalizedEmail).map((rule) => rule.key) } },
    });
    expect(createSessionMock).toHaveBeenCalledWith("user-1");
  });

  it("consumes both IP and account counters after an invalid password", async () => {
    bcryptMock.compare.mockResolvedValue(false);

    const result = await loginAction({}, loginForm());

    expect(result.status).toBe("error");
    expect(result.error).toBe(INVALID_CREDENTIALS_MESSAGE);
    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  it("returns a cooldown without verifying a password when the account bucket is full", async () => {
    prismaMock.rateLimitCounter.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(storedRow(6));

    const result = await loginAction({}, loginForm());

    expect(result.status).toBe("rate_limited");
    expect(result.retryAfter).toBeGreaterThan(0);
    expect(result.fields?.email).toBe(normalizedEmail);
    expect(bcryptMock.compare).not.toHaveBeenCalled();
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("does not disclose whether an account exists", async () => {
    bcryptMock.compare.mockResolvedValue(false);
    const wrongPassword = await loginAction({}, loginForm());

    prismaMock.user.findUnique.mockResolvedValue(null);
    prismaMock.$queryRaw.mockResolvedValue([{ count: 1, expiresAt: new Date(Date.now() + 60_000) }]);
    const unknownAccount = await loginAction({}, loginForm());

    expect(unknownAccount.error).toBe(wrongPassword.error);
    expect(bcryptMock.compare).toHaveBeenCalledTimes(2);
  });
});
