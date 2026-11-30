import {
  BackgroundJobStatus,
  BackgroundJobType,
  type BackgroundJob,
  type GmailConnection,
} from "@prisma/client";
import { z } from "zod";
import { isPrismaUniqueViolation } from "@/lib/application-dedupe";
import {
  analyzeGmailMessage,
  createGmailDetection,
  isGmailConfirmationCandidate,
} from "@/lib/gmail-detection";
import {
  compareHistoryId,
  extractMessageText,
  getGmailMessageFull,
  getGmailMessageMetadata,
  headerValue,
  listGmailHistory,
  listRecentGmailMessages,
  registerGmailWatch,
} from "@/lib/gmail";
import { prisma } from "@/lib/prisma";

const MAX_GMAIL_PAGES_PER_JOB = 3;
const MAX_GMAIL_MESSAGES_PER_PAGE = 100;

const JobPayload = z
  .object({
    historyId: z.string().optional(),
    pageToken: z.string().optional(),
  })
  .passthrough();

function parsePayload(job: BackgroundJob) {
  const parsed = JobPayload.safeParse(job.payload ?? {});
  return parsed.success ? parsed.data : {};
}

async function getActiveConnection(userId: string) {
  const connection = await prisma.gmailConnection.findUnique({ where: { userId } });
  if (!connection || connection.status === "DISCONNECTED") return null;
  return connection;
}

function messageDate(headers: Array<{ name?: string; value?: string }>, internalDate?: string) {
  const raw = headerValue(headers, "Date") ?? internalDate;
  if (!raw) return new Date();
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

async function processGmailMessage(connection: GmailConnection, providerMessageId: string) {
  const alreadyProcessed = await prisma.gmailMessage.findUnique({
    where: {
      gmail_message_user_provider_id: {
        userId: connection.userId,
        providerMessageId,
      },
    },
    select: { id: true },
  });
  if (alreadyProcessed) return;

  const metadata = await getGmailMessageMetadata(connection.id, providerMessageId);
  const headers = metadata.payload?.headers ?? [];
  const fromAddress = headerValue(headers, "From");
  const subject = headerValue(headers, "Subject");
  const snippet = metadata.snippet ?? null;
  const receivedAt = messageDate(headers, metadata.internalDate);

  // Only mark the message processed after detection has been recorded. A
  // transient failure must leave the message retryable.
  if (isGmailConfirmationCandidate(fromAddress, subject)) {
    const full = await getGmailMessageFull(connection.id, providerMessageId);
    const body = extractMessageText(full.payload).slice(0, 20_000);
    const analysis = await analyzeGmailMessage(connection.userId, {
      providerMessageId,
      fromAddress,
      subject,
      body,
      snippet,
      receivedAt,
    });

    if (analysis.candidate) {
      await createGmailDetection(
        connection.userId,
        {
          providerMessageId,
          fromAddress,
          subject,
          body,
          snippet,
          receivedAt,
        },
        analysis,
      );

      // Sender-controlled email content is never sufficient to mark an
      // application as APPLIED. The detection remains pending for user review.
    }
  }

  try {
    await prisma.gmailMessage.create({
      data: {
        userId: connection.userId,
        providerMessageId,
        threadId: metadata.threadId ?? null,
        historyId: metadata.historyId ?? null,
        fromAddress,
        subject,
        snippet,
        receivedAt,
      },
    });
  } catch (error) {
    if (!isPrismaUniqueViolation(error)) throw error;
  }
}

async function enqueueContinuation(
  userId: string,
  type: BackgroundJobType,
  payload: { historyId?: string; pageToken: string },
) {
  const pending = await prisma.backgroundJob.count({
    where: {
      userId,
      type,
      status: BackgroundJobStatus.PENDING,
      payload: { path: ["pageToken"], equals: payload.pageToken },
    },
  });
  if (pending > 0) return;
  await prisma.backgroundJob.create({
    data: { userId, type, payload, availableAt: new Date(Date.now() + 1000) },
  });
}

async function queueFullSync(userId: string) {
  await prisma.backgroundJob.create({
    data: {
      userId,
      type: BackgroundJobType.GMAIL_FULL_SYNC,
      status: "PENDING",
    },
  });
}

async function fullSync(connection: GmailConnection, payload: ReturnType<typeof parsePayload>) {
  let pageToken = payload.pageToken;
  let pagesProcessed = 0;
  let latestHistoryId = connection.historyId;

  do {
    const data = await listRecentGmailMessages(connection.id, pageToken);
    for (const message of (data?.messages ?? []).slice(0, MAX_GMAIL_MESSAGES_PER_PAGE)) {
      if (message.id) await processGmailMessage(connection, message.id);
    }
    if (data?.historyId && compareHistoryId(data.historyId, latestHistoryId) > 0) {
      latestHistoryId = data.historyId;
    }
    pageToken = data?.nextPageToken ?? undefined;
    pagesProcessed += 1;
  } while (pageToken && pagesProcessed < MAX_GMAIL_PAGES_PER_JOB);

  if (pageToken) {
    await enqueueContinuation(connection.userId, BackgroundJobType.GMAIL_FULL_SYNC, { pageToken });
  }

  await prisma.gmailConnection.update({
    where: { id: connection.id },
    data: {
      historyId: latestHistoryId,
      lastFullSyncAt: new Date(),
      lastSyncAt: new Date(),
      status: "ACTIVE",
      lastError: null,
    },
  });
}

async function historySync(connection: GmailConnection, payload: ReturnType<typeof parsePayload>) {
  const storedHistoryId = connection.historyId;
  const incomingHistoryId = payload.historyId;

  if (
    incomingHistoryId &&
    storedHistoryId &&
    compareHistoryId(incomingHistoryId, storedHistoryId) <= 0
  ) {
    // Out-of-order Pub/Sub delivery: process the newer state that is already stored.
    await prisma.gmailConnection.update({
      where: { id: connection.id },
      data: { lastSyncAt: new Date() },
    });
    return;
  }

  const startHistoryId = incomingHistoryId ?? storedHistoryId;
  if (!startHistoryId) {
    await queueFullSync(connection.userId);
    return;
  }

  let pageToken = payload.pageToken;
  let pagesProcessed = 0;
  let latestHistoryId = storedHistoryId ?? startHistoryId;

  do {
    const { response, data, error } = await listGmailHistory(
      connection.id,
      startHistoryId,
      pageToken,
    );
    if (response.status === 404) {
      await prisma.gmailConnection.update({
        where: { id: connection.id },
        data: { historyId: null, lastError: "Gmail history expired; full sync queued" },
      });
      await queueFullSync(connection.userId);
      return;
    }
    if (error || !data) throw error ?? new Error("Gmail history response was empty");

    for (const record of data.history ?? []) {
      const ids = [
        ...(record.messagesAdded?.map((item) => item.message?.id).filter(Boolean) ?? []),
        ...(record.messages?.map((item) => item.id).filter(Boolean) ?? []),
      ];
      for (const id of ids.slice(0, MAX_GMAIL_MESSAGES_PER_PAGE)) {
        if (id) await processGmailMessage(connection, id);
      }
      if (record.id && compareHistoryId(record.id, latestHistoryId) > 0) {
        latestHistoryId = record.id;
      }
    }
    if (data.historyId && compareHistoryId(data.historyId, latestHistoryId) > 0) {
      latestHistoryId = data.historyId;
    }
    pageToken = data.nextPageToken ?? undefined;
    pagesProcessed += 1;
  } while (pageToken && pagesProcessed < MAX_GMAIL_PAGES_PER_JOB);

  if (pageToken) {
    await enqueueContinuation(connection.userId, BackgroundJobType.GMAIL_HISTORY_SYNC, {
      historyId: startHistoryId,
      pageToken,
    });
  }

  await prisma.gmailConnection.update({
    where: { id: connection.id },
    data: {
      historyId: latestHistoryId,
      lastSyncAt: new Date(),
      status: "ACTIVE",
      lastError: null,
    },
  });
}

async function scheduleWatchRenewal(userId: string) {
  const pending = await prisma.backgroundJob.count({
    where: { userId, type: BackgroundJobType.GMAIL_WATCH, status: BackgroundJobStatus.PENDING },
  });
  if (pending > 0) return;
  await prisma.backgroundJob.create({
    data: {
      userId,
      type: BackgroundJobType.GMAIL_WATCH,
      availableAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    },
  });
}

async function watch(connection: GmailConnection) {
  await registerGmailWatch(connection.id);
}

// Pub/Sub can be delayed or dropped, so the worker also performs a periodic
// history sync when a connection has gone stale.
export async function enqueueStaleGmailSyncs() {
  const staleBefore = new Date(Date.now() - 12 * 60 * 60 * 1000);
  const connections = await prisma.gmailConnection.findMany({
    where: {
      status: "ACTIVE",
      OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: staleBefore } }],
    },
    select: { userId: true },
  });

  for (const { userId } of connections) {
    const pending = await prisma.backgroundJob.count({
      where: {
        userId,
        type: BackgroundJobType.GMAIL_HISTORY_SYNC,
        status: BackgroundJobStatus.PENDING,
      },
    });
    if (pending > 0) continue;
    await prisma.backgroundJob.create({
      data: { userId, type: BackgroundJobType.GMAIL_HISTORY_SYNC },
    });
  }
}

export async function processGmailJob(job: BackgroundJob): Promise<"processed" | "skip"> {
  const connection = await getActiveConnection(job.userId);
  if (!connection) return "skip";

  const payload = parsePayload(job);
  switch (job.type) {
    case BackgroundJobType.GMAIL_FULL_SYNC:
      await fullSync(connection, payload);
      return "processed";
    case BackgroundJobType.GMAIL_HISTORY_SYNC:
      await historySync(connection, payload);
      return "processed";
    case BackgroundJobType.GMAIL_WATCH:
      // Schedule the next renewal before calling Gmail so a failed or
      // dead-lettered attempt cannot silently stop future push delivery.
      if (job.attempts <= 1) await scheduleWatchRenewal(connection.userId);
      await watch(connection);
      return "processed";
    default:
      return "skip";
  }
}
