import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit, getRequestIp, RATE_LIMIT_WINDOW_SHORT, rateLimitKey, tooManyRequests } from "@/lib/rate-limit";
import {
  buildGmailAuthorizationUrl,
  createGmailState,
  getGoogleOAuthConfig,
  gmailCodeChallenge,
  GMAIL_STATE_COOKIE,
} from "@/lib/gmail";
import { getSessionUserId } from "@/lib/session";
import { isTokenEncryptionConfigured } from "@/lib/token-encryption";

export async function GET(request: NextRequest) {
  const ip = await getRequestIp(request.headers);
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("gmail-connect-ip", ip),
        limit: 20,
        windowMs: RATE_LIMIT_WINDOW_SHORT,
      },
    ],
    true,
  );
  if (!decision.allowed) return tooManyRequests(decision);

  const userId = await getSessionUserId();
  if (!userId) return NextResponse.redirect(new URL("/login", request.url));

  try {
    getGoogleOAuthConfig();
    if (!isTokenEncryptionConfigured()) {
      throw new Error("TOKEN_ENCRYPTION_KEY is not configured");
    }
    const { token, jti, verifier } = await createGmailState(userId);
    const response = NextResponse.redirect(
      buildGmailAuthorizationUrl(token, gmailCodeChallenge(verifier)),
    );
    response.cookies.set(
      GMAIL_STATE_COOKIE,
      JSON.stringify({ state: token, jti, verifier }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 10 * 60,
      },
    );
    return response;
  } catch (error) {
    console.error("Gmail connect failed", error);
    return NextResponse.redirect(new URL("/settings?gmailError=config", request.url));
  }
}
