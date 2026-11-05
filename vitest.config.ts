import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // e2e/ contains Playwright specs, not Vitest suites.
    exclude: ["**/node_modules/**", "**/dist/**", "**/.direnv/**", "e2e/**"],
  },
});
