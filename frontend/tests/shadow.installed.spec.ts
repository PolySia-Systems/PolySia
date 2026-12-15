import { test, expect, type Page, type Request } from "@playwright/test"
import { AxeBuilder } from "@axe-core/playwright"

async function checkDisconnect(page: Page, shared: boolean) {
  const endpoint = shared ? "/api/joint-report?" : "/api/run-export?"
  const control = page
    .getByRole("button", { name: shared ? /^(Pause|Resume) member$/ : /^Pause entries$/ })
    .first()
  await expect(control).toBeEnabled()
  const traffic: string[] = []
  const track = (request: Request) => {
    if (request.method() !== "GET" || request.url().includes(endpoint))
      traffic.push(request.method())
  }
  page.on("request", track)
  const status = page.getByText(/Offline. Reconnect to verify/)
  await page.context().setOffline(true)
  await expect(status).toBeVisible()
  await expect(control).toBeDisabled()
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(page.getByText(/Last verified available cash/)).toBeVisible()
  await expect(page.getByText(/Available now/)).toHaveCount(0)
  expect(traffic).toEqual([])
  const read = page.waitForResponse((r) => r.url().includes(endpoint))
  await page.context().setOffline(false)
  expect((await read).status()).toBe(200)
  await expect(control).toBeEnabled()
  await expect(status).toHaveCount(0)
  await expect(page.getByText(/Last verified available cash/)).toHaveCount(0)
  page.off("request", track)
  expect(traffic).toEqual(["GET"])
}

test("saved work, frozen cash decision and both interrupted activations", async ({ page }) => {
  expect(process.env.POLYSIA_TEST_EFFECTS).toBe("1")
  const primary = "550abb4a-116e-49b6-9f8b-b47e7987e921"
  const other = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
  const row = (id: string) => page.locator("#saved-drafts > div").filter({ hasText: id })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const writes: string[] = []
  await page.route("**/api/activate", async (route) => {
    const command = route.request().postDataJSON()
    writes.push(command.draft)
    expect(command.revision).toBe(1)
    expect(command.review).toMatch(/^[a-f0-9]{64}$/)
    const result = await route.fetch({ maxRetries: 0, maxRedirects: 0 })
    expect(result.status()).toBe(200)
    await route.abort("connectionreset")
  })
  await page.goto("/")
  await button("Builder").click()
  await row(primary).getByText("Reopen").click()
  await page.getByLabel("Draft name").fill("PRIVATE-TEST-MARKER")
  const link = row(primary).getByRole("button", { name: /View Shadow/ })
  for (const width of [1440, 390, 375, 320, 1024]) {
    await page.setViewportSize({ width, height: width === 1024 ? 768 : 900 })
    await link.press("Enter")
    await expect(page.getByRole("heading", { name: /Harbor.*Frozen revision 1/ })).toBeVisible()
    await expect(page.getByText("2.000400", { exact: true })).toBeVisible()
    await expect(
      page.getByText("4.00 USD", { exact: true }).filter({ visible: true })
    ).toBeVisible()
    await expect(
      page.getByText(/No order or cash movement/).filter({ visible: true })
    ).toBeVisible()
    await expect(
      page
        .getByText(/Outcome 8012/)
        .filter({ visible: true })
        .last()
    ).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    )
    expect(page.url()).not.toContain("PRIVATE")
    if (width === 1440 || width === 375) {
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze()
        ).violations
      ).toEqual([])
    }
    await button("Back to Builder").click()
    await expect(link).toBeFocused()
    await expect(page.getByLabel("Draft name")).toHaveValue("PRIVATE-TEST-MARKER")
  }
  expect(writes).toEqual([])
  for (const [id, label, monitor] of [
    [other, "Create Shadow simulation", "Monitoring off"],
    [primary, "Find existing simulation", "Monitoring enabled"],
  ]) {
    await page.route(
      "**/api/preview",
      async (route) => {
        const json = await (await route.fetch()).json()
        json.preview = "Modeled fee 99%"
        await route.fulfill({ json })
      },
      { times: 1 }
    )
    await row(id).getByText("Review Shadow").click()
    const region = page.getByRole("region", { name: "Shadow review" })
    await expect(region).toContainText(id)
    await expect(region).toContainText("Fee 1%")
    await expect(region).not.toContainText("99%")
    await expect(region).toContainText("Simulation only")
    await expect(region).toContainText(id === other ? "25.00 simulated USD" : "6.00 simulated USD")
    if (id === primary) {
      await page.context().setOffline(true)
      await region.getByText(label).click()
      await expect(region).toContainText("Offline. Nothing sent")
      await page.context().setOffline(false)
      expect(writes).toEqual([other])
      await page.route(
        "**/api/run?*",
        async (route) => {
          const json = await (await route.fetch()).json()
          json.config.fee_model = "10% of gross value"
          await route.fulfill({ json })
        },
        { times: 1 }
      )
    }
    await region.getByText(label).click()
    if (id === primary) {
      await expect(region).toContainText("Outcome unknown")
      await region.getByText("Check again").click()
    }
    await expect(region).toContainText("Reply interrupted. Simulation found.")
    await expect(region).toContainText(monitor)
    const records = await (await page.request.get("/api/workspace")).json()
    const matches = records.linked_runs.filter((r: { draft_id: string }) => r.draft_id === id)
    expect(matches).toHaveLength(1)
    await expect(region).toContainText(matches[0].run_id)
    await region.getByText("Done").click()
  }
  expect(writes).toEqual([other, primary])
  await expect(page.getByLabel("Draft name")).toHaveValue("PRIVATE-TEST-MARKER")
})

test("retain verified cash and focus when evidence, dates or the connection fail", async ({
  page,
}) => {
  const workspace = await (await page.request.get("/api/workspace")).json()
  const run = workspace.linked_runs.find(
    (link: { draft_id: string }) => link.draft_id === "550abb4a-116e-49b6-9f8b-b47e7987e921"
  ).run_id
  await page.goto("/")
  await page.getByRole("button", { name: "Independent", exact: true }).click()
  const filter = page.getByLabel("Filter this page")
  await filter.fill(run)
  const open = page.locator("#row-" + run)
  await open.click()
  await expect(page).toHaveTitle("Independent · PolySia")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const cash = page.getByText("2.000400", { exact: true })
  await expect(cash).toBeVisible()
  for (const field of ["draft", "amount", "capacity", "approvals", "hold"]) {
    await page.route(
      "**/api/run-export?*",
      async (route) => {
        const json = await (await route.fetch()).json()
        if (field === "draft") json.config.draft.id = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
        else if (field === "capacity")
          Object.assign(json.entry_capacity, { cash_allowances: 1, full_allowance_entries: 1 })
        else if (field === "approvals") json.entry_capacity.remaining_approvals = 12
        else if (field === "hold") json.entry_capacity.hold = "paused"
        else
          json.journal.find((r: { kind: string }) => r.kind === "skipped").evidence.spendable_usd =
            "20.000400"
        await route.fulfill({ json })
      },
      { times: 1 }
    )
    await button("Refresh").click()
    await expect(page.getByText(/Showing the last verified page/)).toBeVisible()
    await expect(cash).toBeVisible()
    await expect(page.getByText("Cash available for entries")).toHaveCount(0)
    await expect(page.getByText(/Last verified available cash/)).toBeVisible()
    await button("Retry").click()
    await expect(page.getByText(/Showing the last verified page/)).toHaveCount(0)
  }
  await checkDisconnect(page, false)
  await expect(cash).toBeVisible()
  await page.setViewportSize({ width: 375, height: 812 })
  const original = page.getByText("Original evidence").filter({ visible: true })
  await original.click()
  await page.keyboard.press("Tab")
  const observed = page.getByRole("button", { name: /Activity seen/ }).first()
  await expect(observed).toBeFocused()
  await observed.press("Enter")
  await expect(observed).toBeInViewport()
  const from = page.locator("input[name=from]")
  await from.fill("2026-12-15")
  await page.locator("input[name=through]").fill("2026-12-14")
  await button("Show period").click()
  await expect(page.getByText(/Choose an end date/)).toBeVisible()
  await expect(cash).toBeVisible()
  async function download(label: string) {
    const file = page.waitForEvent("download")
    await button("Download independent-" + label + " JSON").click()
    const { readFile } = await import("node:fs/promises")
    return JSON.parse(await readFile(await (await file).path(), "utf8"))
  }
  const lifetime = await download("lifetime")
  expect(lifetime).toEqual(
    await (await page.request.get("/api/run-export", { params: { run } })).json()
  )
  await from.fill("2026-12-14")
  const actual = page.waitForResponse(
    (r) => r.url().includes("run-export?") && r.url().includes("from=")
  )
  await button("Show period").click()
  const served = await (await actual).json()
  await expect(page.getByText(/Opening cash 6.00.*Closing cash 2.000400/)).toBeVisible()
  expect(await download("period")).toEqual(served)
  expect(served.period.journal_through_seq).toBe(lifetime.journal.at(-1).seq)
  expect(served.observations[0].event.source_ms).toBe(Date.parse("2026-12-13T23:59:59.995Z"))
  await page.getByRole("button", { name: /Order checked/ }).click()
  const evidence = page.getByRole("listitem").filter({ hasText: "Order checked" })
  await expect(evidence).toContainText("Outcome 8011")
  await expect(evidence).toContainText("2026-12-14 00:00:00.005 UTC")
  await expect(evidence).not.toContainText("Outcome 8012")
  await from.fill("2026-12-13")
  await page.locator("input[name=through]").fill("2026-12-13")
  await page.route("**/api/run-export?*", (route) => route.fulfill({ json: served }), { times: 1 })
  await button("Show period").click()
  await expect(page.getByText("Showing the last verified period below.")).toBeVisible()
  expect(await download("period")).toEqual(served)
  await button("Retry").click()
  await expect(page.getByText(/Opening cash 0.*Closing cash 6.00/)).toBeVisible()
  const prior = await download("period")
  expect(prior.period.end_exclusive_ms).toBe(served.period.start_ms)
  expect(prior.period.closing).toEqual(served.period.opening)
  expect(prior.observations).toEqual([])
  await from.fill("2026-12-15")
  await page.locator("input[name=through]").fill("2026-12-15")
  await button("Show period").click()
  await expect(page.getByText(/No journal entries/)).toBeVisible()
  await expect(from).toHaveValue("2026-12-15")
  // The period contains no intents. The snapshot still includes the whole run's capacity.
  for (const [amount, whole, remaining, hold, full, expected] of [
    ["4.000000", 1, 12, null, 1, "Cash available for entries"],
    ["4.000000", 0, 12, null, 0, null],
    ["3.999999", 0, 12, null, 0, "Below the entry amount"],
    ["3.999999", 1, 12, null, 1, null],
    ["4.000000", 1, 0, null, 0, "Entry limit reached"],
    ["4.000000", 1, 12, "paused", 1, null],
    ["4.000000", 1, 12, "paused", 0, "Entry hold · paused"],
    ["4.000000", 1, 12, "disputes", 0, null],
    ["0", 0, 12, "disputes", 0, "Entry hold · disputes"],
  ] as const) {
    await page.route(
      "**/api/run-export?*",
      async (route) => {
        const json = await (await route.fetch()).json()
        const current = json.snapshot_at_export
        current.state.cash = hold === "disputes" ? "4.000000" : amount
        current.state.paused = hold === "paused" || hold === "disputes"
        if (hold === "disputes")
          current.state.disputes = {
            "8011": {
              asset: "8011",
              payouts: ["0", "1"],
              received_ms: 1797206200000,
              reason: "Conflict",
              resolution: null,
              restricted_return_usd: "0",
            },
          }
        current.entry_approvals = current.config.capacity.max_intents - remaining
        current.spendable_usd = amount
        Object.assign(current.entry_capacity, {
          spendable_usd: amount,
          cash_allowances: whole,
          remaining_approvals: remaining,
          hold,
          full_allowance_entries: full,
        })
        await route.fulfill({ json })
      },
      { times: 1 }
    )
    const read = page.waitForResponse(
      (r) => r.url().includes("/api/run-export?") && r.url().includes("from=")
    )
    await button("Refresh").click()
    await read
    await expect(page.getByText(/Showing the last verified page/)).toHaveCount(expected ? 0 : 1)
    if (expected) await expect(page.getByRole("heading", { name: expected })).toBeVisible()
  }
  await button("Lifetime").click()
  await button("Back to simulations").click()
  await expect(filter).toHaveValue(run)
  await expect(open).toBeFocused()
  await expect(open).toBeInViewport()
})

test("one Replay decision, interrupted commit and a match later than the JSON deadline", async ({
  page,
}) => {
  test.setTimeout(80000)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const primary = "550abb4a-116e-49b6-9f8b-b47e7987e921"
  const other = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
  // Keep the witness connection separate from every faulted command.
  const witness = { connection: "close" }
  const workspace = await (await page.request.get("/api/workspace", { headers: witness })).json()
  const run = workspace.linked_runs.find((r: { draft_id: string }) => r.draft_id === primary).run_id
  const report = await (
    await page.request.get("/api/run-export", { params: { run }, headers: witness })
  ).json()
  const event = report.observations[0].event
  const steps: string[] = []
  let account = ""
  let starts = 0,
    checks = 0
  const windows = await (
    await page.request.get("/api/joint-source", { params: { run }, headers: witness })
  ).json()
  expect(windows.windows[0].run).toBe(run)
  await page.route(
    "**/api/joint-report?*",
    async (route) => {
      const read = await route.fetch({
        headers: { ...route.request().headers(), ...witness },
        maxRetries: 0,
      })
      const json = await read.json()
      expect(json.shared_account_id).toBe(account)
      expect(json.request.events).toEqual([event])
      if (++checks === 1) json.request.events[0].asset = "8021"
      else if (checks === 2) json.request.recorded = windows.windows[0]
      await route.fulfill({ json })
    },
    { times: 3 }
  )
  await page.route("**/api/joint-start", async (route) => {
    starts++
    account = route.request().postDataJSON().shared_account_id
    const response = await route.fetch({
      headers: { ...route.request().headers(), ...witness },
      maxRetries: 0,
    })
    expect(response.status()).toBe(200)
    await route.abort("connectionreset")
  })
  await page.route("**/api/joint-step", async (route) => {
    const command = route.request().postDataJSON()
    expect(command.shared_account_id).toBe(account)
    expect(command.compact).toBe(true)
    steps.push(command.step_id)
    const result = await route.fetch({
      headers: { ...route.request().headers(), ...witness },
      maxRetries: 0,
      timeout: 50000,
    })
    expect(result.status()).toBe(200)
    if (steps.length === 1) return route.abort("connectionreset")
    if (steps.length === 2) await new Promise((resolve) => setTimeout(resolve, 19000))
    await route.fulfill({ response: result })
  })
  await page.goto("/")
  await button("Forward & Replay").click()
  await button("Replay JSON").click()
  await page.getByLabel("Member 1").selectOption(primary)
  await page.getByLabel("Member 2").selectOption(other)
  await page.getByLabel("Shared cash").fill("10.00")
  await page.getByLabel("Start · Unix milliseconds").fill(String(report.config.start_ms))
  await page.locator("textarea").fill("[{}]")
  await button("Review shared simulation").click()
  await expect(page.getByText(/Check the Replay JSON/)).toBeVisible()
  await page.locator("textarea").fill(JSON.stringify([event, event]))
  await button("Review shared simulation").click()
  const exposure = page.getByRole("region", { name: "Shared exposure" })
  await expect(exposure).toContainText("Supplied tape only")
  await expect(exposure).toContainText("Event overlap unknown")
  await expect(exposure).toContainText("Next possible entry · 4.00 simulated USD")
  await expect(exposure).toContainText("Held cost 0 · Reserved 0")
  await button("Start Replay").click()
  for (const n of [1, 2]) {
    await expect(button("Check account")).toBeEnabled()
    await expect(page.getByText(/Current account unverified/)).toBeVisible()
    await expect(button("Open verified account")).toHaveCount(0)
    await expect(button("Start Replay")).toHaveCount(0)
    expect(checks).toBe(n)
    await button("Check account").click()
  }
  await button("Open verified account").click()
  expect(starts).toBe(1)
  expect(checks).toBe(3)
  await page.route("**/api/joint-report?*", (route) => route.abort(), { times: 1 })
  await button("Advance one step").click()
  await expect(page.getByText(/Outcome unknown. Check the same step/)).toBeVisible()
  await button("Operations").click()
  await expect(page.getByText(/Replay step unconfirmed/)).toContainText(steps[0])
  await button("Review Replay step").click()
  await expect(button("Advance one step")).toHaveCount(0)
  await expect(page.getByText("Step " + steps[0], { exact: true })).toBeVisible()
  await button("Check same step").click()
  await expect(page.getByText(/verified · approved/)).toBeVisible()
  expect(steps).toHaveLength(1)
  await expect(page.getByText("Match pending", { exact: true })).toBeVisible()
  const pending = await (
    await page.request.get("/api/joint-report", { params: { shared_account_id: account } })
  ).json()
  await expect(exposure).toContainText(
    "Reserved " + pending.state.pending.reserve_usd + " simulated USD"
  )
  await expect(exposure).not.toContainText("Next possible entry")
  const absent = structuredClone(pending)
  absent.exposure.unlinked = []
  await page.route("**/api/joint-report?*", (route) => route.fulfill({ json: absent }), {
    times: 1,
  })
  await button("Refresh").click()
  await expect(page.getByText(/Showing the last verified page/)).toBeVisible()
  await expect(exposure).toContainText("Reserved " + pending.state.pending.reserve_usd)
  await expect(button("Advance one step")).toBeDisabled()
  await button("Refresh").click()
  await expect(button("Advance one step")).toBeEnabled()
  const headers = { origin: new URL(page.url()).origin, ...witness }
  const reviewed = {
    shared_account_id: account,
    version: pending.state.journal[0].expected_version,
  }
  const stale = await page.request.post("/api/joint-pause", {
    headers,
    data: { ...reviewed, member: pending.state.pending.member },
  })
  expect(stale.status()).toBe(409)
  const reused = await page.request.post("/api/joint-step", {
    headers,
    data: { ...reviewed, version: pending.version, step_id: steps[0] },
  })
  expect(reused.status()).toBe(409)
  const unchanged = await (
    await page.request.get("/api/joint-report", { params: { shared_account_id: account }, headers })
  ).json()
  expect(unchanged).toEqual(pending)
  await button("Advance one step").click()
  await expect(page.getByText(/verified · matched/)).toBeVisible({ timeout: 56000 })
  expect(new Set(steps).size).toBe(2)
  expect(steps).toHaveLength(2)
  const current = await (
    await page.request.get("/api/joint-report", { params: { shared_account_id: account } })
  ).json()
  expect(current.state.journal.map((r: { step_id: string }) => r.step_id)).toEqual(steps)
  expect(current.state.pending).toBeNull()
  expect(current.request.events).toEqual([event])
  const match = page
    .locator("details")
    .filter({ has: page.locator("summary").filter({ hasText: "#2 · matched" }) })
  await match.locator("summary").first().click()
  await expect(
    match.getByText("Observation " + event.id + " · Asset " + event.asset, { exact: false })
  ).toBeVisible()
  expect(current.state.journal[1].financial_effect).toBe("match")
  expect(current.reserved_usd).toBe("0")
  await page.reload()
  await page.getByLabel("Shared account ID").fill(account)
  await button("Open account").click()
  await expect(page.getByText("Account " + account, { exact: true })).toBeVisible()
  await expect(page.getByText(/#2 · matched/)).toBeVisible()
  expect(steps).toHaveLength(2)
  const read = async () =>
    await (
      await page.request.get("/api/joint-report", {
        params: { shared_account_id: account },
        headers,
      })
    ).json()
  await button("Advance one step").click()
  await expect(page.getByText(/verified · approved/)).toBeVisible()
  const next = await read()
  expect(next.state.pending.member).not.toBe(pending.state.pending.member)
  expect(next.state.journal[2].event_index).toBe(0)
  const approval = page
    .locator("details")
    .filter({ has: page.locator("summary").filter({ hasText: "#3 · approved" }) })
  await approval.locator("summary").first().click()
  await expect(
    approval.getByText("Member " + next.state.pending.member, { exact: true })
  ).toBeVisible()
  await expect(
    approval.getByText("Observation " + event.id + " · Asset " + event.asset, { exact: false })
  ).toBeVisible()
  await button("Advance one step").click()
  await expect(page.getByText(/verified · matched/)).toBeVisible()
  const done = await read()
  expect(done.finished).toBe(true)
  expect(done.state.journal.map((row: { step_id: string }) => row.step_id)).toEqual(steps)
  const terminal = await page.request.post("/api/joint-step", {
    headers,
    data: { shared_account_id: account, version: done.version, step_id: crypto.randomUUID() },
  })
  const receipt = await terminal.json()
  expect(receipt.outcome).toBe("unchanged")
  expect(receipt.current).toEqual(done)
  expect(await read()).toEqual(done)
})

test("interrupted watch changes and re-add retain independent records", async ({ page }) => {
  const address = "0x" + "e03a".repeat(10)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const workspace = async () => await (await page.request.get("/api/workspace")).json()
  const directory = async () =>
    (await (await page.request.get("/api/watched")).json()).wallets.filter(
      (r: { address: string }) => r.address === address
    )
  const before = await workspace()
  expect(await directory()).toHaveLength(0)
  const sent: string[] = []
  await page.route("**/api/resolve-wallet?*", (route) =>
    route.fulfill({
      json: {
        requested_address: address,
        trading_wallet: address,
        wallet_type: null,
        access: "view_only",
        source: "Polymarket Gamma public profile",
        observed_at: new Date().toISOString(),
        stale: false,
      },
    })
  )
  await page.route("**/api/watch-view?*", (route) => route.abort())
  for (const path of ["watch", "unwatch"])
    await page.route("**/api/" + path, async (route) => {
      const command = route.request().postDataJSON()
      const result = await route.fetch({ maxRetries: 0 })
      expect(result.status()).toBe(200)
      sent.push(command.id)
      await route.abort("connectionreset")
    })
  await page.goto("/")
  await button("I know a wallet").click()
  await page.getByLabel("Public signer or profile address").fill(address)
  await button("Verify public address").click()
  await page.getByLabel("Private label").fill("Harbor")
  await button("Watch publicly").click()
  await expect(page.getByText(/revision 1 verified/)).toBeVisible()
  const [watch] = await directory()
  await button("Open existing watch").click()
  await page.getByLabel("Watch label").fill("New label")
  await button("Rename watch").click()
  await expect(page.getByText(/revision 2 verified/)).toBeVisible()
  expect(await directory()).toEqual([{ ...watch, revision: 2, label: "New label" }])
  await button("Remove watch").click()
  await button("Confirm removal").click()
  await expect(page.getByText(/is absent/)).toBeVisible()
  expect(await directory()).toHaveLength(0)
  await button("Watch publicly").click()
  await expect(page.getByText(/revision 1 verified/)).toBeVisible()
  const [next] = await directory()
  expect(next.id).not.toBe(watch.id)
  expect(sent).toEqual([watch.id, watch.id, watch.id, next.id])
  const removed = await page.request.post("/api/unwatch", {
    headers: { origin: new URL(page.url()).origin },
    data: { id: watch.id, address, revision: 2 },
  })
  expect(await removed.json()).toEqual({ removed: false })
  expect(await directory()).toEqual([next])
  expect(await workspace()).toEqual(before)
})

test("each leader retains ref-8 in Forward and Replay decisions, matches and exports", async ({
  page,
}) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const exported = async (label: string) => {
    const download = page.waitForEvent("download")
    await button("Download shared-" + label + " JSON").click()
    const { readFile } = await import("node:fs/promises")
    return JSON.parse(await readFile(await (await download).path(), "utf8"))
  }
  for (const suffix of [1, 2]) {
    const id = "9a0a9c11-30ba-426f-8fd9-2424b6c5000" + suffix
    const params = { shared_account_id: id }
    const report = await (await page.request.get("/api/joint-report", { params })).json()
    await page.goto("/")
    await button("Forward & Replay").click()
    await page.getByLabel("Shared account ID").fill(id)
    await button("Open account").click()
    const risk = page.getByRole("region", { name: "Shared exposure" })
    await expect(risk).toContainText("Event 47008 · 2 outcomes with shared event risk")
    await expect(risk).toContainText("Combined held cost " + report.exposure.events[0].held_usd)
    await expect(risk).toContainText(suffix === 1 ? "Public observations" : "Supplied tape only")
    const decision = (n: number) =>
      page
        .locator("details")
        .filter({ has: page.locator("summary").filter({ hasText: "#" + n + " ·" }) })
    for (const n of [1, 2, 3, 4]) {
      const row = decision(n)
      await row.locator("summary").first().click()
      const index = n < 3 ? 0 : 1
      await expect(
        row.getByText(
          "Observation ref-8 · Asset 802" + index + " · Wallet 0x" + ("e03" + index).repeat(10)
        )
      ).toBeVisible()
    }
    expect(await exported("lifetime")).toEqual(report)
    await checkDisconnect(page, true)
    expect(await exported("lifetime")).toEqual(report)
    const refresh = async (json: typeof report) => {
      await page.route("**/api/joint-report?*", (route) => route.fulfill({ json }), { times: 1 })
      const read = page.waitForResponse((r) => r.url().includes("/api/joint-report?"))
      await button("Refresh").click()
      await (await read).finished()
    }
    const error = page.getByText(/Showing the last verified page/)
    for (const change of [
      "aggregate",
      "missing",
      "extra",
      "duplicated",
      "unlinked",
      "conflicting origin",
      "member",
      "reserved",
      "proposed",
      "conflict",
    ]) {
      const bad = structuredClone(report)
      const group = bad.exposure.events[0],
        row = group.outcomes[0]
      if (change === "aggregate") group.held_usd = "0"
      if (change === "missing") bad.exposure.events = []
      if (change === "extra")
        bad.exposure.unlinked = [{ ...row, held_by_member: {}, held_usd: "0", asset: "8099" }]
      if (change === "duplicated") bad.exposure.unlinked = [row]
      if (change === "unlinked") {
        bad.exposure.unlinked = group.outcomes
        bad.exposure.events = []
      }
      if (change === "conflicting origin") {
        const events = bad.request.events ?? bad.state.observations
        events.push({ ...events[0], asset: "8025" })
      }
      if (change === "member") row.held_by_member = group.outcomes[1].held_by_member
      if (change === "reserved") group.reserved_usd = "0.000001"
      if (change === "proposed") group.proposed_usd = "2.02"
      if (change === "conflict")
        (bad.request.events ?? bad.state.observations)[1].event_id = "47009"
      await refresh(bad)
      await expect(error).toBeVisible()
      await expect(risk).toContainText("Combined held cost 4.040000")
      await expect(risk).not.toContainText("No holdings")
      expect(await exported("lifetime")).toEqual(report)
      await refresh(report)
      await expect(error).toHaveCount(0)
    }
    const partial = structuredClone(report)
    const group = partial.exposure.events[0],
      first = group.outcomes[0]
    const key = Object.keys(first.held_by_member)[0]
    Object.assign(partial.state.members[key].lots[first.asset], {
      shares: "1",
      acquired_shares: "3",
      cost_basis_usd: "1.00",
    })
    first.held_usd = first.held_by_member[key] = "0." + "3".repeat(28)
    group.held_usd = "2.35" + "3".repeat(26)
    await refresh(partial)
    await expect(risk).toContainText("Combined held cost " + group.held_usd)
    expect(await exported("lifetime")).toEqual(partial)
    const wrong = structuredClone(partial)
    wrong.exposure.events[0].outcomes[0].held_by_member[key] = "0." + "3".repeat(27) + "4"
    await refresh(wrong)
    await expect(error).toBeVisible()
    expect(await exported("lifetime")).toEqual(partial)
    const unknown = structuredClone(partial)
    for (const e of unknown.request.events ?? unknown.state.observations) delete e.event_id
    unknown.exposure.unlinked = unknown.exposure.events[0].outcomes
    unknown.exposure.events = []
    await refresh(unknown)
    await expect(risk).toContainText("Event overlap unknown for 2 outcomes")
    await expect(risk).toContainText("Held cost " + first.held_usd)
    expect(await exported("lifetime")).toEqual(unknown)
    await refresh(report)
    await expect(risk).toContainText("Combined held cost 4.040000")
    const dates = { from: "2026-12-13", through: "2026-12-13" }
    for (const [key, value] of Object.entries(dates))
      await page.locator("input[name=" + key + "]").fill(value)
    await button("Show period").click()
    await expect(page.getByText("4 recorded decisions in this period")).toBeVisible()
    const period = await (
      await page.request.get("/api/joint-period", { params: { ...params, ...dates } })
    ).json()
    const saved = await exported("period")
    expect(saved.period.decisions).toEqual(period.period.decisions)
    expect(saved.period.journal_through_seq).toBe(report.state.journal.length)
    await expect(
      page.getByText(
        "Through record 4 · Exported " + new Date(saved.period.exported_ms).toISOString()
      )
    ).toBeVisible()
    await page.route("**/api/joint-period?*", (route) => route.fulfill({ json: saved }), {
      times: 1,
    })
    await page.locator("input[name=from]").fill("2026-12-12")
    await button("Show period").click()
    await expect(page.getByText(/Showing the last verified period below/)).toBeVisible()
    expect(await exported("period")).toEqual(saved)
    expect(saved.period.decisions.map((d: { asset: string }) => d.asset)).toEqual([
      "8020",
      "8020",
      "8021",
      "8021",
    ])
    for (const variant of ["other order", "wrong index", "missing origin", "ambiguous origin"]) {
      await page.route(
        "**/api/joint-report?*",
        async (route) => {
          const json = structuredClone(report)
          const rows = json.state.journal
          if (variant === "other order") {
            ;(json.request.events ?? json.state.observations).reverse()
            rows[0].event_index = 1
            rows[2].event_index = 0
          } else if (variant === "wrong index") rows[0].event_index = 1
          else if (variant === "ambiguous origin") {
            const events = json.request.events ?? json.state.observations
            events.push({ ...events[0] })
          } else rows[1].order.id = "060f9b9e-6cc0-402a-a480-6f138a3d3292"
          await route.fulfill({ json })
        },
        { times: 1 }
      )
      const read = page.waitForResponse((r) => r.url().includes("/api/joint-report?"))
      await button("Refresh").click()
      await read
      await expect(
        decision(2).getByText(
          variant === "other order"
            ? /Observation ref-8 · Asset 8020/
            : /Original observation not linked/
        )
      ).toBeVisible()
      await expect(decision(2).getByText(/Observation ref-8 · Asset 8021/)).toHaveCount(0)
    }
  }
})

test("an overwritten save is identifiable after closing every tab", async ({
  browser,
  page,
  request,
  baseURL,
}) => {
  const draft = {
    id: crypto.randomUUID(),
    revision: 0,
    address: "0x" + "e03a".repeat(10),
    name: "Archive sample",
    budget_usd: "30.00",
    entry_usd: "2.00",
    policy: "hold_to_resolution",
  }
  const headers = { origin: new URL(baseURL!).origin }
  async function save(data: typeof draft) {
    if (data.revision) {
      const current = (await (await request.get("/api/workspace")).json()).drafts.find(
        (row: typeof draft) => row.id === data.id && row.revision === data.revision
      )
      Object.assign(data, { edit_base: current.edit_base })
    }
    const proposal = await (await request.post("/api/preview", { data, headers })).json()
    const result = await request.post("/api/draft", {
      data: { ...data, review: proposal.review },
      headers,
    })
    expect(result.status()).toBe(200)
    return proposal
  }
  await save(draft)
  await page.goto("/")
  await page.getByRole("button", { name: "Builder", exact: true }).click()
  const row = page.locator("#saved-drafts > div").filter({ hasText: draft.id })
  await row.getByText("Reopen").click()
  await page.getByLabel("Draft name").fill("Revised")
  const preview = page.waitForResponse((r) => r.url().endsWith("/api/preview"))
  await page.getByRole("button", { name: "Preview draft" }).click()
  const approved = await (await preview).json()
  await page.getByText("Save reference · revision 2").click()
  await expect(page.getByText(approved.save_reference, { exact: true })).toBeVisible()
  const wait = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const committed = Promise.withResolvers<void>()
  let writes = 0
  await page.route("**/api/draft", async (route) => {
    writes++
    started.resolve()
    await wait.promise
    const response = await route.fetch({ maxRetries: 0 })
    expect(response.status()).toBe(200)
    await route.abort("connectionreset")
    committed.resolve()
  })
  const read = async () =>
    (
      await (
        await request.get("/api/draft-receipt", { params: { draft: draft.id, revision: "2" } })
      ).json()
    ).receipt
  expect(await read()).toBeNull()
  await page.getByRole("button", { name: "Save inactive draft" }).click()
  await started.promise
  expect(await read()).toBeNull()
  wait.resolve()
  await committed.promise
  await page.context().close()
  await save({ ...draft, revision: 2 })
  const peer = { ...draft, id: crypto.randomUUID() }
  await save(peer)
  const similar = await save({ ...peer, name: "Revised", revision: 1 })
  await save({ ...peer, revision: 2 })
  const before = await (await request.get("/api/workspace")).json()
  const proof = await read()
  expect(proof.reference).toBe(approved.save_reference)
  expect(proof.reference).not.toBe(similar.save_reference)
  const fresh = await browser.newPage({ baseURL })
  fresh.on("request", (r) => {
    if (r.method() === "POST") writes++
  })
  await fresh.goto("/")
  await fresh.getByRole("button", { name: "Builder", exact: true }).click()
  const target = fresh.locator("#saved-drafts > div").filter({ hasText: draft.id })
  await expect(target.getByText(/Archive sample · revision 3/)).toBeVisible()
  await target.getByText("Check earlier saves").click()
  await target.getByLabel("Saved revision").fill("2")
  await target.getByRole("button", { name: "Check save receipt" }).click()
  await expect(target.getByText(proof.reference, { exact: true })).toBeVisible()
  await expect(target.getByText(proof.terms_id, { exact: true })).toBeVisible()
  await expect(target.getByText(/Recorded · revision 2/)).toContainText(proof.recorded_at)
  expect(writes).toBe(1)
  expect(await (await request.get("/api/workspace")).json()).toEqual(before)
  await fresh.close()
})

test("competing controls distinguish a committed request from the later state", async ({
  page,
  request,
  baseURL,
}) => {
  const headers = { origin: new URL(baseURL!).origin, connection: "close" }
  const linked = (await (await request.get("/api/workspace")).json()).linked_runs
  const run = linked.find(
    (link: { draft_id: string }) => link.draft_id === "550abb4a-116e-49b6-9f8b-b47e7987e921"
  ).run_id
  async function snapshot() {
    return (await request.get("/api/run-export", { params: { run }, headers })).json()
  }
  async function peer(action: string, control_version: string) {
    return request.post("/api/" + action, { headers, data: { run, control_version } })
  }
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const press = async (name: string) => {
    await button(name).click()
    await expect(page.getByText("Run " + run + " · 2.000400 simulated USD available")).toBeVisible()
    await button("Confirm · " + name).click()
  }
  const initial = await snapshot()
  expect(initial.state.supervised).toBe(true)
  expect(initial.entry_approvals).toBe(initial.intents.length)
  expect((await (await peer("supervise", initial.control_version)).json()).outcome).toBe(
    "unchanged"
  )
  await page.goto("/?tool=independent")
  await page.getByLabel("Filter this page").fill(run)
  await page.locator("#row-" + run).click()
  const committed = Promise.withResolvers<void>(),
    interrupt = Promise.withResolvers<void>()
  let variant = "lost"
  const sent: string[] = []
  await page.route(/\/api\/(pause|resume|unsupervise|supervise)$/, async (route) => {
    const action = new URL(route.request().url()).pathname.split("/").at(-1)!
    sent.push(action)
    const data = route.request().postDataJSON()
    expect(data.run).toBe(run)
    const response = await route.fetch({
      headers: { ...route.request().headers(), connection: "close" },
      maxRetries: 0,
    })
    expect(response.status()).toBe(200)
    if (variant === "lost") {
      committed.resolve()
      await interrupt.promise
      return route.abort("connectionreset")
    }
    const json = await response.json()
    expect(json.outcome).toBe("committed")
    if (variant === "wrong effect") {
      expect(action).toBe("resume")
      json.current.state.paused = true
      json.current.entry_capacity.hold = "paused"
    }
    if (variant === "wrong capacity") json.current.entry_capacity.cash_allowances = 1
    if (variant === "later") {
      const later = await peer("pause", json.control_version)
      expect(later.status()).toBe(200)
      json.current = (await later.json()).current
    }
    if (variant === "missing") json.current = null
    await route.fulfill({ json })
  })
  await press("Pause entries")
  await committed.promise
  await button("Operations").click()
  const notice = page.getByRole("region", { name: "Needs review" }).filter({ hasText: run })
  await expect(notice).toContainText("pause")
  interrupt.resolve()
  await expect(notice).toContainText(/Reply interrupted. The current state alone/)
  const joint = "9a0a9c11-30ba-426f-8fd9-2424b6c50001"
  const jointReport = async () =>
    (await page.request.get("/api/joint-report", { params: { shared_account_id: joint } })).json()
  const before = await jointReport()
  const refused = Promise.withResolvers<void>(),
    deliver = Promise.withResolvers<void>()
  let subscriptions = 0
  await page.route("**/api/joint-supervise", async (route) => {
    subscriptions++
    expect(route.request().postDataJSON()).toEqual({
      shared_account_id: joint,
      version: before.version,
    })
    const response = await route.fetch({
      headers: { ...route.request().headers(), connection: "close" },
      maxRetries: 0,
    })
    expect(response.status()).toBe(409)
    expect(await response.json()).toMatchObject({
      outcome: "refused",
      diagnostic: { reason: "reader_limit" },
    })
    refused.resolve()
    await deliver.promise
    await route.fulfill({ response })
  })
  await button("Forward & Replay").click()
  await page.getByLabel("Shared account ID").fill(joint)
  await button("Open account").click()
  await button("Start supervised reading").click()
  await expect(page.getByText(/2 readers needed.*1 of 2 in use/)).toBeVisible()
  await button("Confirm change").click()
  await refused.promise
  await button("Operations").click()
  await expect(page.getByRole("region", { name: "Needs review" })).toHaveCount(2)
  deliver.resolve()
  const sharedNotice = page.getByRole("region", { name: "Needs review" }).filter({ hasText: joint })
  await expect(sharedNotice).toContainText("Not enough reader slots")
  await expect(page.getByText("1 of 2 reader slots in use")).toBeVisible()
  await expect(page.locator("#row-" + run)).toBeVisible()
  await button("Review Shared control").click()
  await expect(page.getByText(/Not enough reader slots/)).toBeVisible()
  await expect(button("Start supervised reading")).toBeEnabled()
  expect(await jointReport()).toEqual(before)
  expect(subscriptions).toBe(1)
  await button("Review Independent control").click()
  await expect(page.getByText(/Reply interrupted. The current state alone/)).toBeVisible()
  await expect(button("Resume entries")).toBeEnabled()
  const paused = await snapshot()
  expect(paused.state.paused).toBe(true)
  expect((await peer("resume", initial.control_version)).status()).toBe(409)
  expect(await snapshot().then((v) => v.control_version)).toBe(paused.control_version)
  variant = "wrong effect"
  await press("Resume entries")
  await expect(button("Pause entries")).toBeEnabled()
  await expect(page.getByText(/Reply interrupted. The current state alone/)).toBeVisible()
  variant = "wrong capacity"
  await press("Pause entries")
  await expect(button("Resume entries")).toBeEnabled()
  await expect(page.getByText(/Reply interrupted. The current state alone/)).toBeVisible()
  variant = "later"
  await press("Resume entries")
  await expect(page.getByText(/A later control is visible/)).toBeVisible()
  await expect(button("Resume entries")).toBeEnabled()
  variant = "missing"
  await press("Stop supervised reading")
  await expect(page.getByText(/No snapshot in receipt/)).toBeVisible()
  const stopped = await snapshot()
  expect(stopped.state.supervised).toBe(false)
  expect(stopped.state.paused).toBe(true)
  variant = "ok"
  await press("Start supervised reading")
  await expect(button("Stop supervised reading")).toBeEnabled()
  await expect(button("Resume entries")).toBeEnabled()
  await press("Resume entries")
  await expect(button("Pause entries")).toBeEnabled()
  const end = await snapshot()
  expect(end.state.supervised).toBe(true)
  expect(end.intents).toEqual(initial.intents)
  expect(end.state.cash).toBe(initial.state.cash)
  expect(end.state.reserved).toBe(initial.state.reserved)
  expect(sent).toEqual(["pause", "resume", "pause", "resume", "unsupervise", "supervise", "resume"])
})

test("recorded and public starts retain their source on a narrow screen after interrupted commits", async ({
  page,
}) => {
  const headers = { connection: "close" }
  const workspace = await (await page.request.get("/api/workspace", { headers })).json()
  const drafts = ["550abb4a-116e-49b6-9f8b-b47e7987e921", "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"]
  const source = workspace.linked_runs.find(
    (r: { draft_id: string }) => r.draft_id === drafts[0]
  ).run_id
  const windows = await (
    await page.request.get("/api/joint-source", { params: { run: source }, headers })
  ).json()
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await page.setViewportSize({ width: 375, height: 812 })
  for (const forward of [false, true]) {
    const ids = forward ? [0, 1].map((n) => "78f23215-80e1-4ad3-9bc5-b17b5d99460" + n) : drafts
    const writes: string[] = []
    const path = forward ? "/api/joint-forward-start" : "/api/joint-start"
    await page.route("**" + path, async (route) => {
      const body = route.request().postDataJSON()
      writes.push(body.shared_account_id)
      expect(body.drafts).toEqual(ids.map((id) => [id, 1]))
      if (forward) expect(body.asset_cap_usd).toBe("6.00")
      else expect(body).toMatchObject({ source, window: windows.windows[0].digest })
      const response = await route.fetch({
        headers: { ...route.request().headers(), ...headers },
        maxRetries: 0,
      })
      expect(response.status()).toBe(200)
      expect((await response.json()).outcome).toBe("committed")
      await route.abort("connectionreset")
    })
    await page.goto("/?tool=shared")
    if (!forward) await button("Recorded window").click()
    await page.getByLabel("Member 1").selectOption(ids[0])
    await page.getByLabel("Member 2").selectOption(ids[1])
    await page.getByLabel("Shared cash").fill("10.00")
    if (forward) {
      await page.getByLabel("Per outcome").fill("1.00")
      await button("Review shared simulation").click()
      await expect(page.getByText(/Fit both entry amounts/)).toBeVisible()
      await page.getByLabel("Per outcome").fill("6.00")
    } else {
      await page.getByLabel("Independent run ID").fill(source)
      await button("Inspect recording").click()
      await page.getByRole("radio").first().check()
    }
    await button("Review shared simulation").click()
    const risk = page.getByRole("region", { name: "Shared exposure" })
    await expect(risk).toContainText(
      forward ? "No holdings or pending commitments" : "Recorded window"
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await button(forward ? "Start Forward" : "Start Replay").click()
    await expect(page.getByText(/creating request is unknown/)).toBeVisible()
    await button("Open verified account").click()
    expect(writes).toHaveLength(1)
    await expect(
      page.getByText("Account " + writes[0], { exact: true }).filter({ visible: true })
    ).toBeVisible()
    const record = await (
      await page.request.get("/api/joint-report", {
        params: { shared_account_id: writes[0] },
        headers,
      })
    ).json()
    expect(record.state.journal).toEqual([])
    if (forward) {
      expect(record.config.reader_slots).toBe(2)
      expect(record.state.supervised).toBe(false)
      expect(ids.map((id) => record.state.members[id].paused)).toEqual([true, true])
      await expect(page.getByRole("heading", { name: "Monitoring off" })).toBeVisible()
    } else {
      expect(record.request.recorded).toEqual(windows.windows[0])
      expect(record.request.events).toHaveLength(windows.windows[0].count)
      await expect(button("Advance one step")).toBeEnabled()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  }
  expect(await (await page.request.get("/api/workspace", { headers })).json()).toEqual(workspace)
})

test("an absent watch stays uncertain without blocking another address", async ({ page }) => {
  const a = "0x" + "0a13".repeat(10),
    b = "0x" + "0b13".repeat(10)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const directory = async () => (await (await page.request.get("/api/watched")).json()).wallets
  const workspace = async () => (await page.request.get("/api/workspace")).json()
  const before = await workspace(),
    others = await directory()
  const arrived = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  const attempts: { id: string; label: string; address: string }[] = []
  let produced = 0
  await page.route("**/api/resolve-wallet?*", (route) => {
    const address = new URL(route.request().url()).searchParams.get("address")
    return route.fulfill({
      json: {
        requested_address: address,
        trading_wallet: address,
        wallet_type: null,
        access: "view_only",
        source: "Polymarket Gamma public profile",
        observed_at: new Date().toISOString(),
        stale: false,
      },
    })
  })
  await page.route("**/api/watch-view?*", (route) => route.abort())
  await page.route("**/api/watch", async (route) => {
    const input = route.request().postDataJSON()
    if (input.address !== a) return route.continue()
    attempts.push(input)
    if (attempts.length === 1) return route.abort("connectionreset")
    arrived.resolve()
    await finish.promise
    const response = await route.fetch({ maxRetries: 0 })
    expect(response.status()).toBe(200)
    produced++
    return route.abort("connectionreset")
  })
  async function add(address: string, label: string) {
    await page.getByLabel("Public signer or profile address").fill(address)
    await button("Verify public address").click()
    await page.getByLabel("Private label").fill(label)
    await button("Watch publicly").click()
  }
  await page.goto("/")
  await button("I know a wallet").click()
  await add(a, "Delayed A")
  await expect(page.getByText(/Outcome unknown/)).toBeVisible()
  await expect(button("Watch publicly")).toBeDisabled()
  for (let i = 0; i < 2; i++) {
    const checked = page.waitForResponse((r) => r.url().endsWith("/api/watched"))
    await button("Check same watch").click()
    await checked
    await expect(button("Retry identical request")).toBeEnabled()
  }
  expect(await directory()).toEqual(others)
  expect(attempts.length).toBe(1)
  await add(b, "Independent B")
  await button("Open existing watch").click()
  await expect(page.getByText(/Outcome unknown/)).toBeVisible()
  const second = (await directory()).find((r: { address: string }) => r.address === b)
  expect(second).toMatchObject({ label: "Independent B", revision: 1 })
  await page.getByLabel("Watch label").fill("Revised B")
  await button("Retry identical request").click()
  await arrived.promise
  try {
    await button("Rename watch").click()
    await expect(page.getByText(/revision 2 verified/)).toBeVisible()
    expect(await directory()).toContainEqual({ ...second, label: "Revised B", revision: 2 })
    await button("Remove watch").click()
    await button("Confirm removal").click()
    await expect(page.getByText(/is absent/)).toBeVisible()
    expect(await directory()).toEqual(others)
    expect(produced).toBe(0)
  } finally {
    finish.resolve()
  }
  await expect(page.getByText(/Reply interrupted.*revision 1 verified/)).toBeVisible()
  await expect(button("Check same watch")).toHaveCount(0)
  expect(attempts).toEqual([attempts[0], attempts[0]])
  expect(produced).toBe(1)
  const after = await directory()
  expect(after.filter((r: { address: string }) => r.address !== a)).toEqual(others)
  expect(after.filter((r: { address: string }) => r.address === a)).toEqual([
    { ...attempts[0], revision: 1 },
  ])
  expect(await workspace()).toEqual(before)
})
