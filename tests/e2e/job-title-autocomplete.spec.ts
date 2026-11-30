import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { seedJobTitles } from "../../src/lib/job-title-seed";
import { signUp } from "./helpers";

test.beforeAll(async () => {
  const prisma = new PrismaClient();
  try {
    await seedJobTitles(prisma);
  } finally {
    await prisma.$disconnect();
  }
});

function roleInput(page: Page, name: string) {
  return page.getByRole("combobox", { name });
}

function roleOption(page: Page, title: string) {
  return page
    .locator('[role="option"]')
    .filter({ hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) })
    .first();
}

function customOption(page: Page, term: string) {
  return page
    .locator('[role="option"]')
    .filter({ hasText: `Use “${term}” as a custom title` })
    .first();
}

async function selectSuggestion(page: Page, inputName: string, query: string, title: string) {
  const input = roleInput(page, inputName);
  await input.fill(query);
  const option = roleOption(page, title);
  await expect(option).toBeVisible();
  await option.click();
  await expect(input).toHaveValue(title);
}

async function createCompany(page: Page, name: string) {
  const response = await page.request.post("/api/companies", { data: { name } });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).company.id as string;
}

test("role API and saved-search autocomplete start at the first character", async ({ page }) => {
  await signUp(page);

  const response = await page.request.get("/api/job-titles/autocomplete?q=d");
  expect(response.ok()).toBeTruthy();
  expect(response.headers()["cache-control"]).toContain("no-store");
  const payload = (await response.json()) as { suggestions?: Array<{ title: string }> };
  expect(payload.suggestions?.map((item) => item.title)).toContain("DevOps Engineer");

  await page.goto("/jobs");
  const input = roleInput(page, "Your Role");
  await input.fill("d");
  await expect(roleOption(page, "DevOps Engineer")).toBeVisible();
  await expect(customOption(page, "d")).toHaveCount(0);

  // Every keystroke refreshes the list; stale "d" suggestions disappear.
  await input.fill("site");
  await expect(roleOption(page, "Site Reliability Engineer")).toBeVisible();
  await expect(roleOption(page, "DevOps Engineer")).toHaveCount(0);

  await input.fill("d");
  await expect(roleOption(page, "DevOps Engineer")).toBeVisible();
  await roleOption(page, "DevOps Engineer").click();
  await expect(input).toHaveValue("DevOps Engineer");

  await page.getByPlaceholder("e.g. John Doe").fill("Autocomplete User");
  await page.getByText("LinkedIn", { exact: true }).click();
  await page.getByRole("button", { name: "Save search" }).click();
  await expect(page.getByText("DevOps Engineer", { exact: true }).first()).toBeVisible();

  // Custom titles appear only after a lookup settles with no real matches.
  await input.fill("zzzzz");
  await expect(customOption(page, "zzzzz")).toBeVisible();
  await customOption(page, "zzzzz").click();
  await expect(input).toHaveValue("zzzzz");
});

test("application form autocomplete supports keyboard navigation and submission", async ({ page }) => {
  const { email } = await signUp(page);
  await createCompany(page, "Autocomplete Co");
  await page.goto("/applications");
  await page.getByRole("button", { name: "Add application" }).click();

  const input = roleInput(page, "Job title");
  await input.fill("devops");
  await expect(roleOption(page, "DevOps Engineer")).toBeVisible();

  await input.press("Escape");
  await expect(page.getByRole("listbox", { name: "Role suggestions" })).toHaveCount(0);

  await input.press("ArrowDown");
  await expect(roleOption(page, "DevOps Engineer")).toBeVisible();
  await input.press("ArrowDown");
  await input.press("ArrowUp");
  await input.press("Enter");
  await expect(input).toHaveValue("DevOps Engineer");

  await page.getByText("Select a company").click();
  await page.getByRole("option", { name: "Autocomplete Co" }).click();
  await page.getByRole("button", { name: "Add application" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    const application = await prisma.application.findFirst({
      where: { userId: user?.id ?? "", title: "DevOps Engineer" },
      select: { title: true },
    });
    expect(application?.title).toBe("DevOps Engineer");
  } finally {
    await prisma.$disconnect();
  }
});

test("profile autocomplete covers headline, current role and comma-separated roles", async ({ page }) => {
  const { email } = await signUp(page);
  await page.goto("/profile");
  await page.getByRole("button", { name: "Edit profile" }).click();

  await selectSuggestion(page, "Professional headline", "d", "DevOps Engineer");
  await selectSuggestion(page, "Current role", "devops", "DevOps Engineer");

  const preferred = roleInput(page, "Preferred roles");
  await selectSuggestion(page, "Preferred roles", "d", "DevOps Engineer");
  await preferred.fill("DevOps Engineer, site");
  await expect(roleOption(page, "Site Reliability Engineer")).toBeVisible();
  await roleOption(page, "Site Reliability Engineer").click();
  await expect(preferred).toHaveValue("DevOps Engineer, Site Reliability Engineer");

  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const prisma = new PrismaClient();
  try {
    const profile = await prisma.candidateProfile.findFirst({
      where: { user: { email } },
      select: { headline: true, currentDesignation: true, preferredRoles: true },
    });
    expect(profile?.headline).toBe("DevOps Engineer");
    expect(profile?.currentDesignation).toBe("DevOps Engineer");
    expect(profile?.preferredRoles).toEqual(["DevOps Engineer", "Site Reliability Engineer"]);
  } finally {
    await prisma.$disconnect();
  }
});

test("contact form designation autocomplete persists the selected title", async ({ page }) => {
  const { email } = await signUp(page);
  await page.goto("/contacts");
  await page.getByRole("button", { name: "Add contact" }).click();

  await page.getByPlaceholder("e.g. Sarah Chen").fill("Autocomplete Contact");
  await selectSuggestion(page, "Designation", "qa", "QA Engineer");
  await page.getByRole("button", { name: "Add contact" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const prisma = new PrismaClient();
  try {
    const contact = await prisma.contact.findFirst({
      where: { user: { email }, fullName: "Autocomplete Contact" },
      select: { designation: true },
    });
    expect(contact?.designation).toBe("QA Engineer");
  } finally {
    await prisma.$disconnect();
  }
});

test("quick add autocomplete covers applications and contact designations", async ({ page }) => {
  const { email } = await signUp(page);
  await createCompany(page, "Quick Add Co");
  await page.goto("/");

  await page.getByRole("button", { name: "New" }).click();
  await page.getByText("Application", { exact: true }).click();
  await selectSuggestion(page, "Job title", "devops", "DevOps Engineer");
  await page.getByText("Select a company").click();
  await page.getByRole("option", { name: "Quick Add Co" }).click();
  await page.getByRole("button", { name: "Add application" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "New" }).click();
  await page.getByText("Contact", { exact: true }).click();
  await page.getByPlaceholder("e.g. Sarah Chen").fill("Quick Add Contact");
  await selectSuggestion(page, "Designation", "site", "Site Reliability Engineer");
  await page.getByRole("button", { name: "Add contact" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    const userId = user?.id ?? "";
    const [application, contact] = await Promise.all([
      prisma.application.findFirst({ where: { userId, title: "DevOps Engineer" }, select: { title: true } }),
      prisma.contact.findFirst({
        where: { userId, fullName: "Quick Add Contact" },
        select: { designation: true },
      }),
    ]);
    expect(application?.title).toBe("DevOps Engineer");
    expect(contact?.designation).toBe("Site Reliability Engineer");
  } finally {
    await prisma.$disconnect();
  }
});
