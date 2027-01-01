import { createHash } from "node:crypto"
import { writeFileSync } from "node:fs"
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
  const selectedAspen = comparison.getByRole("listitem", { name: "Aspen", exact: true })
  await expect(selectedAspen.locator("code")).toHaveText(aspen)
  await context.setOffline(true)
  await selectedAspen.getByRole("button", { name: "Review wallet standing" }).click()
  await expect(comparison).toContainText(/Offline/)
  await context.setOffline(false)
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true)
  expect(calls).not.toContain(operations.exploreWallet.path)
  // Observe the completed read before enabling interception for the interrupted write.
  const observation = page.waitForResponse(
    (response) => new URL(response.url()).pathname === operations.exploreWallet.path
  )
  await selectedAspen.getByRole("button", { name: "Retry standing", exact: true }).click()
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
  const prices = fit.getByText("Ask vs leader buy · Same price")
  await expect(prices).toBeVisible()
  await expect(prices).toContainText("Bid–ask spread · 0.01 USD/share")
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
  await test.step("Refuse an invalid save and preserve the editor", async () => {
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
  })
  const reads = () => calls.filter((path) => path === operations.workspace.path).length
  const before = reads()

  // Forward once, withhold only the acknowledgement and cross-check in an independent read.
  let committed: PersistedDraft | undefined
  await test.step("Commit once and lose the reply", async () => {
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
      await page.setViewportSize({ width: 620, height: 720 })
      await expect(save).toBeDisabled()
      expect((await snapshot(page)).drafts).toEqual([committed])
      for (const address of [undefined, "0x" + "A".repeat(40), "0xabc"])
        expect(draft.status200({ ...committed, address })).toBe(false)
    } finally {
      gate.resolve()
    }
  })
  await test.step("Confirm by durable readback", async () => {
    await expect(page.getByText(/Readback found the exact inactive draft/)).toBeVisible()
  })
  const confirmed = page
    .getByRole("heading", { name: /Draft confirmed.*Weekly check/ })
    .locator("..")
  await expect(confirmed).toBeFocused()
  await expect(confirmed).toContainText(aspen)
  await expect(confirmed).toBeInViewport()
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
  const announcement = page.getByRole("status").filter({ hasText: /Inactive draft saved/ })
  await expect(announcement).toBeVisible()
  await expect(announcement).toHaveAttribute("data-slot", "alert")
  await expect(announcement.locator("code,button")).toHaveCount(0)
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
  await page.getByRole("link", { name: "Research library", exact: true }).click()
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
  const reason = page.getByText(/no new standing observation|same numerical PnL rank/)
  await expect(reason).toBeVisible()
  const standingStatus = page.getByRole("status").filter({ has: page.getByRole("heading") })
  await expect(standingStatus).toHaveAttribute("data-slot", "alert")
  await expect(standingStatus).not.toContainText(
    /Current rank|no new standing observation|same numerical PnL rank/
  )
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
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await button("Advanced · Saved settings and recovery").click()
  await expect(page.getByText("30 seconds or 60 seconds", { exact: true })).toBeVisible()
  await button("Edit Operations refresh interval").press("Enter")
  await expect(page.getByRole("combobox", { name: "Operations refresh" })).toBeFocused()
  await button("Edit display time zone").press("Enter")
  await expect(page.getByLabel("Time zone · IANA")).toBeFocused()
  await page.getByLabel("Time zone · IANA").fill("Europe/Helsinki")
  await page.getByRole("combobox", { name: "Default appearance" }).click()
  await page.getByRole("option", { name: "Dark", exact: true }).click()
  await page.locator("#default-entry").fill("51")
  await expect(button("Save defaults")).toBeDisabled()
  await button("Reset one default").click()
  await button("Entry · 5.00 USD").click()
  await expect(page.locator("#default-entry")).toHaveValue("5.00")
  await expect(page.getByLabel("Time zone · IANA")).toHaveValue("Europe/Helsinki")
  await expect(page.getByRole("combobox", { name: "Default appearance" })).toContainText("Dark")
  const spacing = page.getByRole("group", { name: "Table spacing" })
  await test.step("Save appearance and spacing then reload", async () => {
    await spacing.getByRole("button", { name: "Compact", exact: true }).click()
    const readsBeforeDefaults = reads()
    await button("Save defaults").click()
    await expect(page.getByText(/Saved. Confirmed revision 1\./)).toBeVisible()
    await expect(button("Review previous defaults")).toBeEnabled()
    await expect(page.getByText(/Changed in this revision/).first()).toBeVisible()
    await button("Advanced · Saved settings and recovery").click()
    expect(reads()).toBe(readsBeforeDefaults)
    await page.reload()
  })
  await expect(spacing.getByRole("button", { name: "Compact", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  await button(/Workspace menu/).click()
  await page.getByRole("link", { name: "Research library", exact: true }).click()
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
  await page.getByRole("link", { name: "Discovery", exact: true }).click()
  await button("Find a trader").click()
  await page.getByLabel(/Name, @handle/).fill("@Birch")
  await button("Find").click()
  await button("Inspect wallet").click()
  const lookup = page.getByRole("dialog", { name: "Find a trader" })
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
  await test.step("Verify the substituted editor against stored data and request order", async () => {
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
  })
  await test.step("Read the directory independently and verify response peers", async () => {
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
  await discoveryReturn(page, after)
})

async function discoveryReturn(page: Page, prior: Workspace) {
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const grid = page.getByRole("table", { name: "Traders in the sample" })
  const external: string[] = []
  page.on("request", (r) => {
    const url = new URL(r.url())
    if (url.pathname.startsWith("/api/explore-") || r.method() === "POST")
      external.push(r.method() + " " + url.pathname)
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/")
  await button("Buyer research").click()
  await button("Advanced").click()
  const acquisition = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/explore-sample")
  )
  await button("Search once").click()
  const batch = await (await acquisition).json()
  expect(batch.sample.basis).toMatchObject({
    participants: 2,
    buyers: 2,
    overlap: 2,
    additional: 1,
  })
  expect(batch.sample.buyers).toHaveLength(1)
  expect(batch.sample.buyers[0]).toMatchObject({
    address: cedar,
    events: 2,
    activity: { markets: 2, purchases: 3, bought_usdc: "18", purchased_markets: 2 },
  })
  await expect(grid.getByRole("checkbox")).toHaveCount(3)
  for (const name of ["Cedar", "Aspen"])
    await grid.getByRole("checkbox", { name: "Compare " + name, exact: true }).check()
  const count = external.length
  const views = page.getByRole("group", { name: "Research view" })
  if (await views.isVisible())
    await views.getByRole("button", { name: "Exposure", exact: true }).click()
  else {
    await page.getByRole("combobox", { name: "Research view" }).click()
    await page.getByRole("option", { name: "Exposure", exact: true }).click()
  }
  await expect(grid.getByRole("row").filter({ hasText: "Cedar" })).toContainText("9.00")
  await button("Columns").click()
  await button("Pin Markets traded").click()
  await button("Apply layout").click()
  const editor = page.getByRole("dialog", { name: "Research columns" })
  await expect(editor).toContainText("Saved. Confirmed revision " + (prior.revision + 1))
  await button("Done").click()
  expect(external.slice(count)).toEqual(["POST /api/settings"])
  // Force the single-column result so a saved pin must be suspended.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByText(/pin paused/)).toBeVisible()
  await button("Compare 2 selected traders").click()
  const pair = page.getByRole("dialog")
  await expect(pair.locator("code")).toHaveText([cedar, aspen])
  const buyer = pair.locator('[id="choice-' + cedar + '"]')
  await buyer
    .getByRole("button", { name: /standing/i })
    .first()
    .click()
  await expect(buyer).toContainText("12.30")
  await buyer.getByRole("button", { name: "Save research" }).click()
  await expect(buyer).toContainText("Saved research verified")
  await page.keyboard.press("Escape")
  const saved = await snapshot(page)
  expect(saved.drafts).toEqual(prior.drafts)
  expect(saved.linked_runs).toEqual(prior.linked_runs)
  expect(saved.selections.filter((s) => s.address !== cedar)).toEqual(prior.selections)
  expect(saved.selections.filter((s) => s.address === cedar)).toMatchObject([
    {
      revision: 1,
      visible: true,
      evidence: {
        address: cedar,
        rank: 3,
        pnl: "-12.30",
        discovery: { revision: batch.sample.revision, buyer: batch.sample.buyers[0] },
      },
    },
  ])
  expect(saved.preferences).toMatchObject({
    ...prior.preferences,
    discovery_layout: { predictions_advanced: { pinned: "markets" } },
  })
  await page.goto("/?tool=library")
  await page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: "Cedar" }).click()
  await expect(page.getByText(/Found through a buy in winter-/)).toBeVisible()
  await page.goto("/")
  await page.getByRole("combobox", { name: "Data source" }).click()
  await page.getByRole("option", { name: "Buyer research", exact: true }).click()
  await button("Advanced").click()
  await page.getByRole("button", { name: /Scope and limits/ }).click()
  await button("Open dated result").press("Enter")
  await expect(grid).toContainText("Cedar")
  const disclosure = page.getByRole("button", { name: /Scope and limits/ })
  await expect(disclosure).toHaveAttribute("aria-expanded", "false")
  await expect(disclosure).toBeFocused()
  await expect(button("Review buyer evidence")).toBeInViewport({ ratio: 1 })
  await expect(page.getByText(/pin paused/)).toBeVisible()
  for (const name of ["Cedar", "Aspen"])
    await grid.getByRole("checkbox", { name: "Compare " + name, exact: true }).check()
  const review = button("Review buyer evidence")
  const evidence = page.getByRole("dialog", { name: "Buyer evidence" })
  const source = { reference: batch.selected, revision: batch.sample.revision }
  await page.route(
    "**/api/research-review",
    async (route) => {
      const response = await route.fetch()
      const body = await response.json()
      expect(body.source).toEqual(source)
      await route.fulfill({ response, json: { ...body, profiles: body.profiles.reverse() } })
    },
    { times: 1 }
  )
  await review.focus()
  await review.press("Enter")
  await expect(evidence).toContainText("wallets or dates do not match")
  await expect(evidence.locator("code")).toHaveCount(0)
  await button("Retry review").click()
  await expect(evidence.locator("article code")).toHaveText([cedar, aspen])
  await expect(evidence.getByText("Too little evidence")).toHaveCount(2)
  await expect(evidence).toContainText("0 of 3 events shared")
  const handoff = button("Check 2 buyers in Builder")
  await handoff.click()
  await expect(button("Assess budget")).toBeVisible()
  await button("Back to Discovery").click()
  await expect(handoff).toBeFocused()
  await expect(evidence.locator("article code")).toHaveText([cedar, aspen])
  await page.keyboard.press("Escape")
  await expect(review).toBeFocused()
  await grid.getByRole("checkbox", { name: "Compare Cedar", exact: true }).uncheck()
  await expect(evidence).toHaveCount(0)
  expect(external.filter((c) => c.startsWith("POST"))).toEqual([
    "POST /api/explore-sample",
    "POST /api/settings",
    "POST /api/selection",
    "POST /api/research-review",
    "POST /api/research-review",
    "POST /api/research-review",
  ])
  expect(await snapshot(page)).toEqual(saved)
}

test("disconnected operator fixture recovers a request and verifies a private transfer", async ({
  page,
  browser,
  baseURL,
  request,
}) => {
  const initial = await request.get("/api/read-limits")
  expect(initial.status()).toBe(200)
  const totals = (await initial.json()).routes.find(
    (row: { route: string }) => row.route === "restriction"
  )
  const id = "c60af032".repeat(4),
    target = "a7d44e23".repeat(5)
  const offer = await (await request.get("/api/release-status")).json()
  expect(offer).toEqual({ id, target, phase: "staged", holds: [], detail: "Isolated QA offer." })
  const protectedBefore = await snapshot(page)
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST") writes.push(new URL(r.url()).pathname)
  })
  await page.goto("/?tool=operations")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await button("Maintenance").click()
  await expect(page.getByText("Proposed revision · " + target)).toBeVisible()
  await button("Overview").click()
  await expect(page.getByText("Not blocked", { exact: true })).toBeVisible()
  await button("Controls").click()
  await button("Advanced read limits").click()
  await button("Check operator access").click()
  await expect(
    page.getByText(/restriction · 1 verified on time · 0 late · 0 unverified/)
  ).toBeVisible()
  await button("HTTP attempts by route").click()
  const restriction = page.getByText(/^restriction · up to /).locator("..")
  await expect(restriction.getByText(/· 1 HTTP success · 0 waiting/)).toBeVisible()
  await button("HTTP attempts by route").click()
  await button("Timings").click()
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
    expect.objectContaining({
      route: "restriction",
      successes: 1,
      attempts: 1,
      total_starts: (totals?.total_starts ?? 0) + 1,
      total_outcomes: (totals?.total_outcomes ?? 0) + 1,
    })
  )
  expect(diagnosticBytes).not.toMatch(
    /Synthetic local edit|0x[0-9a-f]{40}|private note|192\.0\.2\.1/i
  )
  await local.delete()
  expect(writes).toEqual([])
  await button("Maintenance").click()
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
  const reopened = await browser.newPage({ baseURL })
  reopened.on("request", (r) => {
    if (r.method() === "POST") writes.push(new URL(r.url()).pathname)
  })
  await reopened.goto("/?tool=operations")
  await reopened.getByRole("button", { name: "Maintenance", exact: true }).click()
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
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" })
  await page.goto("/")
  await expect(page.getByRole("button", { name: /^Compare/ }).first()).toBeVisible()
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  const cash = page.getByRole("group", { name: "Available cash in pUSD" })
  const holdings = page.getByRole("table", { name: "Shares by asset" })
  const orders = page.getByRole("table", { name: "Open orders" })
  const section = page.getByRole("region", { name: "Account permission" })
  const pause = action("Pause reading"),
    resume = action("Resume reading"),
    revoke = action("Revoke read access")
  const second = "0x" + "2".repeat(40)
  let directory: "ordinary" | "reorder" | "remove" = "ordinary"
  let reversed = false
  await page.route("**/api/connections", async (route) => {
    const response = await route.fetch()
    const result = await response.json()
    if (directory === "reorder") {
      result.accounts.reverse()
      reversed = true
    } else if (directory === "remove")
      result.accounts = result.accounts.filter((a: { wallet: string }) => a.wallet !== second)
    await route.fulfill({ response, json: result })
  })
  await action("Check account access").click()
  await expect(section.getByRole("heading", { name: "Harbor 1", exact: true })).toBeVisible()
  await expect(section.getByText(/Signer/)).toContainText(cedar)
  await expect(section.getByText(/Session ·/)).toBeVisible()
  await expect(section.getByText(/Expires ·/)).toBeVisible()
  await expect(section.getByText(/at no cost/)).toBeVisible()
  await expect(section.getByText(/No trading, cancellation or withdrawals/)).toBeVisible()
  await expect(section.getByText(/provider may return incomplete/)).toBeVisible()
  const copy = action("Copy full wallet address")
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(Error("denied")) },
    })
  )
  await copy.click()
  await expect(section.getByText(/Copy unavailable/)).toBeVisible()
  await expect(section).toContainText(aspen)
  await page.evaluate(() => {
    let text = ""
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (s: string) => {
          text = s
        },
        readText: async () => text,
      },
    })
  })
  await copy.click()
  await expect(section.getByText("Wallet address copied.")).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(aspen)
  let lostHistory = 0
  let reads = 0
  await page.route("**/api/account-section", async (route) => {
    reads++
    if (route.request().postDataJSON().section === "positions") {
      const response = await route.fetch()
      const data = await response.json()
      // The browser is behind both server timestamps.
      data.observed = data.verified_at = new Date(Date.now() + 2000).toISOString()
      return route.fulfill({ response, json: data })
    }
    if (route.request().postDataJSON().section !== "history") return route.continue()
    lostHistory++
    await route.abort("timedout")
  })
  directory = "reorder"
  await action("Allow simulated reading · Harbor 1").click()
  await test.step("Verify the original grant after reordering", async () => {
    await expect(cash).toHaveText("4.60 pUSD")
    expect(reversed).toBe(true)
    await expect(action("Harbor 1")).toHaveAttribute("aria-pressed", "true")
    await expect(section).toContainText(aspen)
  })
  const warning = section.getByText(/History missing/)
  await expect(warning).toBeVisible()
  const decision = [
    section.getByText("Simulation · Live off"),
    section.getByRole("heading", { name: "Harbor 1", exact: true }),
    section.locator("code bdi").filter({ hasText: aspen }),
    cash,
    warning,
    pause,
    revoke,
  ]
  const checkDecision = async () => {
    for (const item of decision) await expect(item).toBeInViewport({ ratio: 1 })
    await expect(cash).toHaveText("4.60 pUSD")
    for (const control of [copy, pause, revoke, action("Harbor 1"), action("4 open orders")]) {
      const rect = await control.boundingBox()
      expect(Math.min(rect!.height, rect!.width)).toBeGreaterThanOrEqual(44)
    }
  }
  // Inspect the first usable 1280 by 720 frame before scrolling or moving focus.
  await checkDecision()
  await expect(section.getByText("Equity unknown", { exact: true })).toBeVisible()
  await expect(holdings.getByRole("row")).toHaveCount(3)
  await expect(holdings.getByRole("row").nth(1).getByRole("cell")).toHaveText([
    "#12",
    "2.00",
    "1.25",
  ])
  await expect(holdings.getByRole("row").nth(2).getByRole("cell")).toHaveText([
    "#45",
    "0.75",
    "0.25",
  ])
  await expect(section.getByRole("definition")).toHaveText(["5.00 pUSD", "0.40 pUSD"])
  expect(lostHistory).toBe(1)
  await expect(orders.getByRole("row")).toHaveCount(5)
  for (const [index, [id, side, filled, asset]] of [
    ["sell", "Sell", "0.50 of 1.50", "12"],
    ["order", "Buy", "2 of 3", "12"],
    ["sell2", "Sell", "1 of 1.25", "12"],
    ["sell3", "Sell", "0.25 of 0.50", "45"],
  ].entries()) {
    const cells = orders
      .getByRole("row")
      .nth(index + 1)
      .getByRole("cell")
    await expect(cells).toHaveText([`${id} · Origin unknown${side}#${asset}`, filled, "0.40"])
  }
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
  expect(audit.violations).toEqual([])
  const starts = reads
  await expect(section.getByText(/1 open buy may still fill/)).toBeVisible()
  await expect(section.getByText(/3 open sells may still fill/)).toBeVisible()
  const disclosure = action("4 open orders")
  for (const [width, height] of [
    [1280, 720],
    [1366, 768],
    [1920, 1080],
    [1024, 812],
    [728, 812],
    [320, 760],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => window.scrollTo(0, 0))
    if (width === 1280 || width === 1366) {
      const rail = page.getByRole("navigation", { name: "Workspace" })
      const links = rail.getByRole("link")
      await expect(links).toHaveCount(8)
      const disclosure = page.getByRole("button", { name: "Expand navigation" })
      await expect(disclosure).toHaveAttribute("aria-expanded", "false")
      if (width === 1280) {
        await disclosure.click()
        const collapse = page.getByRole("button", { name: "Collapse navigation" })
        await expect(collapse).toHaveAttribute("aria-expanded", "true")
        await expect(links).toHaveCount(8)
        await collapse.click()
        await expect(disclosure).toHaveAttribute("aria-expanded", "false")
      }
      await expect(disclosure).toBeInViewport({ ratio: 1 })
      await expect(rail).toBeInViewport({ ratio: 1 })
      const main = await page.getByRole("main").boundingBox()
      const left = await rail.boundingBox()
      expect(left!.x + left!.width).toBeLessThanOrEqual(main!.x)
      for (const control of [
        ...(await links.all()),
        page.getByRole("button", { name: /^Switch to (light|dark) mode$/ }),
      ])
        await expect(control).toBeInViewport({ ratio: 1 })
      for (const row of await orders.getByRole("row").all())
        await expect(row).toBeInViewport({ ratio: 1 })
    }
    if (width === 1366) await checkDecision()
    await expect(cash).toHaveText("4.60 pUSD")
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    )
  }
  await page.setViewportSize({ width: 1440, height: 965 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect(cash).toHaveText("4.60 pUSD")
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
  if (process.env.GITHUB_ACTIONS) {
    const capture = await page.screenshot({
      path: process.env.RUNNER_TEMP + "/account-1440.png",
      animations: "disabled",
      mask: [page.locator("code"), page.locator("bdi").filter({ hasText: /^0x/ })],
    })
    writeFileSync(
      process.env.RUNNER_TEMP + "/account.sha256",
      createHash("sha256").update(capture).digest("hex")
    )
  }
  // The account summary stacks below its two-column fit. Keep the decision together.
  await page.setViewportSize({ width: 620, height: 844 })
  await checkDecision()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(620)
  const positions = () =>
    Promise.all(
      decision.map((el) => el.evaluate((node) => node.getBoundingClientRect().top + scrollY))
    )
  const original = await positions()
  await disclosure.click()
  await expect(orders).toHaveCount(0)
  await disclosure.press("Enter")
  await expect(orders).toBeVisible()
  expect(await positions()).toEqual(original)
  await disclosure.press("Space")
  await page.emulateMedia({ colorScheme: "dark" })
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(disclosure).toHaveAttribute("aria-expanded", "false")
  await expect(disclosure).toBeFocused()
  expect(reads).toBe(starts)
  await page.unroute("**/api/account-section")
  await action("Harbor 2").click()
  await expect(cash).toHaveCount(0)
  await action("Allow simulated reading · Harbor 2").click()
  await expect(cash).toHaveText("1.60 pUSD")
  await expect(warning).toBeVisible()
  directory = "remove"
  await revoke.focus()
  await expect(section.getByText(/Selected wallet no longer listed/)).toBeVisible({ timeout: 9000 })
  await expect(section).toBeFocused()
  await expect(cash).toHaveCount(0)
  await expect(holdings).toHaveCount(0)
  await expect(orders).toHaveCount(0)
  await expect(revoke).toHaveCount(0)
  await expect(pause).toHaveCount(0)
  await expect(section).not.toContainText(second)
  await expect(action("Harbor 1")).toHaveAttribute("aria-pressed", "false")
  await action("Harbor 1").click()
  await expect(cash).toHaveText("4.60 pUSD")
  await page.unroute("**/api/connections")
  await expect(action("Harbor 2")).toBeVisible({ timeout: 9000 })
  await action("Harbor 2").click()
  await expect(cash).toHaveText("1.60 pUSD")
  await test.step("Reject swapped private sections", async () => {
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
      await expect(cash).toHaveCount(0)
      await expect(holdings).toHaveCount(0)
    }
    expect(seen.size).toBe(2)
    await page.unroute("**/api/account-section")
  })
  for (const [status, name, age] of [
    [401, "Harbor 1"],
    [403, "Harbor 2"],
    [409, "Harbor 1"],
    [200, "Harbor 2"],
    [200, "Harbor 1"],
    [200, "Harbor 2", -1],
    [200, "Harbor 1", 30000],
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
        if (age === undefined)
          data.wallet = name === "Harbor 2" ? "unverified" : "0x" + "2".repeat(40)
        else {
          data.coverage = "complete"
          data.history_count = 0
          data.observed = new Date(Date.parse(data.verified_at) - age).toISOString()
        }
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
    await expect(cash).toHaveCount(0)
    await expect(holdings).toHaveCount(0)
    await page.unroute("**/api/account-section")
  }
  await action("Harbor 2").click()
  await expect(cash).toHaveText("1.60 pUSD")
  await action("Harbor 1").click()
  await expect(cash).toHaveText("4.60 pUSD")
  await expect(holdings.getByRole("cell", { name: "2.00", exact: true })).toBeVisible()
  await test.step("Recover private values after reconnecting", async () => {
    await page.context().setOffline(true)
    await expect(page.getByText(/Private values hidden/)).toBeVisible()
    await expect(cash).toHaveCount(0)
    await expect(holdings).toHaveCount(0)
    await page.context().setOffline(false)
    await expect(cash).toHaveText("4.60 pUSD")
    await expect(holdings.getByRole("cell", { name: "2.00", exact: true })).toBeVisible()
  })
  await disclosure.click()
  await disclosure.focus()
  await page.setViewportSize({ width: 620, height: 720 })
  await expect(disclosure).toBeFocused()
  await page.setViewportSize({ width: 1366, height: 768 })
  await expect(disclosure).toHaveAttribute("aria-expanded", "false")
  await expect(disclosure).toBeFocused()
  const entered = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  await page.route(
    "**/api/connection",
    async (route) => {
      const response = await route.fetch({ maxRetries: 0 })
      expect(route.request().postDataJSON()).toMatchObject({ wallet: aspen, action: "pause" })
      entered.resolve()
      await finish.promise
      await route.fulfill({ response })
    },
    { times: 1 }
  )
  await pause.focus()
  await page.keyboard.press("Enter")
  await entered.promise
  await expect(pause).toBeFocused()
  finish.resolve()
  await expect(resume).toBeEnabled()
  await expect(resume).toBeFocused()
  await expect(cash).toHaveCount(0)
  await page.keyboard.press("Space")
  await expect(cash).toHaveText("4.60 pUSD")
  await expect(pause).toBeFocused()
  await expect(disclosure).toHaveAttribute("aria-expanded", "false")
  await expect(holdings.getByRole("cell", { name: "2.00", exact: true })).toBeVisible()
  await expect(pause).toBeFocused()
  const moved = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  await page.route(
    "**/api/connection",
    async (route) => {
      moved.resolve()
      await release.promise
      await route.continue()
    },
    { times: 1 }
  )
  await page.keyboard.press("Enter")
  await moved.promise
  await copy.focus()
  release.resolve()
  await expect(resume).toBeEnabled()
  await expect(copy).toBeFocused()
  await expect(section.getByText("Reading paused", { exact: true })).toBeVisible()
  await page.route("**/api/connection", async (route) => {
    const response = await route.fetch({ maxRetries: 0 })
    expect(response.status()).toBe(200)
    await route.abort("connectionreset")
  })
  await action("Revoke read access").click()
  await expect(page.getByText("Access revoked", { exact: true })).toBeVisible()
  expect(effects).toEqual(Array(6).fill("/api/connection"))
  await page.close()
  const other = await browser.newPage({ baseURL })
  await other.goto("/?tool=wallets")
  await other.getByRole("button", { name: "Check account access" }).click()
  await expect(other.getByText("Access revoked", { exact: true })).toBeVisible()
  await other.getByRole("button", { name: "Harbor 2", exact: true }).click()
  await expect(other.getByRole("group", { name: "Available cash in pUSD" })).toHaveText("1.60 pUSD")
  await accountScale(other)
  expect(await snapshot(other)).toEqual(before)
  await other.close()
})

// Shape only the display evidence for the already granted synthetic wallet.
// The ordinary case above checks the installed synthetic peer and durable effects.
async function accountScale(page: Page) {
  const section = page.getByRole("region", { name: "Account permission" })
  const select = section.getByRole("combobox", { name: "Trading wallet" })
  const cash = section.getByRole("group", { name: "Available cash in pUSD" })
  const orders = section.getByRole("table", { name: "Open orders" })
  const assets = section.getByRole("table", { name: "Shares by asset" })
  const one = "123" + "4".repeat(72) + "789",
    two = "123" + "5".repeat(72) + "789"
  const wallet = "0x" + "2".repeat(40)
  let mode: "large" | "partial" | "unpaired" | "empty" = "large"
  let reads = 0
  await page.route("**/api/connections", async (route) => {
    const response = await route.fetch()
    const result = await response.json()
    const [a, b] = result.accounts
    expect(b.wallet).toBe(wallet)
    result.accounts = [
      { ...a, label: "Harbor" },
      { ...b, label: "Harbor" },
      ...Array.from({ length: 14 }, (_, index) => ({
        ...a,
        label: "Other " + index,
        wallet: "0x" + (index + 10).toString(16).padStart(40, "0"),
      })),
    ]
    await route.fulfill({ response, json: result })
  })
  await page.route("**/api/account-section", async (route) => {
    reads++
    const response = await route.fetch()
    const data = await response.json()
    expect(data.wallet).toBe(wallet)
    if (data.section === "funds") {
      if (mode === "partial")
        Object.assign(data, {
          coverage: "partial",
          available: null,
          orders: null,
          sell_commitments: null,
        })
      if (mode === "empty") {
        data.source.reserved = "0.00"
        Object.assign(data, { orders: [], sell_commitments: {}, available: data.source.cash })
      }
      if (mode === "large") {
        data.source.cash = data.balance = "12345678901234.123456"
        data.available = "12345678901233.723456"
        data.orders = [
          data.orders[1],
          ...Array.from({ length: 511 }, (_, index) => ({
            side: "SELL",
            original: "2",
            matched: "1",
            price: "0.33",
            asset: index === 0 ? one : two,
          })),
        ]
        data.sell_commitments = { [one]: "1", [two]: "510" }
      }
    }
    if (data.section === "positions") {
      data.holdings =
        mode === "large"
          ? [
              { asset: one, shares: "1.50" },
              { asset: two, shares: "600" },
              ...Array.from({ length: 98 }, (_, i) => ({
                asset: String(i + 100),
                shares: "3.000000",
              })),
            ]
          : [{ asset: "45", shares: "7.01" }]
    }
    await route.fulfill({ response, json: data })
  })
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto("/?tool=wallets")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await button("Check account access").click()
  await select.press("Enter")
  await expect(page.getByRole("option")).toHaveCount(16)
  await page.getByRole("option").filter({ hasText: wallet }).click()
  await expect(cash).toHaveText("12,345,678,901,233.723456 pUSD")
  await page.evaluate(() => document.fonts.ready)
  const lines = await cash.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const boxes = Array.from(range.getClientRects()).filter((rect) => rect.width > 0)
    return Math.max(...boxes.map((b) => b.top)) < Math.min(...boxes.map((b) => b.bottom))
  })
  expect(lines).toBe(true)
  await expect(button("512 open orders")).toBeVisible()
  await expect(orders.getByRole("row")).toHaveCount(9)
  await expect(assets.getByRole("row")).toHaveCount(9)
  await expect(assets.getByRole("row").nth(1).getByRole("cell")).toHaveText([
    "#123…789 (1)",
    "1.50",
    "1",
  ])
  await expect(assets.getByRole("row").nth(2).getByRole("cell")).toHaveText([
    "#123…789 (2)",
    "600",
    "510",
  ])
  const count = reads
  for (const [index, id] of [one, two].entries()) {
    const show = assets.getByRole("button", {
      name: "Show full asset ID 123…789 (" + (index + 1) + ")",
    })
    await show.press("Enter")
    const detail = page.getByRole("dialog")
    await expect(detail.getByText(id, { exact: true })).toHaveCSS("user-select", "all")
    await page.keyboard.press("Escape")
    await expect(show).toBeFocused()
  }
  await button("Next orders").click()
  await expect(button("Previous orders")).toBeEnabled()
  await button("Next assets").click()
  await expect(assets.getByRole("cell", { name: "#106", exact: true })).toBeVisible()
  // Stress doubled-text currency and share cells after paging both tables.
  await page.setViewportSize({ width: 375, height: 844 })
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%"
  })
  await expect(button("Previous orders")).toBeEnabled()
  await expect(button("Previous assets")).toBeEnabled()
  await expect(cash).toHaveText("12,345,678,901,233.723456 pUSD")
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  expect(await cash.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  for (const amount of [
    orders.getByRole("cell", { name: "pUSD / share 0.33", exact: true }).first(),
    assets.getByRole("cell", { name: "Held 3.000000", exact: true }).first(),
  ]) {
    const intact = await amount.evaluate((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return Array.from(range.getClientRects()).filter((rect) => rect.width > 0).length === 1
    })
    expect(intact).toBe(true)
  }
  expect(reads).toBe(count)
  await page.evaluate(() => {
    document.documentElement.style.fontSize = ""
  })
  for (const scenario of ["partial", "unpaired", "empty"] as const) {
    mode = scenario
    await button("Hide account details").click()
    await button("Check account access").click()
    await expect(assets.getByRole("cell", { name: "7.01", exact: true })).toBeVisible()
    if (scenario !== "unpaired") await expect(orders).toHaveCount(0)
    if (scenario === "partial") {
      await expect(cash).toHaveCount(0)
      await expect(section.getByText("Reported reserve", { exact: true })).toBeVisible()
      await expect(section.getByText("Open orders unverified")).toBeVisible()
      await expect(assets.getByRole("row").nth(1).getByRole("cell")).toHaveText([
        "#45",
        "7.01",
        "Unknown",
      ])
    } else if (scenario === "unpaired") {
      await expect(assets.getByRole("row").nth(1).getByRole("cell")).toHaveText([
        "#45",
        "7.01",
        "0.25",
      ])
      await expect(assets.getByRole("row").nth(2).getByRole("cell")).toHaveText([
        "#12",
        "Unknown",
        "1.25",
      ])
    } else {
      await expect(cash).toHaveText("2.00 pUSD")
      await expect(section.getByText("No open orders")).toBeVisible()
    }
  }
}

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
  await button("Controls").click()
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
    for (const width of [1920, 1440, 1024, 728, 320, 1440]) {
      await page.setViewportSize({ width, height: width === 1920 ? 1080 : 810 })
      await expect(field).toBeFocused()
      await expect(field).toHaveValue("8")
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width
      )
    }
    await page.getByRole("link", { name: "Settings", exact: true }).click()
    await page.getByRole("link", { name: "Operations", exact: true }).click()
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
    const attribution = host("inspect").recent[0].authority
    expect(attribution).toMatch(/^[a-f0-9-]{36}$/)
    host("authorize", "--fingerprint", key)
    await button("Check original change").click()
    await expect(page.getByText(/Confirmed original change/)).toBeVisible()
    const current = host("inspect")
    expect(current.requested.budget).toBe(8)
    expect(current.revision).toBe(before.revision + 1)
    expect(writes).toEqual([current.recent[0].request.reference])
    expect(current.recent[0].authority).toBe(attribution)
    await button("Recent confirmed changes").click()
    await expect(page.getByText("Delegated session " + attribution)).toBeVisible()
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
