import { NextResponse } from "next/server";
import { apiRateLimitRule } from "@/lib/api-rate-limit";
import { runDueJobs } from "@/lib/background-jobs";
import { isCronAuthorized } from "@/lib/cron-auth";
import { enqueueStaleGmailSyncs } from "@/lib/gmail-sync";
import { enforceRateLimit, getRequestIp, tooManyRequests } from "@/lib/rate-limit";

async function processJobs(request: Request) {
  if (!isCronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const ip = await getRequestIp(request.headers);
  const decision = await enforceRateLimit(
    [apiRateLimitRule("cron-ip", ip), apiRateLimitRule("cron-global", "process-jobs")],
    true,
  );
  if (!decision.allowed) return tooManyRequests(decision);

  try {
    await enqueueStaleGmailSyncs();
    const result = await runDueJobs(10);
    return NextResponse.json(result);
  } catch (error) {
    console.error("Background job run failed", error);
    return NextResponse.json({ error: "Could not process jobs" }, { status: 500 });
  }
}

// POST for external schedulers; GET for providers such as Vercel Cron that
// send a bearer-authenticated GET request.
export async function POST(request: Request) {
  return processJobs(request);
}

export async function GET(request: Request) {
  return processJobs(request);
}
