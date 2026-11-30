import {
  ActivityType,
  ApplicationDetectionProvider,
  ApplicationDetectionSource,
  ApplicationDetectionStatus,
  ApplicationEventSource,
  ApplicationEventType,
  ApplicationStatus,
  ApplicationVerificationStatus,
  CompanyStatus,
  JobSource,
  type Application,
  type Company,
} from "@prisma/client";
import { normalizeJobUrl, isPrismaUniqueViolation } from "@/lib/application-dedupe";
import { prisma } from "@/lib/prisma";

export type GmailDetectionInput = {
  providerMessageId: string;
  fromAddress: string | null;
  subject: string | null;
  body: string;
  snippet: string | null;
  receivedAt: Date;
};

export type GmailAnalysis = {
  candidate: boolean;
  autoConfirmEligible: boolean;
  confidence: number;
  applicationId: string | null;
  companyId: string | null;
  detectedCompany: string | null;
  detectedTitle: string | null;
  postingUrl: string | null;
  portal: JobSource | null;
  notes: string | null;
};

const CONFIRMATION_SUBJECT_PATTERNS = [
  /application\s+(?:received|submitted|confirmation|confirmed)/i,
  /(?:we|we've|we have)\s+received\s+your\s+application/i,
  /thank you for (?:applying|your application|your interest)/i,
  /your application (?:has been )?(?:received|submitted|confirmed|successfully submitted)/i,
  /your application\b.{0,100}?\b(?:received|submitted|confirmed)/i,
  /confirmation of (?:your )?application/i,
  /application confirmation/i,
  /we received your resume/i,
];

const ATS_HOST_PATTERNS = [
  /greenhouse/i,
  /lever\.co/i,
  /myworkdayjobs/i,
  /workday/i,
  /icims/i,
  /smartrecruiters/i,
  /jobvite/i,
  /linkedin\.com/i,
  /naukri\.com/i,
  /instahyre/i,
  /cutshort/i,
  /hirist/i,
  /ashbyhq/i,
];

function normalizeName(value: string | null | undefined) {
  return (value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(inc|llc|ltd|limited|private|technologies|technology|solutions|systems|careers|recruiting|talent|team)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseFrom(from: string | null) {
  const match = from?.match(/^\s*"?([^"<]+)"?\s*<([^>]+)>/);
  const email = match?.[2]?.trim() ?? from?.trim() ?? null;
  const display = match?.[1]?.trim() ?? null;
  const domain = email?.includes("@") ? email.split("@")[1]?.toLowerCase() : null;
  return { email, display, domain };
}

function cleanCompanyCandidate(value: string | null | undefined) {
  const cleaned = (value ?? "")
    .replace(/[<>"]/g, " ")
    .replace(/\b(no-?reply|careers?|recruiting|recruitment|talent|hiring|team|notifications?|support|jobs?)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

function extractCompany(
  subject: string,
  body: string,
  from: ReturnType<typeof parseFrom>,
  knownCompanies: string[],
) {
  for (const company of knownCompanies) {
    const normalized = normalizeName(company);
    if (
      normalized &&
      (normalizeName(subject).includes(normalized) || normalizeName(body.slice(0, 3000)).includes(normalized))
    ) {
      return company;
    }
  }

  const text = `${subject}\n${body.slice(0, 1500)}`;
  const patterns = [
    /\b(?:application|applications?)\s+(?:to|for|at|with)\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4})/,
    /\bthank you for applying to\s+([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,4})/,
    /\b([A-Z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*){0,3})\s*(?::|-|–)\s*(?:your|we|application|confirmation)/,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    const cleaned = cleanCompanyCandidate(match?.[1]);
    if (cleaned) return cleaned;
  }

  return cleanCompanyCandidate(from.display) ?? from.domain ?? null;
}

function extractTitle(subject: string, body: string, knownTitles: string[]) {
  const text = `${subject}\n${body.slice(0, 2000)}`;
  for (const title of knownTitles) {
    if (normalizeName(title).length > 3 && normalizeName(text).includes(normalizeName(title))) {
      return title;
    }
  }

  const patterns = [
    /\bfor\s+(?:the\s+)?([A-Z][\w#+./&'-]*(?:\s+[A-Z][\w#+./&'-]*){0,6})\s+(?:position|role|opportunity|job)\b/,
    /\b(?:position|role)\s*[:\-]\s*([A-Z][\w#+./&'-]*(?:\s+[A-Z][\w#+./&'-]*){0,6})/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) return match[1].trim();
  }
  return null;
}

function detectPortal(url: string | null): JobSource | null {
  if (!url) return null;
  if (/linkedin\.com/i.test(url)) return JobSource.LINKEDIN;
  if (/naukri\.com/i.test(url)) return JobSource.NAUKRI;
  if (/indeed\.com/i.test(url)) return JobSource.INDEED;
  if (/instahyre/i.test(url)) return JobSource.INSTAHYRE;
  if (/cutshort/i.test(url)) return JobSource.CUTSHORT;
  if (/hirist/i.test(url)) return JobSource.HIRIST;
  if (/wellfound|angel\.co/i.test(url)) return JobSource.WELLFOUND;
  return null;
}

function extractPostingUrl(body: string) {
  const urls = body.match(/https?:\/\/[^\s<>"')]+/g) ?? [];
  const cleaned = urls
    .map((url) => url.replace(/[.,;:]+$/, ""))
    .filter((url) => !/unsubscribe|privacy|terms|googleusercontent|google\.com\/url/i.test(url));
  return (
    cleaned.find((url) =>
      /linkedin\.com\/jobs|naukri\.com\/job|myworkdayjobs|greenhouse|lever\.co|icims|workday|jobvite|smartrecruiters|ashbyhq/i.test(
        url,
      ),
    ) ?? null
  );
}

export function isGmailConfirmationCandidate(fromAddress: string | null, subject: string | null) {
  const subjectText = subject ?? "";
  const fromText = fromAddress ?? "";
  if (CONFIRMATION_SUBJECT_PATTERNS.some((pattern) => pattern.test(subjectText))) return true;
  if (!/application|applying|resume|hiring/i.test(subjectText)) return false;
  return ATS_HOST_PATTERNS.some((pattern) => pattern.test(fromText));
}

export async function analyzeGmailMessage(
  userId: string,
  input: GmailDetectionInput,
): Promise<GmailAnalysis> {
  const subject = input.subject ?? "";
  const from = parseFrom(input.fromAddress);
  const candidate = isGmailConfirmationCandidate(input.fromAddress, subject);

  const applications = await prisma.application.findMany({
    where: { userId },
    select: {
      id: true,
      title: true,
      postingUrl: true,
      normalizedPostingUrl: true,
      company: { select: { id: true, name: true, website: true } },
    },
  });

  const companies = await prisma.company.findMany({
    where: { userId },
    select: { id: true, name: true, website: true },
  });

  const detectedCompany = extractCompany(
    subject,
    input.body,
    from,
    companies.map((company) => company.name),
  );
  const detectedTitle = extractTitle(
    subject,
    input.body,
    applications.map((application) => application.title),
  );
  const rawPostingUrl = extractPostingUrl(input.body);
  const postingUrl = rawPostingUrl ? normalizeJobUrl(rawPostingUrl) : null;
  const portal = detectPortal(rawPostingUrl);

  let applicationId: string | null = null;
  let companyId: string | null = null;
  let confidence = candidate ? 45 : 0;
  const autoConfirmEligible = false;
  const notes: string[] = [];

  if (candidate) {
    const normalizedCompany = normalizeName(detectedCompany);
    const normalizedTitle = normalizeName(detectedTitle);

    const urlMatch = postingUrl
      ? applications.find(
          (application) =>
            application.normalizedPostingUrl === postingUrl ||
            normalizeJobUrl(application.postingUrl) === postingUrl,
        )
      : null;

    const exactMatches =
      normalizedCompany && normalizedTitle
        ? applications.filter(
            (application) =>
              normalizeName(application.company.name) === normalizedCompany &&
              normalizeName(application.title) === normalizedTitle,
          )
        : [];
    const uniqueExactMatch = exactMatches.length === 1 ? exactMatches[0] : null;

    const companyMatches = normalizedCompany
      ? applications.filter((application) =>
          normalizeName(application.company.name).includes(normalizedCompany) ||
          normalizedCompany.includes(normalizeName(application.company.name)),
        )
      : [];

    const titleMatches = normalizedTitle
      ? applications.filter((application) =>
          normalizeName(application.title).includes(normalizedTitle) ||
          normalizedTitle.includes(normalizeName(application.title)),
        )
      : [];

    if (urlMatch) {
      applicationId = urlMatch.id;
      companyId = urlMatch.company.id;
      confidence += 20;
      notes.push("Matched by posting URL");
    } else if (uniqueExactMatch) {
      applicationId = uniqueExactMatch.id;
      companyId = uniqueExactMatch.company.id;
      confidence += 20;
      notes.push("Matched by exact company and role");
    } else if (companyMatches.length > 0) {
      const fuzzyMatch = detectedTitle
        ? companyMatches.find((application) =>
            normalizeName(application.title).includes(normalizedTitle),
          )
        : companyMatches.length === 1
          ? companyMatches[0]
          : undefined;
      if (fuzzyMatch) {
        applicationId = fuzzyMatch.id;
        companyId = fuzzyMatch.company.id;
        confidence += 20;
        notes.push("Matched by company and role");
      } else {
        companyId = companyMatches[0].company.id;
        confidence += 10;
        notes.push("Company matched; role unclear");
      }
    } else if (titleMatches.length === 1) {
      applicationId = titleMatches[0].id;
      companyId = titleMatches[0].company.id;
      confidence += 12;
      notes.push("Matched by role only");
    }

    if (normalizedCompany) confidence += 12;
    if (normalizedTitle) confidence += 10;
    if (ATS_HOST_PATTERNS.some((pattern) => pattern.test(from.email ?? ""))) confidence += 5;
    if (CONFIRMATION_SUBJECT_PATTERNS.some((pattern) => pattern.test(subject))) confidence += 5;
  }

  return {
    candidate,
    autoConfirmEligible,
    confidence: Math.min(confidence, 100),
    applicationId,
    companyId,
    detectedCompany,
    detectedTitle,
    postingUrl,
    portal,
    notes: notes.length ? notes.join("; ") : null,
  };
}

export async function createGmailDetection(
  userId: string,
  input: GmailDetectionInput,
  analysis: GmailAnalysis,
) {
  const existing = await prisma.applicationDetection.findUnique({
    where: {
      application_detection_user_message: {
        userId,
        provider: ApplicationDetectionProvider.GMAIL,
        providerMessageId: input.providerMessageId,
      },
    },
    select: { id: true },
  });
  if (existing) return existing;

  try {
    return await prisma.applicationDetection.create({
      data: {
        userId,
        provider: ApplicationDetectionProvider.GMAIL,
        providerMessageId: input.providerMessageId,
        status: ApplicationDetectionStatus.PENDING,
        applicationId: analysis.applicationId,
        companyId: analysis.companyId,
        detectedCompany: analysis.detectedCompany,
        detectedTitle: analysis.detectedTitle,
        postingUrl: analysis.postingUrl,
        portal: analysis.portal,
        confidence: analysis.confidence,
        receivedAt: input.receivedAt,
        notes: analysis.notes,
        metadata: {
          from: input.fromAddress,
          subject: input.subject,
          snippet: input.snippet,
        },
      },
      select: { id: true },
    });
  } catch (error) {
    if (isPrismaUniqueViolation(error)) {
      return prisma.applicationDetection.findUnique({
        where: {
          application_detection_user_message: {
            userId,
            provider: ApplicationDetectionProvider.GMAIL,
            providerMessageId: input.providerMessageId,
          },
        },
        select: { id: true },
      });
    }
    throw error;
  }
}

function isBeforeApplied(status: ApplicationStatus) {
  return (
    status === ApplicationStatus.INTERESTED ||
    status === ApplicationStatus.OPENED ||
    status === ApplicationStatus.PREPARING
  );
}

/**
 * Applies a detection to an application after explicit user review. Email
 * headers and body content are sender-controlled, so no automatic APPLIED
 * transition is performed from Gmail data. No path submits an application externally.
 */
export async function applyGmailDetection({
  userId,
  detectionId,
  mode,
}: {
  userId: string;
  detectionId: string;
  mode: "auto" | "manual";
}) {
  return prisma.$transaction(async (tx) => {
    const detection = await tx.applicationDetection.findFirst({
      where: { id: detectionId, userId },
    });
    if (!detection) return null;
    if (detection.status === ApplicationDetectionStatus.CONFIRMED) return detection;

    let application: Application | null = null;

    if (detection.applicationId) {
      application = await tx.application.findFirst({
        where: { id: detection.applicationId, userId },
      });
    }

    if (!application && detection.postingUrl) {
      const normalized = normalizeJobUrl(detection.postingUrl);
      application = await tx.application.findFirst({
        where: {
          userId,
          OR: [
            { postingUrl: detection.postingUrl },
            ...(normalized ? [{ normalizedPostingUrl: normalized }] : []),
          ],
        },
      });
    }

    let company: Company | null = null;
    if (detection.companyId) {
      company = await tx.company.findFirst({ where: { id: detection.companyId, userId } });
    }
    if (!company && detection.detectedCompany) {
      company = await tx.company.findFirst({
        where: { userId, name: { equals: detection.detectedCompany, mode: "insensitive" } },
      });
    }

    if (!application && company) {
      const candidates = await tx.application.findMany({
        where: { userId, companyId: company.id },
        take: 2,
      });
      if (candidates.length === 1) application = candidates[0];
    }

    if (!application && mode === "manual" && detection.detectedCompany) {
      if (!company) {
        company = await tx.company.create({
          data: {
            userId,
            name: detection.detectedCompany,
            status: CompanyStatus.TARGET,
          },
        });
      }
      application = await tx.application.create({
        data: {
          userId,
          companyId: company.id,
          title: detection.detectedTitle ?? "Application confirmation",
          postingUrl: detection.postingUrl,
          normalizedPostingUrl: normalizeJobUrl(detection.postingUrl),
          portal: detection.portal,
          status: ApplicationStatus.INTERESTED,
          detectionSource: ApplicationDetectionSource.EMAIL_CONFIRMED,
          verificationStatus: ApplicationVerificationStatus.PENDING_REVIEW,
          emailReceivedAt: detection.receivedAt,
        },
      });
    }

    if (!application) {
      if (mode === "auto") return null;
      throw new Error("This email could not be matched to an application. Add the company or application first.");
    }

    const statusChanged = isBeforeApplied(application.status);
    const updated = await tx.application.update({
      where: { id: application.id },
      data: {
        ...(statusChanged ? { status: ApplicationStatus.APPLIED } : {}),
        dateApplied: application.dateApplied ?? detection.receivedAt,
        emailReceivedAt: detection.receivedAt,
        detectionSource:
          mode === "auto"
            ? ApplicationDetectionSource.EMAIL_AUTO
            : ApplicationDetectionSource.EMAIL_CONFIRMED,
        verificationStatus:
          mode === "auto"
            ? ApplicationVerificationStatus.EMAIL_VERIFIED
            : ApplicationVerificationStatus.USER_CONFIRMED,
        updatedAt: new Date(),
      },
    });

    if (statusChanged) {
      await tx.applicationEvent.create({
        data: {
          userId,
          applicationId: updated.id,
          type: ApplicationEventType.MARKED_APPLIED,
          source: mode === "auto" ? ApplicationEventSource.EMAIL_AUTO : ApplicationEventSource.MANUAL,
          oldStatus: application.status,
          newStatus: ApplicationStatus.APPLIED,
          metadata: {
            detectionId: detection.id,
            providerMessageId: detection.providerMessageId,
            mode,
          },
        },
      });
      await tx.activityLog.create({
        data: {
          userId,
          type: ActivityType.APPLICATION_SUBMITTED,
          title: `Applied to ${company?.name ?? "company"}`,
          description: `${updated.title} · Confirmed from ${mode === "auto" ? "Gmail" : "manual review"}`,
          companyId: company?.id ?? updated.companyId,
          applicationId: updated.id,
          metadata: { source: mode === "auto" ? "gmail_detection" : "gmail_detection_review" },
        },
      });
    }

    return tx.applicationDetection.update({
      where: { id: detection.id },
      data: {
        status: ApplicationDetectionStatus.CONFIRMED,
        applicationId: updated.id,
        companyId: company?.id ?? updated.companyId,
        notes: detection.notes,
      },
    });
  });
}
