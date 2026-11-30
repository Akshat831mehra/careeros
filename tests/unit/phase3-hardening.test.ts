import { afterEach, describe, expect, it } from "vitest";
import { applicationDedupeKey } from "@/lib/application-dedupe";
import { isSameOriginRequest } from "@/lib/csrf";
import { buildBookmarklet } from "@/lib/job-portals";
import { hashIntegrationToken, portalCorsHeaders } from "@/lib/job-radar";

const originalCors = process.env.PORTAL_CORS_ORIGINS;

afterEach(() => {
  if (originalCors === undefined) delete process.env.PORTAL_CORS_ORIGINS;
  else process.env.PORTAL_CORS_ORIGINS = originalCors;
});

describe("BUG-024 application identity", () => {
  it("prefers normalized URLs, then external IDs, then a manual identity", () => {
    expect(
      applicationDedupeKey({
        title: "Engineer",
        companyId: "c1",
        postingUrl: "https://WWW.Example.com/jobs/1?utm_source=x",
      }),
    ).toBe("url:https://example.com/jobs/1");

    expect(
      applicationDedupeKey({
        title: "Engineer",
        companyId: "c1",
        portal: "LINKEDIN",
        externalJobId: " 123 ",
      }),
    ).toBe("ext:LINKEDIN:123");

    expect(
      applicationDedupeKey({
        title: " Engineer ",
        companyId: "c1",
        dateApplied: "2026-11-29T10:00:00.000Z",
      }),
    ).toBe("manual:c1:engineer:2026-11-29");
  });
});

describe("BUG-011 integration token hashing", () => {
  it("produces a stable digest that is not the raw token", () => {
    const token = "a".repeat(64);
    const digest = hashIntegrationToken(token);
    expect(digest).toHaveLength(64);
    expect(digest).not.toBe(token);
    expect(hashIntegrationToken(token)).toBe(digest);
    expect(hashIntegrationToken("b".repeat(64))).not.toBe(digest);
  });
});

describe("BUG-071 portal CORS", () => {
  function requestWithOrigin(origin: string) {
    return new Request("https://careeros.example/api/jobs/ingest", {
      method: "POST",
      headers: { Origin: origin },
    });
  }

  it("allows only exact configured origins", () => {
    process.env.PORTAL_CORS_ORIGINS = "https://jobs.example.com, https://careers.example.com/";
    const headers = portalCorsHeaders(requestWithOrigin("https://jobs.example.com")) as Record<string, string>;
    expect(headers["Access-Control-Allow-Origin"]).toBe("https://jobs.example.com");
    expect(portalCorsHeaders(requestWithOrigin("https://sub.jobs.example.com"))).toEqual({});
    expect(portalCorsHeaders(requestWithOrigin("https://careers.example.com"))).toHaveProperty(
      "Access-Control-Allow-Origin",
    );
  });

  it("does not trust wildcard subdomains by default", () => {
    delete process.env.PORTAL_CORS_ORIGINS;
    expect(portalCorsHeaders(requestWithOrigin("https://evil.linkedin.com"))).toEqual({});
  });
});

describe("BUG-033 sign-out origin guard", () => {
  it("accepts same-origin and rejects cross-site requests", () => {
    const same = new Request("https://careeros.example/api/auth/signout", {
      method: "POST",
      headers: { Host: "careeros.example", Origin: "https://careeros.example", "Sec-Fetch-Site": "same-origin" },
    });
    const cross = new Request("https://careeros.example/api/auth/signout", {
      method: "POST",
      headers: { Host: "careeros.example", Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
    });

    expect(isSameOriginRequest(same)).toBe(true);
    expect(isSameOriginRequest(cross)).toBe(false);
  });
});

describe("BUG-065 bookmarklet escaping", () => {
  it("encodes placeholders as JavaScript string literals", () => {
    const bookmarklet = buildBookmarklet({
      token: "token-with-'-quote",
      apiBase: 'https://app.example.com/";alert(1);//',
      mode: "results",
    });
    const decoded = decodeURIComponent(bookmarklet.replace(/^javascript:/, ""));

    expect(decoded).toContain("var TOKEN=\"token-with-'-quote\"");
    expect(decoded).toContain("var API=\"https://app.example.com/\\\";alert(1);/\";");
    expect(decoded).not.toContain("var API='");
  });
});
