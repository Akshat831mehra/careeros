import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/session", () => ({
  requireApiUser: async () => ({ id: session.userId }),
}));

import { GET as listSavedSearches } from "@/app/api/saved-searches/route";
import { prisma } from "@/lib/prisma";
import { createTestUser, deleteTestUser } from "./factories";

let userId: string;
const searchIds: string[] = [];

beforeAll(async () => {
  const user = await createTestUser(prisma);
  userId = user.id;
  session.userId = user.id;

  for (let index = 1; index <= 5; index += 1) {
    const record = await prisma.savedSearch.create({
      data: {
        userId: user.id,
        name: `Search ${index}`,
        query: `role ${index}`,
        createdAt: new Date(Date.UTC(2026, 10, index)),
      },
      select: { id: true },
    });
    searchIds.push(record.id);
  }
});

afterAll(async () => {
  if (userId) await deleteTestUser(prisma, userId);
});

describe("BUG-050 saved-search cursor pagination", () => {
  it("returns stable pages without repeats", async () => {
    const firstResponse = await listSavedSearches(
      new Request("https://careeros.test/api/saved-searches?limit=2"),
    );
    const first = await firstResponse.json();

    expect(first.limit).toBe(2);
    expect(first.savedSearches.map((row: { id: string }) => row.id)).toEqual([
      searchIds[4],
      searchIds[3],
    ]);
    expect(first.nextCursor).toBe(searchIds[3]);

    const secondResponse = await listSavedSearches(
      new Request(`https://careeros.test/api/saved-searches?limit=2&cursor=${first.nextCursor}`),
    );
    const second = await secondResponse.json();

    expect(second.savedSearches.map((row: { id: string }) => row.id)).toEqual([
      searchIds[2],
      searchIds[1],
    ]);
    expect(second.nextCursor).toBe(searchIds[1]);

    expect(
      [...first.savedSearches, ...second.savedSearches].map((row: { id: string }) => row.id),
    ).not.toContain(searchIds[0]);
  });
});
