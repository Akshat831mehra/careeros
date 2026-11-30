import { NextResponse } from "next/server";
import {
  ActivityType,
  ApplicationEventType,
  ApplicationStatus,
  ApplicationVerificationStatus,
} from "@prisma/client";
import { applicationEventSource } from "@/lib/application-events";
import {
  applicationDedupeKey,
  findDuplicateApplication,
  isPrismaUniqueViolation,
  normalizeJobUrl,
} from "@/lib/application-dedupe";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { applicationUpdateSchema, firstZodMessage, isZodError } from "@/lib/validations";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const application = await prisma.application.findFirst({
    where: { id, userId },
    include: {
      company: { select: { id: true, name: true } },
      resume: { select: { id: true, name: true } },
      _count: { select: { outreach: true, events: true, tasks: true, applicationEvents: true } },
    },
  });
  if (!application) return NextResponse.json({ error: "Application not found" }, { status: 404 });
  return NextResponse.json({ application });
}

export async function PATCH(request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  try {
    const data = applicationUpdateSchema.parse(await request.json());
    if (data.verificationStatus === ApplicationVerificationStatus.EMAIL_VERIFIED) {
      return NextResponse.json({ error: "Email verification is system-managed" }, { status: 400 });
    }

    const existing = await prisma.application.findFirst({
      where: { id, userId },
      select: {
        id: true,
        title: true,
        companyId: true,
        company: { select: { name: true } },
        status: true,
        dateApplied: true,
        postingUrl: true,
        externalJobId: true,
        portal: true,
        detectionSource: true,
        verificationStatus: true,
      },
    });
    if (!existing) return NextResponse.json({ error: "Application not found" }, { status: 404 });

    if (
      existing.verificationStatus === ApplicationVerificationStatus.EMAIL_VERIFIED &&
      data.verificationStatus !== undefined
    ) {
      return NextResponse.json({ error: "Email verification is system-managed" }, { status: 400 });
    }

    if (data.companyId) {
      const company = await prisma.company.findFirst({
        where: { id: data.companyId, userId },
        select: { id: true, name: true },
      });
      if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });
    }

    if (data.resumeId) {
      const resume = await prisma.resume.findFirst({
        where: { id: data.resumeId, userId },
        select: { id: true },
      });
      if (!resume) return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    }

    const nextStatus = data.status ?? existing.status;
    const appliedDate =
      data.dateApplied !== undefined
        ? data.dateApplied
          ? new Date(data.dateApplied)
          : null
        : nextStatus === ApplicationStatus.APPLIED && !existing.dateApplied
          ? new Date()
          : existing.dateApplied;
    const dedupeIdentity = {
      title: data.title ?? existing.title,
      companyId: data.companyId ?? existing.companyId,
      dateApplied: appliedDate,
      postingUrl: data.postingUrl !== undefined ? data.postingUrl : existing.postingUrl,
      externalJobId: data.externalJobId !== undefined ? data.externalJobId : existing.externalJobId,
      portal: data.portal !== undefined ? data.portal : existing.portal,
    };
    const duplicate = await findDuplicateApplication({ userId, ...dedupeIdentity, excludeId: existing.id });
    if (duplicate) {
      return NextResponse.json(
        { error: "An application already exists for this job.", application: duplicate },
        { status: 409 },
      );
    }

    const verificationStatus =
      data.verificationStatus !== undefined
        ? data.verificationStatus
        : nextStatus === ApplicationStatus.APPLIED &&
            existing.verificationStatus === ApplicationVerificationStatus.UNVERIFIED
          ? ApplicationVerificationStatus.USER_CONFIRMED
          : existing.verificationStatus;

    const changedFields = Object.entries(data)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);
    const statusChanged = nextStatus !== existing.status;

    const application = await prisma.$transaction(async (tx) => {
      const updated = await tx.application.update({
        where: { id: existing.id },
        data: {
          ...data,
          dateApplied: appliedDate,
          emailReceivedAt:
            data.emailReceivedAt !== undefined
              ? data.emailReceivedAt
                ? new Date(data.emailReceivedAt)
                : null
              : undefined,
          nextFollowUp:
            data.nextFollowUp !== undefined
              ? data.nextFollowUp
                ? new Date(data.nextFollowUp)
                : null
              : undefined,
          normalizedPostingUrl:
            data.postingUrl !== undefined ? normalizeJobUrl(dedupeIdentity.postingUrl) : undefined,
          dedupeKey: applicationDedupeKey(dedupeIdentity),
          verificationStatus,
          updatedAt: new Date(),
        },
      });

      if (statusChanged) {
        await tx.activityLog.create({
          data: {
            userId,
            type: ActivityType.STATUS_UPDATED,
            title: `${updated.title} moved to ${nextStatus.replaceAll("_", " ").toLowerCase()}`,
            description: `Application status updated at ${existing.company.name}`,
            applicationId: updated.id,
            companyId: updated.companyId,
            metadata: { from: existing.status, to: nextStatus },
          },
        });
        await tx.applicationEvent.create({
          data: {
            userId,
            applicationId: updated.id,
            type: ApplicationEventType.STATUS_CHANGED,
            source: applicationEventSource(existing.detectionSource),
            oldStatus: existing.status,
            newStatus: nextStatus,
          },
        });
      }

      if (nextStatus === ApplicationStatus.APPLIED && existing.status !== ApplicationStatus.APPLIED) {
        await tx.applicationEvent.create({
          data: {
            userId,
            applicationId: updated.id,
            type: ApplicationEventType.MARKED_APPLIED,
            source: applicationEventSource(existing.detectionSource),
            oldStatus: existing.status,
            newStatus: ApplicationStatus.APPLIED,
            metadata: { dateApplied: appliedDate?.toISOString() ?? null },
          },
        });
      } else if (!statusChanged && changedFields.length > 0) {
        await tx.applicationEvent.create({
          data: {
            userId,
            applicationId: updated.id,
            type: ApplicationEventType.UPDATED,
            source: applicationEventSource(existing.detectionSource),
            metadata: { fields: changedFields },
          },
        });
      }

      return updated;
    });

    return NextResponse.json({ application });
  } catch (error) {
    if (isPrismaUniqueViolation(error)) {
      return NextResponse.json(
        { error: "An application already exists for this job URL or external ID." },
        { status: 409 },
      );
    }
    if (!isZodError(error)) console.error("Update application failed", error);
    return NextResponse.json(
      { error: firstZodMessage(error, "Could not update application. Please try again.") },
      { status: isZodError(error) ? 400 : 500 },
    );
  }
}

export async function DELETE(_request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  try {
    const application = await prisma.application.findFirst({ where: { id, userId }, select: { id: true } });
    if (!application) return NextResponse.json({ error: "Application not found" }, { status: 404 });
    await prisma.application.delete({ where: { id: application.id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Delete application failed", error);
    return NextResponse.json({ error: "Could not delete application. Please try again." }, { status: 500 });
  }
}
