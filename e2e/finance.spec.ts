import { expect, test } from "@playwright/test";
import { ADMIN_URL } from "./support.ts";

test("finance cannot see the audit page", async ({ page }) => {
  await page.goto(`${ADMIN_URL}/dashboard`);
  await expect(page.getByRole("button", { name: "Audit logs", exact: true })).toHaveCount(0);
});
