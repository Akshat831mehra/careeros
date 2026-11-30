import "server-only";
import { ActivityType, OutreachStatus, Prisma } from "@prisma/client";
import { personalizeTemplate, sendOutreachEmail } from "@/lib/email";
import { prisma } from "@/lib/prisma";

const DAY_MS = 24 * 60 * 60 * 1000;
const FOLLOW_UP_DAYS = 3;

const outreachInclude = Prisma.validator<Prisma.OutreachDefaultArgs>()({
  include: { contact: true, company: true, application: true },
});

type SerializeableOutreach = Prisma.OutreachGetPayload<typeof outreachInclude>;

export type RecipientValues = {
  fullName?: string | null;
  company?: string | null;
  role?: string | null;
  yourName?: string | null;
};

export type OutreachSendResult = {
  outreach: ReturnType<typeof serializeOutreach>;
  simulated: boolean;
  error: string | null;
};

export class OutreachSendError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "OutreachSendError";
    this.status = status;
  }
}

function toIso(value: Date | null) {
  return value ? value.toISOString() : null;
}

/** Replace recipient/profile tokens in a message or subject. */
export function personalizeForRecipient(text: string, recipient: RecipientValues) {
  return personalizeTemplate(text, {
    firstName: recipient.fullName?.trim().split(/\s+/)[0] ?? "",
    company: recipient.company ?? "",
    role: recipient.role ?? "",
    yourName: recipient.yourName ?? "",
  });
}

/** Convert a Prisma outreach row into the JSON shape the workspace consumes. */
export function serializeOutreach(record: SerializeableOutreach) {
  return {
    id: record.id,
    userId: record.userId,
    contactId: record.contactId,
    companyId: record.companyId,
    applicationId: record.applicationId,
    channel: record.channel,
    subject: record.subject,
    message: record.message,
    sentAt: toIso(record.sentAt),
    status: record.status,
    responseStatus: record.responseStatus,
    nextFollowUp: toIso(record.nextFollowUp),
    scheduledFor: toIso(record.scheduledFor),
    sequenceKey: record.sequenceKey,
    stepIndex: record.stepIndex,
    providerMessageId: record.providerMessageId,
    sendError: record.sendError,
    notes: record.notes,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    contact: {
      id: record.contact.id,
      fullName: record.contact.fullName,
      designation: record.contact.designation,
      email: record.contact.email,
    },
    company: { id: record.company.id, name: record.company.name },
    application: record.application ? { id: record.application.id, title: record.application.title } : null,
  };
}

/**
 * Send one existing outreach record and persist the provider result. Shared by
 * the manual "send now" route and the day-zero step of a follow-up sequence.
 */
export async function sendOutreachNow({
  userId,
  outreachId,
  body,
  subject,
}: {
  userId: string;
  outreachId: string;
  body?: string | null;
  subject?: string | null;
}): Promise<OutreachSendResult> {
  const outreach = await prisma.outreach.findFirst({
    where: { id: outreachId, userId },
    include: {
      contact: true,
      company: true,
      application: true,
      user: {
        select: {
          name: true,
          email: true,
          profile: { select: { preferredRoles: true, currentDesignation: true } },
        },
      },
    },
  });
  if (!outreach) throw new OutreachSendError("Outreach record not found", 404);

  const email = outreach.contact.email?.trim();
  if (!email) throw new OutreachSendError("This contact does not have an email address. Add one before sending.");

  const messageBody = (body ?? outreach.message ?? "").trim();
  if (!messageBody) throw new OutreachSendError("There is no message to send for this outreach record.");

  const firstName = outreach.contact.fullName.trim().split(/\s+/)[0] || "";
  const subjectLine = (subject ?? outreach.subject ?? `Following up, ${firstName}`).trim() || "Following up";
  const recipient = {
    fullName: outreach.contact.fullName,
    company: outreach.company.name,
    role:
      outreach.application?.title ??
      outreach.user.profile?.preferredRoles?.[0] ??
      outreach.user.profile?.currentDesignation ??
      "role",
    yourName: outreach.user.name,
  };

  const result = await sendOutreachEmail({
    to: email,
    subject: personalizeForRecipient(subjectLine, recipient),
    body: personalizeForRecipient(messageBody, recipient),
    replyTo: outreach.user.email,
  });

  const now = new Date();
  const providerMessageId = result.error ? null : result.id;
  const sendError = result.error ?? null;

  const updated = await prisma.$transaction(async (tx) => {
    const record = await tx.outreach.update({
      where: { id: outreach.id },
      data: {
        sentAt: now,
        status: OutreachStatus.AWAITING_RESPONSE,
        providerMessageId,
        sendError,
        nextFollowUp: new Date(now.getTime() + FOLLOW_UP_DAYS * DAY_MS),
      },
      include: { contact: true, company: true, application: true },
    });

    await tx.activityLog.create({
      data: {
        userId,
        type: ActivityType.OUTREACH_SENT,
        title: `Email sent to ${outreach.contact.fullName}`,
        description: personalizeForRecipient(subjectLine, recipient),
        contactId: outreach.contactId,
        companyId: outreach.companyId,
        applicationId: outreach.applicationId,
        outreachId: outreach.id,
        metadata: {
          simulated: Boolean(result.simulated),
          providerMessageId,
          error: sendError,
          sequenceKey: outreach.sequenceKey,
          stepIndex: outreach.stepIndex,
        },
      },
    });

    return record;
  });

  return {
    outreach: serializeOutreach(updated),
    simulated: Boolean(result.simulated),
    error: sendError,
  };
}
