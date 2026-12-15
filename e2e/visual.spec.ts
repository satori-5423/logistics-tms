import { expect, test } from "@playwright/test";
import { ADMIN_URL, CUSTOMER_URL, DRIVER_URL } from "./support.ts";

const SCREENSHOT = {
  animations: "disabled" as const,
  fullPage: true,
  maxDiffPixelRatio: 0.03,
};

async function openLogin(page: import("@playwright/test").Page, baseUrl: string): Promise<void> {
  await page.addInitScript(() => localStorage.setItem("logistics.language", "en"));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${baseUrl}/login`);
  await expect(page.locator("form")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

test("admin login page visual baseline", async ({ page }) => {
  await openLogin(page, ADMIN_URL);
  await expect(page).toHaveScreenshot("admin-login.png", SCREENSHOT);
});

test("customer login page visual baseline", async ({ page }) => {
  await openLogin(page, CUSTOMER_URL);
  await expect(page).toHaveScreenshot("customer-login.png", SCREENSHOT);
});

test("driver login page visual baseline", async ({ page }) => {
  await openLogin(page, DRIVER_URL);
  await expect(page).toHaveScreenshot("driver-login.png", SCREENSHOT);
});
