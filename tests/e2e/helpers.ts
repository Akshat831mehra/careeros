import { PrismaClient } from "@prisma/client";
import { expect, type Page } from "@playwright/test";

/**
 * Clears throttle counters in the dedicated test DB before a scenario that
 * needs a fresh client identity. E2E files run serially and share one IP, so
 * without this the 5/hour signup bucket is exhausted by unrelated tests.
 */
export async function resetRateLimitCounters() {
  const prisma = new PrismaClient();
  try {
    await prisma.rateLimitCounter.deleteMany();
    expect(await prisma.rateLimitCounter.count()).toBe(0);
  } finally {
    await prisma.$disconnect();
  }
}

/** Creates a fresh private workspace through the real signup Server Action. */
export async function signUp(page: Page) {
  await resetRateLimitCounters();

  const suffix = `${Date.now()}${Math.floor(Math.random() * 10_000)}`;
  const name = "E2E User";
  const email = `e2e-${suffix}@careeros.test`;
  const password = "E2E-test-password-123";

  await page.goto("/signup");
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page.getByRole("heading", { name: /E2E/ })).toBeVisible();
  return { name, email };
}
