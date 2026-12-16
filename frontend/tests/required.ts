import type { FullConfig, Reporter, Suite } from "@playwright/test/reporter"
import { basename } from "node:path"

export default class Required implements Reporter {
  private suite!: Suite
  onBegin(_: FullConfig, suite: Suite) {
    this.suite = suite
  }
  async onEnd() {
    const cases = this.suite.allTests()
    const required =
      process.env.POLYSIA_TEST_EFFECTS === "1"
        ? [
            process.env.POLYSIA_TEST_SHADOW === "1"
              ? process.env.POLYSIA_TEST_FIXTURE
                ? "execution.installed.spec.ts"
                : "shadow.installed.spec.ts"
              : "installed.spec.ts",
          ]
        : [
            "discovery.spec.ts",
            "boundary.spec.ts",
            "journey.spec.ts",
            "editing.spec.ts",
            "operations.spec.ts",
          ]
    if (
      !cases.length ||
      (process.env.GITHUB_ACTIONS &&
        required.some((file) => !cases.some((t) => basename(t.location.file) === file))) ||
      cases.some(
        (t) =>
          t.results.length !== 1 ||
          t.results[0].status !== "passed" ||
          t.expectedStatus !== "passed"
      )
    ) {
      console.error("Graphical cases must each pass on their first run.")
      return { status: "failed" as const }
    }
  }
}
