import { NextResponse } from "next/server";
import {
  ActivityType,
  ApplicationEventSource,
  ApplicationEventType,
  ApplicationStatus,
  ApplicationVerificationStatus,
} from "@prisma/client";
import { handleApiError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";

type RouteContext = { params: Promise<{ id: string }> };

const CONFIRMED_VERIFICATION_STATUSES = new Set<ApplicationVerificationStatus>([
  ApplicationVerificationStatus.USER_CONFIRMED,
  ApplicationVerificationStatus.EMAIL_VERIFIED,
]);

/** One-click manual confirmation when email detection is unavailable or uncertain. */
export async function POST(_request: Request, { params }: RouteContext) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;

  try {
    const existing = await prisma.application.findFirst({
      where: { id, userId },
      select: {
        id: true,
        title: true,
        companyId: true,
        company: { select: { name: true } },
        status: true,
        dateApplied: true,
        verificationStatus: true,
      },
    });
    if (!existing) return NextResponse.json({ error: "Application not found" }, { status: 404 });

    // A retry from a client or proxy must not create duplicate audit history.
    if (
      existing.status === ApplicationStatus.APPLIED &&
      CONFIRMED_VERIFICATION_STATUSES.has(existing.verificationStatus)
    ) {
      return NextResponse.json({ application: existing, idempotent: true });
    }

    const dateApplied = existing.dateApplied ?? new Date();
    const statusChanged = existing.status !== ApplicationStatus.APPLIED;

    const application = await prisma.$transaction(async (tx) => {
      const updated = await tx.application.update({
        where: { id: existing.id },
        data: {
          status: ApplicationStatus.APPLIED,
          dateApplied,
          verificationStatus: ApplicationVerificationStatus.USER_CONFIRMED,
          updatedAt: new Date(),
        },
      });

      if (statusChanged) {
        await tx.activityLog.create({
          data: {
            userId,
            type: ActivityType.STATUS_UPDATED,
            title: `${updated.title} moved to applied`,
            description: `Application confirmed at ${existing.company.name}`,
            companyId: existing.companyId,
            applicationId: existing.id,
            metadata: {
              from: existing.status,
              to: ApplicationStatus.APPLIED,
              source: "manual_confirmation",
            },
          },
        });
        await tx.applicationEvent.create({
          data: {
            userId,
            applicationId: existing.id,
            type: ApplicationEventType.STATUS_CHANGED,
            source: ApplicationEventSource.MANUAL,
            oldStatus: existing.status,
            newStatus: ApplicationStatus.APPLIED,
          },
        });
      }

      await tx.applicationEvent.create({
        data: {
          userId,
          applicationId: existing.id,
          type: statusChanged ? ApplicationEventType.MARKED_APPLIED : ApplicationEventType.UPDATED,
          source: ApplicationEventSource.MANUAL,
          ...(statusChanged
            ? {
                oldStatus: existing.status,
                newStatus: ApplicationStatus.APPLIED,
                metadata: { dateApplied: dateApplied.toISOString(), source: "manual_confirmation" },
              }
            : { metadata: { fields: ["verificationStatus"], source: "manual_confirmation" } }),
        },
      });

      return updated;
    });

    return NextResponse.json({ application, idempotent: false });
  } catch (error) {
    return handleApiError("Confirm application failed", error, "Could not confirm application. Please try again.");
  }
}
