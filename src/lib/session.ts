import { createHash } from "node:crypto";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { jwtVerify } from "jose";
import { prisma } from "@/lib/prisma";
import {
  createSessionToken,
  SESSION_AGE_SECONDS,
  sessionSecret,
  verifySessionToken,
} from "@/lib/tokens";

export const SESSION_COOKIE = "careeros_session";

function legacyMigrationEnabled() {
  return process.env.ALLOW_LEGACY_SESSION_MIGRATION === "true";
}

/**
 * One-time transition for JWTs issued before DB-backed sessions existed.
 * Only tokens with the legacy claim shape (sub/iat/exp and no purpose, issuer
 * or audience) are eligible, so a legacy Gmail OAuth state token is rejected.
 * Set ALLOW_LEGACY_SESSION_MIGRATION=true for one deployment, then remove it.
 */
async function migrateLegacySession(token: string): Promise<string | null> {
  if (!legacyMigrationEnabled()) return null;

  try {
    const { payload } = await jwtVerify(token, sessionSecret(), {
      algorithms: ["HS256"],
      clockTolerance: 0,
    });

    if (
      payload.aud !== undefined ||
      payload.iss !== undefined ||
      payload.purpose !== undefined ||
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.exp !== "number"
    ) {
      return null;
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true },
    });
    if (!user) return null;

    const jti = `legacy_${createHash("sha256").update(token).digest("hex")}`;
    await prisma.userSession.upsert({
      where: { jti },
      create: {
        jti,
        userId: user.id,
        expiresAt: new Date(payload.exp * 1000),
      },
      update: {},
    });

    return user.id;
  } catch {
    return null;
  }
}

async function isActiveSession(jti: string, userId: string) {
  const session = await prisma.userSession.findFirst({
    where: {
      jti,
      userId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    select: { id: true },
  });
  if (!session) return false;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true },
  });
  return Boolean(user);
}

export async function createSession(userId: string) {
  const { token, jti } = await createSessionToken(userId);
  await prisma.userSession.create({
    data: {
      jti,
      userId,
      expiresAt: new Date(Date.now() + SESSION_AGE_SECONDS * 1000),
    },
  });

  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_AGE_SECONDS,
  });
}

export async function destroySession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const claims = token ? await verifySessionToken(token) : null;

  if (claims) {
    try {
      await prisma.userSession.updateMany({
        where: { jti: claims.jti, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    } catch {
      // The local cookie is still removed even if the revocation write fails.
    }
  }

  store.delete(SESSION_COOKIE);
}

export async function revokeUserSessions(userId: string, exceptJti?: string) {
  await prisma.userSession.updateMany({
    where: {
      userId,
      ...(exceptJti ? { jti: { not: exceptJti } } : {}),
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
}

export async function getSessionUserId() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  const claims = await verifySessionToken(token);
  if (claims) {
    return (await isActiveSession(claims.jti, claims.userId)) ? claims.userId : null;
  }

  return migrateLegacySession(token);
}

export const getCurrentUser = cache(async () => {
  const userId = await getSessionUserId();
  if (!userId) return null;

  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      createdAt: true,
      profile: true,
    },
  });
});

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Route-handler guard: callers return a JSON 401 instead of a login redirect. */
export async function requireApiUser() {
  return getCurrentUser();
}
