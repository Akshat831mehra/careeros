import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test("manual confirmation is idempotent and email verification is system-managed", async ({ page }) => {
  await signUp(page);

  const companyResponse = await page.request.post("/api/companies", {
    data: { name: "E2E Confirm Company", priority: "MEDIUM", status: "TARGET" },
  });
  expect(companyResponse.ok()).toBeTruthy();
  const { company } = (await companyResponse.json()) as { company: { id: string } };

  const applicationResponse = await page.request.post("/api/applications", {
    data: {
      companyId: company.id,
      title: "E2E Confirmation Role",
      workMode: "REMOTE",
      status: "INTERESTED",
      verificationStatus: "UNVERIFIED",
    },
  });
  expect(applicationResponse.ok()).toBeTruthy();
  const { application } = (await applicationResponse.json()) as { application: { id: string } };

  const rejected = await page.request.patch(`/api/applications/${application.id}`, {
    data: { verificationStatus: "EMAIL_VERIFIED" },
  });
  expect(rejected.status()).toBe(400);

  const first = await page.request.post(`/api/applications/${application.id}/confirm`);
  expect(first.ok()).toBeTruthy();
  expect(await first.json()).toMatchObject({ idempotent: false });

  const second = await page.request.post(`/api/applications/${application.id}/confirm`);
  expect(second.ok()).toBeTruthy();
  expect(await second.json()).toMatchObject({ idempotent: true });
});
