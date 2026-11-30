import type { JobSource } from "@prisma/client";
import { prisma } from "@/lib/prisma";

const TRACKING_PARAMETERS = new Set([
  "fbclid",
  "gclid",
  "gclsrc",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ref",
  "refid",
  "source",
  "trk",
  "trackingid",
]);

/** Normalize a job URL so tracking parameters and formatting do not create duplicates. */
export function normalizeJobUrl(value: string | null | undefined) {
  const raw = value?.trim();
  if (!raw) return null;

  try {
    const url = new URL(raw);
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    url.protocol = url.protocol.toLowerCase();

    for (const key of [...url.searchParams.keys()]) {
      const normalizedKey = key.toLowerCase();
      if (normalizedKey.startsWith("utm_") || TRACKING_PARAMETERS.has(normalizedKey)) {
        url.searchParams.delete(key);
      }
    }
    url.searchParams.sort();

    const path = url.pathname.replace(/\/+$/, "") || "/";
    const query = url.searchParams.toString();
    return `${url.protocol}//${url.host}${path}${query ? `?${query}` : ""}`;
  } catch {
    return raw.replace(/\/+$/, "").toLowerCase() || null;
  }
}

type DedupeIdentity = {
  title: string;
  companyId: string;
  dateApplied?: Date | string | null;
  postingUrl?: string | null;
  portal?: JobSource | null;
  externalJobId?: string | null;
};

function dateKey(value: Date | string | null | undefined) {
  if (!value) return "unscheduled";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "unscheduled" : date.toISOString().slice(0, 10);
}

/**
 * Stable identity for an application. URL and external-ID identities win;
 * manual entries fall back to company + title + application day so records
 * without either identifier are still covered by the partial unique index.
 */
export function applicationDedupeKey({
  title,
  companyId,
  dateApplied,
  postingUrl,
  portal,
  externalJobId,
}: DedupeIdentity) {
  const normalizedUrl = normalizeJobUrl(postingUrl);
  if (normalizedUrl) return `url:${normalizedUrl}`;

  const external = externalJobId?.trim();
  if (external && portal) return `ext:${portal}:${external}`;

  return `manual:${companyId}:${title.trim().toLowerCase()}:${dateKey(dateApplied)}`;
}

type DuplicateLookup = DedupeIdentity & { userId: string; excludeId?: string };

/** Find an existing application using the same identity used by the unique index. */
export function findDuplicateApplication({
  userId,
  excludeId,
  ...identity
}: DuplicateLookup) {
  return prisma.application.findFirst({
    where: {
      userId,
      dedupeKey: applicationDedupeKey(identity),
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, title: true, status: true },
  });
}

export function isPrismaUniqueViolation(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}
