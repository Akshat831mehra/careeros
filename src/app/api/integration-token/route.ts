import { NextResponse, type NextRequest } from "next/server";
import { apiRateLimitRule, type ApiRateLimitScope } from "@/lib/api-rate-limit";
import { enforceRateLimit, getRequestIp, tooManyRequests } from "@/lib/rate-limit";
import { requireApiUser } from "@/lib/session";
import {
  ensureIntegrationToken,
  regenerateIntegrationToken,
} from "@/lib/job-radar";

async function limit(request: NextRequest, action: "read" | "regenerate") {
  const ip = await getRequestIp(request.headers);
  const scope: ApiRateLimitScope =
    action === "regenerate" ? "integration-token-regenerate-ip" : "integration-token-read-ip";
  return enforceRateLimit([apiRateLimitRule(scope, ip)], true);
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
