import { defineConfig } from "@playwright/test";
import { fileURLToPath } from "node:url";
import installed from "./playwright.config.js";

// This test owns its loopback origin and fulfills every request from local fixtures.
export default defineConfig({
  ...installed,
  globalSetup: undefined,
  testMatch: fileURLToPath(new URL("./explore-offline.spec.js", import.meta.url)).replaceAll("\\", "/"),
});
