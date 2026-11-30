import {
  ApplicationDetectionSource,
  ApplicationEventSource,
  ApplicationEventType,
  ApplicationStatus,
  ApplicationVerificationStatus,
  CompanyStatus,
  JobCaptureStatus,
  JobSource,
  Prisma,
} from "@prisma/client";
import {
  applicationDedupeKey,
  isPrismaUniqueViolation,
  normalizeJobUrl,
} from "@/lib/application-dedupe";
import { prisma } from "@/lib/prisma";

type PortalOpenInput = {
  applicationId?: string;
  captureId?: string;
};

const applicationSelect = {
  id: true,
  companyId: true,
  title: true,
  postingUrl: true,
  normalizedPostingUrl: true,
  portal: true,
  externalJobId: true,
  status: true,
  detectionSource: true,
  verificationStatus: true,
} satisfies Prisma.ApplicationSelect;

type ApplicationRecord = Prisma.ApplicationGetPayload<{ select: typeof applicationSelect }>;

type CaptureRecord = {
  id: string;
  source: JobSource;
  url: string;
  title: string;
  companyName: string;
  companyId: string | null;
  applicationId: string | null;
  externalId: string | null;
  openedAt: Date | null;
};

type PortalOpenResult =
  | { error: "APPLICATION_NOT_FOUND" | "CAPTURE_NOT_FOUND" }
  | {
      application: Awaited<ReturnType<typeof prisma.application.update>>;
      capture: Awaited<ReturnType<typeof prisma.jobCapture.update>> | null;
    };

async function findCompanyForCapture(userId: string, capture: CaptureRecord) {
  if (capture.companyId) {
    const existing = await prisma.company.findFirst({
      where: { id: capture.companyId, userId },
      select: { id: true },
    });
    if (existing) return existing.id;
  }

  const byName = await prisma.company.findFirst({
    where: { userId, name: { equals: capture.companyName, mode: "insensitive" } },
    select: { id: true },
  });
  if (byName) return byName.id;

  try {
    const created = await prisma.company.create({
      data: { userId, name: capture.companyName, status: CompanyStatus.TARGET },
      select: { id: true },
    });
    return created.id;
  } catch (error) {
    if (!isPrismaUniqueViolation(error)) throw error;
    const winner = await prisma.company.findFirst({
      where: { userId, name: { equals: capture.companyName, mode: "insensitive" } },
      select: { id: true },
    });
    if (!winner) throw error;
    return winner.id;
  }
}

/**
 * Resolves (or creates) the application before the write transaction so the
 * new case-insensitive unique index can be handled with an explicit re-read
 * instead of aborting the whole interactive transaction (BUG-044).
 */
async function resolveApplicationForOpen(
  userId: string,
  input: PortalOpenInput,
  capture: CaptureRecord | null,
): Promise<ApplicationRecord | null> {
  const applicationId = input.applicationId ?? capture?.applicationId ?? null;
  if (applicationId) {
    return prisma.application.findFirst({ where: { id: applicationId, userId }, select: applicationSelect });
  }
  if (!capture) return null;

  const normalizedUrl = normalizeJobUrl(capture.url);
  const dedupeKey = applicationDedupeKey({
    title: capture.title,
    companyId: capture.companyId ?? "",
    postingUrl: capture.url,
    portal: capture.source,
    externalJobId: capture.externalId,
  });
  const duplicateConditions: Prisma.ApplicationWhereInput[] = [
    { postingUrl: capture.url },
    { dedupeKey },
  ];
  if (normalizedUrl) duplicateConditions.push({ normalizedPostingUrl: normalizedUrl });
  if (capture.externalId) {
    duplicateConditions.push({ portal: capture.source, externalJobId: capture.externalId });
  }

  const duplicate = await prisma.application.findFirst({
    where: { userId, OR: duplicateConditions },
    select: applicationSelect,
  });
  if (duplicate) return duplicate;

  const companyId = await findCompanyForCapture(userId, capture);
  try {
    return await prisma.application.create({
      data: {
        userId,
        companyId,
        title: capture.title,
        postingUrl: capture.url,
        normalizedPostingUrl: normalizedUrl,
        portal: capture.source,
        externalJobId: capture.externalId,
        dedupeKey,
        status: ApplicationStatus.OPENED,
        detectionSource: ApplicationDetectionSource.BOOKMARKLET,
        verificationStatus: ApplicationVerificationStatus.UNVERIFIED,
        referralSource: `Opened from ${capture.source.toLowerCase()}`,
      },
      select: applicationSelect,
    });
  } catch (error) {
    if (!isPrismaUniqueViolation(error)) throw error;
    const winner = await prisma.application.findFirst({
      where: { userId, dedupeKey },
      select: applicationSelect,
    });
    if (!winner) throw error;
    return winner;
  }
}

/**
 * Records that the user launched a job posting from CareerOS.
 *
 * Opening a portal posting is deliberately NOT an application submission. An
 * application only advances from INTERESTED to OPENED; later stages require an
 * explicit user action or verified confirmation.
 */
export async function recordPortalOpen(userId: string, input: PortalOpenInput): Promise<PortalOpenResult> {
  if (!input.applicationId && !input.captureId) {
    return { error: "APPLICATION_NOT_FOUND" };
  }

  const now = new Date();

  const capture = input.captureId
    ? await prisma.jobCapture.findFirst({
        where: { id: input.captureId, userId },
        select: {
          id: true,
          source: true,
          url: true,
          title: true,
          companyName: true,
          companyId: true,
          applicationId: true,
          externalId: true,
          openedAt: true,
        },
      })
    : null;
  if (input.captureId && !capture) return { error: "CAPTURE_NOT_FOUND" };

  const resolved = await resolveApplicationForOpen(userId, input, capture);
  if (!resolved) return { error: "APPLICATION_NOT_FOUND" };

  return prisma.$transaction(async (tx) => {
    // Re-read inside the transaction: ownership and status may have changed
    // between resolution and this write.
    const [applicationRecord, currentCapture] = await Promise.all([
      tx.application.findFirst({ where: { id: resolved.id, userId }, select: applicationSelect }),
      input.captureId
        ? tx.jobCapture.findFirst({ where: { id: input.captureId, userId }, select: { id: true, openedAt: true } })
        : Promise.resolve(null),
    ]);
    if (!applicationRecord) return { error: "APPLICATION_NOT_FOUND" as const };
    if (input.captureId && !currentCapture) return { error: "CAPTURE_NOT_FOUND" as const };

    const nextStatus =
      applicationRecord.status === ApplicationStatus.INTERESTED
        ? ApplicationStatus.OPENED
        : applicationRecord.status;

    const application = await tx.application.update({
      where: { id: applicationRecord.id },
      data: { status: nextStatus },
    });

    const updatedCapture = currentCapture
      ? await tx.jobCapture.update({
          where: { id: currentCapture.id },
          data: {
            applicationId: application.id,
            status: JobCaptureStatus.TRACKED,
            openedAt: currentCapture.openedAt ?? now,
            lastOpenedAt: now,
            openCount: { increment: 1 },
          },
        })
      : null;

    await tx.applicationEvent.create({
      data: {
        userId,
        applicationId: application.id,
        type: ApplicationEventType.OPENED,
        source: ApplicationEventSource.PORTAL,
        oldStatus: applicationRecord.status,
        newStatus: nextStatus,
        metadata: {
          captureId: currentCapture?.id ?? null,
          portal: capture?.source ?? application.portal,
          url: capture?.url ?? application.postingUrl,
          openedAt: now.toISOString(),
        },
      },
    });

    return { application, capture: updatedCapture };
  });
}
