import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  timeout: 120_000,
  expect: { timeout: 120_000 },
  workers: 1,
  use: { browserName: "chromium" },
});
