import { timingSafeEqual } from "node:crypto";

export function isCronAuthorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const authorization = request.headers.get("authorization");
  const candidate =
    authorization?.match(/^Bearer\s+(.+)$/i)?.[1] ?? request.headers.get("x-cron-secret");
  if (!candidate) return false;

  const expected = Buffer.from(secret);
  const provided = Buffer.from(candidate);
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}
