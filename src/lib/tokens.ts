import { randomUUID } from "node:crypto";
import { jwtVerify, SignJWT, type JWTPayload } from "jose";

export const TOKEN_ISSUER = "careeros";
export const SESSION_AUDIENCE = "careeros:session";
export const GMAIL_STATE_AUDIENCE = "careeros:gmail-oauth-state";
export const SESSION_PURPOSE = "session";
export const GMAIL_STATE_PURPOSE = "gmail-oauth-state";
export const SESSION_AGE_SECONDS = 60 * 60 * 24 * 7;
export const GMAIL_STATE_AGE_SECONDS = 10 * 60;

export type SessionClaims = {
  userId: string;
  jti: string;
  expiresAt: Date | null;
};

export type GmailStateClaims = {
  userId: string;
  jti: string;
};

function requireSecret(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not configured`);
  return new TextEncoder().encode(value);
}

export function sessionSecret() {
  return requireSecret("AUTH_SECRET");
}

export function gmailStateSecret() {
  return requireSecret("GMAIL_STATE_SECRET");
}

function expToDate(payload: JWTPayload) {
  return typeof payload.exp === "number" ? new Date(payload.exp * 1000) : null;
}

export async function createSessionToken(userId: string, expiresIn = `${SESSION_AGE_SECONDS}s`) {
  const jti = randomUUID();
  const token = await new SignJWT({ purpose: SESSION_PURPOSE, jti })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(sessionSecret());

  return { token, jti };
}

export async function verifySessionToken(token: string | null | undefined): Promise<SessionClaims | null> {
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, sessionSecret(), {
      algorithms: ["HS256"],
      issuer: TOKEN_ISSUER,
      audience: SESSION_AUDIENCE,
      clockTolerance: 0,
    });

    if (
      payload.purpose !== SESSION_PURPOSE ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.jti !== "string" ||
      !payload.jti
    ) {
      return null;
    }

    return { userId: payload.sub, jti: payload.jti, expiresAt: expToDate(payload) };
  } catch {
    return null;
  }
}

export async function createGmailStateToken(
  userId: string,
  expiresIn = `${GMAIL_STATE_AGE_SECONDS}s`,
) {
  const jti = randomUUID();
  const token = await new SignJWT({ purpose: GMAIL_STATE_PURPOSE, jti })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(TOKEN_ISSUER)
    .setAudience(GMAIL_STATE_AUDIENCE)
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(gmailStateSecret());

  return { token, jti };
}

export async function verifyGmailStateToken(
  token: string | null | undefined,
): Promise<GmailStateClaims | null> {
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, gmailStateSecret(), {
      algorithms: ["HS256"],
      issuer: TOKEN_ISSUER,
      audience: GMAIL_STATE_AUDIENCE,
      clockTolerance: 0,
    });

    if (
      payload.purpose !== GMAIL_STATE_PURPOSE ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.jti !== "string" ||
      !payload.jti
    ) {
      return null;
    }

    return { userId: payload.sub, jti: payload.jti };
  } catch {
    return null;
  }
}
