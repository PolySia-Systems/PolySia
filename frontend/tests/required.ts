import type { FullConfig, Reporter, Suite, TestError } from "@playwright/test/reporter"
import { writeFileSync } from "node:fs"

export default class Required implements Reporter {
  private suite!: Suite
  private listing: boolean
  constructor(options: { listing?: boolean } = {}) {
    this.listing = !!options.listing
  }
  onBegin(_: FullConfig, suite: Suite) {
    this.suite = suite
  }
  onError(error: TestError) {
    if (this.listing) console.error(error.message)
  }
  async onEnd() {
    const cases = this.suite.allTests()
    if (
      !cases.length ||
      (!this.listing &&
        cases.some(
          (t) =>
            t.results.length !== 1 ||
            t.results[0].status !== "passed" ||
            t.results[0].retry !== 0 ||
            t.expectedStatus !== "passed"
        ))
    ) {
      console.error("Graphical cases must each pass on their first run.")
      return { status: "failed" as const }
    }
    const report = process.env.POLYSIA_CASES
    if (process.env.GITHUB_ACTIONS && !report) {
      console.error("Use npm run required in CI")
      return { status: "failed" as const }
    }
    if (report)
      writeFileSync(report, JSON.stringify(cases.map((t) => t.titlePath())), { flag: "wx" })
  }
}
