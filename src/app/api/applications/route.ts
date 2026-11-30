import { NextResponse } from "next/server";
import {
  ActivityType,
  ApplicationDetectionSource,
  ApplicationEventType,
  ApplicationStatus,
  ApplicationVerificationStatus,
  JobSource,
  Prisma,
  WorkMode,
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
import { applicationCreateSchema, firstZodMessage, isZodError } from "@/lib/validations";

const SORT_KEYS = ["title", "company", "status", "dateApplied", "updatedAt", "createdAt"] as const;

function enumParam<T extends string>(values: readonly T[], value: string | null) {
  return value && (values as readonly string[]).includes(value) ? (value as T) : undefined;
}

function dateBoundary(value: string | null, isStart: boolean) {
  if (!value?.trim()) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T${isStart ? "00:00:00.000" : "23:59:59.999"}Z`);
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export async function GET(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const params = new URL(request.url).searchParams;
  const q = params.get("q")?.trim();
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "1", 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(params.get("pageSize") ?? "50", 10) || 50));

  const where: Prisma.ApplicationWhereInput = {
    userId,
    ...(params.get("company") ? { companyId: params.get("company")! } : {}),
    ...(enumParam(Object.values(ApplicationStatus), params.get("status"))
      ? { status: enumParam(Object.values(ApplicationStatus), params.get("status"))! }
      : {}),
    ...(enumParam(Object.values(WorkMode), params.get("workMode"))
      ? { workMode: enumParam(Object.values(WorkMode), params.get("workMode"))! }
      : {}),
    ...(enumParam(Object.values(JobSource), params.get("portal"))
      ? { portal: enumParam(Object.values(JobSource), params.get("portal"))! }
      : {}),
    ...(enumParam(Object.values(ApplicationDetectionSource), params.get("detectionSource"))
      ? { detectionSource: enumParam(Object.values(ApplicationDetectionSource), params.get("detectionSource"))! }
      : {}),
    ...(enumParam(Object.values(ApplicationVerificationStatus), params.get("verificationStatus"))
      ? {
          verificationStatus: enumParam(
            Object.values(ApplicationVerificationStatus),
            params.get("verificationStatus"),
          )!,
        }
      : {}),
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
            { location: { contains: q, mode: "insensitive" } },
            { salaryRange: { contains: q, mode: "insensitive" } },
            { referralSource: { contains: q, mode: "insensitive" } },
            { notes: { contains: q, mode: "insensitive" } },
            { postingUrl: { contains: q, mode: "insensitive" } },
            { externalJobId: { contains: q, mode: "insensitive" } },
            { company: { name: { contains: q, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  const dateFrom = dateBoundary(params.get("dateFrom"), true);
  const dateTo = dateBoundary(params.get("dateTo"), false);
  if (dateFrom || dateTo) {
    where.dateApplied = {
      ...(dateFrom ? { gte: dateFrom } : {}),
      ...(dateTo ? { lte: dateTo } : {}),
    };
  }

  const sortKey = enumParam(SORT_KEYS, params.get("sort")) ?? "updatedAt";
  const direction = params.get("order") === "asc" ? "asc" : "desc";
  const orderBy: Prisma.ApplicationOrderByWithRelationInput =
    sortKey === "company" ? { company: { name: direction } } : { [sortKey]: direction };

  const [applications, total] = await prisma.$transaction([
    prisma.application.findMany({
      where,
      include: {
        company: { select: { id: true, name: true, priority: true } },
        _count: { select: { outreach: true, events: true, tasks: true } },
      },
      orderBy,
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.application.count({ where }),
  ]);

  return NextResponse.json({
    applications,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  });
}

export async function POST(request: Request) {
  const userId = await getSessionUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const data = applicationCreateSchema.parse(await request.json());
    if (data.verificationStatus === ApplicationVerificationStatus.EMAIL_VERIFIED) {
      return NextResponse.json({ error: "Email verification is system-managed" }, { status: 400 });
    }

    const company = await prisma.company.findFirst({
      where: { id: data.companyId, userId },
      select: { id: true, name: true },
    });
    if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });

    const appliedDate = data.dateApplied
      ? new Date(data.dateApplied)
      : data.status === ApplicationStatus.APPLIED
        ? new Date()
        : null;
    const normalizedPostingUrl = normalizeJobUrl(data.postingUrl);
    const dedupeIdentity = {
      title: data.title,
      companyId: company.id,
      dateApplied: appliedDate,
      postingUrl: data.postingUrl,
      portal: data.portal,
      externalJobId: data.externalJobId,
    };
    const duplicate = await findDuplicateApplication({ userId, ...dedupeIdentity });
    if (duplicate) {
      return NextResponse.json(
        { error: "An application already exists for this job.", application: duplicate },
        { status: 409 },
      );
    }

    const resumeId = data.resumeId
      ? await prisma.resume.findFirst({
          where: { id: data.resumeId, userId },
          select: { id: true },
        })
      : await prisma.resume.findFirst({
          where: { userId },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: { id: true },
        });
    if (data.resumeId && !resumeId) {
      return NextResponse.json({ error: "Resume not found" }, { status: 404 });
    }

    const verificationStatus =
      data.verificationStatus ??
      (data.status === ApplicationStatus.APPLIED
        ? ApplicationVerificationStatus.USER_CONFIRMED
        : ApplicationVerificationStatus.UNVERIFIED);

    const application = await prisma.$transaction(async (tx) => {
      const created = await tx.application.create({
        data: {
          ...data,
          companyId: company.id,
          userId,
          resumeId: resumeId?.id ?? null,
          postingUrl: data.postingUrl,
          normalizedPostingUrl,
          dedupeKey: applicationDedupeKey(dedupeIdentity),
          detectionSource: ApplicationDetectionSource.MANUAL,
          verificationStatus,
          dateApplied: appliedDate,
          emailReceivedAt: data.emailReceivedAt ? new Date(data.emailReceivedAt) : null,
          nextFollowUp: data.nextFollowUp ? new Date(data.nextFollowUp) : null,
        },
      });

      await tx.activityLog.create({
        data: {
          userId,
          type: appliedDate ? ActivityType.APPLICATION_SUBMITTED : ActivityType.STATUS_UPDATED,
          title: appliedDate
            ? `Applied to ${company.name}`
            : `Added ${created.title} at ${company.name}`,
          description: `${created.title} · ${created.location ?? "Location not set"}`,
          companyId: company.id,
          applicationId: created.id,
        },
      });

      await tx.applicationEvent.create({
        data: {
          userId,
          applicationId: created.id,
          type: ApplicationEventType.CREATED,
          source: applicationEventSource(ApplicationDetectionSource.MANUAL),
          newStatus: created.status,
          metadata: { company: company.name },
        },
      });

      if (created.status === ApplicationStatus.APPLIED) {
        await tx.applicationEvent.create({
          data: {
            userId,
            applicationId: created.id,
            type: ApplicationEventType.MARKED_APPLIED,
            source: applicationEventSource(ApplicationDetectionSource.MANUAL),
            oldStatus: ApplicationStatus.INTERESTED,
            newStatus: ApplicationStatus.APPLIED,
          },
        });
      }

      return created;
    });

    return NextResponse.json({ application }, { status: 201 });
  } catch (error) {
    if (isPrismaUniqueViolation(error)) {
      return NextResponse.json(
        { error: "An application already exists for this job URL or external ID." },
        { status: 409 },
      );
    }
    if (!isZodError(error)) console.error("Create application failed", error);
    return NextResponse.json(
      { error: firstZodMessage(error, "Could not create application. Please try again.") },
      { status: isZodError(error) ? 400 : 500 },
    );
  }
}
