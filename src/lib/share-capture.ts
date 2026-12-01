import type { JobSource } from "@prisma/client";

const URL_PATTERN = /https?:\/\/[^\s<>"')\]]+/i;

function cleanUrl(value: string) {
  const trimmed = value.replace(/[),.;!?]+$/, "").trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Picks the first usable HTTP(S) URL from Android share-sheet fields. */
export function findSharedUrl(...values: (string | null | undefined)[]) {
  for (const value of values) {
    if (!value) continue;
    const direct = cleanUrl(value);
    if (direct) return direct;
    const match = value.match(URL_PATTERN);
    if (match) {
      const found = cleanUrl(match[0]);
      if (found) return found;
    }
  }
  return null;
}

export function detectJobSource(url: string | null): JobSource {
  if (!url) return "OTHER";
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return "OTHER";
  }

  if (hostname.includes("linkedin.com") || hostname.includes("lnkd.in")) return "LINKEDIN";
  if (hostname.includes("naukri.com")) return "NAUKRI";
  if (hostname.includes("indeed.com")) return "INDEED";
  if (hostname.includes("instahyre.com")) return "INSTAHYRE";
  if (hostname.includes("cutshort.io") || hostname.includes("cutshort.com")) return "CUTSHORT";
  if (hostname.includes("hirist.com")) return "HIRIST";
  if (hostname.includes("wellfound.com") || hostname.includes("angellist.com")) return "WELLFOUND";
  return "OTHER";
}

function cleanup(value: string | undefined) {
  if (!value) return "";
  return value
    .replace(/^[\s\-–—:|,]+|[\s\-–—:|,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

/** Best-effort metadata from share text; the user can edit every field. */
export function guessSharedJobDetails(url: string | null, text: string | null, sharedTitle: string | null) {
  const haystack = [sharedTitle, text, url].filter(Boolean).join("\n").slice(0, 5000);

  const labeledTitle = haystack.match(/(?:job title|role|position)\s*:\s*([^\n,;]{2,120})/i);
  const labeledCompany = haystack.match(/company\s*:\s*([^\n,;]{2,100})/i);
  const atMatch = haystack.match(/(?:^|[\n.!?])\s*([^\n]{2,120}?)\s+(?:at|@)\s+([^\n,;.!?]{2,80})/i);
  const hiringMatch = haystack.match(/([^\n,;.!?]{2,80})\s+is hiring\s+([^\n,;.!?]{2,120})/i);
  const hiringReversed = haystack.match(/hiring\s+([^\n,;.!?]{2,120}?)\s+(?:at|@)\s+([^\n,;.!?]{2,80})/i);
  const joined = haystack.match(/([^\n]{2,120})\s*[|–—-]\s*([^\n]{2,80})/);

  let title = cleanup(labeledTitle?.[1] ?? hiringMatch?.[2] ?? hiringReversed?.[1] ?? atMatch?.[1] ?? joined?.[1]);
  let company = cleanup(labeledCompany?.[1] ?? hiringMatch?.[1] ?? hiringReversed?.[2] ?? atMatch?.[2] ?? joined?.[2]);

  if (!title && !company && url) {
    try {
      const path = new URL(url).pathname.split("/").filter(Boolean).at(-1) ?? "";
      const slug = path.replace(/\.(html?|php|aspx?)$/i, "").replace(/[-_]+/g, " ").trim();
      if (slug.length >= 4 && slug.length <= 120) title = cleanup(slug);
    } catch {
      // Ignore malformed URLs; validation happens on submit.
    }
  }

  // Avoid duplicate values when the share text only contains one label.
  if (title && company && title.toLowerCase() === company.toLowerCase()) company = "";

  return { title, company };
}
