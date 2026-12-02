import {defineConfig} from "@playwright/test";
export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.js",
  timeout: 90000,
  workers: 1,
  use: {baseURL: process.env.POLYSIA_TEST_URL || "http://127.0.0.1:18767", trace: "retain-on-failure"},
});
