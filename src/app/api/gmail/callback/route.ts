import { BackgroundJobType } from "@prisma/client";
import { NextResponse, type NextRequest } from "next/server";
import { enqueueBackgroundJob } from "@/lib/background-jobs";
import {
  exchangeGmailCode,
  getGoogleAccountEmail,
  gmailTokenContext,
  GMAIL_SCOPES,
  GMAIL_STATE_COOKIE,
  verifyGmailState,
} from "@/lib/gmail";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { encryptSecret } from "@/lib/token-encryption";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const failure = (code: string) => {
    const response = NextResponse.redirect(new URL(`/settings?gmailError=${code}`, request.url));
    response.cookies.delete(GMAIL_STATE_COOKIE);
    return response;
  };

  const googleError = params.get("error");
  if (googleError) return failure("authorization_denied");

  const stateRecord = await verifyGmailState(
    params.get("state"),
    request.cookies.get(GMAIL_STATE_COOKIE)?.value ?? null,
  );
  if (!stateRecord) return failure("invalid_state");
  const userId = stateRecord.userId;

  const activeUserId = await getSessionUserId();
  if (!activeUserId || activeUserId !== userId) return failure("session_mismatch");

  const code = params.get("code");
  if (!code) return failure("missing_code");

  try {
    const tokens = await exchangeGmailCode(code, stateRecord.codeVerifier);
    const email = await getGoogleAccountEmail(tokens.access_token);
    const existing = await prisma.gmailConnection.findUnique({
      where: { userId },
      select: { encryptedRefreshToken: true },
    });
    const encryptedRefreshToken = tokens.refresh_token
      ? encryptSecret(tokens.refresh_token, gmailTokenContext(userId))
      : existing?.encryptedRefreshToken ?? null;
    if (!encryptedRefreshToken) {
      throw new Error("Google did not return a refresh token");
    }

    const scopes = tokens.scope?.split(" ").filter(Boolean) ?? [...GMAIL_SCOPES];
    await prisma.gmailConnection.upsert({
      where: { userId },
      create: {
        userId,
        email,
        scopes,
        encryptedRefreshToken,
        encryptedAccessToken: encryptSecret(tokens.access_token, gmailTokenContext(userId)),
        tokenExpiresAt: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000),
        status: "ACTIVE",
      },
      update: {
        email,
        scopes,
        encryptedRefreshToken,
        encryptedAccessToken: encryptSecret(tokens.access_token, gmailTokenContext(userId)),
        tokenExpiresAt: new Date(Date.now() + (tokens.expires_in ?? 3600) * 1000),
        status: "ACTIVE",
        lastError: null,
      },
    });

    await enqueueBackgroundJob({ userId, type: BackgroundJobType.GMAIL_WATCH });
    await enqueueBackgroundJob({ userId, type: BackgroundJobType.GMAIL_FULL_SYNC });

    const response = NextResponse.redirect(new URL("/settings?gmail=connected", request.url));
    response.cookies.delete(GMAIL_STATE_COOKIE);
    return response;
  } catch (error) {
    console.error("Gmail callback failed", error);
    const response = failure("connection_failed");
    response.cookies.delete(GMAIL_STATE_COOKIE);
    return response;
  }
}
