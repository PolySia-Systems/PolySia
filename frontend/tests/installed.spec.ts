import { test, expect, type Page } from "@playwright/test"
import * as workspace from "../src/generated/workspace.cjs"
import * as shortlist from "../src/generated/researchShortlist.cjs"
import * as draft from "../src/generated/draft.cjs"

const aspen = "0x" + "1".repeat(40)
const cedar = "0x" + "3".repeat(40)

async function snapshot(page: Page) {
  const response = await page.request.get("/api/workspace", { maxRedirects: 0 })
  expect(response.status()).toBe(200)
  const value: unknown = await response.json()
  if (!workspace.valid(value)) throw Error("Invalid durable snapshot")
  return value
}

test("ordered research survives a denied save and a committed create with a lost reply", async ({
  page,
  context,
}) => {
  expect(process.env.POLYSIA_TEST_EFFECTS).toBe("1")
  const calls: string[] = []
  const peers: Promise<{ ipAddress: string; port: number } | null>[] = []
  page.on("response", (response) => {
    if (response.ok() && new URL(response.url()).pathname.startsWith("/api/")) {
      // A fulfilled interception has no server socket, even if it supplies a valid 200 body.
      peers.push(response.serverAddr())
    }
  })
  page.on("pageerror", (error) => {
    throw error
  })
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith("/api/")) calls.push(path)
  })
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name, exact: typeof name === "string" })
  const check = (name: string) =>
    page.getByRole("checkbox", { name: "Compare " + name, exact: true })
  const initial = await snapshot(page)
  expect([
    initial.revision,
    initial.drafts.length,
    initial.selections.length,
    initial.linked_runs?.length,
  ]).toEqual([0, 0, 0, 0])
  await page.goto("/")
  await check("Aspen").click()
  await button("Next page").click()
  await check("Cedar").click()
  await page
    .getByRole("table")
    .getByRole("button", { name: /Rank by.*Volume/ })
    .click()
  await expect(page).toHaveURL(/sort=volume/)
  await page.goBack()
  await expect(check("Cedar")).toBeChecked()
  await button("Compare 2 selected traders").click()
  const comparison = page.getByRole("dialog")
  await expect(comparison).toContainText(/Aspen.*Cedar/s)
  await expect(comparison).toContainText(/different times/i)
  await expect(comparison.locator("code")).toHaveText([aspen, cedar])
  expect(calls.filter((path) => path === "/api/workspace")).toHaveLength(1)
  const observe = comparison.getByRole("button", { name: "Review wallet standing" }).first()
  await context.setOffline(true)
  await observe.click()
  await expect(comparison).toContainText(/Offline/)
  await context.setOffline(false)
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true)
  expect(calls).not.toContain("/api/explore-wallet")
  await observe.click()
  const saveResearch = comparison.getByRole("button", { name: "Save research" })
  await saveResearch.click()
  await expect(comparison).toContainText(/Saved research verified/)
  expect(calls.filter((path) => path === "/api/explore-wallet")).toHaveLength(1)
  const bookmarked = await snapshot(page)
  expect(bookmarked.selections.map((s) => [s.address, s.revision, s.evidence.address])).toEqual([
    [aspen, 1, aspen],
  ])
  await button("Check budget in Builder").click()
  const result = page.waitForResponse((r) => r.url().endsWith(shortlist.path))
  await button("Assess budget").click()
  const assessment = await result
  expect(assessment.status()).toBe(200)
  expect(assessment.request().headers()["x-polysia-entry-illustrations"]).toBe("1")
  expect(assessment.request().postDataJSON()).toEqual({
    addresses: [aspen, cedar],
    budget_usd: "50.00",
    entry_usd: "5.00",
    policy: "hold_to_resolution",
  })
  const data: unknown = await assessment.json()
  if (!shortlist.valid(data)) throw Error("Invalid assessment")
  expect(data.results.map((r) => [r.address, r.status])).toEqual([
    [aspen, "observed_fit"],
    [cedar, "no_match"],
  ])
  await expect(
    page.getByText("1 observed fit · 1 no match · 0 insufficient evidence")
  ).toBeVisible()
  await expect(page.getByText(/full allowances of 5.00 USD/)).toContainText("10")
  await page
    .getByRole("article")
    .filter({ hasText: aspen })
    .getByRole("button", { name: "Use for draft" })
    .click()
  const name = page.getByLabel("Draft name")
  await name.fill("Weekly check")
  await button("Preview draft").click()
  const save = button("Save inactive draft")
  await expect(save).toBeEnabled()
  expect((await snapshot(page)).drafts).toEqual([])

  // Real input denial at the installed HTTP boundary. No fabricated response.
  await page.route(
    "**/api/draft",
    (route) =>
      route.continue({ headers: { ...route.request().headers(), "content-type": "text/plain" } }),
    { times: 1 }
  )
  const denial = page.waitForResponse((r) => r.url().endsWith(draft.path))
  await save.click()
  expect((await denial).status()).toBe(415)
  await expect(page.getByText(/Request rejected/)).toBeVisible()
  await expect(name).toHaveValue("Weekly check")
  expect((await snapshot(page)).drafts).toEqual([])
  const reads = () => calls.filter((path) => path === workspace.path).length
  const before = reads()

  // Forward once, withhold only the acknowledgement and cross-check in an independent read.
  let committed: draft.Result | undefined
  const gate = Promise.withResolvers<void>()
  await page.route(
    "**/api/draft",
    async (route) => {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
      const body: unknown = await response.json()
      if (response.status() !== 200 || !draft.valid(body)) throw Error("The write did not commit")
      committed = body
      await gate.promise
      await route.abort("connectionreset")
    },
    { times: 1 }
  )
  await save.click()
  try {
    await expect.poll(() => !!committed).toBe(true)
    await expect(save).toBeDisabled()
    await page.setViewportSize({ width: 375, height: 812 })
    await expect(save).toBeDisabled()
    expect((await snapshot(page)).drafts).toEqual([committed])
  } finally {
    gate.resolve()
  }
  await expect(page.getByText(/Readback found the exact inactive draft/)).toBeVisible()
  expect(committed).toMatchObject({
    address: aspen,
    revision: 1,
    name: "Weekly check",
    budget_usd: "50.00",
    entry_usd: "5.00",
    policy: "hold_to_resolution",
  })
  expect(reads()).toBe(before + 1)
  expect(calls.filter((path) => path === draft.path)).toHaveLength(2)
  await page.reload()
  await button("Reopen").click()
  await expect(name).toHaveValue("Weekly check")
  await page.getByLabel(/Total budget/).fill("65")
  await button("Preview draft").click()
  const afterReload = reads()
  await save.click()
  await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
  expect(reads()).toBe(afterReload)
  const final = await snapshot(page)
  expect(final.drafts).toHaveLength(1)
  expect(final.drafts[0]).toMatchObject({
    id: committed?.id,
    address: aspen,
    budget_usd: "65.00",
    revision: 2,
  })
  expect(final.linked_runs).toEqual([])
  expect(final.selections).toEqual(bookmarked.selections)
  expect(calls.filter((path) => path === draft.path)).toHaveLength(3)
  const target = new URL(page.url())
  expect(peers.length).toBeGreaterThan(0)
  for (const peer of await Promise.all(peers)) {
    expect(peer).toEqual({ ipAddress: target.hostname, port: Number(target.port) })
  }
})
