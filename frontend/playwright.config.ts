import { sample } from "./tests/observations.ts"
import partitions from "./tests/partitions.json" with { type: "json" }
import { defineConfig } from "@playwright/test"

const installed = process.env.POLYSIA_TEST_URL
const effects = process.env.POLYSIA_TEST_EFFECTS === "1"
const mode =
  process.env.POLYSIA_TEST_SHADOW !== "1"
    ? "research"
    : process.env.POLYSIA_TEST_FIXTURE
      ? "execution"
      : "shadow"
export default defineConfig({
  testDir: "./tests",
  ...(effects
    ? { testMatch: "**/" + partitions[mode] }
    : { testIgnore: Object.values(partitions).map((file) => "**/" + file) }),
  forbidOnly: true,
  failOnFlakyTests: true,
  retries: 0,
  // Isolated browser cases use the same concurrency locally and in CI.
  // Installed effects share a workspace and must stay ordered.
  workers: effects ? 1 : 2,
  fullyParallel: !effects,
  timeout: 50000,
  globalSetup: "./tests/target.mjs",
  reporter: [["list"], ["./tests/required.ts"]],
  use: {
    actionTimeout: 10000,
    baseURL: installed || sample,
    viewport: { width: 1440, height: 980 },
    serviceWorkers: "block",
    // Installed contexts carry an ephemeral owner session in their request headers.
    trace: process.env.GITHUB_ACTIONS && !effects && !installed ? "retain-on-failure" : "off",
  },
  webServer:
    effects || process.env.POLYSIA_SAMPLE_CONTAINER
      ? undefined
      : {
          cwd: "..",
          command:
            (process.platform === "win32" ? "python" : "python3") +
            " -B -m tests.discovery_preview --port " +
            new URL(sample).port,
          url: sample,
          reuseExistingServer: false,
        },
})
