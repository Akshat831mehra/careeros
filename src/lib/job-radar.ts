import { createHash, randomBytes } from "node:crypto";
import {
  ActivityType,
  ApplicationDetectionSource,
  ApplicationEventType,
  ApplicationStatus,
  ApplicationVerificationStatus,
  CompanyStatus,
  JobCaptureKind,
  JobCaptureStatus,
  Prisma,
} from "@prisma/client";
import { applicationEventSource } from "@/lib/application-events";
import { applicationDedupeKey, isPrismaUniqueViolation, normalizeJobUrl } from "@/lib/application-dedupe";
import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/session";
import { decryptSecret, encryptSecret } from "@/lib/token-encryption";
import { JOB_SOURCE_LABELS } from "@/lib/constants";
import type { JobIngestInput } from "@/lib/validations";

function newToken() {
  return randomBytes(32).toString("hex");
}

/**
 * Runs independent jobs with bounded parallelism. A failure never leaves a
 * worker still running after the promise rejects, so partial ingest progress is
 * deterministic and safe to retry (BUG-029).
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("Concurrency limit must be positive");

  const results = new Array<R>(items.length);
  let cursor = 0;
  let failed = false;
  const failures: unknown[] = [];

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        if (failed) return;
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        try {
          results[index] = await worker(items[index], index);
        } catch (error) {
          failed = true;
          failures.push(error);
          return;
        }
      }
    }),
  );

  if (failures.length > 0) throw failures[0];
  return results;
}

const configuredTtl = Number(process.env.INTEGRATION_TOKEN_TTL_SECONDS ?? 604800);
export const INTEGRATION_TOKEN_TTL_SECONDS = Number.isFinite(configuredTtl)
  ? Math.min(Math.max(Math.trunc(configuredTtl), 3600), 30 * 24 * 60 * 60)
  : 7 * 24 * 60 * 60;

export function hashIntegrationToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function tokenContext(userId: string) {
  return `integration:${userId}`;
}

function tokenExpiry() {
  return new Date(Date.now() + INTEGRATION_TOKEN_TTL_SECONDS * 1000);
}

async function storeIntegrationToken(userId: string, token: string) {
  await prisma.user.update({
    where: { id: userId },
    data: {
      apiToken: null,
      apiTokenEncrypted: encryptSecret(token, tokenContext(userId)),
      apiTokenHash: hashIntegrationToken(token),
      apiTokenExpiresAt: tokenExpiry(),
      apiTokenLastUsedAt: new Date(),
    },
  });
}

/** Return the current raw token, transparently upgrading pre-hardening rows. */
export async function ensureIntegrationToken(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      apiToken: true,
      apiTokenEncrypted: true,
      apiTokenHash: true,
      apiTokenExpiresAt: true,
    },
  });
  const expired = user?.apiTokenExpiresAt ? user.apiTokenExpiresAt.getTime() <= Date.now() : false;

  if (user?.apiTokenEncrypted && user.apiTokenHash && !expired) {
    try {
      return decryptSecret(user.apiTokenEncrypted, tokenContext(userId));
    } catch {
      // Fall through to rotation below; a bad ciphertext must not lock the user out.
    }
  }

  if (user?.apiToken && !expired) {
    // Legacy plaintext row: hash it and remove the plaintext without changing
    // the bookmarklet the user already saved.
    await prisma.user.update({
      where: { id: userId },
      data: {
        apiToken: null,
        apiTokenEncrypted: encryptSecret(user.apiToken, tokenContext(userId)),
        apiTokenHash: hashIntegrationToken(user.apiToken),
        apiTokenExpiresAt: tokenExpiry(),
      },
    });
    return user.apiToken;
  }

  const token = newToken();
  await storeIntegrationToken(userId, token);
  return token;
}

export async function regenerateIntegrationToken(userId: string) {
  const token = newToken();
  await storeIntegrationToken(userId, token);
  return token;
}

const DEFAULT_PORTAL_ORIGINS = [
  "https://linkedin.com",
  "https://www.linkedin.com",
  "https://naukri.com",
  "https://www.naukri.com",
  "https://indeed.com",
  "https://www.indeed.com",
  "https://in.indeed.com",
  "https://indeed.co.in",
  "https://www.indeed.co.in",
  "https://instahyre.com",
  "https://www.instahyre.com",
  "https://cutshort.io",
  "https://www.cutshort.io",
  "https://hirist.com",
  "https://www.hirist.com",
  "https://hirist.tech",
  "https://www.hirist.tech",
  "https://wellfound.com",
  "https://www.wellfound.com",
  "https://angellist.com",
  "https://www.angellist.com",
];

function exactOrigin(value: string) {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function allowedPortalOrigins() {
  const configured = process.env.PORTAL_CORS_ORIGINS?.split(",")
    .map(exactOrigin)
    .filter((value): value is string => value !== null);
  return new Set(configured?.length ? configured : DEFAULT_PORTAL_ORIGINS);
}

export function portalCorsHeaders(request: Request): HeadersInit {
  const origin = request.headers.get("origin");
  if (!origin || !allowedPortalOrigins().has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
}

export async function resolveApiUser(request: Request): Promise<string | null> {
  const authorization = request.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    const token = authorization.slice(7).trim();
    if (!token) return null;

    const digest = hashIntegrationToken(token);
    const user = await prisma.user.findUnique({
      where: { apiTokenHash: digest },
      select: { id: true, apiTokenExpiresAt: true },
    });
    if (user && (!user.apiTokenExpiresAt || user.apiTokenExpiresAt.getTime() > Date.now())) {
      await prisma.user
        .update({
          where: { id: user.id },
          data: { apiTokenLastUsedAt: new Date() },
        })
        .catch(() => undefined);
      return user.id;
    }

    // One-time compatibility path for bookmarklets saved before hashing.
    const legacy = await prisma.user.findUnique({
      where: { apiToken: token },
      select: { id: true },
    });
    if (!legacy) return null;
    await storeIntegrationToken(legacy.id, token);
    return legacy.id;
  }
  return getSessionUserId();
}

async function findOrCreateCompany(
  userId: string,
  name: string,
  website: string | null,
  sourceLabel: string,
  status: CompanyStatus,
) {
  const existing = await prisma.company.findFirst({
    where: { userId, name: { equals: name, mode: "insensitive" } },
    select: { id: true },
  });

  if (existing) {
    if (website) {
      await prisma.company.updateMany({
        where: { id: existing.id, website: null },
        data: { website },
      });
    }
    return { id: existing.id, created: false };
  }

  let company;
  try {
    company = await prisma.company.create({
      data: { userId, name, website: website || null, status },
    });
  } catch (error) {
    if (!isPrismaUniqueViolation(error)) throw error;
    // A concurrent ingest created the same case-insensitive name first.
    const winner = await prisma.company.findFirst({
      where: { userId, name: { equals: name, mode: "insensitive" } },
      select: { id: true },
    });
    if (!winner) throw error;
    return { id: winner.id, created: false };
  }
  await prisma.activityLog.create({
    data: {
      userId,
      type: ActivityType.COMPANY_ADDED,
      title: `Company added: ${name}`,
      description: `Auto-captured from ${sourceLabel}`,
      companyId: company.id,
      metadata: { source: sourceLabel, automated: true },
    },
  });
  return { id: company.id, created: true };
}

export async function ingestCapturedJobs(userId: string, input: JobIngestInput) {
  const sourceLabel = JOB_SOURCE_LABELS[input.source];
  const isApplied = input.kind === JobCaptureKind.APPLIED;

  let savedSearchId: string | null = null;
  if (input.savedSearchId) {
    const savedSearch = await prisma.savedSearch.findFirst({
      where: { id: input.savedSearchId, userId },
      select: { id: true },
    });
    savedSearchId = savedSearch?.id ?? null;
  }

  const result = {
    created: 0,
    updated: 0,
    companiesCreated: 0,
    applicationsCreated: 0,
    applicationsUpdated: 0,
  };

  const INGEST_CONCURRENCY = 5;

  await mapWithConcurrency(input.jobs, INGEST_CONCURRENCY, async (job) => {
    const normalizedUrl = normalizeJobUrl(job.url);
    const appliedAt = isApplied
      ? job.appliedAt
        ? new Date(job.appliedAt)
        : new Date()
      : null;

    const companyResult = await findOrCreateCompany(
      userId,
      job.company.trim(),
      job.companyUrl ?? null,
      sourceLabel,
      isApplied ? CompanyStatus.APPLIED : CompanyStatus.TARGET,
    );
    if (companyResult.created) result.companiesCreated += 1;

    const dedupeKey = applicationDedupeKey({
      title: job.title,
      companyId: companyResult.id,
      dateApplied: appliedAt,
      postingUrl: job.url,
      portal: input.source,
      externalJobId: job.externalId?.trim() || null,
    });

    const orConditions: Prisma.ApplicationWhereInput[] = [
      { postingUrl: job.url },
      { dedupeKey },
    ];
    if (normalizedUrl) orConditions.push({ normalizedPostingUrl: normalizedUrl });
    if (job.externalId?.trim()) {
      orConditions.push({ portal: input.source, externalJobId: job.externalId.trim() });
    }

    const applicationSelect = {
      id: true,
      status: true,
      referralSource: true,
    } satisfies Prisma.ApplicationSelect;

    let existingApplication = await prisma.application.findFirst({
      where: { userId, OR: orConditions },
      select: applicationSelect,
    });
    let applicationId: string;
    let createdApplication = false;
    const createdStatus = isApplied ? ApplicationStatus.APPLIED : ApplicationStatus.INTERESTED;

    if (!existingApplication) {
      try {
        const application = await prisma.application.create({
          data: {
            userId,
            companyId: companyResult.id,
            title: job.title,
            description: job.description ?? null,
            postingUrl: job.url,
            normalizedPostingUrl: normalizedUrl,
            portal: input.source,
            externalJobId: job.externalId?.trim() || null,
            location: job.location ?? null,
            employmentType: job.employmentType ?? "Full-time",
            salaryRange: job.salaryText ?? null,
            dateApplied: appliedAt,
            dedupeKey,
            status: createdStatus,
            detectionSource: ApplicationDetectionSource.BOOKMARKLET,
            verificationStatus: isApplied
              ? ApplicationVerificationStatus.USER_CONFIRMED
              : ApplicationVerificationStatus.UNVERIFIED,
            referralSource: `Auto-captured from ${sourceLabel}`,
          },
          select: applicationSelect,
        });
        applicationId = application.id;
        createdApplication = true;
      } catch (error) {
        if (!isPrismaUniqueViolation(error)) throw error;
        // A concurrent worker won the identity race; adopt its row.
        const raced = await prisma.application.findFirst({
          where: { userId, dedupeKey },
          select: applicationSelect,
        });
        if (!raced) throw error;
        existingApplication = raced;
        applicationId = raced.id;
      }
    } else {
      applicationId = existingApplication.id;
    }

    const eventSource = applicationEventSource(ApplicationDetectionSource.BOOKMARKLET);

    if (createdApplication) {
      result.applicationsCreated += 1;
      await prisma.$transaction(async (tx) => {
        await tx.applicationEvent.create({
          data: {
            userId,
            applicationId,
            type: ApplicationEventType.CREATED,
            source: eventSource,
            newStatus: createdStatus,
            metadata: { source: sourceLabel, automated: true },
          },
        });

        if (isApplied) {
          await tx.activityLog.create({
            data: {
              userId,
              type: ActivityType.APPLICATION_SUBMITTED,
              title: `Application submitted: ${job.title}`,
              description: `Auto-captured from ${sourceLabel}`,
              companyId: companyResult.id,
              applicationId,
              metadata: { source: sourceLabel, automated: true },
            },
          });
          await tx.applicationEvent.create({
            data: {
              userId,
              applicationId,
              type: ApplicationEventType.MARKED_APPLIED,
              source: eventSource,
              oldStatus: ApplicationStatus.INTERESTED,
              newStatus: ApplicationStatus.APPLIED,
              metadata: { source: sourceLabel, automated: true },
            },
          });
        }
      });
    } else {
      const prior = existingApplication as { id: string; status: ApplicationStatus; referralSource: string | null };
      const shouldUpdate = isApplied && prior.status !== ApplicationStatus.APPLIED;

      await prisma.$transaction(async (tx) => {
        await tx.application.update({
          where: { id: applicationId },
          data: {
            companyId: companyResult.id,
            title: job.title,
            normalizedPostingUrl: normalizedUrl,
            portal: input.source,
            externalJobId: job.externalId?.trim() || null,
            dedupeKey,
            ...(job.location ? { location: job.location } : {}),
            ...(job.description ? { description: job.description } : {}),
            ...(job.employmentType ? { employmentType: job.employmentType } : {}),
            ...(job.salaryText ? { salaryRange: job.salaryText } : {}),
            ...(isApplied
              ? {
                  status: ApplicationStatus.APPLIED,
                  dateApplied: appliedAt,
                  detectionSource: ApplicationDetectionSource.BOOKMARKLET,
                  verificationStatus: ApplicationVerificationStatus.USER_CONFIRMED,
                  referralSource: prior.referralSource ?? `Auto-captured from ${sourceLabel}`,
                }
              : {}),
          },
        });

        if (shouldUpdate) {
          await tx.activityLog.create({
            data: {
              userId,
              type: ActivityType.APPLICATION_SUBMITTED,
              title: `Application submitted: ${job.title}`,
              description: `Auto-captured from ${sourceLabel}`,
              companyId: companyResult.id,
              applicationId,
              metadata: { source: sourceLabel, automated: true },
            },
          });
          await tx.applicationEvent.create({
            data: {
              userId,
              applicationId,
              type: ApplicationEventType.MARKED_APPLIED,
              source: eventSource,
              oldStatus: prior.status,
              newStatus: ApplicationStatus.APPLIED,
              metadata: { source: sourceLabel, automated: true },
            },
          });
        }
      });

      if (shouldUpdate) result.applicationsUpdated += 1;
    }

    const captureData = {
      userId,
      source: input.source,
      kind: input.kind,
      status: JobCaptureStatus.TRACKED,
      externalId: job.externalId ?? null,
      url: job.url,
      title: job.title,
      companyName: job.company.trim(),
      companyUrl: job.companyUrl ?? null,
      location: job.location ?? null,
      employmentType: job.employmentType ?? null,
      experienceMin: job.experienceMin ?? null,
      experienceMax: job.experienceMax ?? null,
      postedAt: job.postedAt ? new Date(job.postedAt) : null,
      description: job.description ?? null,
      salaryText: job.salaryText ?? null,
      searchQuery: input.searchQuery ?? null,
      searchLocation: input.searchLocation ?? null,
      savedSearchId,
      companyId: companyResult.id,
      applicationId,
      raw: job as Prisma.InputJsonValue,
    };

    const existingCapture = await prisma.jobCapture.findUnique({
      where: { userId_source_url: { userId, source: input.source, url: job.url } },
      select: { id: true },
    });

    if (existingCapture) {
      const captureUpdate: Prisma.JobCaptureUncheckedUpdateInput = { ...captureData };
      delete captureUpdate.status;
      await prisma.jobCapture.update({ where: { id: existingCapture.id }, data: captureUpdate });
      result.updated += 1;
    } else {
      await prisma.jobCapture.create({ data: captureData });
      result.created += 1;
    }
  });

  return result;
}
