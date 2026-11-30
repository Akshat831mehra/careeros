import { BackgroundJobType } from "@prisma/client";
import { NextResponse } from "next/server";
import { enqueueBackgroundJob } from "@/lib/background-jobs";
import { gmailConfigFlags } from "@/lib/gmail";
import { prisma } from "@/lib/prisma";
import { enforceRateLimit, getRequestIp, RATE_LIMIT_WINDOW_SHORT, rateLimitKey, tooManyRequests } from "@/lib/rate-limit";
import { getSessionUserId } from "@/lib/session";

export async function POST(request: Request) {
  const ip = await getRequestIp(request.headers);
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("gmail-sync-ip", ip),
        limit: 30,
        windowMs: RATE_LIMIT_WINDOW_SHORT,
      },
    ],
    true,
  );
  if (!decision.allowed) return tooManyRequests(decision);

  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const connection = await prisma.gmailConnection.findUnique({
    where: { userId },
    select: { historyId: true, watchExpiration: true },
  });
  if (!connection) return NextResponse.json({ error: "Connect Gmail first" }, { status: 404 });

  await enqueueBackgroundJob({
    userId,
    type: connection.historyId
      ? BackgroundJobType.GMAIL_HISTORY_SYNC
      : BackgroundJobType.GMAIL_FULL_SYNC,
    ...(connection.historyId ? { payload: { historyId: connection.historyId } } : {}),
  });

  if (
    gmailConfigFlags().pubsub &&
    (!connection.watchExpiration || connection.watchExpiration.getTime() < Date.now())
  ) {
    await enqueueBackgroundJob({ userId, type: BackgroundJobType.GMAIL_WATCH });
  }

  return NextResponse.json({ queued: true });
}
