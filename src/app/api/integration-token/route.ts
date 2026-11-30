import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit, getRequestIp, RATE_LIMIT_WINDOW_SHORT, rateLimitKey, tooManyRequests } from "@/lib/rate-limit";
import { requireApiUser } from "@/lib/session";
import {
  ensureIntegrationToken,
  regenerateIntegrationToken,
} from "@/lib/job-radar";

async function limit(request: NextRequest, action: "read" | "regenerate") {
  const ip = await getRequestIp(request.headers);
  return enforceRateLimit(
    [
      {
        key: rateLimitKey(`integration-token-${action}-ip`, ip),
        limit: action === "regenerate" ? 10 : 120,
        windowMs: RATE_LIMIT_WINDOW_SHORT,
      },
    ],
    true,
  );
}

export async function GET(request: NextRequest) {
  const decision = await limit(request, "read");
  if (!decision.allowed) return tooManyRequests(decision);
  const user = await requireApiUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const token = await ensureIntegrationToken(user.id);
  return NextResponse.json(token);
}

export async function POST(request: NextRequest) {
  const decision = await limit(request, "regenerate");
  if (!decision.allowed) return tooManyRequests(decision);
  const user = await requireApiUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const token = await regenerateIntegrationToken(user.id);
  return NextResponse.json(token);
}
