import { NextResponse } from "next/server";
import { createCorrelationId, logInternalError } from "@/lib/errors";
import { ingestCapturedJobs, portalCorsHeaders, resolveApiUser } from "@/lib/job-radar";
import { enforceRateLimit, getRequestIp, RATE_LIMIT_WINDOW_SHORT, rateLimitKey, tooManyRequests } from "@/lib/rate-limit";
import { readBoundedJson } from "@/lib/request-body";
import { firstZodMessage, isZodError, jobIngestSchema } from "@/lib/validations";

const MAX_JOB_INGEST_BODY_BYTES = 6 * 1024 * 1024;

function corsJson(request: Request, body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: portalCorsHeaders(request) });
}

export async function OPTIONS(request: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...portalCorsHeaders(request),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    },
  });
}

export async function POST(request: Request) {
  const headers = portalCorsHeaders(request);
  const ip = await getRequestIp(request.headers);
  const decision = await enforceRateLimit(
    [
      {
        key: rateLimitKey("jobs-ingest-ip", ip),
        limit: 120,
        windowMs: RATE_LIMIT_WINDOW_SHORT,
      },
    ],
    true,
  );
  if (!decision.allowed) return tooManyRequests(decision, headers);

  const userId = await resolveApiUser(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const body = await readBoundedJson(request, MAX_JOB_INGEST_BODY_BYTES);
  if (!body.ok) return corsJson(request, { error: body.error }, body.status);

  try {
    const input = jobIngestSchema.parse(body.value);
    const result = await ingestCapturedJobs(userId, input);
    return corsJson(request, result);
  } catch (error) {
    if (isZodError(error)) {
      return corsJson(request, { error: firstZodMessage(error, "Invalid job payload.") }, 400);
    }
    const correlationId = createCorrelationId();
    logInternalError("Job ingest failed", error, correlationId);
    return corsJson(request, { error: "Could not save captured jobs.", correlationId }, 500);
  }
}
