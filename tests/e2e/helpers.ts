import { expect, type Page } from "@playwright/test";

/** Creates a fresh private workspace through the real signup Server Action. */
export async function signUp(page: Page) {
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

  await expect(page.getByRole("heading", { level: 1 })).toContainText("E2E");
  return { name, email };
}
