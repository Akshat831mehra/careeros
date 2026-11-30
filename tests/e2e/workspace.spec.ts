import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test("a new private workspace renders the dashboard", async ({ page }) => {
  await signUp(page);

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("E2E");
  await expect(page.getByText("Companies", { exact: true }).first()).toBeVisible();
});

test("URL q is the source of truth for list search", async ({ page }) => {
  await signUp(page);

  await page.goto("/companies?q=alpha");
  const search = page.getByPlaceholder("Search companies, industries, locations…");
  await expect(search).toHaveValue("alpha");

  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toHaveValue("");
  await expect(page).not.toHaveURL(/[?&]q=/);
});
