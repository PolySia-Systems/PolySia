import {defineConfig} from "@playwright/test";
export default defineConfig({
  testDir: ".",
  globalSetup: "./verify-target.js",
  testMatch: "**/*.spec.js",
  timeout: 90000,
  workers: 1,
  use: {channel: process.env.POLYSIA_BROWSER_CHANNEL || undefined, baseURL: process.env.POLYSIA_TEST_URL || "http://127.0.0.1:18767", trace: "retain-on-failure"},
});
