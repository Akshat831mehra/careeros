"use client";

import { postJson } from "@/lib/client-api";

/**
 * Opens the portal posting immediately (while the click gesture is still
 * active) and records the open in CareerOS. Callers handle tracking errors so
 * a failed audit write never blocks the user's portal tab.
 */
export function launchTrackedPortalUrl(url: string, trackEndpoint: string) {
  let target: URL;
  try {
    target = new URL(url, window.location.href);
  } catch {
    return { tab: null, tracked: null };
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return { tab: null, tracked: null };
  }

  const tab = window.open("about:blank", "_blank");
  if (!tab) return { tab: null, tracked: null };

  // Clear the opener while the blank tab is still same-origin, then navigate.
  tab.opener = null;
  tab.location.href = target.href;
  return { tab, tracked: postJson(trackEndpoint, {}) };
}
