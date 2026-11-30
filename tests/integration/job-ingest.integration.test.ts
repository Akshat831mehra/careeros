import { JobCaptureKind, JobCaptureStatus, JobSource } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ingestCapturedJobs } from "@/lib/job-radar";
import { prisma } from "@/lib/prisma";
import { jobIngestSchema } from "@/lib/validations";
import { createTestUser, deleteTestUser } from "./factories";

let userId: string;

const payload = jobIngestSchema.parse({
  source: JobSource.LINKEDIN,
  kind: JobCaptureKind.SEARCH_RESULT,
  searchQuery: "engineer",
  jobs: Array.from({ length: 10 }, (_, index) => ({
    externalId: `job-${index}`,
    url: `https://jobs.example.test/role/${index}`,
    title: `Engineer ${index}`,
    company: "Ingest Test Company",
    location: "Remote",
    description: `Description ${index}`,
  })),
}) as ReturnType<typeof jobIngestSchema.parse>;

beforeAll(async () => {
  const user = await createTestUser(prisma);
  userId = user.id;
});

afterAll(async () => {
  if (userId) await deleteTestUser(prisma, userId);
});

describe("BUG-029/030 ingest concurrency and capture status", () => {
  it("tracks all jobs with bounded workers", async () => {
    const result = await ingestCapturedJobs(userId, payload);

    expect(result.created).toBe(10);
    expect(result.applicationsCreated).toBe(10);
    expect(result.updated).toBe(0);

    const [applications, captures] = await Promise.all([
      prisma.application.count({ where: { userId } }),
      prisma.jobCapture.count({ where: { userId } }),
    ]);
    expect(applications).toBe(10);
    expect(captures).toBe(10);
  });

  it("preserves a user-set capture status on re-ingest", async () => {
    const capture = await prisma.jobCapture.findFirstOrThrow({
      where: { userId, url: payload.jobs[0].url },
      select: { id: true },
    });
    await prisma.jobCapture.update({
      where: { id: capture.id },
      data: { status: JobCaptureStatus.IGNORED },
    });

    const result = await ingestCapturedJobs(userId, {
      ...payload,
      jobs: [payload.jobs[0]],
    });

    expect(result.updated).toBe(1);
    expect(result.created).toBe(0);
    const after = await prisma.jobCapture.findUniqueOrThrow({
      where: { id: capture.id },
      select: { status: true },
    });
    expect(after.status).toBe(JobCaptureStatus.IGNORED);
  });
});
