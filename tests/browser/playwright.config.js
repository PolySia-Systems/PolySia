import {defineConfig} from "@playwright/test";
export default defineConfig({
  metadata: {sourceRevision:process.env.POLYSIA_TEST_REVISION, project:process.env.POLYSIA_TEST_PROJECT,
             origin:process.env.POLYSIA_TEST_URL, invocation:process.env.POLYSIA_TEST_RUN},
  testDir: ".",
  globalSetup: "./verify-target.js",
  testMatch: "**/*.spec.js",
  forbidOnly: Boolean(process.env.CI),
  failOnFlakyTests: Boolean(process.env.CI),
  timeout: 90000,
  workers: 1,
  use: {channel: process.env.POLYSIA_BROWSER_CHANNEL || undefined, baseURL: process.env.POLYSIA_TEST_URL || "http://127.0.0.1:18767", trace: "retain-on-failure"},
});
