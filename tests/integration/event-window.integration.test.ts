import { EventType } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/session", () => ({
  getSessionUserId: async () => session.userId,
}));

import { PATCH as updateEvent } from "@/app/api/events/[id]/route";
import { prisma } from "@/lib/prisma";
import { createTestUser, deleteTestUser } from "./factories";

let userId: string;
let eventId: string;

const startAt = "2026-11-29T10:00:00.000Z";
const originalEndAt = new Date("2026-11-29T11:00:00.000Z");

beforeAll(async () => {
  const user = await createTestUser(prisma);
  userId = user.id;
  session.userId = user.id;
  const event = await prisma.calendarEvent.create({
    data: {
      userId: user.id,
      title: "Window Test Event",
      type: EventType.INTERVIEW,
      startAt: new Date(startAt),
      endAt: originalEndAt,
    },
  });
  eventId = event.id;
});

afterAll(async () => {
  if (userId) await deleteTestUser(prisma, userId);
});

function patch(body: unknown) {
  return updateEvent(
    new Request(`https://careeros.test/api/events/${eventId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: eventId }) },
  );
}

describe("BUG-051 event PATCH window validation", () => {
  it("rejects an end before the stored start without writing", async () => {
    const response = await patch({ endAt: "2026-11-29T09:00:00.000Z" });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "End time must be after the start time" });

    const unchanged = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(unchanged.endAt?.toISOString()).toBe(originalEndAt.toISOString());
  });

  it("accepts a valid end time", async () => {
    const response = await patch({ endAt: "2026-11-29T12:00:00.000Z" });

    expect(response.status).toBe(200);
    const updated = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: eventId } });
    expect(updated.endAt?.toISOString()).toBe("2026-11-29T12:00:00.000Z");
  });
});
