import { randomUUID } from "node:crypto";
import {
  BackgroundJobStatus,
  BackgroundJobType,
  Prisma,
  type BackgroundJob,
} from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { processGmailJob } from "@/lib/gmail-sync";

export function enqueueBackgroundJob({
  userId,
  type,
  payload,
  availableAt = new Date(),
  maxAttempts = 5,
}: {
  userId: string;
  type: BackgroundJobType;
  payload?: Prisma.InputJsonValue;
  availableAt?: Date;
  maxAttempts?: number;
}) {
  return prisma.backgroundJob.create({
    data: { userId, type, payload, availableAt, maxAttempts },
    select: { id: true },
  });
}

function backoffMs(attempts: number) {
  return Math.min(5 * 60 * 1000 * 2 ** Math.max(attempts - 1, 0), 60 * 60 * 1000);
}

async function claimNextJob(workerId: string): Promise<BackgroundJob | null> {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - 10 * 60 * 1000);
  const job = await prisma.backgroundJob.findFirst({
    where: {
      OR: [
        { status: BackgroundJobStatus.PENDING, availableAt: { lte: now } },
        { status: BackgroundJobStatus.PROCESSING, lockedAt: { lt: staleBefore } },
      ],
    },
    orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }],
  });
  if (!job) return null;

  const claimed = await prisma.backgroundJob.updateMany({
    where: {
      id: job.id,
      OR: [
        { status: BackgroundJobStatus.PENDING, availableAt: { lte: now } },
        { status: BackgroundJobStatus.PROCESSING, lockedAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: BackgroundJobStatus.PROCESSING,
      lockedAt: now,
      lockedBy: workerId,
      attempts: { increment: 1 },
    },
  });

  return claimed.count === 1 ? { ...job, attempts: job.attempts + 1 } : null;
}

async function completeJob(jobId: string) {
  await prisma.backgroundJob.update({
    where: { id: jobId },
    data: {
      status: BackgroundJobStatus.COMPLETED,
      completedAt: new Date(),
      lockedAt: null,
      lockedBy: null,
      lastError: null,
    },
  });
}

async function failJob(job: BackgroundJob, error: unknown) {
  const message = error instanceof Error ? error.message : "Unknown worker error";
  const terminal = job.attempts >= job.maxAttempts;
  await prisma.backgroundJob.update({
    where: { id: job.id },
    data: {
      status: terminal ? BackgroundJobStatus.DEAD_LETTER : BackgroundJobStatus.PENDING,
      availableAt: terminal ? job.availableAt : new Date(Date.now() + backoffMs(job.attempts)),
      lockedAt: null,
      lockedBy: null,
      lastError: message.slice(0, 1000),
    },
  });
}

export async function runDueJobs(limit = 10) {
  const workerId = randomUUID();
  const result = { claimed: 0, completed: 0, failed: 0, skipped: 0 };

  for (let index = 0; index < limit; index += 1) {
    const job = await claimNextJob(workerId);
    if (!job) break;
    result.claimed += 1;

    try {
      const outcome = await processGmailJob(job);
      if (outcome === "skip") result.skipped += 1;
      await completeJob(job.id);
      result.completed += 1;
    } catch (error) {
      await failJob(job, error);
      result.failed += 1;
    }
  }

  return result;
}
