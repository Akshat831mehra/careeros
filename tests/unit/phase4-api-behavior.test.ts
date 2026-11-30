import {
  ActivityType,
  ApplicationEventSource,
  ApplicationEventType,
  ApplicationStatus,
  ApplicationVerificationStatus,
} from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  userId: "test-user",
  applicationFindFirst: vi.fn(),
  savedSearchFindMany: vi.fn(),
  transaction: vi.fn(),
  applicationUpdate: vi.fn(),
  activityCreate: vi.fn(),
  applicationEventCreate: vi.fn(),
  getSessionUserId: vi.fn(),
  requireApiUser: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    application: { findFirst: mocks.applicationFindFirst },
    savedSearch: { findMany: mocks.savedSearchFindMany },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/session", () => ({
  getSessionUserId: mocks.getSessionUserId,
  requireApiUser: mocks.requireApiUser,
}));

import { POST as confirmPost } from "@/app/api/applications/[id]/confirm/route";
import { GET as savedSearchesGet } from "@/app/api/saved-searches/route";

const context = { params: Promise.resolve({ id: "application-1" }) };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getSessionUserId.mockResolvedValue(mocks.userId);
  mocks.requireApiUser.mockResolvedValue({ id: mocks.userId });
  mocks.applicationUpdate.mockResolvedValue({ id: "application-1" });
  mocks.transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
    callback({
      application: { update: mocks.applicationUpdate },
      activityLog: { create: mocks.activityCreate },
      applicationEvent: { create: mocks.applicationEventCreate },
    }),
  );
});

describe("BUG-023 confirmation idempotency", () => {
  it("does not rewrite an already confirmed application", async () => {
    mocks.applicationFindFirst.mockResolvedValue({
      id: "application-1",
      title: "Engineer",
      companyId: "company-1",
      company: { name: "Example" },
      status: ApplicationStatus.APPLIED,
      dateApplied: new Date("2026-11-29T10:00:00.000Z"),
      verificationStatus: ApplicationVerificationStatus.USER_CONFIRMED,
    });

    const response = await confirmPost(new Request("https://careeros.test/api/applications/application-1/confirm", {
      method: "POST",
    }), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ idempotent: true });
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("emits status and applied events only for a real transition", async () => {
    mocks.applicationFindFirst.mockResolvedValue({
      id: "application-1",
      title: "Engineer",
      companyId: "company-1",
      company: { name: "Example" },
      status: ApplicationStatus.INTERESTED,
      dateApplied: null,
      verificationStatus: ApplicationVerificationStatus.UNVERIFIED,
    });

    const response = await confirmPost(new Request("https://careeros.test/api/applications/application-1/confirm", {
      method: "POST",
    }), context);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ idempotent: false });
    expect(mocks.applicationUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: ApplicationStatus.APPLIED,
          verificationStatus: ApplicationVerificationStatus.USER_CONFIRMED,
        }),
      }),
    );
    expect(mocks.activityCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ type: ActivityType.STATUS_UPDATED }) }),
    );
    expect(mocks.applicationEventCreate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          type: ApplicationEventType.STATUS_CHANGED,
          source: ApplicationEventSource.MANUAL,
        }),
      }),
    );
    expect(mocks.applicationEventCreate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ data: expect.objectContaining({ type: ApplicationEventType.MARKED_APPLIED }) }),
    );
  });

  it("records only a verification update when the status already applied", async () => {
    mocks.applicationFindFirst.mockResolvedValue({
      id: "application-1",
      title: "Engineer",
      companyId: "company-1",
      company: { name: "Example" },
      status: ApplicationStatus.APPLIED,
      dateApplied: new Date("2026-11-28T10:00:00.000Z"),
      verificationStatus: ApplicationVerificationStatus.UNVERIFIED,
    });

    await confirmPost(new Request("https://careeros.test/api/applications/application-1/confirm", {
      method: "POST",
    }), context);

    expect(mocks.activityCreate).not.toHaveBeenCalled();
    expect(mocks.applicationEventCreate).toHaveBeenCalledOnce();
    expect(mocks.applicationEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ type: ApplicationEventType.UPDATED }) }),
    );
  });
});

describe("BUG-050 saved-search pagination", () => {
  it("fetches one extra row and returns the next cursor", async () => {
    mocks.savedSearchFindMany.mockResolvedValue([{ id: "one" }, { id: "two" }, { id: "three" }]);

    const response = await savedSearchesGet(new Request("https://careeros.test/api/saved-searches?limit=2"));
    const body = await response.json();

    expect(mocks.savedSearchFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 3, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
    );
    expect(body).toMatchObject({ nextCursor: "two", limit: 2 });
    expect(body.savedSearches.map((row: { id: string }) => row.id)).toEqual(["one", "two"]);
  });

  it("clamps the limit and applies an exact cursor", async () => {
    mocks.savedSearchFindMany.mockResolvedValue([]);

    const response = await savedSearchesGet(
      new Request("https://careeros.test/api/saved-searches?limit=500&cursor=abc"),
    );
    const body = await response.json();

    expect(mocks.savedSearchFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 101, cursor: { id: "abc" }, skip: 1 }),
    );
    expect(body).toMatchObject({ nextCursor: null, limit: 100 });
  });
});
