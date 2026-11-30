import { JobCaptureKind, JobSource } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { calculateFocusProgress } from "@/lib/dashboard";
import { DRAFT_KEEPALIVE_LIMIT_BYTES, MAX_DRAFT_BYTES, utf8ByteLength } from "@/lib/draft-limits";
import { mapWithConcurrency } from "@/lib/job-radar";
import { readBoundedJson } from "@/lib/request-body";
import { safeExternalHttpUrl } from "@/lib/safe-external-url";
import { eventUpdateSchema, eventWindowError, jobIngestSchema } from "@/lib/validations";

function streamRequest(chunks: string[], headers: Record<string, string> = {}) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return { headers: new Headers(headers), body: stream } as unknown as Request;
}

describe("BUG-020/021/061 focus progress", () => {
  it("uses one bounded percentage for pending and completed work", () => {
    expect(
      calculateFocusProgress({
        pendingFollowUps: 1,
        pendingTasks: 2,
        pendingInterviews: 1,
        completedTasks: 2,
        completedEvents: 2,
      }),
    ).toEqual({ completed: 4, total: 8, percentage: 50 });

    const allComplete = calculateFocusProgress({
      pendingFollowUps: 0,
      pendingTasks: 0,
      pendingInterviews: 0,
      completedTasks: 3,
      completedEvents: 1,
    });
    expect(allComplete).toEqual({ completed: 4, total: 4, percentage: 100 });

    expect(
      calculateFocusProgress({
        pendingFollowUps: 0,
        pendingTasks: 0,
        pendingInterviews: 0,
        completedTasks: 0,
        completedEvents: 0,
      }).percentage,
    ).toBe(0);
  });
});

describe("BUG-035 safe render-time links", () => {
  it("allows only absolute http(s) URLs", () => {
    expect(safeExternalHttpUrl("  https://Example.com/jobs/1  ")).toBe("https://example.com/jobs/1");
    expect(safeExternalHttpUrl("http://localhost:3000/path")).toBe("http://localhost:3000/path");
    expect(safeExternalHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalHttpUrl("data:text/html;base64,AA==")).toBeNull();
    expect(safeExternalHttpUrl("ftp://example.com/file")).toBeNull();
    expect(safeExternalHttpUrl("//example.com/jobs/1")).toBeNull();
    expect(safeExternalHttpUrl(null)).toBeNull();
  });
});

describe("BUG-048/049 draft body limits", () => {
  it("keeps the keepalive ceiling below the browser cap", () => {
    expect(DRAFT_KEEPALIVE_LIMIT_BYTES).toBeLessThan(64 * 1024);
    expect(MAX_DRAFT_BYTES).toBe(DRAFT_KEEPALIVE_LIMIT_BYTES);
    expect(utf8ByteLength("é")).toBe(2);
    expect(utf8ByteLength("career")).toBe(6);
  });

  it("rejects oversized JSON before buffering the whole stream", async () => {
    const readerCancel = vi.fn(async () => undefined);
    const encoder = new TextEncoder();
    const request = {
      headers: new Headers({ "content-type": "application/json" }),
      body: {
        getReader() {
          let sent = false;
          return {
            read: async () => {
              if (sent) return { done: true as const, value: undefined };
              sent = true;
              return { done: false, value: encoder.encode("x".repeat(101)) };
            },
            cancel: readerCancel,
          };
        },
      },
    } as unknown as Request;

    const result = await readBoundedJson(request, 100);
    expect(result).toMatchObject({ ok: false, status: 413 });
    expect(readerCancel).toHaveBeenCalledOnce();
  });

  it("uses content-length as an early rejection and parses valid JSON", async () => {
    const declared = new Request("https://careeros.test/api/drafts", {
      method: "POST",
      body: "{}",
      headers: { "content-length": "1000" },
    });
    expect(await readBoundedJson(declared, 100)).toMatchObject({ ok: false, status: 413 });

    const valid = streamRequest([JSON.stringify({ value: "ok" })]);
    expect(await readBoundedJson(valid, 1000)).toEqual({ ok: true, value: { value: "ok" } });

    const invalid = streamRequest(["{not json"]);
    expect(await readBoundedJson(invalid, 1000)).toMatchObject({ ok: false, status: 400 });
  });
});

describe("BUG-016 ingest payload limits", () => {
  const baseJob = {
    url: "https://example.com/jobs/1",
    title: "Engineer",
    company: "Example",
  };

  it("caps free-text fields", () => {
    const parsed = jobIngestSchema.safeParse({
      source: JobSource.LINKEDIN,
      kind: JobCaptureKind.SEARCH_RESULT,
      jobs: [{ ...baseJob, description: "x".repeat(50_001) }],
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts a bounded payload", () => {
    const parsed = jobIngestSchema.safeParse({
      source: JobSource.LINKEDIN,
      kind: JobCaptureKind.SEARCH_RESULT,
      searchQuery: "engineer",
      jobs: [{ ...baseJob, description: "x".repeat(50_000), salaryText: "$100k" }],
    });
    expect(parsed.success).toBe(true);
  });
});

describe("BUG-029 bounded ingest concurrency", () => {
  it("never exceeds the worker limit and preserves input order", async () => {
    let active = 0;
    let maxActive = 0;
    const results = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (item) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, item === 1 ? 10 : 1));
      active -= 1;
      return item * 10;
    });

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(results).toEqual([10, 20, 30, 40, 50, 60]);
  });

  it("stops scheduling after a failure and surfaces it", async () => {
    const started: number[] = [];
    const failure = new Error("ingest failed");
    await expect(
      mapWithConcurrency([0, 1, 2, 3, 4], 3, async (item) => {
        started.push(item);
        if (item === 1) throw failure;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return item;
      }),
    ).rejects.toBe(failure);

    expect(started.sort()).toEqual([0, 1, 2]);
  });

  it("rejects invalid limits", async () => {
    await expect(mapWithConcurrency([1], 0, async (item) => item)).rejects.toThrow("positive");
  });
});

describe("BUG-051 event windows", () => {
  it("validates start and end independently of timezone notation", () => {
    const start = new Date("2026-11-29T10:00:00.000Z");
    expect(eventWindowError(start, new Date("2026-11-29T11:00:00.000Z"))).toBeNull();
    expect(eventWindowError(start, new Date("2026-11-29T09:00:00.000Z"))).toBe(
      "End time must be after the start time",
    );
    expect(eventWindowError(new Date("invalid"), null)).toBe("Choose a valid date and time");
  });

  it("rejects a partial end-only patch that precedes an existing start", () => {
    const parsed = eventUpdateSchema.safeParse({
      startAt: "2026-11-29T10:00:00.000Z",
      endAt: "2026-11-29T09:00:00.000Z",
    });
    expect(parsed.success).toBe(false);
  });

  it("accepts valid datetime strings", () => {
    expect(
      eventUpdateSchema.safeParse({ startAt: "2026-11-29T10:00:00Z" }).success,
    ).toBe(true);
  });
});
