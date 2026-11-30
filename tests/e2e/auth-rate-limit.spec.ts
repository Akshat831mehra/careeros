import { expect, test, type Page } from "@playwright/test";
import { resetRateLimitCounters, signUp } from "./helpers";

const suffix = () => `${Date.now()}${Math.floor(Math.random() * 10_000)}`;

async function fillSignup(page: Page, email: string, password = "E2E-test-password-123") {
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Submit User");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByLabel("Confirm password").fill(password);
}

async function fillLogin(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
}

async function doubleClickSubmit(page: Page) {
  await page.locator("form button[type=submit]").first().evaluate((button) => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
}

async function countActionPosts(page: Page, pathname: string, action: () => Promise<void>) {
  let count = 0;
  const listener = (request: { method: () => string; url: () => string }) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === pathname) count += 1;
  };
  page.on("request", listener);
  try {
    await action();
  } finally {
    page.off("request", listener);
  }
  return count;
}

function loginAlert(page: Page) {
  return page.locator("form").first().getByRole("alert");
}

test("auth screens render with no cooldown or rate-limit error before submission", async ({ page }) => {
  await resetRateLimitCounters();
  await page.goto("/signup");
  await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toBeEnabled();
  await expect(page.getByText("Too many requests")).toHaveCount(0);
  await expect(page.getByText(/Try again in/)).toHaveCount(0);

  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
  await expect(page.getByText("Too many requests")).toHaveCount(0);
  await expect(page.getByText(/Try again in/)).toHaveCount(0);
});

test("invalid signup validation does not trigger a cooldown and preserves values", async ({ page }) => {
  await resetRateLimitCounters();
  await fillSignup(page, `validation-${suffix()}@careeros.test`, "short");

  const posts = await countActionPosts(page, "/signup", async () => {
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.locator("form").first().getByRole("alert")).toContainText(
      "Use at least 8 characters",
    );
  });

  expect(posts).toBe(1);
  await expect(page.getByLabel("Your name")).toHaveValue("Submit User");
  await expect(page.getByLabel("Email address")).toHaveValue(/validation-/);
  await expect(page.getByText("Too many requests")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create account" })).toBeEnabled();
});

test("two legitimate registrations from different emails both succeed", async ({ page }) => {
  await resetRateLimitCounters();
  const first = await signUp(page);
  expect(first.email).toMatch(/^e2e-/);

  await page.context().clearCookies();
  const second = await signUp(page);
  expect(second.email).not.toBe(first.email);
  await expect(page.getByText("Too many requests")).toHaveCount(0);
});

test("a double click on Create Account sends exactly one registration request", async ({ page }) => {
  await resetRateLimitCounters();
  await fillSignup(page, `double-signup-${suffix()}@careeros.test`);

  const posts = await countActionPosts(page, "/signup", async () => {
    await doubleClickSubmit(page);
    await expect(page.getByRole("heading", { name: /Submit/ })).toBeVisible();
  });

  expect(posts).toBe(1);
});

test("a double click on Sign in sends exactly one login request", async ({ page }) => {
  await resetRateLimitCounters();
  const { email } = await signUp(page);
  await page.context().clearCookies();
  await fillLogin(page, email, "E2E-test-password-123");

  const posts = await countActionPosts(page, "/login", async () => {
    await doubleClickSubmit(page);
    await expect(page.getByRole("heading", { name: /E2E/ })).toBeVisible();
  });

  expect(posts).toBe(1);
});

test("genuine repeated failures produce a cooldown and no automatic retry", async ({ page }) => {
  await resetRateLimitCounters();
  const email = `brute-${suffix()}@careeros.test`;
  await fillLogin(page, email, "definitely-wrong-password");

  let posts = 0;
  const listener = (request: { method: () => string; url: () => string }) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/login") posts += 1;
  };
  page.on("request", listener);

  for (let attempt = 0; attempt < 6; attempt += 1) {
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect.poll(() => posts).toBe(attempt + 1);
    await expect(loginAlert(page)).toContainText("We couldn't sign you in");
    await expect(page.getByText("Too many requests")).toHaveCount(0);
  }

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect.poll(() => posts).toBe(7);
  await expect(loginAlert(page)).toContainText("Too many requests");
  await expect(page.getByText(/Try again in/)).toBeVisible();

  // A cooldown is display-only: it must not enqueue retries in the background.
  await page.waitForTimeout(1000);
  expect(posts).toBe(7);
  page.off("request", listener);
});
