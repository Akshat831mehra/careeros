import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test("theme controls expose group and pressed semantics", async ({ page }) => {
  await signUp(page);
  await page.goto("/settings");

  const group = page.getByRole("group", { name: "Color theme" });
  await expect(group).toBeVisible();
  await expect(group.getByRole("button", { name: /Light/ })).toHaveAttribute("aria-pressed");
  await expect(group.getByRole("button", { name: /Dark/ })).toHaveAttribute("aria-pressed");
  await expect(group.getByRole("button", { name: /System/ })).toHaveAttribute("aria-pressed");
});
