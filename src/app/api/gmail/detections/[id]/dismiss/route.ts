import { ApplicationDetectionStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { enforceRateLimit, getRequestIp, RATE_LIMIT_WINDOW_SHORT, rateLimitKey, tooManyRequests } from "@/lib/rate-limit";
import { getSessionUserId } from "@/lib/session";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  const ip = await getRequestIp(request.headers);
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("gmail-detection-dismiss-ip", ip),
        limit: 60,
        windowMs: RATE_LIMIT_WINDOW_SHORT,
      },
    ],
    true,
  );
  if (!decision.allowed) return tooManyRequests(decision);

  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const result = await prisma.applicationDetection.updateMany({
    where: {
      id,
      userId,
      status: { not: ApplicationDetectionStatus.CONFIRMED },
    },
    data: { status: ApplicationDetectionStatus.DISMISSED },
  });
  if (result.count === 0) {
    return NextResponse.json({ error: "Detection not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
