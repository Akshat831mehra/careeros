import { NextResponse } from "next/server";
import { applyGmailDetection } from "@/lib/gmail-detection";
import { createCorrelationId, logInternalError, safeErrorResponse } from "@/lib/errors";
import { enforceRateLimit, getRequestIp, RATE_LIMIT_WINDOW_SHORT, rateLimitKey, tooManyRequests } from "@/lib/rate-limit";
import { getSessionUserId } from "@/lib/session";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: RouteContext) {
  const ip = await getRequestIp(request.headers);
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("gmail-detection-confirm-ip", ip),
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
  const correlationId = createCorrelationId();
  try {
    const detection = await applyGmailDetection({ userId, detectionId: id, mode: "manual" });
    if (!detection) return NextResponse.json({ error: "Detection not found" }, { status: 404 });
    return NextResponse.json({ detection, correlationId });
  } catch (error) {
    logInternalError("Confirm Gmail detection failed", error, correlationId);
    return safeErrorResponse("Could not confirm detection", 400, correlationId);
  }
}
