import { BackgroundJobType } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isPrismaUniqueViolation } from "@/lib/application-dedupe";
import { enqueueBackgroundJob } from "@/lib/background-jobs";
import { createCorrelationId, logInternalError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { verifyPubSubRequest } from "@/lib/pubsub";

const PushBody = z.object({
  message: z.object({
    data: z.string(),
    messageId: z.string().optional(),
  }),
});

const Notification = z.object({
  emailAddress: z.string().email(),
  historyId: z.string().min(1),
});

const DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;
const SYNC_COOLDOWN_MS = 60 * 1000;

export async function POST(request: Request) {
  let claims;
  try {
    claims = await verifyPubSubRequest(request);
  } catch (error) {
    console.error("Unauthorized Gmail webhook", error);
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const json = await request.json().catch(() => null);
  const body = PushBody.safeParse(json);
  if (!body.success) return NextResponse.json({ error: "Invalid Pub/Sub body" }, { status: 400 });

  let notification: z.infer<typeof Notification>;
  try {
    notification = Notification.parse(
      JSON.parse(Buffer.from(body.data.message.data, "base64").toString("utf8")),
    );
  } catch {
    return NextResponse.json({ error: "Invalid Gmail notification" }, { status: 400 });
  }

  const messageId = body.data.message.messageId ||
    (typeof claims.jti === "string" ? claims.jti : null);
  if (!messageId) return NextResponse.json({ error: "Missing Pub/Sub message id" }, { status: 400 });

  const correlationId = createCorrelationId();
  try {
    if (Math.random() < 0.01) {
      await prisma.webhookEvent.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    }

    let event = await prisma.webhookEvent.findUnique({ where: { messageId } });
    if (event?.processedAt) {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    if (!event) {
      try {
        event = await prisma.webhookEvent.create({
          data: { messageId, expiresAt: new Date(Date.now() + DEDUPE_TTL_MS) },
        });
      } catch (error) {
        if (!isPrismaUniqueViolation(error)) throw error;
        event = await prisma.webhookEvent.findUnique({ where: { messageId } });
        if (event?.processedAt) return NextResponse.json({ ok: true, duplicate: true });
      }
    }

    const connections = await prisma.gmailConnection.findMany({
      where: { email: { equals: notification.emailAddress, mode: "insensitive" } },
      select: { userId: true },
    });
    const cooldownStart = new Date(Date.now() - SYNC_COOLDOWN_MS);

    for (const connection of connections) {
      const recent = await prisma.backgroundJob.count({
        where: {
          userId: connection.userId,
          type: BackgroundJobType.GMAIL_HISTORY_SYNC,
          createdAt: { gte: cooldownStart },
        },
      });
      if (recent > 0) continue;
      await enqueueBackgroundJob({
        userId: connection.userId,
        type: BackgroundJobType.GMAIL_HISTORY_SYNC,
        payload: { historyId: notification.historyId },
      });
    }

    await prisma.webhookEvent.update({
      where: { messageId },
      data: {
        processedAt: new Date(),
        userId: connections[0]?.userId ?? null,
      },
    });
    return NextResponse.json({ ok: true, correlationId });
  } catch (error) {
    logInternalError("Gmail webhook processing failed", error, correlationId);
    return NextResponse.json(
      { error: "Could not process webhook", correlationId },
      { status: 500 },
    );
  }
}
