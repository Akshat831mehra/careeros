/**
 * Browser `keepalive` requests are commonly capped at 64 KiB across all
 * in-flight requests. Stay below that ceiling so a best-effort draft write is
 * not rejected merely because the payload is large.
 */
export const DRAFT_KEEPALIVE_LIMIT_BYTES = 60_000;
export const MAX_DRAFT_BYTES = 60_000;

export function utf8ByteLength(value: string) {
  return new TextEncoder().encode(value).byteLength;
}
