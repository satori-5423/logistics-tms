import { expect, test } from "@playwright/test";
import { ADMIN_URL, openNav } from "./support.ts";

test("admin reaches orders, waybills and reports", async ({ page }) => {
  await page.goto(`${ADMIN_URL}/dashboard`);
  await expect(page).toHaveURL(/\/dashboard$/);

  await openNav(page, "Orders");
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByText("ORD-2026-000001").first()).toBeVisible();

  await openNav(page, "Waybills");
  await expect(page).toHaveURL(/\/waybills$/);
  await expect(page.getByText("WB-2026-000001").first()).toBeVisible();

  await openNav(page, "Reports");
  await expect(page).toHaveURL(/\/reporting$/);
  await expect(page.getByRole("heading", { name: "Reports" })).toBeVisible();
  await expect(page.getByLabel("From")).toBeVisible();
});
