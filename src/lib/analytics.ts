import {
  ActivityType,
  ApplicationStatus,
  EventType,
  JobSource,
  OutreachChannel,
  OutreachStatus,
  type ActivityLog,
  type Application,
  type Outreach,
} from "@prisma/client";
import {
  addDays,
  differenceInCalendarDays,
  endOfDay,
  format,
  isAfter,
  parseISO,
  startOfDay,
  startOfWeek,
  subWeeks,
} from "date-fns";
import { JOB_SOURCE_LABELS, OUTREACH_CHANNEL_LABELS } from "@/lib/constants";
import { prisma } from "@/lib/prisma";
import { titleCase } from "@/lib/utils";

export type FunnelStageKey = "to-apply" | "applied" | "screening" | "interviews" | "offer";

export type FunnelStage = {
  key: FunnelStageKey;
  label: string;
  count: number;
  /** Applications currently at this stage or any later stage in the funnel. */
  reached: number;
  /** Reached applications as a percentage of applications that entered at Applied. */
  conversion: number;
  tone: "neutral" | "info" | "brand" | "warning" | "success";
};

export type WeeklyTrendPoint = {
  label: string;
  weekStart: string;
  weekEnd: string;
  count: number;
};

export type SourceRow = {
  key: string;
  label: string;
  kind: "REFERRAL" | "JOB_SOURCE";
  total: number;
  responses: number;
  interviews: number;
  offers: number;
  responseRate: number;
  interviewRate: number;
  offerRate: number;
};

export type OutreachChannelRow = {
  channel: OutreachChannel;
  label: string;
  total: number;
  sent: number;
  replied: number;
  followUpsDue: number;
  replyRate: number;
};

export type AnalyticsData = {
  generatedAt: string;
  summary: {
    applications: number;
    applied: number;
    interviewsReached: number;
    offers: number;
    responseRate: number;
    outreachReplyRate: number;
    currentStreak: number;
    weeklyApplications: number;
  };
  funnel: {
    total: number;
    appliedBase: number;
    closed: number;
    conversionToOffer: number;
    stages: FunnelStage[];
  };
  weekly: {
    points: WeeklyTrendPoint[];
    total: number;
    average: number;
    previousTotal: number;
    growth: number;
  };
  sources: {
    combined: SourceRow[];
    referrals: SourceRow[];
    jobBoards: SourceRow[];
  };
  responseSpeed: {
    averageDays: number | null;
    medianDays: number | null;
    fastestDays: number | null;
    slowestDays: number | null;
    sampleSize: number;
    interviewSamples: number;
    activitySamples: number;
  };
  outreach: {
    total: number;
    sent: number;
    replied: number;
    replyRate: number;
    followUpsDue: number;
    byChannel: OutreachChannelRow[];
  };
  activity: {
    total: number;
    today: number;
    thisWeek: number;
    currentStreak: number;
    longestStreak: number;
    lastActivityAt: string | null;
    daily: Array<{ date: string; count: number }>;
  };
};

const STAGE_META = [
  {
    key: "to-apply",
    label: "To apply",
    rank: 0,
    tone: "neutral",
    statuses: [ApplicationStatus.INTERESTED, ApplicationStatus.PREPARING],
  },
  { key: "applied", label: "Applied", rank: 1, tone: "info", statuses: [ApplicationStatus.APPLIED] },
  {
    key: "screening",
    label: "Screening",
    rank: 2,
    tone: "brand",
    statuses: [ApplicationStatus.HR_CONTACTED, ApplicationStatus.RECRUITER_SCREENING],
  },
  {
    key: "interviews",
    label: "Interviews",
    rank: 3,
    tone: "warning",
    statuses: [
      ApplicationStatus.TECHNICAL_INTERVIEW,
      ApplicationStatus.MANAGERIAL_INTERVIEW,
      ApplicationStatus.FINAL_INTERVIEW,
    ],
  },
  { key: "offer", label: "Offer", rank: 4, tone: "success", statuses: [ApplicationStatus.OFFER_RECEIVED] },
] as const satisfies ReadonlyArray<{
  key: FunnelStageKey;
  label: string;
  rank: number;
  tone: FunnelStage["tone"];
  statuses: readonly ApplicationStatus[];
}>;

const STAGE_RANK = {} as Record<ApplicationStatus, number>;
for (const stage of STAGE_META) {
  for (const status of stage.statuses) STAGE_RANK[status] = stage.rank;
}
STAGE_RANK[ApplicationStatus.REJECTED] = -1;
STAGE_RANK[ApplicationStatus.WITHDRAWN] = -1;

const NON_RESPONSE_STATUSES = new Set<ApplicationStatus>([
  ApplicationStatus.INTERESTED,
  ApplicationStatus.PREPARING,
  ApplicationStatus.APPLIED,
  ApplicationStatus.WITHDRAWN,
]);

const SENT_OUTREACH_STATUSES = new Set<OutreachStatus>([
  OutreachStatus.SENT,
  OutreachStatus.AWAITING_RESPONSE,
  OutreachStatus.REPLIED,
  OutreachStatus.FOLLOW_UP_DUE,
  OutreachStatus.COMPLETED,
]);

const STATUS_CHANGE_ACTIVITIES = new Set<ActivityType>([
  ActivityType.STATUS_UPDATED,
  ActivityType.HR_CONTACTED,
]);

function percentage(numerator: number, denominator: number) {
  return denominator > 0 ? Math.round((numerator / denominator) * 100) : 0;
}

function roundTenth(value: number) {
  return Math.round(value * 10) / 10;
}

function mean(values: number[]) {
  if (!values.length) return null;
  return roundTenth(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
  return roundTenth(value);
}

function hasResponse(status: ApplicationStatus) {
  return !NON_RESPONSE_STATUSES.has(status);
}

function reachedStage(status: ApplicationStatus, rank: number) {
  return STAGE_RANK[status] >= rank;
}

function normalizeJobSource(value: string | null | undefined): JobSource | null {
  if (!value) return null;
  const upper = value.trim().toUpperCase();
  return (Object.values(JobSource) as string[]).includes(upper) ? (upper as JobSource) : null;
}

function toSourceRow(
  key: string,
  label: string,
  kind: SourceRow["kind"],
  apps: Application[],
): SourceRow {
  const total = apps.length;
  const responses = apps.filter((app) => hasResponse(app.status)).length;
  const interviews = apps.filter((app) => reachedStage(app.status, 3)).length;
  const offers = apps.filter((app) => app.status === ApplicationStatus.OFFER_RECEIVED).length;
  return {
    key,
    label,
    kind,
    total,
    responses,
    interviews,
    offers,
    responseRate: percentage(responses, total),
    interviewRate: percentage(interviews, total),
    offerRate: percentage(offers, total),
  };
}

function sortSourceRows(rows: SourceRow[]) {
  return rows.sort(
    (a, b) => b.total - a.total || b.responseRate - a.responseRate || a.label.localeCompare(b.label),
  );
}

function groupBySource<T extends string>(
  apps: Application[],
  getKey: (app: Application) => T | null,
  labelFor: (key: T) => string,
  kind: SourceRow["kind"],
) {
  const groups = new Map<T, Application[]>();
  for (const app of apps) {
    const key = getKey(app);
    if (!key) continue;
    const bucket = groups.get(key) ?? [];
    bucket.push(app);
    groups.set(key, bucket);
  }
  return sortSourceRows(
    [...groups.entries()].map(([key, bucket]) => toSourceRow(key, labelFor(key), kind, bucket)),
  );
}

function wasReplied(outreach: Outreach) {
  return (
    outreach.status === OutreachStatus.REPLIED ||
    Boolean(outreach.responseStatus?.toLowerCase().includes("replied"))
  );
}

function wasSent(outreach: Outreach) {
  return outreach.sentAt !== null || SENT_OUTREACH_STATUSES.has(outreach.status);
}

function isFollowUpDue(outreach: Outreach, dayEnd: Date) {
  if (wasReplied(outreach) || outreach.status === OutreachStatus.COMPLETED) return false;
  if (outreach.status === OutreachStatus.FOLLOW_UP_DUE) return true;
  return Boolean(outreach.nextFollowUp && !isAfter(outreach.nextFollowUp, dayEnd));
}

function dayKey(date: Date) {
  return format(date, "yyyy-MM-dd");
}

/** All values returned here are plain numbers, strings, booleans and arrays. */
export async function getAnalytics(userId: string): Promise<AnalyticsData> {
  const now = new Date();
  const dayEnd = endOfDay(now);
  const weekStart = startOfWeek(now, { weekStartsOn: 1 });

  const [applications, jobCaptures, interviewEvents, activityLogs, outreach] = await Promise.all([
    prisma.application.findMany({ where: { userId } }),
    prisma.jobCapture.findMany({
      where: { userId, applicationId: { not: null } },
      select: { source: true, applicationId: true },
    }),
    prisma.calendarEvent.findMany({
      where: { userId, type: EventType.INTERVIEW, applicationId: { not: null } },
      select: { applicationId: true, startAt: true },
      orderBy: { startAt: "asc" },
    }),
    prisma.activityLog.findMany({ where: { userId }, orderBy: { createdAt: "desc" } }),
    prisma.outreach.findMany({ where: { userId } }),
  ]);

  // ── Pipeline funnel ──────────────────────────────────────────────────
  const appliedBase = applications.filter(
    (app) => app.dateApplied !== null || reachedStage(app.status, 1),
  ).length;
  const stages: FunnelStage[] = STAGE_META.map((stage) => {
    const count = applications.filter((app) =>
      (stage.statuses as readonly ApplicationStatus[]).includes(app.status),
    ).length;
    const reached =
      stage.key === "to-apply"
        ? count
        : stage.key === "applied"
          ? appliedBase
          : applications.filter((app) => reachedStage(app.status, stage.rank)).length;
    return {
      key: stage.key,
      label: stage.label,
      count,
      reached,
      conversion:
        stage.key === "to-apply"
          ? percentage(count, applications.length)
          : percentage(reached, appliedBase),
      tone: stage.tone,
    };
  });
  const interviewsReached = applications.filter((app) => reachedStage(app.status, 3)).length;
  const offers = applications.filter((app) => app.status === ApplicationStatus.OFFER_RECEIVED).length;
  const funnel = {
    total: applications.length,
    appliedBase,
    closed: applications.filter(
      (app) =>
        app.status === ApplicationStatus.REJECTED || app.status === ApplicationStatus.WITHDRAWN,
    ).length,
    conversionToOffer: percentage(offers, appliedBase),
    stages,
  };

  // ── Weekly application trend (8 complete weeks ending this week) ─────
  const windowStart = startOfWeek(subWeeks(weekStart, 7), { weekStartsOn: 1 });
  const points: WeeklyTrendPoint[] = Array.from({ length: 8 }, (_, index) => {
    const start = startOfWeek(subWeeks(weekStart, 7 - index), { weekStartsOn: 1 });
    const end = addDays(start, 7);
    const count = applications.filter(
      (app) => app.dateApplied && !isAfter(start, app.dateApplied) && isAfter(end, app.dateApplied),
    ).length;
    return {
      label: index === 7 ? "This wk" : format(start, "MMM d"),
      weekStart: start.toISOString(),
      weekEnd: end.toISOString(),
      count,
    };
  });
  const weeklyTotal = points.reduce((sum, point) => sum + point.count, 0);
  const previousStart = subWeeks(windowStart, 8);
  const previousTotal = applications.filter(
    (app) =>
      app.dateApplied &&
      !isAfter(previousStart, app.dateApplied) &&
      isAfter(windowStart, app.dateApplied),
  ).length;
  const weekly = {
    points,
    total: weeklyTotal,
    average: roundTenth(weeklyTotal / 8),
    previousTotal,
    growth: previousTotal > 0 ? percentage(weeklyTotal - previousTotal, previousTotal) : 0,
  };

  // ── Source effectiveness ─────────────────────────────────────────────
  const jobSourceByApplication = new Map<string, JobSource>();
  for (const capture of jobCaptures) {
    if (capture.applicationId && !jobSourceByApplication.has(capture.applicationId)) {
      jobSourceByApplication.set(capture.applicationId, capture.source);
    }
  }

  const referrals = groupBySource(
    applications,
    (app) => app.referralSource?.trim() || null,
    (value) => JOB_SOURCE_LABELS[value as JobSource] ?? titleCase(value),
    "REFERRAL",
  );
  const jobBoards = groupBySource(
    applications,
    (app) => jobSourceByApplication.get(app.id) ?? null,
    (source) => JOB_SOURCE_LABELS[source],
    "JOB_SOURCE",
  );

  const combinedGroups = new Map<string, { label: string; kind: SourceRow["kind"]; apps: Application[] }>();
  for (const app of applications) {
    const referral = app.referralSource?.trim() || null;
    const jobSource = jobSourceByApplication.get(app.id) ?? normalizeJobSource(referral);
    let key: string;
    let label: string;
    let kind: SourceRow["kind"];
    if (jobSource) {
      key = `job:${jobSource}`;
      label = JOB_SOURCE_LABELS[jobSource];
      kind = "JOB_SOURCE";
    } else if (referral) {
      key = `referral:${referral.toLowerCase()}`;
      label = titleCase(referral);
      kind = "REFERRAL";
    } else {
      key = "unspecified";
      label = "Unspecified";
      kind = "REFERRAL";
    }
    const group = combinedGroups.get(key) ?? { label, kind, apps: [] };
    group.apps.push(app);
    combinedGroups.set(key, group);
  }
  const combined = sortSourceRows(
    [...combinedGroups.entries()].map(([key, group]) =>
      toSourceRow(key, group.label, group.kind, group.apps),
    ),
  );

  // ── Response speed ───────────────────────────────────────────────────
  const firstInterviewByApplication = new Map<string, Date>();
  for (const event of interviewEvents) {
    if (!event.applicationId) continue;
    const current = firstInterviewByApplication.get(event.applicationId);
    if (!current || event.startAt < current) {
      firstInterviewByApplication.set(event.applicationId, event.startAt);
    }
  }
  const firstStatusChangeByApplication = new Map<string, Date>();
  for (const log of activityLogs) {
    if (!log.applicationId || !STATUS_CHANGE_ACTIVITIES.has(log.type)) continue;
    const current = firstStatusChangeByApplication.get(log.applicationId);
    if (!current || log.createdAt < current) {
      firstStatusChangeByApplication.set(log.applicationId, log.createdAt);
    }
  }

  const responseSamples: number[] = [];
  let interviewSamples = 0;
  let activitySamples = 0;
  for (const app of applications) {
    if (!app.dateApplied) continue;
    const interviewAt = firstInterviewByApplication.get(app.id);
    const statusChangedAt = firstStatusChangeByApplication.get(app.id);
    const respondedAt = interviewAt ?? statusChangedAt;
    if (!respondedAt) continue;
    const days = differenceInCalendarDays(respondedAt, app.dateApplied);
    if (days < 0 || days > 365) continue;
    responseSamples.push(days);
    if (interviewAt) interviewSamples += 1;
    else activitySamples += 1;
  }
  const responseSpeed = {
    averageDays: mean(responseSamples),
    medianDays: median(responseSamples),
    fastestDays: responseSamples.length ? Math.min(...responseSamples) : null,
    slowestDays: responseSamples.length ? Math.max(...responseSamples) : null,
    sampleSize: responseSamples.length,
    interviewSamples,
    activitySamples,
  };

  // ── Outreach health ──────────────────────────────────────────────────
  const sentOutreach = outreach.filter(wasSent);
  const repliedOutreach = outreach.filter(wasReplied);
  const byChannel: OutreachChannelRow[] = Object.values(OutreachChannel).map((channel) => {
    const rows = outreach.filter((item) => item.channel === channel);
    const sent = rows.filter(wasSent).length;
    const replied = rows.filter(wasReplied).length;
    return {
      channel,
      label: OUTREACH_CHANNEL_LABELS[channel],
      total: rows.length,
      sent,
      replied,
      followUpsDue: rows.filter((item) => isFollowUpDue(item, dayEnd)).length,
      replyRate: percentage(replied, sent),
    };
  });
  const outreachSummary = {
    total: outreach.length,
    sent: sentOutreach.length,
    replied: repliedOutreach.length,
    replyRate: percentage(repliedOutreach.length, sentOutreach.length),
    followUpsDue: outreach.filter((item) => isFollowUpDue(item, dayEnd)).length,
    byChannel,
  };

  // ── Activity totals and streaks ──────────────────────────────────────
  const countsByDay = new Map<string, number>();
  for (const log of activityLogs as ActivityLog[]) {
    const key = dayKey(log.createdAt);
    countsByDay.set(key, (countsByDay.get(key) ?? 0) + 1);
  }
  let streakCursor = startOfDay(now);
  if (!countsByDay.has(dayKey(streakCursor))) streakCursor = addDays(streakCursor, -1);
  let currentStreak = 0;
  while (countsByDay.has(dayKey(streakCursor))) {
    currentStreak += 1;
    streakCursor = addDays(streakCursor, -1);
  }
  let longestStreak = 0;
  let run = 0;
  let previousDay: Date | null = null;
  for (const key of [...countsByDay.keys()].sort()) {
    const day = parseISO(key);
    run = previousDay && differenceInCalendarDays(day, previousDay) === 1 ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    previousDay = day;
  }
  const daily = Array.from({ length: 28 }, (_, index) => {
    const date = addDays(startOfDay(now), index - 27);
    return { date: date.toISOString(), count: countsByDay.get(dayKey(date)) ?? 0 };
  });
  const activity = {
    total: activityLogs.length,
    today: countsByDay.get(dayKey(now)) ?? 0,
    thisWeek: activityLogs.filter((log) => !isAfter(weekStart, log.createdAt)).length,
    currentStreak,
    longestStreak,
    lastActivityAt: activityLogs[0]?.createdAt.toISOString() ?? null,
    daily,
  };

  const responseCount = applications.filter((app) => hasResponse(app.status)).length;

  return {
    generatedAt: now.toISOString(),
    summary: {
      applications: applications.length,
      applied: appliedBase,
      interviewsReached,
      offers,
      responseRate: percentage(responseCount, applications.length),
      outreachReplyRate: outreachSummary.replyRate,
      currentStreak,
      weeklyApplications: weeklyTotal,
    },
    funnel,
    weekly,
    sources: { combined, referrals, jobBoards },
    responseSpeed,
    outreach: outreachSummary,
    activity,
  };
}
