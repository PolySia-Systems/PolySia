import { expect, test, type Page } from "@playwright/test"
import { createHash } from "node:crypto"
import { sample } from "./observations.ts"

test.use({ baseURL: sample })
const wallet = "0x" + "1".repeat(40)
const other = "0x" + "2".repeat(40)
const uuid = (n: number) => "521b7280-a7d4-4dfb-a22c-" + String(n).padStart(12, "0")
const lifetime = uuid(1),
  mandate = uuid(2),
  run = uuid(3),
  intent = uuid(4),
  opening = uuid(5)
const installation = lifetime.replaceAll("-", "")
const action = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true })

async function isolated(page: Page, scenario: "pending" | "sales" | "copy") {
  const now = Date.now()
  const preferences = {
    appearance: "system",
    table_spacing: "auto",
    time_zone: "UTC",
    budget_usd: "50.00",
    entry_usd: "5.00",
    policy: "hold_to_resolution",
    operations_refresh: "normal",
  }
  const settings = { period: "week", preferences, revision: 0 }
  const pending = { wallet, intent, reserve: "2.020000", status: "uncertain" }
  const isPending = scenario === "pending",
    auto = scenario === "copy"
  const subject = { lifetime, wallet, session: uuid(10), revision: 1 }
  const grant = {
    ...subject,
    operation: uuid(9),
    status: "readable",
    permission: "read",
    paused: false,
    signer: wallet,
    network: "Polygon",
    label: "Owner A",
    expires: new Date(now + 3600000).toISOString(),
  }
  const { lifetime: _lifetime, ...account } = grant
  const state = {
    failed: isPending,
    removed: false,
    missing: false,
    expired: false,
    short: false,
    blocked: 0,
    scan: "gap",
    version: 1,
    writes: [] as string[],
    reads: [] as string[],
    control: { revision: 1, since_ms: now, state: "open", command: null as string | null },
  }
  const quote = {
    mandate,
    asset: "8090",
    leader: null,
    member: null,
    nominal: "4",
    limit: "0.50",
    origin: "manual",
    quote_ms: now,
    expires_ms: now + 60000,
    condition: "0x" + "a".repeat(64),
    outcome: 0,
    source_ms: null,
    available: "10.00",
  }
  const records = [intent, opening].slice(0, isPending ? 1 : 2).map((id, i) => ({
    ...quote,
    action: uuid(6 + i),
    intent: id,
    maximum: "2.02",
    per_order: "6",
    run,
    signed: "2",
    fee: "0.02",
    unit: "pUSD",
    status: isPending ? "uncertain" : "closed",
    reserve: isPending ? "2.02" : "0",
    fills: isPending
      ? []
      : [
          {
            quantity: i ? "3" : "2",
            price: "0.50",
            side: "BUY",
            kind: "settled",
            cost: i ? "1.51" : "1.01",
            fee: "0.01",
            trade: "trade-" + i,
            venue_order: "0x" + String(i + 1).repeat(64),
          },
        ],
  }))
  const draft = uuid(8)
  const book = {
    mandate,
    run,
    subject,
    manual: !auto && !isPending,
    manual_sales: !auto && !isPending,
    ready: true,
    paused: false,
    stopped: false,
    restriction: "open",
    execution: "isolated",
    host_intervention: false,
    assets: ["8090"],
    expires_ms: now + 3600000,
    fee_limit: "0.50",
    maximum: "10.00",
    per_order: "6",
    committed: auto ? "0" : isPending ? "2.02" : "2.52",
    allocation_residue: auto ? "0" : null,
    records: auto ? [] : records,
    members: auto
      ? [
          {
            draft,
            entry: "2",
            name: "Cedar",
            leader: other,
            terms: "b".repeat(64),
            budget: "10",
            weight: "100",
            held: false,
            revision: 1,
          },
        ]
      : [],
  }
  // All API calls terminate in this browser context. Nothing is signed or submitted.
  await page.route("**/api/**", async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname.slice(5)
    const respond = (json: unknown, status = 200) =>
      route.fulfill({ status, headers: { "X-PolySia-Installation": installation }, json })
    if (path === "sign-in")
      return respond({ installation, bearer: "a".repeat(64), version: "1.0.0", lifetime: 3600 })
    if (!req.headers().authorization) return respond({}, 403)
    const post = req.method() === "POST"
    const body = post ? req.postDataJSON() : undefined
    if (post && path !== "orders" && path !== "account-section") state.writes.push(path)
    if (path === "workspace")
      return state.failed
        ? respond({}, 503)
        : respond({ ...settings, drafts: [], selections: [], linked_runs: [] })
    if (path === "settings") return respond(settings)
    if (path === "send-control") {
      if (post)
        state.control = {
          revision: body.revision + 1,
          since_ms: now,
          state: body.state,
          command: body.command,
        }
      return respond(state.control)
    }
    if (path === "order-attention")
      return respond({
        pending: isPending,
        snapshot: {
          lifetime,
          restriction: state.control.state,
          priority: isPending ? pending : null,
          connections: 2,
          blocked: state.blocked,
          observed: new Date(now).toISOString(),
          supervised: 0,
        },
      })
    if (path === "connections")
      return respond({
        lifetime,
        verified_at: new Date().toISOString(),
        mode: "provider",
        execution: "isolated",
        accounts: [
          ...(state.removed
            ? []
            : [
                {
                  ...account,
                  status: state.expired ? "expired" : "readable",
                  expires: new Date(
                    Date.now() + (state.expired ? -60000 : state.short ? 1400 : 3600000)
                  ).toISOString(),
                },
              ]),
          {
            ...account,
            label: "Owner B",
            status: "expired",
            expires: new Date(now - 60000).toISOString(),
            wallet: other,
            signer: other,
            session: uuid(11),
            operation: uuid(12),
          },
        ],
        outstanding: isPending ? [pending] : [],
        more_outstanding: false,
        receipt_only: state.removed || state.expired || !isPending ? [] : [wallet],
        order_reviews: state.removed || state.expired ? [] : [wallet],
      })
    if (path === "account-section") {
      if (body.wallet !== wallet || state.removed || state.expired) return respond({}, 403)
      const time = new Date().toISOString()
      const funds = body.section === "funds"
      return respond({
        ...body,
        observed: time,
        verified_at: time,
        coverage: funds ? "partial" : "complete",
        balance: funds ? "11.00" : null,
        available: null,
        source: null,
        orders: null,
        sell_commitments: null,
        holdings: [],
        history_count: body.section === "history" ? 0 : null,
      })
    }
    if (path === "orders") {
      state.reads.push(body.wallet)
      if (body.wallet !== wallet || state.removed || state.expired || state.missing)
        return respond({}, 503)
      const healthy = state.scan === "current"
      const monitoring =
        state.scan === "lost"
          ? null
          : {
              status: state.scan,
              since_ms: now - 600000,
              attempted_ms: now,
              through_ms: now - 10000,
              last_signal_ms: null,
              held_members: healthy ? {} : { [draft]: state.scan },
              missing_assets: healthy ? [] : ["8090"],
              sale_unknown: healthy ? [] : ["8090"],
            }
      return respond({
        ...book,
        receipt_only: isPending,
        revision: state.version,
        ...(auto
          ? {
              automatic: true,
              observed: healthy ? new Date(now).toISOString() : null,
              monitoring,
              skipped: { action: "BUY", member: draft, source_ms: now - 30000, reason: "price" },
            }
          : {}),
      })
    }
    if (path === "order-review")
      return respond({
        ...quote,
        action: body.instruction.id,
        subject,
        intent: body.intent,
        maximum: "0",
        fee: "0.010000",
        nominal: "2",
        limit: "0.50",
        signed: "2",
        exit_reason: "manual",
        opening: body.instruction.opening,
        unit: "shares",
        review: "c".repeat(64),
        clock: { earliest_ms: now, latest_ms: now, observed_ms: now },
      })
    return respond({}, 503)
  })
  await page.route("**/health", (route) => route.fulfill({ status: 503, json: {} }))
  return state
}
async function enter(page: Page) {
  await page.goto("/")
  await page.getByLabel("Two-minute owner code").fill("0".repeat(16))
  await action(page, "Sign in").click()
}
async function openOrders(page: Page) {
  await enter(page)
  await link(page, "Accounts").click()
  await page
    .locator(".wrow")
    .filter({ hasText: "Owner A" })
    .getByRole("button", { name: "Select account" })
    .click()
  await expect(page.getByText("Orders and commitments", { exact: true })).toBeVisible()
}

test("an uncertain intent stays bound to its wallet through unavailable research, halt and re-entry", async ({
  page,
}) => {
  const state = await isolated(page, "pending")
  await enter(page)
  const halt = action(page, "Halt sends"),
    retry = action(page, "Retry workspace")
  await expect(retry).toBeVisible()
  await expect(halt).toBeEnabled()
  await link(page, "Settings").click()
  await expect(page.getByLabel("Ranking period")).toHaveValue("week")
  await link(page, "Command Center").click()
  await halt.click()
  await action(page, "Confirm halted").click()
  await expect(page.getByText("Verified installation change.")).toBeVisible()
  expect(state.control.state).toBe("halted")
  state.failed = false
  await retry.click()
  await expect(link(page, "Discovery")).toBeVisible()
  await link(page, "Accounts").click()
  await page
    .locator(".wrow")
    .filter({ hasText: "Owner B" })
    .getByRole("button", { name: "Select account" })
    .click()
  await expect(page.getByRole("article")).toHaveCount(0)
  const locate = async () => {
    await action(page, "Order requires attention").click()
    const alert = page.getByRole("dialog")
    await expect(alert).toContainText(intent)
    await expect(alert).toContainText(wallet)
    await alert.getByRole("button", { name: "Find original receipt" }).click()
  }
  await locate()
  const receipt = page.getByRole("article").filter({ hasText: intent })
  await expect(receipt).toBeFocused()
  await expect(receipt).toContainText("Do not resend")
  expect(state.reads).toEqual([wallet])
  state.failed = true
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(retry).toBeVisible()
  await expect(receipt).toContainText("2.02 pUSD")
  state.removed = true
  await enter(page)
  await expect(halt).toBeDisabled()
  await link(page, "Accounts").click()
  const show = action(page, "Show outstanding details")
  const check = action(page, "Check account access")
  const privateDetails = async () => {
    await expect(show).toBeVisible()
    for (const text of [intent, wallet, "2.020000"])
      await expect(page.locator("body")).not.toContainText(text)
  }
  await privateDetails()
  await show.click()
  await expect(page.locator("body")).toContainText("2.020000 pUSD")
  await expect(page.getByText(/Receipt inaccessible/)).toBeVisible()
  await expect(receipt).toHaveCount(0)
  await page
    .locator(".wrow")
    .filter({ hasText: "Owner B" })
    .getByRole("button", { name: "Select account" })
    .click()
  await privateDetails()
  await link(page, "Settings").click()
  await link(page, "Accounts").click()
  await privateDetails()
  const before = state.reads.length
  state.expired = true
  state.removed = false
  await check.click()
  await expect(page.locator(".wrow").filter({ hasText: "Owner A" })).toContainText("expired")
  await locate()
  await expect(page.getByText(/Original receipt unavailable for this access/)).toBeVisible()
  expect(state.reads).toHaveLength(before)
  await page
    .locator(".wrow")
    .filter({ hasText: "Owner B" })
    .getByRole("button", { name: "Select account" })
    .click()
  state.expired = false
  state.missing = true
  await check.click()
  await expect(page.locator(".wrow").filter({ hasText: "Owner A" })).toContainText("readable")
  await locate()
  const retryReceipt = page
    .locator("section.wpanel")
    .filter({ has: page.getByRole("heading", { name: "Orders", exact: true }) })
    .getByRole("button", { name: "Retry" })
  await expect(retryReceipt).toBeVisible()
  await expect(receipt).toHaveCount(0)
  state.missing = false
  await retryReceipt.click()
  await expect(receipt).toBeFocused()
  await expect(page.locator("body")).toContainText("Balance11.00 pUSD")
  state.short = true
  await check.click()
  await expect(receipt).toHaveCount(0)
  await expect(page.getByText(/Original receipt unavailable for this access/)).toBeVisible()
  await expect(page.locator("body")).not.toContainText("Balance11.00 pUSD")
  expect(state.reads.every((value) => value === wallet)).toBe(true)
  expect(state.writes).toEqual(["send-control"])
})

test("leader coverage distinguishes a gap, interruption, worker loss and current observation", async ({
  page,
}) => {
  const state = await isolated(page, "copy")
  await openOrders(page)
  const desk = page.locator("section.wpanel").filter({ hasText: "Orders and commitments" })
  await expect(desk).toContainText("Copy held · Cedar · " + uuid(8) + " · gap")
  await expect(desk).toContainText("Missing market evidence · 8090")
  await expect(desk).toContainText("Sale coverage unverified · 8090")
  await expect(desk).toContainText("Last skipped copy · Cedar")
  await expect(desk).toContainText(/Complete through.*UTC/)
  for (const status of ["interrupted", "lost", "current"]) {
    state.scan = status
    await action(page, "Refresh orders").click()
    await expect(desk).toContainText(
      "Leader coverage" + (status === "lost" ? "Unavailable" : status)
    )
    if (status === "current") await expect(desk).not.toContainText("Monitoring incomplete")
    else await expect(desk).toContainText("Monitoring incomplete")
  }
  expect(state.writes).toEqual([])
})

test("sale reviews bind one of two same-asset openings and expire on a changed revision", async ({
  page,
}) => {
  const state = await isolated(page, "sales")
  await openOrders(page)
  await expect(page.getByRole("article").filter({ hasText: intent })).toContainText(
    "Remaining settled shares2 shares"
  )
  const sale = page.getByRole("combobox", { name: "Action" })
  const dialog = page.getByRole("dialog")
  for (const [id, remaining] of [
    [intent, "2"],
    [opening, "3"],
  ]) {
    await sale.selectOption(id)
    await page.getByLabel("Nominal shares").fill("2")
    await page.getByLabel("Limit price").fill("0.50")
    await page.getByLabel("Maximum fee").fill("0.01")
    await action(page, "Review sale").click()
    await expect(dialog).toContainText("Opening intent" + id)
    await expect(dialog).toContainText("Remaining settled shares" + remaining + " shares")
    await expect(dialog).toContainText("Maximum fee0.010000 pUSD")
    await expect(dialog).toContainText("Signed sale2 shares")
    if (id === intent) await action(page, "Discard review").click()
  }
  state.version++
  await expect(dialog).toHaveCount(0, { timeout: 8000 })
  expect(state.writes).toEqual(["order-review", "order-review"])
})

test("operator fingerprint, expiry and holds guard the preview and reconcile a dropped apply reply", async ({
  page,
}) => {
  await isolated(page, "sales")
  const before = { concurrency: null, budget: null },
    maximum = { concurrency: 4, budget: 20 }
  let permitted = false,
    held = false,
    applied = false,
    fingerprint = ""
  const requests: { reference: string; change: { concurrency: number } }[] = []
  const release = Promise.withResolvers<void>(),
    started = Promise.withResolvers<void>()
  await page.route("**/api/read-*", async (route) => {
    const req = route.request()
    const digest = createHash("sha256").update(req.headers()["x-polysia-tab"]).digest("hex")
    fingerprint ||= digest
    expect(digest).toBe(fingerprint)
    const respond = (json: unknown) =>
      route.fulfill({ headers: { "X-PolySia-Installation": installation }, json })
    if (req.url().endsWith("/read-limits"))
      return respond({
        applied: 1,
        deliveries: [],
        recent: [],
        lifetime,
        revision: applied ? 2 : 1,
        maximum,
        requested: applied ? { concurrency: 2, budget: null } : before,
        effective: applied ? { ...maximum, concurrency: 2 } : maximum,
        permitted,
        held,
        unresolved: 0,
        outstanding: 0,
        spent: 0,
        reserved_units: 0,
        protected_spent: 0,
        protected_active: 0,
        next_unit_ms: null,
        window_ms: 10000,
        observed_ms: Date.now(),
        reason: held ? "draining" : "automatic",
        routes: [],
      })
    const body = req.postDataJSON()
    requests.push(body)
    if (requests.length === 1) {
      started.resolve()
      await release.promise
    }
    if (req.url().endsWith("/read-apply")) {
      expect(requests.length).toBe(4)
      applied = true
      return route.abort()
    }
    if (applied && requests.length === 5) {
      // The apply advanced the revision. A new hold blocks the receipt lookup.
      held = true
      return route.fulfill({ status: 409, ...diagnostic("previewLimits") })
    }
    return respond({
      before,
      after: body.change,
      request: body,
      committed: applied,
      resulting_revision: 2,
      authority: uuid(21),
    })
  })
  await enter(page)
  await link(page, "Command Center").click()
  const panel = page
    .locator("section.wpanel")
    .filter({ has: page.getByRole("heading", { name: "Read limits", exact: true }) })
  const concurrency = panel.getByLabel(/^Concurrency/)
  const preview = action(page, "Preview limits"),
    apply = action(page, "Apply reviewed limits")
  const refresh = async () => action(page, "Refresh limits").click()
  await expect(panel).toContainText("Authorization required or expired")
  await expect(panel).toContainText(
    "python3 tools/ops.py reads authorize --fingerprint " + fingerprint
  )
  await expect(concurrency).toBeDisabled()
  await expect(preview).toBeDisabled()
  held = permitted = true
  await refresh()
  await expect(panel).toContainText("Held · draining")
  await expect(concurrency).toBeDisabled()
  held = false
  await refresh()
  await concurrency.fill("3")
  await preview.click()
  try {
    await started.promise
    await expect(concurrency).toBeDisabled()
    await expect(preview).toBeDisabled()
  } finally {
    release.resolve()
  }
  await expect(apply).toBeEnabled()
  await concurrency.fill("2")
  await expect(apply).toHaveCount(0)
  await preview.click()
  await expect(panel).toContainText("Concurrency 2 · Budget Default")
  permitted = false
  await refresh()
  await expect(concurrency).toBeDisabled()
  await expect(apply).toHaveCount(0)
  permitted = true
  await refresh()
  await preview.click()
  await apply.click()
  await expect(panel).toContainText("Outcome unknown")
  await expect(concurrency).toBeDisabled()
  await link(page, "Settings").click()
  await link(page, "Command Center").click()
  await expect(concurrency).toBeDisabled()
  await action(page, "Check original change").click()
  await expect(panel).toContainText("A hold or changed revision")
  await expect(panel).toContainText("Held · draining")
  await expect(panel).toContainText(requests[2].reference)
  await expect(action(page, "Check original change")).toBeDisabled()
  await expect(action(page, "Retry identical limit change")).toHaveCount(0)
  await expect(panel.getByRole("button", { name: "Discard" })).toHaveCount(0)
  held = false
  await refresh()
  await action(page, "Check original change").click()
  await expect(panel).toContainText("Confirmed original change at revision 2")
  await expect(panel).toContainText("Worker revision1")
  await expect(panel).toContainText("Current limits2 concurrent")
  expect(requests).toHaveLength(6)
  expect(requests[0].change.concurrency).toBe(3)
  expect(requests[2].change.concurrency).toBe(2)
  expect(new Set(requests.slice(0, 3).map((r) => r.reference)).size).toBe(3)
  expect(requests.slice(3)).toEqual([requests[2], requests[2], requests[2]])
})

test("account and system notices follow preferences while risk warnings remain visible", async ({
  page,
}) => {
  const state = await isolated(page, "sales")
  await enter(page)
  const toast = page.locator("#toast")
  const refresh = async (name: string, blocked: number, restriction: string) => {
    await action(page, name).click()
    state.blocked = blocked
    state.control.state = restriction
    await action(page, "Refresh alerts").click()
    const alert = page.getByRole("dialog")
    await expect(alert).toContainText("Blocked accounts" + blocked)
    await expect(alert).toContainText("Send control" + restriction)
    await page.keyboard.press("Escape")
  }
  await refresh("Account alerts", 1, "open")
  await expect(toast).toContainText("Account or order status changed")
  await refresh("Accounts blocked", 1, "halted")
  await expect(toast).toContainText("Send control or supervision changed")
  await link(page, "Settings").click()
  await page.getByLabel("Account updates").uncheck()
  await page.getByLabel("System updates").uncheck()
  await expect(toast).toHaveCount(0)
  await refresh("Accounts blocked", 0, "halted")
  await expect(action(page, "Account alerts")).toBeVisible()
  await refresh("Account alerts", 1, "entries_paused")
  await expect(action(page, "Accounts blocked")).toBeVisible()
  await expect(toast).toHaveCount(0)
})

const diagnostic = (scope: string) => {
  const reference = "3".repeat(32)
  return {
    headers: { "X-PolySia-Installation": installation, "X-PolySia-Reference": reference },
    json: {
      error: "Rejected",
      outcome: "refused",
      diagnostic: {
        scope,
        reference,
        reason: "rejected",
        observed_at: new Date().toISOString(),
        next_action: "Check the original.",
      },
    },
  }
}
for (const command of ["start", "limit"] as const) {
  test(
    "interrupted research " +
      command +
      " shows the exact scope and retries only a checked original",
    async ({ page }) => {
      await isolated(page, "sales")
      const search = uuid(33)
      const now = Date.now()
      const history =
        command === "start"
          ? []
          : [
              {
                actions: ["limit", "stop"],
                available: false,
                ceiling: 15,
                closed: false,
                completed: 0,
                control: search,
                current: true,
                cycles: 3,
                due_ms: now,
                expires_ms: now + 600000,
                generation: 2,
                minutes: 10,
                pages: 0,
                phase: "ready",
                reason: "",
                search,
                settled: false,
                units: 15,
                used: 0,
              },
            ]
      const attempts: string[] = []
      const lookedUp: string[] = []
      await page.route("**/api/explore-sample**", (route) => {
        const req = route.request()
        if (req.method() === "POST") {
          attempts.push(req.postData()!)
          return route.abort()
        }
        const original = new URL(req.url()).searchParams.get("reference")
        if (original) {
          lookedUp.push(original)
          return route.fulfill({ status: 404, ...diagnostic("searchHistory") })
        }
        return route.fulfill({
          headers: { "X-PolySia-Installation": installation },
          json: {
            history,
            can_start: true,
            lifetime,
            now_ms: Date.now(),
            request: null,
            selected: null,
            sample: null,
            applied: null,
          },
        })
      })
      await enter(page)
      await action(page, "Research tools").first().click()
      const modal = page.getByRole("dialog")
      await expect(action(page, "Start research")).toBeEnabled()
      if (command === "start") {
        await modal.getByLabel("Read attempts").fill("20")
        await modal.getByLabel("Checks", { exact: true }).fill("3")
        await modal.getByLabel("Minutes").fill("12")
        await modal.getByLabel(/Test copies on supplied/).check()
        await modal.getByLabel(/^Simulated budget/).fill("80.00")
        await modal.getByLabel(/^Per entry/).fill("4.25")
        await modal.getByLabel("Maximum runs").fill("4")
        await action(page, "Start research").click()
      } else {
        await modal.getByLabel("New attempt ceiling for " + search).fill("12")
        await action(page, "Apply ceiling").click()
      }
      await expect(modal).toContainText("Result unknown")
      await page.keyboard.press("Escape")
      await link(page, "Command Center").click()
      await link(page, "Discovery").click()
      await action(page, "Review pending research request").click()
      await expect(modal).toContainText("Action" + command)
      await expect(modal.locator("input")).toHaveCount(0)
      await expect(action(page, "Start research")).toHaveCount(0)
      expect(attempts).toHaveLength(1)
      const original = JSON.parse(attempts[0])
      expect(original.action).toBe(command)
      await expect(modal).toContainText(original.reference)
      if (command === "start") {
        expect(original).toMatchObject({
          units: 20,
          cycles: 3,
          minutes: 12,
          enrich: true,
          settlements: true,
          trial: {
            budget_usd: "80.00",
            entry_usd: "4.25",
            max_runs: 4,
            policy: "hold_to_resolution",
          },
        })
        for (const text of [
          "Read attempts20",
          "Checks3",
          "Minutes12",
          "Dated historyIncluded",
          "Market outcomesIncluded",
          "Hold to resolution",
          "80.00 USD",
          "4.25 USD",
          "Maximum runs4",
        ])
          await expect(modal).toContainText(text)
      } else {
        expect(original).toMatchObject({ search, generation: 2, ceiling: 12 })
        for (const text of [
          search,
          "Generation2",
          "Previous ceiling15 attempts",
          "Requested ceiling12 attempts",
        ])
          await expect(modal).toContainText(text)
      }
      const retry = action(page, "Retry identical research request")
      await expect(retry).toHaveCount(0)
      await action(page, "Check original request").click()
      await expect(retry).toBeEnabled()
      expect(lookedUp).toEqual([original.reference])
      expect(attempts).toHaveLength(1)
      await retry.click()
      await expect.poll(() => attempts.length).toBe(2)
      expect(attempts[1]).toBe(attempts[0])
      await expect(retry).toHaveCount(0)
    }
  )
}
for (const competing of [false, true]) {
  test(
    "an undelivered limit change " +
      (competing
        ? "is fenced by a verified competing revision"
        : "permits only one identical retry after readback"),
    async ({ page }) => {
      await isolated(page, "sales")
      const before = { concurrency: null, budget: null }
      const maximum = { concurrency: 4, budget: 20 }
      let revision = 1,
        attempts = 0,
        effects = 0,
        failedRead = false
      const messages: string[] = []
      await page.route("**/api/read-*", (route) => {
        const req = route.request()
        const respond = (json: unknown) =>
          route.fulfill({ headers: { "X-PolySia-Installation": installation }, json })
        if (req.method() === "GET") {
          const requested =
            revision === 1 ? before : { concurrency: competing ? 3 : 2, budget: null }
          return respond({
            lifetime,
            revision,
            applied: revision,
            requested,
            maximum,
            effective: { concurrency: requested.concurrency ?? 4, budget: 20 },
            permitted: true,
            held: false,
            unresolved: 0,
            outstanding: 0,
            protected_active: 0,
            protected_spent: 0,
            reserved_units: 0,
            spent: 0,
            window_ms: 10000,
            observed_ms: Date.now(),
            next_unit_ms: null,
            reason: "automatic",
            routes: [],
            deliveries: [],
            recent:
              revision === 2 && competing
                ? [
                    {
                      request: { lifetime, reference: uuid(98), revision: 1, change: requested },
                      before,
                      after: requested,
                      resulting_revision: 2,
                      committed: true,
                      authority: "host",
                    },
                  ]
                : [],
          })
        }
        messages.push(req.postData()!)
        const body = req.postDataJSON()
        const commit = req.url().endsWith("/read-apply")
        if (commit) {
          attempts++
          if (attempts === 1) {
            if (competing) revision++
            return route.abort()
          }
          expect(competing).toBe(false)
          expect(revision).toBe(1)
          revision++
          effects++
        } else if (attempts === 1) {
          if (!failedRead) {
            failedRead = true
            return route.abort()
          }
          if (competing) return route.fulfill({ status: 409, ...diagnostic("previewLimits") })
        }
        return respond({
          request: body,
          before,
          after: body.change,
          resulting_revision: 2,
          committed: commit,
          authority: commit ? uuid(32) : null,
        })
      })
      await enter(page)
      await link(page, "Command Center").click()
      const panel = page
        .locator("section.wpanel")
        .filter({ has: page.getByRole("heading", { name: "Read limits", exact: true }) })
      await panel.getByLabel(/^Concurrency/).fill("2")
      await action(page, "Preview limits").click()
      await action(page, "Apply reviewed limits").click()
      const retry = action(page, "Retry identical limit change"),
        inspect = action(page, "Check original change")
      await expect(panel).toContainText("Unresolved request")
      await expect(retry).toHaveCount(0)
      await inspect.click()
      await expect.poll(() => failedRead).toBe(true)
      await expect(inspect).toBeEnabled()
      await expect(retry).toHaveCount(0)
      await inspect.click()
      if (competing) {
        await expect(panel).toContainText("Original request conflicted")
        await expect(retry).toHaveCount(0)
        await action(page, "Discard").click()
        await expect(panel.getByLabel(/^Concurrency/)).toHaveValue("3")
      } else {
        await expect(retry).toBeEnabled()
        await retry.click()
        await expect(panel).toContainText("Confirmed original change at revision 2")
        await expect(retry).toHaveCount(0)
      }
      expect(effects).toBe(competing ? 0 : 1)
      expect(attempts).toBe(competing ? 1 : 2)
      expect(new Set(messages).size).toBe(1)
    }
  )
}
