import {
  ApplicationStatus,
  CompanyStatus,
  Priority,
  TaskStatus,
} from "@prisma/client";
import { startOfDay } from "date-fns";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDashboardData } from "@/lib/dashboard";
import { prisma } from "@/lib/prisma";
import { createTestUser, deleteTestUser } from "./factories";

let userId: string;
let otherUserId: string;

beforeAll(async () => {
  const [user, otherUser] = await Promise.all([createTestUser(prisma), createTestUser(prisma)]);
  userId = user.id;
  otherUserId = otherUser.id;

  const [company, otherCompany] = await Promise.all([
    prisma.company.create({ data: { userId, name: "Owned Company", status: CompanyStatus.TARGET, priority: Priority.HIGH } }),
    prisma.company.create({
      data: { userId: otherUserId, name: "Other Tenant Company", status: CompanyStatus.TARGET },
    }),
  ]);

  await prisma.application.createMany({
    data: Array.from({ length: 25 }, (_, index) => ({
      userId,
      companyId: company.id,
      title: `Role ${index + 1}`,
      status: index < 5 ? ApplicationStatus.INTERESTED : ApplicationStatus.REJECTED,
      dateApplied: index < 10 ? new Date(Date.now() - index * 24 * 60 * 60 * 1000) : null,
    })),
  });

  await prisma.application.create({
    data: {
      userId: otherUserId,
      companyId: otherCompany.id,
      title: "Foreign Role",
      status: ApplicationStatus.APPLIED,
      dateApplied: new Date(),
    },
  });

  const now = new Date();
  await prisma.task.createMany({
    data: [
      { userId, title: "Pending today", status: TaskStatus.PENDING, dueDate: now },
      { userId, title: "Completed today", status: TaskStatus.COMPLETED, completedAt: now },
    ],
  });
});

afterAll(async () => {
  if (userId) await deleteTestUser(prisma, userId);
  if (otherUserId) await deleteTestUser(prisma, otherUserId);
});

describe("BUG-019/020/021/022 dashboard aggregation", () => {
  it("counts all rows in SQL while bounding rendered lists", async () => {
    const data = await getDashboardData(userId);

    expect(data.stats.applications).toBe(25);
    expect(data.stats.submitted).toBe(10);
    expect(data.stats.responseRate).toBe(50);
    expect(data.applications.length).toBeLessThanOrEqual(21);
    expect(data.companies.every((company) => company.userId === userId)).toBe(true);
    expect(data.applications.every((application) => application.userId === userId)).toBe(true);
    expect(data.events.every((event) => event.userId === userId)).toBe(true);
    expect(data.tasks.every((task) => task.userId === userId)).toBe(true);
  });

  it("shares one bounded focus calculation with the UI", async () => {
    const data = await getDashboardData(userId);

    expect(data.focusProgress).toEqual({ completed: 1, total: 2, percentage: 50 });
    expect(data.focusProgress.percentage).toBeLessThanOrEqual(100);
    expect(data.weeklyActivity).toHaveLength(7);
  });

  it("uses a lower bound for overdue events", async () => {
    const start = startOfDay(new Date());
    const data = await getDashboardData(userId);

    expect(data.today.overdue.every((event) => event.startAt >= start)).toBe(true);
  });
});
