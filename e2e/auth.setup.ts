import { test as setup } from "@playwright/test";
import { ADMIN_URL, CUSTOMER_URL, loginAs } from "./support.ts";

setup("sign in as admin", async ({ page }) => {
  await loginAs(page, ADMIN_URL, "admin", "Admin#2026");
  await page.context().storageState({ path: "e2e/.auth/admin.json" });
});

setup("sign in as customer", async ({ page }) => {
  await loginAs(page, CUSTOMER_URL, "customer1", "Customer#2026");
  await page.context().storageState({ path: "e2e/.auth/customer.json" });
});

setup("sign in as finance", async ({ page }) => {
  await loginAs(page, ADMIN_URL, "finance", "Finance#2026");
  await page.context().storageState({ path: "e2e/.auth/finance.json" });
});
