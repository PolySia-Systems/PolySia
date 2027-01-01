import { test, expect } from "./owner.ts"
import type { Page } from "@playwright/test"
import { execFileSync } from "node:child_process"

async function enter(page: Page, fixture: string) {
  await page.goto("/")
  const field = page.getByLabel("Two-minute owner code")
  await field.waitFor()
  const [installation, token] = execFileSync(
    "docker",
    ["exec", fixture, "python", "-m", "polysia.api.owner", "issue"],
    { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }
  )
    .trim()
    .split(" ")
  if (
    !/^[a-f0-9]{16}$/.test(token) ||
    !installation ||
    (await page.locator("#curtain p b").textContent()) !== installation.slice(-8)
  )
    throw Error("QA console and dialog do not match")
  await field.fill(token)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
}

test("a single isolated approval survives lost responses, a partial fill, reconciliation and a stop", async ({
  page,
}) => {
  test.setTimeout(240000)
  const fixture = process.env.POLYSIA_TEST_FIXTURE!
  const project = process.env.POLYSIA_TEST_PROJECT!
  const revision = process.env.POLYSIA_TEST_REVISION!
  expect(fixture).toMatch(/^[a-f0-9]{64}$/)
  expect(project).toBe("polysia-recovery-qa-" + revision.slice(0, 12))
  const inspect = (name: string) =>
    execFileSync(
      "docker",
      ["inspect", "-f", '{{.Image}} {{index .Config.Labels "com.docker.compose.project"}}', name],
      { encoding: "utf8" }
    ).trim()
  const [image, owner] = inspect(fixture).split(" ")
  expect(owner).toBe(project)
  expect(image).toMatch(/^sha256:[a-f0-9]{64}$/)
  expect(inspect(project + "-app-1")).toBe(image + " " + owner)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const confirm = async (action: string) => {
    const dialog = page.getByRole("dialog")
    await expect(dialog).toContainText("Mandate")
    await button("Confirm " + action).click()
    await expect(dialog).toHaveCount(0)
  }
  function deliver(variant: string, identity?: string) {
    // Reuse only the installed image, read-only socket and fixtures. The
    // process creating the synthetic signature has no network interface.
    const receipt = execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "--pull",
        "never",
        "--network",
        "none",
        "--volumes-from",
        fixture + ":ro",
        "-e",
        "PGHOST=/var/run/postgresql",
        "-e",
        "PGDATABASE=polysia",
        "-e",
        "PGUSER=nobody",
        "-e",
        "POLYSIA_ENVIRONMENT_NAME=" + project,
        "-e",
        "POLYSIA_TEST_PROJECT",
        "-e",
        "POLYSIA_TEST_REVISION",
        "-e",
        "POLYSIA_TEST_DATABASE=1",
        "-e",
        "POLYSIA_EXECUTION_MODE=shadow",
        "-e",
        "POLYSIA_LIVE_ENABLED=false",
        image,
        "python",
        "-m",
        "tests.installed_orders",
        variant,
        ...(identity ? [identity] : []),
      ],
      { encoding: "utf8", timeout: 45000 }
    )
    const result = JSON.parse(receipt)
    expect(result.posts).toBe(1)
    execFileSync(
      "docker",
      [
        "exec",
        "-i",
        fixture,
        "python",
        "-c",
        `import json, sys, time
from pathlib import Path
p = Path("/tmp/" + sys.argv[1])
ready = p.with_suffix(".ready")
assert not ready.exists() and not p.with_suffix(".json").exists()
body = sys.stdin.read()
intent = json.loads(body)["intent"]
p.write_text(body)
p.rename(p.with_suffix(".json"))
deadline = time.monotonic() + 10
while not ready.is_file():
    if time.monotonic() >= deadline:
        raise TimeoutError("The installed receipt reader did not acknowledge the fixture")
    time.sleep(.05)
assert ready.read_text() == intent`,
        variant,
      ],
      { input: receipt, timeout: 15000 }
    )
    return result as { intent: string; wallet: string }
  }

  const requests: string[] = []
  await page.setViewportSize({ width: 1280, height: 720 })
  // The synthetic receiver uses the fixed market interval in tests.test_strategy_policy.
  // Keep browser time ticking inside that interval. Server approval checks stay intact.
  await page.clock.install({ time: new Date(1797336000000 + 240000) })
  await enter(page, fixture)
  await expect(page.getByText("Orders and commitments", { exact: true })).toBeVisible()
  const desk = page
    .locator("section.wpanel")
    .filter({ has: page.getByRole("heading", { name: "Orders and commitments", exact: true }) })
  await expect(desk).toContainText("isolated")
  await expect(desk.getByRole("article")).toHaveCount(0)
  await page.getByLabel("Nominal shares").fill("4")
  await page.getByLabel("Limit price").fill("0.50")
  const limit = page.getByLabel("Maximum debit")
  await limit.fill("2.00")
  const review = button("Review purchase")
  const approve = button("Approve purchase · isolated")
  const rejected = page.waitForResponse((r) => r.url().endsWith("/api/order-review"))
  await review.click()
  expect((await rejected).status()).toBeGreaterThanOrEqual(400)
  await expect(desk.getByRole("alert").first()).toBeVisible()
  await expect(approve).toHaveCount(0)
  await limit.fill("2.02")
  await review.click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText(/Nominal size4(?:\.0+)? shares/)
  await expect(dialog).toContainText(/Signed spend2(?:\.0+)? pUSD/)
  await expect(dialog).toContainText(/Limit0\.50* pUSD\/share/)
  await expect(approve).toBeEnabled()
  await button("Discard review").click()
  await expect(approve).toHaveCount(0)
  await review.click()
  const lost = Promise.withResolvers<string>()
  await page.route("**/api/order-approve", async (route) => {
    const intent = route.request().postDataJSON().intent
    requests.push(intent)
    if (requests.length > 1) return route.abort()
    const response = await route.fetch({ maxRetries: 0 })
    expect(response.status()).toBe(200)
    expect((await response.json()).records[0].intent).toBe(intent)
    await route.abort("connectionreset")
    lost.resolve(intent)
  })
  await approve.click()
  const id = await lost.promise
  const bought = deliver("manual", id)
  expect(bought.intent).toBe(id)
  const article = desk.getByRole("article").filter({ hasText: id })
  await expect(article).toContainText(bought.wallet, { timeout: 15000 })
  await expect(article).toContainText("Do not resend", { timeout: 15000 })
  await expect(article).toContainText(/Reserved2\.020* pUSD/)
  await expect(review).toBeDisabled()
  await button("Pause entries").click()
  await confirm("pause")
  await expect(desk).toContainText("Paused")
  await button("Reconcile receipt").click()
  await confirm("reconcile")
  await expect(article).toContainText(/Settled · 2(?:\.0+)? shares/)
  await expect(article).toContainText(/Cost1\.0050* pUSD/)
  await expect(article).toContainText(/Fee0\.0050* pUSD/)
  await expect(article).toContainText(/Reserved0(?:\.0+)? pUSD/)
  await expect(article).toContainText("closed")
  await expect(article).not.toContainText("Do not resend")
  await button("Stop mandate").click()
  await confirm("stop")
  await expect(desk).toContainText("Stopped")
  await expect(desk.getByRole("article")).toHaveCount(1)
  expect(requests).toEqual([id])
})
