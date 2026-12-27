import { execFileSync } from "node:child_process"
import { request, test as base, type Page, type APIRequestContext } from "@playwright/test"
import { sample } from "./observations.ts"
import { verifyOrigin } from "../../tests/host/verify-target.js"

export { expect, type Locator, type Page, type TestInfo, type Request } from "@playwright/test"

// The existing suites exercise the installed API through the real owner boundary.
// No fixture can turn off authentication on a running installation.
type Headers = Record<string, string>
let access: Promise<Headers> | undefined
async function authenticate(url: string): Promise<Headers> {
  const origin = new URL(url).origin
  await verifyOrigin(origin)
  const project = process.env.POLYSIA_TEST_PROJECT!
  const command = ["exec", project + "-app-1", "python", "-m", "polysia.api.owner", "issue"]
  const raw = execFileSync("docker", command, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  })
  const [installation, code] = raw.trim().split(" ")
  const health = await fetch(origin + "/health", { redirect: "error" })
  if (health.status !== 200 || health.headers.get("X-PolySia-Installation") !== installation)
    throw Error("QA console and HTTP installation differ")
  const signIn = await fetch(origin + "/api/sign-in", {
    method: "POST",
    headers: { origin, "Content-Type": "application/json" },
    redirect: "error",
    body: JSON.stringify({ installation, code }),
  })
  if (!signIn.ok) throw Error("QA sign-in refused")
  const session = await signIn.json()
  if (session.installation !== installation || !/^[a-f0-9]{64}$/.test(session.bearer))
    throw Error("QA session unavailable")
  return { Authorization: "Bearer " + session.bearer, "X-PolySia-Installation": installation }
}

export const test = base.extend({
  extraHTTPHeaders: async ({ baseURL }, provide) => {
    if (!process.env.POLYSIA_TEST_URL || process.env.POLYSIA_TEST_FIXTURE) return provide({})
    if (baseURL !== process.env.POLYSIA_TEST_URL) throw Error("Unexpected QA target")
    access ??= authenticate(baseURL)
    await provide(await access)
  },
  context: async ({ context, baseURL }, provide) => {
    if (access) {
      const origin = new URL(baseURL!).origin
      await context.route(
        (url) => url.origin !== origin,
        (route) => route.abort()
      )
    }
    await provide(context)
  },
})

// The public preview runs on a separate port. Never forward the installation headers.
const samples = new WeakMap<Page, Promise<APIRequestContext>>()
export async function sampleRead(page: Page, url: string, options?: { headers: Headers }) {
  if (new URL(url).origin !== sample) throw Error("Unexpected preview URL")
  let pending = samples.get(page)
  if (!pending) {
    const opened = request.newContext({ extraHTTPHeaders: {}, maxRedirects: 0 })
    pending = opened
    samples.set(page, opened)
    page.once("close", () => {
      void opened.then((session) => session.dispose())
    })
  }
  return (await pending).get(url, options)
}
