import { headers } from "next/headers";

function normalizeOrigin(value: string) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Canonical origin for generated bookmarklets and absolute links.
 * Production requires APP_ORIGIN (or NEXT_PUBLIC_APP_URL) so forwarding
 * headers cannot influence executable JavaScript. Development may fall back
 * to a strictly validated Host header.
 */
export async function getAppOrigin() {
  const configured = process.env.APP_ORIGIN ?? process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    const origin = normalizeOrigin(configured);
    if (!origin) throw new Error("APP_ORIGIN must be an http(s) origin without credentials");
    return origin;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("APP_ORIGIN must be configured in production");
  }

  const headerStore = await headers();
  const host = headerStore.get("host") ?? "localhost:3000";
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(host)) {
    throw new Error("Invalid Host header; set APP_ORIGIN instead");
  }
  return `http://${host}`;
}
