import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createGmailStateToken,
  createSessionToken,
  GMAIL_STATE_AUDIENCE,
  GMAIL_STATE_PURPOSE,
  SESSION_AUDIENCE,
  SESSION_PURPOSE,
  TOKEN_ISSUER,
  verifyGmailStateToken,
  verifySessionToken,
} from "@/lib/tokens";

const USER_ID = "user_bug_001";

async function signToken(options: {
  purpose: string;
  jti: string;
  audience: string;
  secret: string;
  expiresAtSeconds: number;
}) {
  return new SignJWT({ purpose: options.purpose, jti: options.jti })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(options.audience)
    .setSubject(USER_ID)
    .setIssuedAt()
    .setExpirationTime(options.expiresAtSeconds)
    .sign(new TextEncoder().encode(options.secret));
}

describe("BUG-001 token confusion regression", () => {
  beforeAll(() => {
    process.env.AUTH_SECRET = "unit-test-session-secret-not-a-real-secret";
    process.env.GMAIL_STATE_SECRET = "unit-test-gmail-state-secret-not-a-real-secret";
  });

  it("accepts a valid session JWT", async () => {
    const { token, jti } = await createSessionToken(USER_ID);
    const claims = await verifySessionToken(token);

    expect(claims).not.toBeNull();
    expect(claims).toMatchObject({ userId: USER_ID, jti });
    expect(claims?.expiresAt?.getTime()).toBeGreaterThan(Date.now());
  });

  it("rejects a Gmail OAuth state JWT as a session JWT", async () => {
    const { token: stateToken } = await createGmailStateToken(USER_ID);
    const { token: sessionToken } = await createSessionToken(USER_ID);

    expect(await verifySessionToken(stateToken)).toBeNull();
    expect(await verifyGmailStateToken(sessionToken)).toBeNull();
  });

  it("rejects a token with an invalid purpose", async () => {
    const token = await signToken({
      purpose: "not-a-session",
      jti: randomUUID(),
      audience: SESSION_AUDIENCE,
      secret: process.env.AUTH_SECRET!,
      expiresAtSeconds: Math.floor(Date.now() / 1000) + 600,
    });

    expect(await verifySessionToken(token)).toBeNull();
  });

  it("rejects an expired session token", async () => {
    const token = await signToken({
      purpose: SESSION_PURPOSE,
      jti: randomUUID(),
      audience: SESSION_AUDIENCE,
      secret: process.env.AUTH_SECRET!,
      expiresAtSeconds: Math.floor(Date.now() / 1000) - 60,
    });

    expect(await verifySessionToken(token)).toBeNull();
  });

  it("rejects a session token with an invalid audience", async () => {
    const token = await signToken({
      purpose: SESSION_PURPOSE,
      jti: randomUUID(),
      audience: "careeros:some-other-audience",
      secret: process.env.AUTH_SECRET!,
      expiresAtSeconds: Math.floor(Date.now() / 1000) + 600,
    });

    expect(await verifySessionToken(token)).toBeNull();
  });

  it("rejects a Gmail state token with an invalid audience", async () => {
    const token = await signToken({
      purpose: GMAIL_STATE_PURPOSE,
      jti: randomUUID(),
      audience: "careeros:some-other-audience",
      secret: process.env.GMAIL_STATE_SECRET!,
      expiresAtSeconds: Math.floor(Date.now() / 1000) + 600,
    });

    expect(await verifyGmailStateToken(token)).toBeNull();
    expect(GMAIL_STATE_AUDIENCE).not.toBe(SESSION_AUDIENCE);
  });
});
