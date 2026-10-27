import { expect, test } from "@playwright/test";
import { CUSTOMER_URL, openNav } from "./support.ts";

test("customer opens an order and keeps the portal shell on tracking", async ({ page }) => {
  await page.goto(`${CUSTOMER_URL}/orders`);
  await expect(page).toHaveURL(/\/orders$/);
  const order = page.getByText("ORD-2026-000003").first();
  await expect(order).toBeVisible();

  await order.click();
  await expect(page).toHaveURL(/\/orders\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "Proof of delivery", exact: true })).toBeVisible();

  await openNav(page, "Track shipment");
  await expect(page).toHaveURL(/\/track$/);
  await expect(page.getByRole("button", { name: "Orders", exact: true })).toBeVisible();
});
