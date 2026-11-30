import {
  ApplicationStatus,
  EventType,
  TaskStatus,
  type Application,
  type CalendarEvent,
  type Company,
  type Contact,
  type Outreach,
  type Prisma,
  type Task,
} from "@prisma/client";
import { addDays, endOfDay, isBefore, startOfDay, startOfWeek, subDays, subWeeks } from "date-fns";
import { prisma } from "@/lib/prisma";
import { friendlyDate } from "@/lib/utils";

export {
  APPLICATION_STATUS_LABELS as STATUS_LABELS,
  OUTREACH_STATUS_LABELS,
} from "@/lib/constants";

export type ApplicationWithCompany = Application & {
  company: Pick<Company, "id" | "name">;
};

export type OutreachWithRelations = Outreach & {
  company: Pick<Company, "id" | "name">;
  contact: Pick<Contact, "id" | "fullName">;
};

export const ACTIVE_STATUSES: ApplicationStatus[] = [
  ApplicationStatus.INTERESTED,
  ApplicationStatus.OPENED,
  ApplicationStatus.PREPARING,
  ApplicationStatus.APPLIED,
  ApplicationStatus.HR_CONTACTED,
  ApplicationStatus.RECRUITER_SCREENING,
  ApplicationStatus.TECHNICAL_INTERVIEW,
  ApplicationStatus.MANAGERIAL_INTERVIEW,
  ApplicationStatus.FINAL_INTERVIEW,
];

export const PIPELINE_GROUPS = [
  {
    key: "to-apply",
    label: "To apply",
    statuses: [ApplicationStatus.INTERESTED, ApplicationStatus.OPENED, ApplicationStatus.PREPARING],
    color: "var(--muted)",
  },
  {
    key: "applied",
    label: "Applied",
    statuses: [ApplicationStatus.APPLIED],
    color: "var(--info)",
  },
  {
    key: "screening",
    label: "Screening",
    statuses: [ApplicationStatus.HR_CONTACTED, ApplicationStatus.RECRUITER_SCREENING],
    color: "var(--brand)",
  },
  {
    key: "interviews",
    label: "Interviews",
    statuses: [
      ApplicationStatus.TECHNICAL_INTERVIEW,
      ApplicationStatus.MANAGERIAL_INTERVIEW,
      ApplicationStatus.FINAL_INTERVIEW,
    ],
    color: "var(--warning)",
  },
  {
    key: "offer",
    label: "Offer",
    statuses: [ApplicationStatus.OFFER_RECEIVED],
    color: "var(--success)",
  },
  {
    key: "closed",
    label: "Closed",
    statuses: [ApplicationStatus.REJECTED, ApplicationStatus.WITHDRAWN],
    color: "var(--danger)",
  },
] as const;

export type DashboardData = Awaited<ReturnType<typeof getDashboardData>>;

/**
 * Single focus-progress calculation shared by the dashboard server and UI.
 * Pending items and completed items are counted from the same daily scope so
 * the percentage can never exceed 100%.
 */
export function calculateFocusProgress({
  pendingFollowUps,
  pendingTasks,
  pendingInterviews,
  completedTasks,
  completedEvents,
}: {
  pendingFollowUps: number;
  pendingTasks: number;
  pendingInterviews: number;
  completedTasks: number;
  completedEvents: number;
}) {
  const completed = completedTasks + completedEvents;
  const total = pendingFollowUps + pendingTasks + pendingInterviews + completed;
  return {
    completed,
    total,
    percentage: total ? Math.round((completed / total) * 100) : 0,
  };
}

const NON_RESPONSE_STATUSES: ApplicationStatus[] = [
  ApplicationStatus.INTERESTED,
  ApplicationStatus.OPENED,
  ApplicationStatus.PREPARING,
  ApplicationStatus.APPLIED,
  ApplicationStatus.WITHDRAWN,
];

const FOCUS_EVENT_TYPES: EventType[] = [
  EventType.INTERVIEW,
  EventType.HR_FOLLOW_UP,
  EventType.RECRUITER_FOLLOW_UP,
];

const FOLLOW_UP_TYPES: EventType[] = [EventType.HR_FOLLOW_UP, EventType.RECRUITER_FOLLOW_UP];

const DASHBOARD_LIST_LIMIT = 20;
const DASHBOARD_OVERDUE_LIMIT = 10;
const DASHBOARD_OVERDUE_WINDOW_DAYS = 30;

const applicationInclude = { company: { select: { id: true, name: true } } } satisfies Prisma.ApplicationInclude;
const eventInclude = {
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, fullName: true } },
  application: { select: { id: true, title: true } },
} satisfies Prisma.CalendarEventInclude;
const taskInclude = {
  company: { select: { id: true, name: true } },
  contact: { select: { id: true, fullName: true } },
} satisfies Prisma.TaskInclude;

function uniqueById<T extends { id: string }>(rows: T[]) {
  return Array.from(new Map(rows.map((row) => [row.id, row])).values());
}

export async function getDashboardData(userId: string) {
  const now = new Date();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  const overdueStart = subDays(todayStart, DASHBOARD_OVERDUE_WINDOW_DAYS);

  const weekWindows = Array.from({ length: 7 }, (_, index) => {
    const weekStart = startOfWeek(subWeeks(now, 6 - index), { weekStartsOn: 1 });
    return {
      label: index === 6 ? "This wk" : `W${index + 1}`,
      weekStart,
      weekEnd: addDays(weekStart, 7),
    };
  });
  const weeklyCountsPromise = Promise.all(
    weekWindows.map((week) =>
      prisma.application.count({
        where: { userId, dateApplied: { gte: week.weekStart, lt: week.weekEnd } },
      }),
    ),
  );

  const [
    companies,
    companyCount,
    contactsCount,
    statusGroups,
    submittedCount,
    responseCount,
    recentApplications,
    offerApplication,
    weeklyCounts,
    todayEvents,
    overdueEvents,
    upcomingEvents,
    followUpsDue,
    interviewsScheduledCount,
    todayInterviewCount,
    completedEventsTodayCount,
    todayTasks,
    overdueTasks,
    pendingTasks,
    todayTaskCount,
    completedTasksTodayCount,
    activities,
    recentOutreach,
    resumesCount,
    templatesCount,
  ] = await Promise.all([
    prisma.company.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      take: 8,
    }),
    prisma.company.count({ where: { userId } }),
    prisma.contact.count({ where: { userId } }),
    prisma.application.groupBy({
      by: ["status"],
      where: { userId },
      _count: { _all: true },
    }),
    prisma.application.count({ where: { userId, dateApplied: { not: null } } }),
    prisma.application.count({
      where: {
        userId,
        dateApplied: { not: null },
        status: { notIn: NON_RESPONSE_STATUSES },
      },
    }),
    prisma.application.findMany({
      where: { userId },
      include: applicationInclude,
      orderBy: { updatedAt: "desc" },
      take: DASHBOARD_LIST_LIMIT,
    }),
    prisma.application.findFirst({
      where: { userId, status: ApplicationStatus.OFFER_RECEIVED },
      include: applicationInclude,
      orderBy: { updatedAt: "desc" },
    }),
    weeklyCountsPromise,
    prisma.calendarEvent.findMany({
      where: { userId, completed: false, startAt: { gte: todayStart, lte: todayEnd } },
      include: eventInclude,
      orderBy: { startAt: "asc" },
      take: DASHBOARD_LIST_LIMIT,
    }),
    prisma.calendarEvent.findMany({
      where: { userId, completed: false, startAt: { gte: overdueStart, lt: todayStart } },
      include: eventInclude,
      orderBy: { startAt: "desc" },
      take: DASHBOARD_OVERDUE_LIMIT,
    }),
    prisma.calendarEvent.findMany({
      where: { userId, completed: false, startAt: { gt: now } },
      include: eventInclude,
      orderBy: { startAt: "asc" },
      take: 6,
    }),
    prisma.calendarEvent.findMany({
      where: {
        userId,
        completed: false,
        type: { in: FOLLOW_UP_TYPES },
        startAt: { gte: overdueStart, lte: todayEnd },
      },
      include: eventInclude,
      orderBy: { startAt: "asc" },
      take: DASHBOARD_LIST_LIMIT,
    }),
    prisma.calendarEvent.count({
      where: { userId, completed: false, type: EventType.INTERVIEW, startAt: { gt: now } },
    }),
    prisma.calendarEvent.count({
      where: {
        userId,
        completed: false,
        type: EventType.INTERVIEW,
        startAt: { gte: todayStart, lte: todayEnd },
      },
    }),
    prisma.calendarEvent.count({
      where: {
        userId,
        completed: true,
        type: { in: FOCUS_EVENT_TYPES },
        startAt: { gte: todayStart, lte: todayEnd },
      },
    }),
    prisma.task.findMany({
      where: {
        userId,
        status: { not: TaskStatus.COMPLETED },
        dueDate: { gte: todayStart, lte: todayEnd },
      },
      include: taskInclude,
      orderBy: { dueDate: "asc" },
      take: DASHBOARD_LIST_LIMIT,
    }),
    prisma.task.findMany({
      where: {
        userId,
        status: { not: TaskStatus.COMPLETED },
        dueDate: { gte: overdueStart, lt: todayStart },
      },
      include: taskInclude,
      orderBy: { dueDate: "asc" },
      take: DASHBOARD_OVERDUE_LIMIT,
    }),
    prisma.task.findMany({
      where: { userId, status: { not: TaskStatus.COMPLETED } },
      include: taskInclude,
      orderBy: [{ status: "asc" }, { dueDate: "asc" }],
      take: DASHBOARD_LIST_LIMIT,
    }),
    prisma.task.count({
      where: {
        userId,
        status: { not: TaskStatus.COMPLETED },
        dueDate: { gte: todayStart, lte: todayEnd },
      },
    }),
    prisma.task.count({
      where: {
        userId,
        status: TaskStatus.COMPLETED,
        completedAt: { gte: todayStart, lte: todayEnd },
      },
    }),
    prisma.activityLog.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 8,
    }),
    prisma.outreach.findMany({
      where: { userId, sentAt: { not: null } },
      include: {
        company: { select: { id: true, name: true } },
        contact: { select: { id: true, fullName: true } },
      },
      orderBy: { sentAt: "desc" },
      take: 5,
    }),
    prisma.resume.count({ where: { userId } }),
    prisma.emailTemplate.count({ where: { userId } }),
  ]);

  const statusCount = (status: ApplicationStatus) =>
    statusGroups.find((group) => group.status === status)?._count._all ?? 0;
  const totalApplications = statusGroups.reduce((sum, group) => sum + group._count._all, 0);
  const activeCount = ACTIVE_STATUSES.reduce((sum, status) => sum + statusCount(status), 0);

  const pipeline = PIPELINE_GROUPS.map((group) => {
    const count = (group.statuses as readonly ApplicationStatus[]).reduce(
      (sum, status) => sum + statusCount(status),
      0,
    );
    return {
      ...group,
      count,
      percentage: totalApplications ? Math.round((count / totalApplications) * 100) : 0,
    };
  });

  const weeklyActivity = weekWindows.map((week, index) => ({
    label: week.label,
    count: weeklyCounts[index],
    weekStart: week.weekStart,
  }));

  const focusProgress = calculateFocusProgress({
    pendingFollowUps: followUpsDue.length,
    pendingTasks: todayTaskCount,
    pendingInterviews: todayInterviewCount,
    completedTasks: completedTasksTodayCount,
    completedEvents: completedEventsTodayCount,
  });

  return {
    now,
    companies,
    applications: uniqueById([...(offerApplication ? [offerApplication] : []), ...recentApplications]),
    contactsCount,
    events: uniqueById([...todayEvents, ...upcomingEvents, ...overdueEvents, ...followUpsDue]),
    tasks: uniqueById([...todayTasks, ...overdueTasks, ...pendingTasks]),
    activities,
    recentOutreach,
    resumesCount,
    templatesCount,
    stats: {
      companies: companyCount,
      applications: totalApplications,
      submitted: submittedCount,
      active: activeCount,
      interviews: interviewsScheduledCount,
      offers: statusCount(ApplicationStatus.OFFER_RECEIVED),
      rejections: statusCount(ApplicationStatus.REJECTED),
      contacts: contactsCount,
      responseRate: submittedCount ? Math.round((responseCount / submittedCount) * 100) : 0,
    },
    today: {
      events: todayEvents,
      tasks: todayTasks,
      followUps: followUpsDue,
      interviews: todayEvents.filter((event) => event.type === EventType.INTERVIEW),
      overdue: overdueEvents,
    },
    pendingTasks,
    overdueTasks,
    upcomingEvents,
    pipeline,
    weeklyActivity,
    focusProgress,
  };
}

export async function getNavCounts(userId: string) {
  const now = new Date();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);
  const [applications, contacts, companies, tasks, tasksToday, tasksCompletedToday, followUpsToday] =
    await Promise.all([
      prisma.application.count({ where: { userId } }),
      prisma.contact.count({ where: { userId } }),
      prisma.company.count({ where: { userId } }),
      prisma.task.count({
        where: {
          userId,
          status: { not: TaskStatus.COMPLETED },
          dueDate: { lte: todayEnd },
        },
      }),
      prisma.task.count({
        where: {
          userId,
          status: { not: TaskStatus.COMPLETED },
          dueDate: { gte: todayStart, lte: todayEnd },
        },
      }),
      prisma.task.count({
        where: {
          userId,
          status: TaskStatus.COMPLETED,
          completedAt: { gte: todayStart, lte: todayEnd },
        },
      }),
      prisma.calendarEvent.count({
        where: {
          userId,
          completed: false,
          startAt: { gte: todayStart, lte: todayEnd },
        },
      }),
    ]);

  return {
    applications,
    contacts,
    companies,
    tasks,
    tasksToday,
    tasksCompletedToday,
    followUpsToday,
  };
}

export type DashboardEvent = CalendarEvent & {
  company: { id: string; name: string } | null;
  contact: { id: string; fullName: string } | null;
  application: { id: string; title: string } | null;
};

export type DashboardTask = Task & {
  company: { id: string; name: string } | null;
  contact: { id: string; fullName: string } | null;
};

export async function getTopbarNotifications(userId: string) {
  const now = new Date();
  const todayStart = startOfDay(now);
  const todayEnd = endOfDay(now);

  const [tasks, events] = await Promise.all([
    prisma.task.findMany({
      where: { userId, status: { not: TaskStatus.COMPLETED }, dueDate: { lte: todayEnd } },
      include: { company: { select: { name: true } } },
      orderBy: { dueDate: "asc" },
      take: 4,
    }),
    prisma.calendarEvent.findMany({
      where: {
        userId,
        completed: false,
        startAt: { gte: addDays(todayStart, -7), lte: todayEnd },
      },
      include: { company: { select: { name: true } } },
      orderBy: { startAt: "asc" },
      take: 3,
    }),
  ]);

  const items = [
    ...tasks.map((task) => ({
      id: `task-${task.id}`,
      title: task.title,
      meta: [task.company?.name, task.dueDate && friendlyDate(task.dueDate)].filter(Boolean).join(" · "),
      href: "/tasks",
      kind: "task" as const,
      overdue: Boolean(task.dueDate && isBefore(task.dueDate, todayStart)),
      sortAt: task.dueDate ?? now,
    })),
    ...events.map((event) => ({
      id: `event-${event.id}`,
      title: event.title,
      meta: [event.company?.name, friendlyDate(event.startAt)].filter(Boolean).join(" · "),
      href: "/calendar",
      kind: "event" as const,
      overdue: isBefore(event.startAt, todayStart),
      sortAt: event.startAt,
    })),
  ];

  return items
    .sort((a, b) => a.sortAt.getTime() - b.sortAt.getTime())
    .slice(0, 4)
    .map((item) => ({
      id: item.id,
      title: item.title,
      meta: item.meta,
      href: item.href,
      kind: item.kind,
      overdue: item.overdue,
    }));
}
