import {
  ApplicationEventType,
  ApplicationStatus,
  ApplicationVerificationStatus,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/session", () => ({
  getSessionUserId: async () => session.userId,
}));

import { POST as confirmApplication } from "@/app/api/applications/[id]/confirm/route";
import { prisma } from "@/lib/prisma";
import { createTestUser, deleteTestUser } from "./factories";

let applicationId: string;

beforeAll(async () => {
  const user = await createTestUser(prisma);
  session.userId = user.id;
  const company = await prisma.company.create({
    data: { userId: user.id, name: "Confirm Test Company" },
  });
  const application = await prisma.application.create({
    data: {
      userId: user.id,
      companyId: company.id,
      title: "Confirmation Target",
      status: ApplicationStatus.INTERESTED,
      verificationStatus: ApplicationVerificationStatus.UNVERIFIED,
    },
  });
  applicationId = application.id;
});

afterAll(async () => {
  if (session.userId) await deleteTestUser(prisma, session.userId);
});

describe("BUG-023 confirm retry safety", () => {
  it("emits events once and becomes idempotent on retry", async () => {
    const context = { params: Promise.resolve({ id: applicationId }) };
    const request = () =>
      new Request(`https://careeros.test/api/applications/${applicationId}/confirm`, { method: "POST" });

    const first = await confirmApplication(request(), context);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ idempotent: false });

    const afterFirst = await prisma.application.findUniqueOrThrow({ where: { id: applicationId } });
    expect(afterFirst.status).toBe(ApplicationStatus.APPLIED);
    expect(afterFirst.verificationStatus).toBe(ApplicationVerificationStatus.USER_CONFIRMED);
    expect(afterFirst.dateApplied).not.toBeNull();

    const firstEvents = await prisma.applicationEvent.findMany({ where: { applicationId } });
    expect(firstEvents.map((event) => event.type).sort()).toEqual(
      [ApplicationEventType.MARKED_APPLIED, ApplicationEventType.STATUS_CHANGED].sort(),
    );

    const second = await confirmApplication(request(), context);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ idempotent: true });

    const afterSecond = await prisma.applicationEvent.findMany({ where: { applicationId } });
    expect(afterSecond).toHaveLength(firstEvents.length);
  });
});
