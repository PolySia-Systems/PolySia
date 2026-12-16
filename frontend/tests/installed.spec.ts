import { execFileSync } from "node:child_process"
import { AxeBuilder } from "@axe-core/playwright"
import { runs } from "../src/generated/api/sdk.gen.ts"
import operations from "../src/generated/operations.json" with { type: "json" }
import type { Workspace, Shortlist, PersistedDraft } from "../src/generated/api/types.gen.ts"
import { exerciseWorkbench, substitute } from "./substitution.ts"
import { test, expect, type Page } from "@playwright/test"
import * as workspace from "../src/generated/checks/workspace.validator.js"
import * as shortlist from "../src/generated/checks/researchShortlist.validator.js"
import * as draft from "../src/generated/checks/draft.validator.js"

function verified<T>(test: (x: unknown) => boolean, x: unknown): x is T {
  return test(x)
}

const aspen = "0x" + "1".repeat(40)
const cedar = "0x" + "3".repeat(40)

// Drop the first dispatch before it reaches the server. On a deliberate retry,
// optionally deliver that original payload late, ahead of the identical retry.
async function interrupt(page: Page, path: string, late: boolean) {
  const payloads: string[] = []
  await page.route(
    "**/api/" + path,
    async (route) => {
      const body = route.request().postData()!
      payloads.push(body)
      if (payloads.length === 1) return route.abort("connectionreset")
      expect(body).toBe(payloads[0])
      if (late) {
        const first = await route.fetch({
          headers: { ...route.request().headers(), connection: "close" },
          postData: payloads[0],
          maxRetries: 0,
          maxRedirects: 0,
        })
        expect(first.status()).toBe(200)
      }
      await route.continue()
    },
    { times: 2 }
  )
  return payloads
}
// Keep witness reads independent of the sockets used for interrupted writes.
async function snapshot(page: Page) {
  const response = await page.request.get("/api/workspace", {
    headers: { Connection: "close" },
    maxRedirects: 0,
    maxRetries: 0,
  })
  expect(response.status()).toBe(200)
  const value: unknown = await response.json()
  if (!verified<Workspace>(workspace.status200, value)) throw Error("Invalid durable snapshot")
  return value
}

test("ordered research survives a denied save and a committed create with a lost reply", async ({
  page,
  context,
}, info) => {
  expect(process.env.POLYSIA_TEST_EFFECTS).toBe("1")
  const calls: string[] = []
  const peers: Promise<{ ipAddress: string; port: number } | null>[] = []
  context.on("response", (response) => {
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
  await expect(page.getByText(/3 distinct wallets in loaded pages/)).toBeVisible()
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
  expect(calls).not.toContain(operations.exploreWallet.path)
  // Observe the completed read before enabling interception for the interrupted write.
  const observation = page.waitForResponse(
    (response) => new URL(response.url()).pathname === operations.exploreWallet.path
  )
  await observe.click()
  const standing = await observation
  expect(standing.status()).toBe(200)
  expect(new URL(standing.url()).searchParams.get("address")).toBe(aspen)
  const source = await standing.json()
  expect(source.address).toBe(aspen)
  expect(source.observation_id).toBeTruthy()
  const saveResearch = comparison.getByRole("button", { name: "Save research" })
  const bookmarks = await interrupt(page, "selection", true)
  await saveResearch.click()
  const retryBookmark = comparison.getByRole("button", { name: "Retry identical bookmark" })
  await expect(retryBookmark).toBeEnabled()
  await comparison.getByRole("button", { name: "Check saved research" }).click()
  await expect(retryBookmark).toBeEnabled()
  expect((await snapshot(page)).selections).toEqual([])
  expect(bookmarks.length).toBe(1)
  await retryBookmark.click()
  await expect(comparison).toContainText(/Saved research verified/)
  expect(calls.filter((path) => path === operations.exploreWallet.path)).toHaveLength(1)
  expect(bookmarks.length).toBe(2)
  expect(JSON.parse(bookmarks[0]).observation_id).toBe(source.observation_id)
  const bookmarked = await snapshot(page)
  expect(bookmarked.selections[0].evidence.observation_id).toBe(source.observation_id)
  expect(bookmarked.selections.map((s) => [s.address, s.revision, s.evidence.address])).toEqual([
    [aspen, 1, aspen],
  ])
  await button("Check budget in Builder").click()
  const result = page.waitForResponse((r) => r.url().endsWith(operations.researchShortlist.path))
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
  if (!verified<Shortlist>(shortlist.status200, data)) throw Error("Invalid assessment")
  expect(data.results.map((r) => [r.address, r.status])).toEqual([
    [aspen, "observed_fit"],
    [cedar, "no_match"],
  ])
  const mixed = await page.request.post(operations.researchShortlist.path, {
    headers: {
      Origin: new URL(page.url()).origin,
      "X-PolySia-Entry-Illustrations": "1",
      Connection: "close",
    },
    maxRedirects: 0,
    maxRetries: 0,
    data: {
      ...assessment.request().postDataJSON(),
      addresses: [aspen, "0x" + "2".repeat(40), cedar],
    },
  })
  expect(mixed.status()).toBe(200)
  const three: unknown = await mixed.json()
  if (!verified<Shortlist>(shortlist.status200, three)) throw Error("Invalid mixed assessment")
  expect(three.results.map((r) => r.status)).toEqual([
    "observed_fit",
    "insufficient_evidence",
    "no_match",
  ])
  expect([three.eligible, three.unknown, three.excluded]).toEqual([1, 1, 1])
  expect(three.results.map((r) => Boolean(r.entry_quote))).toEqual([true, false, false])
  await expect(
    page.getByText("1 observed fit · 1 no match · 0 insufficient evidence")
  ).toBeVisible()
  await expect(page.getByText(/full allowances of 5.00 USD/)).toContainText("10")
  const fit = page.getByRole("article").filter({ hasText: aspen })
  const facts = fit.getByText("Evidence & limits", { exact: true })
  await facts.click()
  const sample = data.results[0].sample
  if (!sample?.transaction || !sample.shares) throw Error("Missing sampled trade")
  await expect(fit.getByText("Transaction " + sample.transaction, { exact: true })).toBeVisible()
  await expect(fit.getByText("Leader buy · " + sample.shares + " shares at")).toBeVisible()
  await facts.click()
  await fit.getByRole("button", { name: "Use for draft" }).click()
  const name = page.getByLabel("Draft name")
  await name.fill("Weekly check")
  await button("Preview draft").click()
  const save = button("Save inactive draft")
  await expect(save).toBeEnabled()
  expect((await snapshot(page)).drafts).toEqual([])

  // Real input denial at the installed HTTP boundary. No fabricated response.
  const answer = page.locator("#draft-answer")
  const denied = Promise.withResolvers<void>()
  await page.route(
    "**/api/draft",
    async (route) => {
      await denied.promise
      await route.continue({
        headers: { ...route.request().headers(), "content-type": "text/plain" },
      })
    },
    { times: 1 }
  )
  const denial = page.waitForResponse((r) => r.url().endsWith(operations.draft.path))
  await save.press("Enter")
  try {
    await expect(save).toBeDisabled()
    await expect(answer).toBeFocused()
  } finally {
    denied.resolve()
  }
  expect((await denial).status()).toBe(415)
  await expect(page.getByText(/Request rejected/)).toBeVisible()
  await expect(answer).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(save).toBeFocused()
  await expect(name).toHaveValue("Weekly check")
  expect((await snapshot(page)).drafts).toEqual([])
  const reads = () => calls.filter((path) => path === operations.workspace.path).length
  const before = reads()

  // Forward once, withhold only the acknowledgement and cross-check in an independent read.
  let committed: PersistedDraft | undefined
  const gate = Promise.withResolvers<void>()
  await page.route(
    "**/api/draft",
    async (route) => {
      const response = await route.fetch({
        headers: { ...route.request().headers(), connection: "close" },
        maxRedirects: 0,
        maxRetries: 0,
      })
      const body: unknown = await response.json()
      if (response.status() !== 200 || !verified<PersistedDraft>(draft.status200, body))
        throw Error("The write did not commit")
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
  await expect(answer).toBeFocused()
  expect(committed).toMatchObject({
    address: aspen,
    revision: 1,
    name: "Weekly check",
    budget_usd: "50.00",
    entry_usd: "5.00",
    policy: "hold_to_resolution",
  })
  expect(reads()).toBe(before + 1)
  expect(calls.filter((path) => path === operations.draft.path)).toHaveLength(2)
  await page.reload()
  await button("Reopen").click()
  await expect(name).toHaveValue("Weekly check")
  const beforeEquivalent = calls.length
  await page.getByLabel("Per entry · USD", { exact: true }).fill("5")
  await button("Preview draft").click()
  await expect(page.getByText("Server preview")).toBeVisible()
  await expect(save).toBeDisabled()
  await expect(page.getByLabel("Per entry · USD", { exact: true })).toHaveValue("5")
  expect((await snapshot(page)).drafts[0].revision).toBe(1)
  expect(calls.slice(beforeEquivalent)).toEqual([])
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
  expect(calls.filter((path) => path === operations.draft.path)).toHaveLength(3)
  await button("Assess budget").click()
  const retained = await interrupt(page, "selection-budget", false)
  await button("Save budget evidence").click()
  const retryDecision = button("Retry identical decision")
  await expect(retryDecision).toBeEnabled()
  await button("Check saved decision").click()
  await expect(retryDecision).toBeEnabled()
  expect((await snapshot(page)).selections).toEqual(bookmarked.selections)
  expect(retained.length).toBe(1)
  await retryDecision.click()
  await expect(page.getByText(/Decision on file · bookmark/)).toBeVisible()
  expect(retained.length).toBe(2)
  const first = (await snapshot(page)).selections[0]
  expect(first.revision).toBe(2)
  expect(first.first_budget_review).toEqual(first.budget_review)
  expect(first.budget_review?.budget_usd).toBe("65.00")
  await page.getByLabel(/Total budget/).fill("70")
  await button("Assess budget").click()
  const raced = await interrupt(page, "selection-budget", true)
  await button("Save budget evidence").click()
  await expect(retryDecision).toBeEnabled()
  expect((await snapshot(page)).selections[0]).toEqual(first)
  await retryDecision.click()
  await expect(page.getByText(/Decision on file · bookmark revision 3/)).toBeVisible()
  expect(raced.length).toBe(2)
  const changed = (await snapshot(page)).selections[0]
  expect(changed.revision).toBe(3)
  expect(changed.first_budget_review).toEqual(first.budget_review)
  expect(changed.budget_review?.budget_usd).toBe("70.00")
  await button("Discard changes").click()
  await button("Confirm discard").click()
  await button(/Workspace menu/).click()
  await button("Research library").click()
  const summary = page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: "Aspen" })
  await summary.click()
  const checkQuotes = async () => {
    const receipts = page.getByText("Recorded decision", { exact: true }).locator("..")
    await expect(receipts).toHaveCount(2)
    for (const [i, decision] of [changed.first_budget_review, changed.budget_review].entries()) {
      const q = decision?.entry_quote
      if (!q) throw Error("Expected both retained Aspen quotes")
      const receipt = receipts.nth(i)
      await receipt.locator('[data-slot="collapsible-trigger"]').click()
      await expect(receipt).toContainText(
        "Saved ask · " +
          q.ask_usd_per_share +
          " USD/share · " +
          q.ask_depth_shares +
          " shares available"
      )
      await expect(receipt).toContainText("Modeled reserve " + q.reserve_usd + " USD")
      await expect(receipt).toContainText(decision.observation_id)
    }
  }
  await checkQuotes()
  await button("Check for change").click()
  await expect(page.getByText(/no new standing observation|same numerical PnL rank/)).toBeVisible()
  const note = page.getByLabel("Private note")
  await note.fill("Synthetic research note")
  await page.getByRole("checkbox", { name: "Show in saved research" }).click()
  await page.route(
    "**/api/selection-edit",
    (route) =>
      route.continue({
        headers: { ...route.request().headers(), "content-type": "text/plain" },
      }),
    { times: 1 }
  )
  const deniedEdit = page.waitForResponse((r) => r.url().endsWith("/api/selection-edit"))
  await button("Save bookmark changes").click()
  expect((await deniedEdit).status()).toBe(415)
  await expect(page.getByText(/Request rejected/)).toBeVisible()
  expect((await snapshot(page)).selections[0]).toEqual(changed)
  await expect(note).toHaveValue("Synthetic research note")
  await page.route(
    "**/api/selection-edit",
    async (route) => {
      const response = await route.fetch({
        headers: { ...route.request().headers(), connection: "close" },
        maxRetries: 0,
        maxRedirects: 0,
      })
      expect(response.status()).toBe(200)
      await route.abort("connectionreset")
    },
    { times: 1 }
  )
  await button("Save bookmark changes").click()
  await expect(
    page.getByText(/original request cannot be identified.*Confirmed revision 4/)
  ).toBeVisible()
  expect(calls.filter((path) => path === "/api/selection-edit")).toHaveLength(2)
  const hidden = (await snapshot(page)).selections[0]
  expect([hidden.note === "Synthetic research note", hidden.visible]).toEqual([true, false])
  await summary.click()
  await button("Show hidden · 1").click()
  await summary.click()
  await page.getByRole("checkbox", { name: "Show in saved research" }).click()
  await button("Save bookmark changes").click()
  await expect(page.getByText(/Saved. Confirmed revision 5/)).toBeVisible()
  await button(/Workspace menu/).click()
  await button("Settings").click()
  await page.getByLabel("Time zone · IANA").fill("Europe/Helsinki")
  await page.getByRole("combobox", { name: "Default appearance" }).click()
  await page.getByRole("option", { name: "Dark", exact: true }).click()
  const readsBeforeDefaults = reads()
  await button("Save defaults").click()
  await expect(page.getByText(/Saved. Confirmed revision 1\./)).toBeVisible()
  expect(reads()).toBe(readsBeforeDefaults)
  await page.reload()
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  await button(/Workspace menu/).click()
  await button("Research library").click()
  await summary.click()
  await expect(note).toHaveValue("Synthetic research note")
  await checkQuotes()
  const restored = await snapshot(page)
  expect(restored.selections[0].evidence).toEqual(bookmarked.selections[0].evidence)
  expect(restored.selections[0].visible).toBe(true)
  expect(restored.drafts).toEqual(final.drafts)
  // Two real editors. Refresh both independent baselines after the other writer commits.
  const second = await context.newPage()
  await second.goto("/?tool=library")
  const otherRecord = second
    .locator('[data-slot="collapsible-trigger"]')
    .filter({ hasText: "Aspen" })
  await otherRecord.click()
  await note.fill("Synthetic local edit")
  await second.getByRole("checkbox", { name: "Show in saved research" }).click()
  const saveOther = second.getByRole("button", { name: "Save bookmark changes" })
  await saveOther.click()
  await expect(second.getByText(/Saved. Confirmed revision 6/)).toBeVisible()
  await context.setOffline(true)
  await context.setOffline(false)
  await button("Combine independent changes").click()
  await expect(note).toHaveValue("Synthetic local edit")
  await expect(page.getByRole("checkbox", { name: "Show in saved research" })).not.toBeChecked()
  await second.getByLabel("Private note").fill("Synthetic concurrent edit")
  await saveOther.click()
  await expect(second.getByText(/Saved. Confirmed revision 7/)).toBeVisible()
  await context.setOffline(true)
  await context.setOffline(false)
  await expect(page.getByText(/Both edits changed note/)).toBeVisible()
  await expect(note).toHaveValue("Synthetic local edit")
  await button("Keep my conflicting fields").click()
  await page.getByRole("checkbox", { name: "Show in saved research" }).click()
  await button("Save bookmark changes").click()
  await expect(page.getByText(/Saved. Confirmed revision 8/)).toBeVisible()
  await second.close()
  expect((await snapshot(page)).selections[0]).toMatchObject({
    revision: 8,
    visible: true,
    note: "Synthetic local edit",
    evidence: bookmarked.selections[0].evidence,
  })
  await page.setViewportSize({ width: 1440, height: 1000 })
  await button("Discovery").click()
  await button("Find a wallet").click()
  await page.getByLabel(/Name, @handle/).fill("@Birch")
  await button("Find").click()
  await button("Inspect wallet").click()
  const lookup = page.getByRole("dialog", { name: "Find a wallet" })
  await lookup.getByRole("button", { name: "Review wallet standing" }).click()
  await expect(lookup).toContainText("PnL standing")
  await lookup.getByRole("button", { name: "Public profile & positions" }).click()
  const detail = page.waitForResponse((r) => r.url().includes("/api/explore-detail?"))
  await button("Open positions").click()
  expect((await detail).request().headers()["x-polysia-position-identity"]).toBe("1")
  const inspect = button("Inspect market rules")
  const unexpected: string[] = []
  page.on("request", (r) => {
    const target = new URL(r.url())
    if (
      target.pathname === "/fixture-inert" ||
      target.origin !== new URL(page.url()).origin ||
      r.method() !== "GET"
    )
      unexpected.push(target.pathname)
  })
  await inspect.click()
  await expect(page.getByText(/Final test clause/)).toBeVisible()
  await expect(page.getByText(/<img src="\/fixture-inert">/)).toBeVisible()
  await expect(page.locator('img[src="/fixture-inert"]')).toHaveCount(0)
  expect(unexpected).toEqual([])
  expect(
    await page.evaluate(() =>
      JSON.stringify([location.href, history.state, localStorage, sessionStorage])
    )
  ).not.toContain("Synthetic local edit")
  await page.keyboard.press("Escape")
  await expect(inspect).toBeFocused()
  await page.keyboard.press("Escape")
  await lookup.getByRole("button", { name: "Assess this wallet" }).click()
  const single = page.waitForResponse((r) => r.url().endsWith(operations.researchShortlist.path))
  await button("Assess budget").click()
  expect((await single).request().postDataJSON().addresses).toEqual(["0x" + "2".repeat(40)])
  await expect(page.getByText(/1 insufficient evidence/)).toBeVisible()
  await page
    .locator('[data-slot="collapsible-trigger"]')
    .filter({ hasText: "Evidence & limits" })
    .click()
  await expect(page.getByText(/Bid · 0.39 USD.*ask unavailable/)).toBeVisible()
  expect((await snapshot(page)).selections).toHaveLength(1)
  // Substitute only the test layout for a distinct, deliberate edit. Dispatch and
  // storage stay on the installed server, verified by response peers and SQL.
  const beforeLayout = calls.length
  await exerciseWorkbench(page, info, restored.drafts[0])
  const edited = await snapshot(page)
  expect(edited.drafts).toHaveLength(1)
  expect(edited.drafts[0]).toMatchObject({
    id: committed?.id,
    revision: 3,
    address: aspen,
    budget_usd: "65.00",
    entry_usd: "7.25",
  })
  expect(calls.slice(beforeLayout)).toEqual([
    operations.workspace.path,
    "/api/preview",
    operations.draft.path,
  ])
  const target = new URL(page.url())
  // An independent Fetch caller uses the exported directory contract without the UI.
  const options = {
    baseUrl: target.origin,
    redirect: "error",
    cache: "no-store",
    throwOnError: false,
  } as const
  const directory = await runs(options)
  expect(directory.response?.status).toBe(200)
  expect(directory.data).toEqual({ runs: [], next_cursor: null })
  const invalid = await runs({ ...options, query: { cursor: "invalid" } })
  expect(invalid.response?.status).toBe(400)
  expect(invalid.error?.outcome).toBe("refused")
  expect(invalid.error?.diagnostic.reference).toBe(
    invalid.response?.headers.get("X-PolySia-Reference")
  )
  expect(peers.length).toBeGreaterThan(0)
  for (const peer of await Promise.all(peers)) {
    expect(peer).toEqual({ ipAddress: target.hostname, port: Number(target.port) })
  }
})

test("budget-first replacement verifies the inactive save after losing its reply", async ({
  page,
}, info) => {
  const prior = await snapshot(page)
  const name = "Weekly check"
  const before = prior.drafts.map((d) => d.id)
  const committed = Promise.withResolvers<PersistedDraft>()
  const actions: string[] = []
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const sent = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  await page.route(
    "**/api/preview",
    async (route) => {
      const response = await route.fetch()
      sent.resolve()
      await release.promise
      await route.fulfill({ response })
    },
    { times: 1 }
  )
  await page.route(
    "**/api/draft",
    async (route) => {
      const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
      const body: unknown = await response.json()
      if (response.status() !== 200 || !verified<PersistedDraft>(draft.status200, body))
        throw Error("No saved draft")
      committed.resolve(body)
      await route.abort("connectionreset")
    },
    { times: 1 }
  )
  page.on("request", (r) => {
    if (r.method() === "POST") actions.push(new URL(r.url()).pathname)
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await substitute(page, info, "planner")
  await button("Budget planner").click()
  await page.getByLabel("Total budget · USD").fill("50")
  await page.getByLabel(/Public wallet/).fill(aspen)
  await page.getByLabel(/Comparison wallet/).fill(cedar)
  const standing = page.waitForResponse((r) =>
    r.url().includes(operations.exploreWallet.path + "?")
  )
  const result = page.waitForResponse((r) => r.url().endsWith(operations.researchShortlist.path))
  await button("Assess wallet").click()
  const scope = await (await standing).json()
  expect(scope).toMatchObject({
    address: aspen,
    period: "week",
    family: "predictions",
    category: "overall",
    stale: false,
  })
  expect(scope.observation_id).toBeTruthy()
  const response = await result
  expect(response.request().postDataJSON()).toEqual({
    addresses: [aspen, cedar],
    budget_usd: "50.00",
    entry_usd: "5.00",
    policy: "hold_to_resolution",
  })
  const data: unknown = await response.json()
  if (!verified<Shortlist>(shortlist.status200, data)) throw Error("Invalid assessment")
  expect(data.results.map((r) => [r.address, r.status])).toEqual([
    [aspen, "observed_fit"],
    [cedar, "no_match"],
  ])
  await expect(page.getByRole("article")).toContainText(data.results[0].sample!.transaction!)
  await expect(page.getByRole("article")).toContainText(cedar)
  const newSelection = !prior.selections.some((s) => s.address === aspen)
  if (newSelection) await button("Save this wallet").click()
  await expect(page.getByText("Saved wallet · " + aspen)).toBeVisible()
  const selected = await snapshot(page)
  const pick = selected.selections.find((s) => s.address === aspen)!
  expect(pick.evidence.address).toBe(aspen)
  if (newSelection) expect(pick.evidence.observation_id).toBe(scope.observation_id)
  else expect(selected).toEqual(prior)
  const title = page.getByLabel("Draft name")
  await title.fill("Previous title")
  await button("Preview terms").click()
  await sent.promise
  const old = page.waitForResponse("**/api/preview")
  await title.fill(name)
  release.resolve()
  await old
  const save = button("Save inactive draft")
  await expect(save).toHaveCount(0)
  const preview = page.waitForResponse("**/api/preview")
  await button("Preview terms").click()
  const reviewed = await (await preview).json()
  await expect(page.getByText(reviewed.preview, { exact: true })).toBeVisible()
  expect(reviewed.base).toEqual({
    id: expect.any(String),
    revision: 0,
    name,
    address: aspen,
    budget_usd: "50.00",
    entry_usd: "5.00",
    policy: "hold_to_resolution",
  })
  expect(await snapshot(page)).toEqual(selected)
  const request = page.waitForRequest("**/api/draft")
  await save.click()
  expect((await request).postDataJSON()).toEqual({ ...reviewed.base, review: reviewed.review })
  const stored = await committed.promise
  expect(stored).toMatchObject({
    ...reviewed.base,
    revision: 1,
    terms_id: reviewed.terms_id,
    preview: reviewed.preview,
  })
  await expect(page.getByRole("status")).toContainText("Inactive save verified")
  await page.reload()
  await button("Saved plans").click()
  const record = page.getByRole("article").filter({ hasText: stored.id })
  await expect(record).toContainText(stored.preview)
  await expect(record).toContainText("Revision 1")
  await expect(record).toContainText(aspen)
  const after = await snapshot(page)
  expect(after.drafts.filter((d) => !before.includes(d.id))).toEqual([stored])
  expect({ ...after, drafts: after.drafts.filter((d) => before.includes(d.id)) }).toEqual(selected)
  expect(actions).toEqual([
    operations.researchShortlist.path,
    ...(newSelection ? ["/api/selection"] : []),
    "/api/preview",
    "/api/preview",
    "/api/draft",
  ])
  await page.unrouteAll({ behavior: "wait" })
  await page.goto("/?tool=builder")
  await expect(button("Budget planner")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Strategy Builder", exact: true })).toBeVisible()
})

test("disconnected operator fixture recovers a request and verifies a private transfer", async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const id = "c60af032".repeat(4),
    target = "a7d44e23".repeat(5)
  const offer = await (await request.get("/api/release-status")).json()
  expect(offer).toEqual({ id, target, phase: "staged", detail: "Isolated QA offer." })
  const protectedBefore = await snapshot(page)
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST") writes.push(new URL(r.url()).pathname)
  })
  await page.goto("/?tool=operations")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await expect(page.getByText("Proposed revision · " + target)).toBeVisible()
  await expect(page.getByText("Not blocked", { exact: true })).toBeVisible()
  await button("Advanced read limits").click()
  await button("Check operator access").click()
  await expect(
    page.getByText(/restriction · 1 verified on time · 0 late · 0 unverified/)
  ).toBeVisible()
  await page.getByText("Investigate & export diagnostics").click()
  const preview = await page.locator("pre:visible").innerText()
  const diagnostic = page.waitForEvent("download")
  await button("Download this diagnostic").click()
  const local = await diagnostic
  const diagnosticBytes = await (
    await import("node:fs/promises")
  ).readFile(await local.path(), "utf8")
  expect(JSON.parse(diagnosticBytes)).toEqual(JSON.parse(preview))
  const reads = JSON.parse(diagnosticBytes).public_reads
  expect(reads.deliveries).toContainEqual(
    expect.objectContaining({ workload: "restriction", valid_on_time: 1, late: 0, unverified: 0 })
  )
  expect(reads.routes).toContainEqual(
    expect.objectContaining({ route: "restriction", successes: 1, attempts: 1 })
  )
  expect(diagnosticBytes).not.toMatch(
    /Synthetic local edit|0x[0-9a-f]{40}|private note|192\.0\.2\.1/i
  )
  await local.delete()
  expect(writes).toEqual([])
  await page.getByText("Private backup", { exact: true }).click()
  const response = page.waitForResponse("**/operations/backup")
  await button("Receive and verify backup").click()
  const transfer = await response
  expect(transfer.request().postDataBuffer()).toBeNull()
  expect(transfer.status()).toBe(200)
  const download = page.waitForEvent("download")
  await button("Download verified file").click()
  const file = await download
  const hash = (await import("node:crypto")).createHash("sha256")
  let count = 0
  for await (const chunk of await file.createReadStream()) {
    hash.update(chunk)
    count += chunk.length
  }
  expect(count).toBeGreaterThan(0)
  expect(count).toBeLessThan(268435456)
  expect(transfer.headers()["content-length"]).toBe(String(count))
  const digest = hash.digest("hex")
  expect(transfer.headers()["x-backup-sha256"]).toBe(digest)
  expect(file.suggestedFilename()).toBe("polysia-" + digest + ".sql")
  await expect(page.getByText("SHA-256 · " + digest)).toBeVisible()
  await expect(page.getByText(/cannot confirm the file/)).toBeVisible()
  await file.delete()
  await button("Discard local copy").click()
  await button("Review staged release").click()
  await expect(
    page.getByText("Request " + target + " on " + process.env.POLYSIA_TEST_PROJECT + "?")
  ).toBeVisible()
  const accepted = page.waitForResponse("**/api/release-request")
  await button("Request staged release").click()
  const result = await accepted
  expect(result.request().postDataJSON()).toEqual({ id })
  expect(result.status()).toBe(200)
  expect(await result.json()).toMatchObject({ id, target, phase: "requested" })
  await page.context().close()
  const reopened = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } })
  reopened.on("request", (r) => {
    if (r.method() === "POST") writes.push(new URL(r.url()).pathname)
  })
  await reopened.goto("/?tool=operations")
  await expect(reopened.getByText("Release · requested")).toBeVisible()
  await expect(reopened.getByText("Proposed revision · " + target)).toBeVisible()
  await expect(reopened.getByText("Request staged release")).toHaveCount(0)
  expect(await snapshot(reopened)).toEqual(protectedBefore)
  expect(writes).toEqual(["/operations/backup", "/api/release-request"])
  await reopened.close()
})

test("scoped account sections reject swapped balances and recover without a new grant", async ({
  page,
  browser,
  baseURL,
}) => {
  const before = await snapshot(page)
  const effects: string[] = []
  const action = (name: string) => page.getByRole("button", { name, exact: true })
  page.on("request", (r) => {
    if (r.method() === "POST" && !r.url().endsWith("/api/account-section"))
      effects.push(new URL(r.url()).pathname)
  })
  await page.goto("/?tool=wallets")
  await action("Connect account").click()
  let lostHistory = 0
  await page.route("**/api/account-section", async (route) => {
    if (route.request().postDataJSON().section !== "history") return route.continue()
    lostHistory++
    await route.abort("timedout")
  })
  await action("Allow simulated reading · Harbor 1").click()
  await expect(page.getByText("4.60 pUSD", { exact: true })).toBeVisible()
  await expect(page.getByText(/History missing/)).toBeVisible()
  await expect(page.getByText(/2.00 shares · asset 12/)).toBeVisible()
  expect(lostHistory).toBe(1)
  await expect(page.getByText("4.60 pUSD", { exact: true })).toBeVisible()
  await expect(page.getByText("1.25 shares committed to sell · asset 12")).toBeVisible()
  await expect(page.getByText("0.25 shares committed to sell · asset 45")).toBeVisible()
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
  expect(audit.violations).toEqual([])
  await action("4 open orders").click()
  await expect(page.getByText(/Buy · 2 of 3 shares filled/)).toBeVisible()
  await page.unroute("**/api/account-section")
  for (const width of [1920, 1440, 1024, 728, 390, 375, 320]) {
    await page.setViewportSize({ width, height: width === 1920 ? 1080 : 812 })
    if (process.env.GITHUB_ACTIONS && (width === 1440 || width === 390)) {
      await page.screenshot({
        path: process.env.RUNNER_TEMP + "/account-" + width + ".png",
        animations: "disabled",
        mask: [
          page.locator("code, bdi"),
          page.locator("p").filter({ hasText: /^(Session|Request) / }),
        ],
      })
    }
    await expect(page.getByText("4.60 pUSD", { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    )
  }
  await action("Harbor 2").click()
  await expect(page.getByText("4.60 pUSD", { exact: true })).toHaveCount(0)
  await action("Allow simulated reading · Harbor 2").click()
  await expect(page.getByText("1.60 pUSD", { exact: true })).toBeVisible()
  await expect(page.getByText(/History missing/)).toBeVisible()
  const seen = new Set<string>()
  await page.route("**/api/account-section", async (route) => {
    if (route.request().postDataJSON().section !== "funds") return route.continue()
    const response = await route.fetch()
    const data = await response.json()
    if (data.section === "funds") {
      seen.add(data.wallet)
      data.balance = data.wallet === aspen ? "2.00" : "5.00"
      data.available = data.wallet === aspen ? "1.60" : "4.60"
    }
    await route.fulfill({ response, json: data })
  })
  for (const id of [1, 2]) {
    await action("Harbor " + id).click()
    await expect(page.getByText(/Private readings unavailable/)).toBeVisible()
    await expect(page.getByText(/^[14]\.60 pUSD$/)).toHaveCount(0)
  }
  expect(seen.size).toBe(2)
  await page.unroute("**/api/account-section")
  for (const [status, name] of [
    [401, "Harbor 1"],
    [403, "Harbor 2"],
    [409, "Harbor 1"],
    [200, "Harbor 2"],
    [200, "Harbor 1"],
  ] as const) {
    const arrived = Promise.withResolvers<void>()
    await page.route("**/api/account-section", async (route) => {
      const section = route.request().postDataJSON().section
      if (section === "positions") arrived.resolve()
      if (section !== "history") return route.continue()
      await arrived.promise
      if (status === 200) {
        const response = await route.fetch()
        const data = await response.json()
        expect(data.section).toBe("history")
        data.wallet = name === "Harbor 2" ? "unverified" : "0x" + "2".repeat(40)
        return route.fulfill({ response, json: data })
      }
      await route.fulfill({
        status,
        contentType: status === 409 ? "application/json" : "text/plain",
        body: status === 409 ? "{}" : "denied",
      })
    })
    await action(name).click()
    await expect(page.getByText(/Private readings unavailable/)).toBeVisible()
    await expect(page.getByText(/^[14]\.60 pUSD$|2\.00 shares · asset 12/)).toHaveCount(0)
    await page.unroute("**/api/account-section")
  }
  await action("Harbor 2").click()
  await expect(page.getByText("1.60 pUSD", { exact: true })).toBeVisible()
  await action("Harbor 1").click()
  await expect(page.getByText("4.60 pUSD", { exact: true })).toBeVisible()
  await expect(page.getByText(/2.00 shares · asset 12/)).toBeVisible()
  await page.context().setOffline(true)
  await expect(page.getByText(/Private values hidden/)).toBeVisible()
  await expect(page.getByText("4.60 pUSD", { exact: true })).toHaveCount(0)
  await page.context().setOffline(false)
  await expect(page.getByText("4.60 pUSD", { exact: true })).toBeVisible()
  await action("Pause reading").click()
  await expect(page.getByText(/Harbor 1 · Reading paused/)).toBeVisible()
  await page.route("**/api/connection", async (route) => {
    const response = await route.fetch({ maxRetries: 0 })
    expect(response.status()).toBe(200)
    await route.abort("connectionreset")
  })
  await action("Revoke read access").click()
  await expect(page.getByText(/Harbor 1 · revoked/)).toBeVisible()
  expect(effects).toEqual(Array(4).fill("/api/connection"))
  await page.close()
  const other = await browser.newPage({ baseURL })
  await other.goto("/?tool=wallets")
  await other.getByRole("button", { name: "Connect account" }).click()
  await expect(other.getByText(/Harbor 1 · revoked/)).toBeVisible()
  await other.getByRole("button", { name: "Harbor 2", exact: true }).click()
  await expect(other.getByText("1.60 pUSD", { exact: true })).toBeVisible()
  expect(await snapshot(other)).toEqual(before)
  await other.close()
})

test("operator preview, navigation and lost limit reply preserve one revision", async ({
  page,
}) => {
  const id = process.env.POLYSIA_TEST_FIXTURE
  if (!id || !/^[a-f0-9]{64}$/.test(id)) throw Error("Missing isolated test fixture")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const observed = execFileSync(
    "docker",
    [
      "exec",
      id,
      "python",
      "-c",
      "from tests.qa_database import database_enabled; import os; assert database_enabled('POLYSIA_TEST_DATABASE'); print(os.environ['POLYSIA_TEST_PROJECT'],os.environ['POLYSIA_TEST_REVISION'])",
    ],
    { encoding: "utf8" }
  )
  expect(observed.trim()).toBe(
    process.env.POLYSIA_TEST_PROJECT + " " + process.env.POLYSIA_TEST_REVISION
  )
  const host = (...args: string[]) =>
    JSON.parse(
      execFileSync(
        "docker",
        ["exec", id, "python", "-m", "polysia.read_operator", ...args, "--json"],
        { encoding: "utf8", timeout: 15000 }
      )
    )
  const before = host("inspect")
  const writes: string[] = []
  await page.goto("/?tool=operations")
  await button("Advanced read limits").click()
  const key = (await page.locator("code").filter({ hasText: "fingerprint" }).innerText())
    .split(" ")
    .at(-1)
  if (!key || !/^[a-f0-9]{64}$/.test(key)) throw Error("Missing fingerprint")
  await expect(page.getByLabel(/Request budget/)).toHaveCount(0)
  host("authorize", "--fingerprint", key)
  try {
    await button("Check operator access").click()
    const field = page.getByLabel(/Request budget/)
    await field.fill("0")
    await expect(button("Preview limits")).toBeDisabled()
    await field.fill("8")
    for (const width of [1920, 1440, 1024, 728, 390, 320, 1440]) {
      await page.setViewportSize({ width, height: width === 1920 ? 1080 : 810 })
      await expect(field).toBeFocused()
      await expect(field).toHaveValue("8")
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width
      )
    }
    await button("Settings").click()
    await button("Operations").click()
    await expect(field).toHaveValue("8")
    await button("Preview limits").click()
    await expect(button("Apply read limits")).toBeVisible()
    expect(host("inspect").revision).toBe(before.revision)
    await page.route("**/api/read-apply", async (route) => {
      const response = await route.fetch({ maxRetries: 0 })
      expect(response.status()).toBe(200)
      writes.push(route.request().postDataJSON().reference)
      await route.abort("connectionreset")
    })
    await button("Apply read limits").click()
    await expect(button("Check original change")).toBeVisible()
    await button("Check original change").click()
    await expect(page.getByText(/Confirmed original change/)).toBeVisible()
    const current = host("inspect")
    expect(current.requested.budget).toBe(8)
    expect(current.revision).toBe(before.revision + 1)
    expect(writes).toEqual([current.recent[0].request.reference])
    await page.unroute("**/api/read-apply")
    await button("Reset Request budget to Auto").click()
    await button("Preview limits").click()
    await button("Apply read limits").click()
    await expect(page.getByText(/Saved revision .*Check adoption/)).toBeVisible()
    expect(host("inspect").requested).toEqual(before.requested)
  } finally {
    host("close")
  }
})
