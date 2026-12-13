import type { FullConfig, Reporter, Suite } from "@playwright/test/reporter"

export default class Required implements Reporter {
  private suite!: Suite
  onBegin(_: FullConfig, suite: Suite) {
    this.suite = suite
  }
  async onEnd() {
    const cases = this.suite.allTests()
    if (
      !cases.length ||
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
