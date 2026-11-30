import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { OutreachChannel, OutreachStatus } from "@prisma/client";
import { z } from "zod";
import { ensureDefaultTemplates } from "@/lib/email";
import { personalizeForRecipient, OutreachSendError, serializeOutreach, sendOutreachNow } from "@/lib/outreach-send";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { firstZodMessage, isZodError } from "@/lib/validations";

const DAY_MS = 24 * 60 * 60 * 1000;

const sequenceSchema = z.object({
  contactId: z.string().min(1, "Choose a contact"),
  companyId: z.string().min(1, "Choose a company"),
  applicationId: z.string().nullable().optional(),
  templateId: z.string().nullable().optional(),
  offsets: z.array(z.number().int().min(0).max(365)).min(1, "Choose at least one step").max(12).optional(),
  sendNow: z.boolean().optional().default(true),
});

export async function POST(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const data = sequenceSchema.parse(await request.json().catch(() => ({})));
    const offsets = data.offsets ?? [0, 3, 7];

    const [contact, company] = await Promise.all([
      prisma.contact.findFirst({
        where: { id: data.contactId, userId },
        select: { id: true, fullName: true, email: true },
      }),
      prisma.company.findFirst({
        where: { id: data.companyId, userId },
        select: { id: true, name: true },
      }),
    ]);
    if (!contact) return NextResponse.json({ error: "Contact not found" }, { status: 404 });
    if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });

    let applicationTitle: string | null = null;
    if (data.applicationId) {
      const application = await prisma.application.findFirst({
        where: { id: data.applicationId, userId },
        select: { id: true, title: true },
      });
      if (!application) return NextResponse.json({ error: "Application not found" }, { status: 404 });
      applicationTitle = application.title;
    }

    let template: { subject: string; body: string } | null = null;
    if (data.templateId) {
      const found = await prisma.emailTemplate.findFirst({
        where: { id: data.templateId, userId },
        select: { subject: true, body: true },
      });
      if (!found) return NextResponse.json({ error: "Template not found" }, { status: 404 });
      template = found;
    } else {
      const templates = await ensureDefaultTemplates(userId);
      template = templates.find((item) => item.name === "Cold outreach") ?? templates[0] ?? null;
    }

    const shouldSendFirst = data.sendNow && offsets.includes(0);
    if (shouldSendFirst && !contact.email?.trim()) {
      return NextResponse.json(
        { error: "This contact needs an email address before the first sequence email can be sent." },
        { status: 400 },
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        name: true,
        profile: { select: { preferredRoles: true, currentDesignation: true } },
      },
    });

    const recipient = {
      fullName: contact.fullName,
      company: company.name,
      role: applicationTitle ?? user?.profile?.preferredRoles?.[0] ?? user?.profile?.currentDesignation ?? "role",
      yourName: user?.name ?? "",
    };

    const subject = personalizeForRecipient(template?.subject || `Following up, ${recipient.fullName.split(" ")[0]}`, recipient);
    const message = personalizeForRecipient(
      template?.body ||
        `Hi ${recipient.fullName.split(" ")[0]},\n\nI wanted to follow up about the ${recipient.role} role at ${recipient.company}.\n\nBest,\n${recipient.yourName}`,
      recipient,
    );

    const sequenceKey = randomUUID();
    const now = Date.now();
    const created: ReturnType<typeof serializeOutreach>[] = [];

    for (const [stepIndex, offset] of offsets.entries()) {
      const outreach = await prisma.outreach.create({
        data: {
          userId,
          contactId: contact.id,
          companyId: company.id,
          applicationId: data.applicationId ?? null,
          channel: OutreachChannel.COLD_EMAIL,
          status: OutreachStatus.READY_TO_SEND,
          subject,
          message,
          scheduledFor: new Date(now + offset * DAY_MS),
          sequenceKey,
          stepIndex,
        },
        include: { contact: true, company: true, application: true },
      });
      created.push(serializeOutreach(outreach));

      if (offset === 0 && shouldSendFirst) {
        try {
          const sent = await sendOutreachNow({ userId, outreachId: outreach.id });
          created[created.length - 1] = sent.outreach;
        } catch (error) {
          if (error instanceof OutreachSendError) {
            const index = created.findIndex((item) => item.id === outreach.id);
            if (index >= 0) created[index] = { ...created[index], sendError: error.message };
          } else {
            console.error("Immediate sequence send failed", error);
          }
        }
      }
    }

    return NextResponse.json({ outreach: created, count: created.length }, { status: 201 });
  } catch (error) {
    if (isZodError(error)) {
      return NextResponse.json({ error: firstZodMessage(error, "Invalid sequence request") }, { status: 400 });
    }
    console.error("Create outreach sequence failed", error);
    return NextResponse.json({ error: "Could not create follow-up sequence. Please try again." }, { status: 500 });
  }
}
