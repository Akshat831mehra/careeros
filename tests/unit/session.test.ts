import { SignJWT } from "jose";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { cookieValues } = vi.hoisted(() => ({
  cookieValues: new Map<string, string>(),
}));

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    userSession: {
      findFirst: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = cookieValues.get(name);
      return value ? { name, value } : undefined;
    },
    set: (name: string, value: string) => {
      cookieValues.set(name, value);
    },
    delete: (name: string) => {
      cookieValues.delete(name);
    },
  }),
}));

import { getSessionUserId, SESSION_COOKIE } from "@/lib/session";
import { createGmailStateToken, createSessionToken } from "@/lib/tokens";

const USER_ID = "user_bug_001_wrapper";

describe("BUG-001 session wrapper regression", () => {
  beforeAll(() => {
    process.env.AUTH_SECRET = "unit-test-session-secret-not-a-real-secret";
    process.env.GMAIL_STATE_SECRET = "unit-test-gmail-state-secret-not-a-real-secret";
    delete process.env.ALLOW_LEGACY_SESSION_MIGRATION;
  });

  beforeEach(() => {
    cookieValues.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    delete process.env.ALLOW_LEGACY_SESSION_MIGRATION;
  });

  it("authenticates a valid session JWT with an active server-side session", async () => {
    const { token } = await createSessionToken(USER_ID);
    cookieValues.set(SESSION_COOKIE, token);
    prismaMock.userSession.findFirst.mockResolvedValue({ id: "active-session" });
    prismaMock.user.findUnique.mockResolvedValue({ id: USER_ID });

    expect(await getSessionUserId()).toBe(USER_ID);
  });

  it("rejects a Gmail OAuth state JWT at the session boundary", async () => {
    const { token } = await createGmailStateToken(USER_ID);
    cookieValues.set(SESSION_COOKIE, token);

    expect(await getSessionUserId()).toBeNull();
    expect(prismaMock.userSession.findFirst).not.toHaveBeenCalled();
  });

  it("rejects a session JWT whose server-side record was revoked", async () => {
    const { token } = await createSessionToken(USER_ID);
    cookieValues.set(SESSION_COOKIE, token);
    prismaMock.userSession.findFirst.mockResolvedValue(null);

    expect(await getSessionUserId()).toBeNull();
  });

  it("does not migrate a legacy Gmail state token even when legacy migration is enabled", async () => {
    process.env.ALLOW_LEGACY_SESSION_MIGRATION = "true";
    const legacyStateToken = await new SignJWT({ purpose: "gmail-oauth" })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(USER_ID)
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(new TextEncoder().encode(process.env.AUTH_SECRET!));
    cookieValues.set(SESSION_COOKIE, legacyStateToken);

    expect(await getSessionUserId()).toBeNull();
    expect(prismaMock.userSession.upsert).not.toHaveBeenCalled();
  });
});
