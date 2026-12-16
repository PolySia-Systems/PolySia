import { defineConfig } from "@playwright/test"

const sample = "http://127.0.0.1:18791"
const installed = process.env.POLYSIA_TEST_URL
const effects = process.env.POLYSIA_TEST_EFFECTS === "1"
export default defineConfig({
  testDir: "./tests",
  ...(effects
    ? {
        testMatch:
          process.env.POLYSIA_TEST_SHADOW === "1"
            ? process.env.POLYSIA_TEST_FIXTURE
              ? "**/execution.installed.spec.ts"
              : "**/shadow.installed.spec.ts"
            : "**/installed.spec.ts",
      }
    : { testIgnore: "**/*installed.spec.ts" }),
  forbidOnly: true,
  failOnFlakyTests: true,
  retries: 0,
  workers: effects ? 1 : process.env.GITHUB_ACTIONS ? 2 : 1,
  fullyParallel: !effects,
  timeout: 50000,
  globalSetup: "./tests/target.mjs",
  reporter: [["list"], ["./tests/required.ts"]],
  use: {
    actionTimeout: 10000,
    baseURL: installed || sample,
    viewport: { width: 1440, height: 980 },
    serviceWorkers: "block",
    trace: process.env.GITHUB_ACTIONS && !effects ? "retain-on-failure" : "off",
  },
  webServer:
    effects || process.env.POLYSIA_SAMPLE_CONTAINER
      ? undefined
      : {
          cwd: "..",
          command:
            (process.platform === "win32" ? "python" : "python3") +
            " -B -m tests.discovery_preview --port 18791",
          url: sample,
          reuseExistingServer: false,
        },
})
