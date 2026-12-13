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
      process.env.POLYSIA_TEST_EFFECTS === "1" ? "installed.spec.ts" : "discovery.spec.ts"
    if (
      !cases.length ||
      (process.env.GITHUB_ACTIONS && !cases.some((t) => basename(t.location.file) === required)) ||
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
