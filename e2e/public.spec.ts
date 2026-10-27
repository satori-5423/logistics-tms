import { expect, test } from "@playwright/test";
import { CUSTOMER_URL } from "./support.ts";

test("anonymous visitor can track a waybill", async ({ page }) => {
  await page.goto(`${CUSTOMER_URL}/track/WB-2026-000001`);
  await expect(page.getByText("WB-2026-000001").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Orders", exact: true })).toHaveCount(0);
});
