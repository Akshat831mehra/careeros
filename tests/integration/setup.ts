import { afterAll } from "vitest";
import { configureIntegrationEnv } from "./test-db";

configureIntegrationEnv();

const { prisma } = await import("@/lib/prisma");
const { assertTestDatabaseConnection } = await import("./test-db");

await assertTestDatabaseConnection(prisma);

afterAll(async () => {
  await prisma.$disconnect();
});
