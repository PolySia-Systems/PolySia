import { verifyOrigin } from "../../tests/host/verify-target.js"

export default async function checkTarget() {
  const installed = process.env.POLYSIA_TEST_URL
  if (installed) await verifyOrigin(installed)
  else if (process.env.POLYSIA_TEST_REVISION || process.env.GITHUB_ACTIONS) {
    throw new Error("Missing installed QA target")
  }
}
