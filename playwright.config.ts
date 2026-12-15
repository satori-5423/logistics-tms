import { defineConfig } from "@playwright/test";

/**
 * Browser end-to-end smoke tests. They expect the seeded dev stack:
 * admin on 18080, customer portal on 18081 and the API on 18082.
 *
 * Run with `nix develop -c npm run test:e2e` after `npm run db:seed`.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    { name: "visual", testMatch: /visual\.spec\.ts/ },
    {
      name: "admin",
      testMatch: /admin\.spec\.ts/,
      use: { storageState: "e2e/.auth/admin.json" },
      dependencies: ["setup"],
    },
    {
      name: "customer",
      testMatch: /customer\.spec\.ts/,
      use: { storageState: "e2e/.auth/customer.json" },
      dependencies: ["setup"],
    },
    {
      name: "finance",
      testMatch: /finance\.spec\.ts/,
      use: { storageState: "e2e/.auth/finance.json" },
      dependencies: ["setup"],
    },
    { name: "public", testMatch: /public\.spec\.ts/ },
  ],
});
