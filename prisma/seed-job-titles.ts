import { PrismaClient } from "@prisma/client";
import { seedJobTitles } from "../src/lib/job-title-seed";

const prisma = new PrismaClient();

seedJobTitles(prisma)
  .then((count) => {
    console.log(`Job title vocabulary ready (${count} roles).`);
  })
  .catch((error) => {
    console.error("Could not seed job titles", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
