import { expect, type Page } from "@playwright/test";

export const ADMIN_URL = process.env.ADMIN_URL ?? "http://127.0.0.1:18080";
export const CUSTOMER_URL = process.env.CUSTOMER_URL ?? "http://127.0.0.1:18081";
export const DRIVER_URL = process.env.DRIVER_URL ?? "http://127.0.0.1:18083";

export async function loginAs(
  page: Page,
  baseUrl: string,
  username: string,
  password: string,
): Promise<void> {
  await page.goto(`${baseUrl}/login`);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).not.toHaveURL(/\/login$/);
}

export async function openNav(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: label, exact: true }).click();
}
