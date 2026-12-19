import { defineConfig } from "@playwright/test"

// Independent discovery must never inherit execution filters or launch a target.
export default defineConfig({
  testDir: ".",
  forbidOnly: true,
  reporter: [["./required.ts", { listing: true }]],
})
