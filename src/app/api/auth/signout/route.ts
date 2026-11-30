import { NextResponse } from "next/server";
import { apiRateLimitRule } from "@/lib/api-rate-limit";
import { isSameOriginRequest } from "@/lib/csrf";
import { enforceRateLimit, getRequestIp, tooManyRequests } from "@/lib/rate-limit";
import { destroySession } from "@/lib/session";

export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) {
    return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  }

  const ip = await getRequestIp(request.headers);
  const decision = await enforceRateLimit([apiRateLimitRule("auth-signout-ip", ip)], true);
  if (!decision.allowed) return tooManyRequests(decision);

  await destroySession();
  return NextResponse.json(
    { ok: true },
    { headers: { "Cache-Control": "no-store" } },
  );
}
