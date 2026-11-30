import { ApplicationDetectionProvider, BackgroundJobType, Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { createCorrelationId, logInternalError } from "@/lib/errors";
import { revokeGoogleTokens } from "@/lib/gmail";
import { prisma } from "@/lib/prisma";
import { enforceRateLimit, getRequestIp, RATE_LIMIT_WINDOW_SHORT, rateLimitKey, tooManyRequests } from "@/lib/rate-limit";
import { getSessionUserId } from "@/lib/session";

export async function POST(request: Request) {
  const ip = await getRequestIp(request.headers);
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("gmail-disconnect-ip", ip),
        limit: 20,
        windowMs: RATE_LIMIT_WINDOW_SHORT,
      },
    ],
    true,
  );
  if (!decision.allowed) return tooManyRequests(decision);

  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const correlationId = createCorrelationId();

  try {
    await revokeGoogleTokens(userId);
    await prisma.$transaction([
      prisma.gmailConnection.deleteMany({ where: { userId } }),
      prisma.gmailMessage.deleteMany({ where: { userId } }),
      prisma.backgroundJob.deleteMany({
        where: {
          userId,
          type: {
            in: [
              BackgroundJobType.GMAIL_WATCH,
              BackgroundJobType.GMAIL_FULL_SYNC,
              BackgroundJobType.GMAIL_HISTORY_SYNC,
            ],
          },
        },
      }),
      // Keep detection records for user-visible history, but remove raw email
      // content retained for review. Application records are never deleted.
      prisma.applicationDetection.updateMany({
        where: { userId, provider: ApplicationDetectionProvider.GMAIL },
        data: { metadata: Prisma.JsonNull, notes: null },
      }),
    ]);

    return NextResponse.json({ ok: true, correlationId });
  } catch (error) {
    logInternalError("Gmail disconnect failed", error, correlationId);
    return NextResponse.json(
      { error: "Could not disconnect Gmail", correlationId },
      { status: 500 },
    );
  }
}
