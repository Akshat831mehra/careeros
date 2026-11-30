import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { bcryptMock, createSessionMock, headersStore, prismaMock } = vi.hoisted(() => ({
  bcryptMock: { hash: vi.fn(), compare: vi.fn() },
  createSessionMock: vi.fn(),
  headersStore: { current: new Headers() },
  prismaMock: {
    $queryRaw: vi.fn(),
    rateLimitCounter: { deleteMany: vi.fn(), findUnique: vi.fn() },
    user: { findUnique: vi.fn(), create: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("bcryptjs", () => ({ default: { hash: bcryptMock.hash, compare: bcryptMock.compare } }));
vi.mock("next/headers", () => ({ headers: async () => headersStore.current }));
vi.mock("@/lib/session", () => ({ createSession: createSessionMock }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

import { signupAction } from "@/app/(auth)/signup/actions";
import { signupRules } from "@/lib/auth-rate-limit";

const ip = "203.0.113.9";

function form(overrides: Record<string, string> = {}) {
  const formData = new FormData();
  const values = {
    name: "New User",
    email: "new-user@example.com",
    password: "registration-password-123",
    confirmPassword: "registration-password-123",
    ...overrides,
  };
  for (const [key, value] of Object.entries(values)) formData.set(key, value);
  return formData;
}

async function expectSuccessfulSignup(payload: FormData) {
  await expect(signupAction({}, payload)).rejects.toThrow("NEXT_REDIRECT");
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.TRUSTED_IP_HEADER = "cf-connecting-ip";
  headersStore.current = new Headers({
    "cf-connecting-ip": ip,
    "user-agent": "signup-flow-test",
  });
  prismaMock.rateLimitCounter.findUnique.mockResolvedValue(null);
  prismaMock.rateLimitCounter.deleteMany.mockResolvedValue({ count: 0 });
  prismaMock.$queryRaw.mockResolvedValue([
    { count: 1, expiresAt: new Date(Date.now() + 3_600_000) },
  ]);
  prismaMock.user.findUnique.mockResolvedValue(null);
  prismaMock.user.create.mockImplementation(({ data }: { data: { email: string } }) =>
    Promise.resolve({ id: `user-${data.email}` }),
  );
  bcryptMock.hash.mockResolvedValue("hashed-password");
});

afterEach(() => {
  delete process.env.TRUSTED_IP_HEADER;
});

describe("registration lifecycle", () => {
  it("allows a first legitimate registration without a cooldown", async () => {
    await expectSuccessfulSignup(form({ email: "first@example.com" }));

    expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
    expect(prismaMock.user.create).toHaveBeenCalledTimes(1);
    expect(createSessionMock).toHaveBeenCalledWith("user-first@example.com");
  });

  it("allows a second legitimate registration from another email", async () => {
    await expectSuccessfulSignup(form({ email: "second-a@example.com" }));
    await expectSuccessfulSignup(form({ email: "second-b@example.com" }));

    expect(prismaMock.user.create).toHaveBeenCalledTimes(2);
    expect(createSessionMock).toHaveBeenCalledTimes(2);

    const [firstAccount] = signupRules(ip, "second-a@example.com").slice(1);
    const [secondAccount] = signupRules(ip, "second-b@example.com").slice(1);
    expect(firstAccount.key).not.toBe(secondAccount.key);
  });

  it("validates before touching the rate limiter and preserves entered values", async () => {
    const result = await signupAction(
      {},
      form({ name: "Valid Name", email: "not-an-email", password: "short" }),
    );

    expect(result.status).toBe("error");
    expect(result.error).toBe("Enter a valid email address");
    expect(result.fields?.name).toBe("Valid Name");
    expect(result.fields?.email).toBe("not-an-email");
    expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
    expect(prismaMock.user.create).not.toHaveBeenCalled();
  });

  it("reuses the IP bucket but keeps account buckets separate for users behind one NAT", async () => {
    const [firstIp, firstAccount] = signupRules(ip, "nat-a@example.com");
    const [secondIp, secondAccount] = signupRules(ip, "nat-b@example.com");

    expect(firstIp.key).toBe(secondIp.key);
    expect(firstAccount.key).not.toBe(secondAccount.key);
  });

  it("returns a generic error for a duplicate email without creating another account", async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: "existing-user" });

    const result = await signupAction({}, form({ email: "existing@example.com" }));

    expect(result.error).toBe("Could not create your account. Check your details or sign in.");
    expect(result.fields?.email).toBe("existing@example.com");
    expect(prismaMock.user.create).not.toHaveBeenCalled();
    expect(createSessionMock).not.toHaveBeenCalled();
  });
});
