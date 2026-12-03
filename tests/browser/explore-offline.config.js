import { defineConfig } from "@playwright/test";
import installed from "./playwright.config.js";

// This test owns its loopback origin and fulfills every request from local fixtures.
export default defineConfig({
  ...installed,
  globalSetup: undefined,
  testMatch: "**/explore-offline.spec.js",
});
