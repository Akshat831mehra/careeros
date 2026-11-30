import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

export async function createTestUser(prisma: PrismaClient) {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 12);
  return prisma.user.create({
    data: {
      id: `test_${suffix}`,
      name: "Integration Test User",
      email: `integration-${suffix}@careeros.test`,
      passwordHash: "test-only-password-hash",
      profile: { create: {} },
    },
    select: { id: true },
  });
}

export async function deleteTestUser(prisma: PrismaClient, userId: string) {
  await prisma.user.delete({ where: { id: userId } });
}
