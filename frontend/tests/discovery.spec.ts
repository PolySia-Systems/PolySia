import { test, expect } from "@playwright/test"
import { sample } from "./observations.ts"
import { readFile } from "node:fs/promises"

test.use({ baseURL: sample })

test("the built root loads a validated board and recovers from refusal without an implicit retry", async ({
  page,
}) => {
  const issues: string[] = []
  page.on("pageerror", (error) => issues.push(error.message))
  let calls = 0
  const pending = Promise.withResolvers<void>()
  await page.route("**/api/explore-board?*", async (route) => {
    if (++calls !== 1) return route.continue()
    await pending.promise
    return route.fulfill({ status: 400, json: { error: "Rejected filter." } })
  })
  const response = await page.goto("/")
  expect(await response!.body()).toEqual(await readFile("dist/index.html"))
  await expect(page.getByRole("region", { name: "Trader leaderboard" })).toContainText("Checking")
  pending.resolve()
  await expect(page.getByRole("alert")).toBeVisible()
  expect(calls).toBe(1)
  const read = page.waitForResponse((r) => r.url().includes("/api/explore-board?") && r.ok())
  await page.getByRole("button", { name: "Retry", exact: true }).press("Enter")
  const result = await (await read).json()
  expect(result.family).toBe("predictions")
  expect(result.rows[0].name).toBe("Northstar")
  await expect(page.locator("tbody tr").first()).toContainText("+284,730.58")
  await expect(page.getByText("PnL · USDC", { exact: true })).toBeVisible()
  expect(calls).toBe(2)
  await page.getByRole("button", { name: "Standard", exact: true }).click()
  await expect(page.getByRole("columnheader", { name: "Provider time" })).toHaveCount(0)
  const connect = page.getByRole("button", { name: "Connect account", exact: true })
  await connect.press("Enter")
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Read only")
  await expect(dialog.locator("input[type=password]")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(connect).toBeFocused()
  expect(issues).toEqual([])
})

test("a changed installation cannot disclose a board or accept an owner code", async ({ page }) => {
  let calls = 0
  await page.route("**/api/workspace", (r) =>
    r.fulfill({ status: 403, headers: { "X-PolySia-Installation": "1".repeat(32) }, json: {} })
  )
  await page.route("**/api/sign-in", (r) => {
    calls++
    return r.fulfill({
      status: 403,
      headers: { "X-PolySia-Installation": "2".repeat(32) },
      json: {},
    })
  })
  await page.goto("/")
  await expect(page.getByRole("dialog")).toContainText("11111111")
  await page.getByLabel("Two-minute owner code").fill("0".repeat(16))
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByRole("alert")).toContainText("Installation changed")
  await expect(page.locator("input,table")).toHaveCount(0)
  expect(calls).toBe(1)
})

test("a board for a different scope is withheld, then paging and public comparison retain exact units", async ({
  page,
}) => {
  await page.route(
    "**/api/explore-board?*",
    async (r) => {
      const response = await r.fetch()
      return r.fulfill({ response, json: { ...(await response.json()), period: "all" } })
    },
    { times: 1 }
  )
  await page.goto("/")
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(page.locator("tbody")).toHaveCount(0)
  await page.getByRole("button", { name: "Retry" }).click()
  const picks = page.locator("tbody button.add")
  await picks.nth(0).click()
  await picks.nth(1).click()
  await page.locator(".headbtn .primary").click()
  await expect(page.getByRole("dialog")).toContainText("284,730.58 USDC")
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Next page" }).click()
  await expect(page.locator("#foot")).toContainText("Page 2")
  await page.getByRole("button", { name: "Previous page" }).click()
  await expect(page.locator("tbody tr").first()).toContainText("Northstar")
})

test("public addresses copy exactly and expired host observations cannot be used", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value: string) => {
          if (value.includes(":")) throw new DOMException("Denied", "NotAllowedError")
          document.body.dataset.copied = value
        },
      },
    })
  })
  let stale = false
  await page.route("**/api/host", (route) =>
    route.fulfill({
      json: {
        ipv4: "192.0.2.3",
        ipv6: "2001:db8::1",
        observed: Math.floor(Date.now() / 1000) - (stale ? 125 : 0),
        remaining_ms: 60000,
        uptime_seconds: 900,
        disk_free: null,
        memory_available: null,
        worker_revision: null,
      },
    })
  )
  await page.goto("/")
  const first = page.locator("tbody .person").first()
  const address = await first.getAttribute("title")
  expect(address).toMatch(/^0x[0-9a-f]{40}$/i)
  await first.click()
  const copy = (label: string) => page.getByRole("button", { name: "Copy " + label, exact: true })
  const body = page.locator("body")
  await copy("public address").click()
  await expect(body).toHaveAttribute("data-copied", address!)
  await page.keyboard.press("Escape")
  await page.getByRole("link", { name: "Command Center", exact: true }).click()
  const inspect = page.getByRole("button", { name: "Inspect host", exact: true })
  await inspect.click()
  await copy("IPv4").click()
  await expect(body).toHaveAttribute("data-copied", "192.0.2.3")
  await copy("IPv6").click()
  await expect(page.getByText("Copy unavailable. Select the address manually.")).toBeVisible()
  await expect(body).toHaveAttribute("data-copied", "192.0.2.3")
  stale = true
  await inspect.click()
  await expect(page.getByText(/Host observation expired/)).toBeVisible()
  await expect(copy("IPv4")).toHaveCount(0)
  await expect(body).not.toContainText("2001:db8::1")
})

test("a signer request explains refused scopes and cancels an eligible synthetic ticket", async ({
  page,
}) => {
  const wallet = "0x" + "1".repeat(40)
  const lifetime = "521b7280-a7d4-4dfb-a22c-a0290542ca98"
  const operation = "c7aae798-35ff-491c-a56a-3384a555dce8"
  const expires = new Date(Date.now() + 3600000).toISOString()
  const access = {
    label: "Synthetic owner",
    wallet,
    network: "Polygon",
    signer: "0x" + "2".repeat(40),
    permission: "read",
    revision: 1,
    session: operation,
    operation,
    expires,
    status: "readable",
    paused: false,
  }
  let mode = "paused"
  const requests: string[] = []
  await page.route("**/api/connections", (route) =>
    route.fulfill({
      json: {
        lifetime,
        mode: "provider",
        execution: "live",
        verified_at: new Date().toISOString(),
        accounts: [
          {
            ...access,
            paused: mode === "paused",
            status: mode === "revoked" ? "revoked" : "readable",
            ...(mode === "delegated" ? { delegation: "CLOB", upstream_expiry: expires } : {}),
          },
        ],
      },
    })
  )
  // No network access to a signer, wallet service, or account writer.
  await page.route("**/api/*live-connection", (route) => {
    const data = route.request().postDataJSON()
    requests.push(new URL(route.request().url()).pathname)
    return route.fulfill({
      json: { operation: data.operation, request: operation, expires_ms: Date.now() + 90000 },
    })
  })
  await page.route("**/api/account-section", (route) => route.fulfill({ status: 403, json: {} }))
  await page.goto("/")
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await button("Select account").click()
  await button("Connect for Live").click()
  const request = button("Request launcher connection")
  const change = async (next: string) => {
    mode = next
    const read = page.waitForResponse((r) => r.url().endsWith("/api/connections"))
    await button("Check account access").click()
    await read
  }
  await expect(page.getByText(/Read access is paused/)).toBeVisible()
  await expect(request).toBeDisabled()
  await change("delegated")
  await expect(page.getByText(/Delegated access cannot/)).toBeVisible()
  await expect(request).toBeDisabled()
  await change("revoked")
  await expect(page.getByText(/This connection is ineligible/)).toBeVisible()
  await expect(request).toBeDisabled()
  expect(requests).toEqual([])
  await change("eligible")
  await expect(page.getByText(/This connection is ineligible/)).toHaveCount(0)
  await page.getByLabel(/Eligible future markets/).check()
  for (const [field, amount] of [
    ["Fee ceiling", "0.20"],
    ["Shared ceiling", "7.00"],
    ["Per-order ceiling", "2.00"],
    ["Instructions", "4"],
    ["Duration", "30"],
  ]) {
    await page.getByLabel(field).fill(amount)
  }
  await request.click()
  await expect(page.getByText("Launcher request", { exact: true })).toBeVisible()
  await button("Cancel request").click()
  await expect(page.getByText(/Request cancelled/)).toBeVisible()
  expect(requests).toEqual(["/api/live-connection", "/api/cancel-live-connection"])
})

for (const [width, height, deviceScaleFactor] of [
  [1536, 720, 1.25],
  [1280, 720, 1],
  [1920, 1080, 1],
  [390, 844, 1],
]) {
  for (const theme of ["dark", "light"] as const) {
    if (width === 390 && theme === "light") continue
    test.describe(width + " " + theme, () => {
      test.use({
        viewport: { width, height },
        deviceScaleFactor,
        hasTouch: width === 390,
        colorScheme: theme,
        timezoneId: "UTC",
        locale: "en-US",
        reducedMotion: "reduce",
      })
      test("built ranking retains amounts, table modes and account boundary at normal zoom", async ({
        page,
      }, info) => {
        const errors: string[] = []
        page.on("pageerror", (err) => errors.push(err.message))
        await page.clock.setFixedTime(new Date("2027-01-01T12:00:00Z"))
        await page.goto("/")
        await expect(page.locator("tbody tr, #results article").first()).toContainText(
          "+284,730.58"
        )
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme)
        const loaded = await page.evaluate(async () => {
          await document.fonts.ready
          return {
            zoom: visualViewport?.scale,
            font: [...document.fonts].some((f) => f.family === "Inter" && f.status === "loaded"),
            width: innerWidth,
            overflow: document.documentElement.scrollWidth - innerWidth,
          }
        })
        expect(loaded).toEqual({ zoom: 1, font: true, width, overflow: 0 })
        const capture = async (state: string) => {
          await page.mouse.move(0, 0)
          return page.screenshot({
            path: info.outputPath(width + "-" + theme + "-" + state + ".png"),
            animations: "disabled",
            caret: "hide",
          })
        }
        const first = await capture("advanced")
        if (width !== 390) {
          await page.getByRole("button", { name: "Standard", exact: true }).click()
          await expect(page.getByRole("columnheader", { name: "Provider time" })).toHaveCount(0)
          expect(first.equals(await capture("standard"))).toBe(false)
          const button = page.getByRole("button", { name: "Connect account", exact: true })
          await button.press("Enter")
          await expect(page.getByRole("dialog")).toContainText("No trading permission")
          await expect(page.getByRole("dialog").getByText("Checking…")).toHaveCount(0)
          await capture("account")
          await page.keyboard.press("Escape")
          await expect(button).toBeFocused()
        } else {
          await page.locator("#results article .person").first().click()
          await expect(page.getByRole("dialog")).toContainText("Northstar")
          await page.keyboard.press("Escape")
        }
        expect(errors).toEqual([])
      })
    })
  }
}

test("normal navigation preserves modified links, keyboard controls, focus and a trader across layouts", async ({
  page,
}) => {
  await page.goto("/")
  const first = page.locator("tbody .person").first()
  await expect(first).toContainText("Northstar")
  await expect(page.getByRole("button", { name: "Sort by PnL · USDC", exact: true })).toBeVisible()
  await page.locator("tbody .measurement").first().click()
  await expect(page.getByRole("dialog")).toContainText("Northstar")
  await page.keyboard.press("Escape")
  await page.keyboard.press("/")
  await expect(page.locator("#query")).toBeFocused()
  await page.keyboard.type("North")
  await page.keyboard.press("Escape")
  await expect(page.locator("#query")).toHaveValue("")
  await page.keyboard.press("Escape")
  await expect(page.locator("#query")).not.toBeFocused()
  await page.keyboard.press("f")
  await expect(page.locator("header")).toBeHidden()
  await page.keyboard.press("Escape")
  await expect(page.locator("header")).toBeVisible()
  await page.keyboard.press("c")
  await expect(page.getByRole("dialog")).toBeVisible()
  await page.keyboard.press("Escape")
  const settings = page.getByRole("link", { name: "Settings", exact: true })
  const popup = page.context().waitForEvent("page")
  await settings.click({ modifiers: ["ControlOrMeta"] })
  const tab = await popup
  await expect(tab).toHaveURL(/tool=settings/)
  await tab.close()
  await expect(page).toHaveURL(sample + "/")
  await settings.press("Enter")
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible()
  await page.goBack()
  await expect(settings).toBeFocused()
  const trader = page.locator("[data-row]").filter({ hasText: "Quasar" })
  const address = await trader.getAttribute("data-row")
  for (const action of [".person", ".fav", ".add"]) {
    const same = page.locator('[data-row="' + address + '"] ' + action)
    await same.focus()
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 1440, height: 980 },
    ]) {
      await page.setViewportSize(viewport)
      await expect(
        page
          .locator(viewport.width === 390 ? "article .person" : "tbody .person")
          .filter({ hasText: "Quasar" })
      ).toBeVisible()
      await expect(same).toBeFocused()
      if (action !== ".person") {
        await page.keyboard.press("Enter")
        await expect(same).toHaveAttribute("aria-pressed", String(viewport.width === 390))
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 })
  const period = page.getByRole("group", { name: "Observation period" })
  expect(await period.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  await page.keyboard.press("/")
  await expect(page.getByLabel("Public name or wallet", { exact: true })).toBeFocused()
  await page.keyboard.press("Escape")
  await page.locator("#panel").click()
  const rail = page.locator("#rail")
  await expect(rail.getByRole("link", { name: "Discovery" })).toBeFocused()
  await page.keyboard.press("Shift+Tab")
  await expect(rail.getByRole("button", { name: "Shortcuts" })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(rail.getByRole("link", { name: "Discovery" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(page.locator("#panel")).toBeFocused()
})

test("a profile stays in its tab and defaults require a separate save", async ({ page }) => {
  const writes: string[] = []
  page.on("request", (req) => {
    if (req.method() !== "GET") writes.push(req.method() + " " + new URL(req.url()).pathname)
  })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const settings = page.getByRole("link", { name: "Settings", exact: true })
  await page.goto("/")
  await settings.click()
  const name = page.getByLabel("Display name", { exact: true })
  const handle = page.getByLabel("Username", { exact: true })
  await name.fill("Aster")
  await handle.fill("invalid name")
  await button("Portrait 1").click()
  await button("Save profile").click()
  await expect(page.getByText("Check the name fields and username.")).toBeVisible()
  await handle.fill("aster")
  await button("Save profile").click()
  const chosen = button("Profile and settings · Aster")
  await expect(chosen).toBeVisible()
  await page.reload()
  await expect(chosen).toBeVisible()
  await settings.click()
  await expect(button("Portrait 1")).toHaveAttribute("aria-pressed", "true")
  await button("Reset profile").click()
  await button("Use default profile").click()
  await expect(name).toHaveValue("")
  await expect(chosen).toBeVisible()
  await button("Save profile").click()
  await expect(button("Profile and settings · Workspace owner")).toBeVisible()
  await button("Restore defaults for review").click()
  await expect(page.getByLabel("Ranking period")).toHaveValue("week")
  await expect(page.getByLabel("Table spacing")).toHaveValue("auto")
  expect(writes).toEqual([])
})

test("comparisons distinguish matched trader history, gaps and changing markets during search", async ({
  page,
}) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const modal = page.getByRole("dialog")
  const subjects = new Set<string>()
  const named = new Map<string, number>()
  await page.route("**/api/explore-detail?*", (route) => {
    const { address, family, panel } = Object.fromEntries(
      new URL(route.request().url()).searchParams
    )
    subjects.add(address)
    const index = named.get(address)!
    expect(index).toBeDefined()
    const rows = [10, 20, 30].map((n, i) => ({
      label: "Cumulative PnL",
      at: new Date(Date.UTC(2026, 11, i + 10 + (index === 2 ? 1 : 0))).toISOString(),
      value: String(index ? -n : n),
      market: null,
      action: null,
      unit: "USDC",
    }))
    return route.fulfill({
      json: {
        address,
        family,
        panel,
        coverage: "Controlled PnL observations",
        observed_at: "2026-12-27T13:00:00Z",
        next_cursor: null,
        reason: null,
        source: "Polymarket Predictions Data API v2",
        stale: false,
        rows,
      },
    })
  })
  const source = page.waitForResponse("**/api/explore-board?*")
  await page.goto("/")
  const board = await (await source).json()
  board.rows.forEach((row: { address: string }, i: number) => named.set(row.address, i))
  const picks = page.locator("tbody button.add")
  await picks.nth(0).click()
  await picks.nth(1).click()
  const compare = page.locator(".headbtn .primary")
  await compare.click()
  await expect(modal).toContainText(/Northstar.*meridian.eth/)
  await expect(modal).toContainText("No matched 14-day series")
  const linked = button("Compare 14 closed UTC days")
  const proposal = modal.getByRole("region", { name: "Linked Predictions simulations" })
  await expect(proposal).toContainText(/\d{4}-\d\d-\d\d – \d{4}-\d\d-\d\d UTC.*device’s clock/)
  const dates = await proposal.locator("span").first().innerText()
  await linked.click()
  await expect(proposal).toContainText(dates)
  await expect(
    proposal.getByText("No linked public run covering these dates.", { exact: false })
  ).toHaveCount(2)
  await button("Return to recorded replay").click()
  await button("Trader PnL").click()
  const date = modal.getByRole("slider")
  await expect(date).toHaveAttribute(
    "aria-valuetext",
    /12-12.*Northstar 20\.00 USDC, meridian\.eth -20\.00 USDC/
  )
  await date.press("ArrowLeft")
  await expect(date).toHaveAttribute(
    "aria-valuetext",
    /12-11.*Northstar 10\.00 USDC, meridian\.eth -10\.00 USDC/
  )
  await button("Inspect matching days").click()
  await expect(modal.locator("polyline")).toHaveCount(2)
  await expect(modal).toContainText("USDC cumulative")
  await page.keyboard.press("Escape")
  await picks.nth(2).click()
  await compare.click()
  await button("Trader PnL").click()
  await expect.poll(() => subjects.size).toBe(3)
  await expect(modal).toContainText("same timestamps")
  await expect(date).toHaveCount(0)
  await page.keyboard.press("Escape")
  await button("Perps").click()
  await expect(picks.first()).toBeDisabled()
  await compare.click()
  await expect(modal).toContainText("Your picks belong to Predictions")
  await button("Clear comparison").click()
  await page.keyboard.press("Escape")
  await expect(modal).toHaveCount(0)
  await expect(picks.first()).toBeEnabled()
  await picks.nth(0).click()
  await picks.nth(1).click()
  await compare.click()
  await expect(modal).toContainText("Compare traders")
  await expect(linked).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(modal).toHaveCount(0)
  const address = "0x" + "1".repeat(40)
  const search = page.getByLabel("Search trader or wallet")
  await search.fill(address)
  await search.press("Enter")
  await expect(modal).toContainText("Perps · Public evidence only")
  const sent = page.waitForRequest("**/api/explore-wallet?*")
  await button("Check standing").click()
  const scope = new URL((await sent).url()).searchParams
  expect(scope.get("family")).toBe("perps")
  expect(scope.get("address")).toBe(address)
  await expect(button("Save to Library")).toHaveCount(0)
})

test("a different first standing after an interrupted save stays unresolved without resubmission", async ({
  page,
}) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const result = page.waitForResponse("**/api/explore-board?*")
  await page.goto("/")
  const board = await (await result).json()
  const row = board.rows[0]
  const {
    family,
    period,
    sort,
    category,
    source,
    source_id,
    source_version,
    provider_at,
    observed_at,
    definitions,
  } = board
  const facts = {
    family,
    period,
    sort,
    category,
    source,
    source_id,
    source_version,
    provider_at,
    observed_at,
    definitions,
    stale: false,
  }
  const projection = {
    ...facts,
    ...row,
    observation_id: "1".repeat(64),
    standing_observed_at: observed_at,
    standing_available: true,
    standing_stale: false,
    standing_scope: { family, category, metric: "pnl_rank" },
  }
  const standing = {
    ...facts,
    coverage: board.coverage,
    total: null,
    address: row.address,
    observation_id: projection.observation_id,
    rows: [row],
    projection,
  }
  const earlier = "2026-12-10T12:00:00Z"
  const saved = {
    family,
    address: row.address,
    name: row.name,
    revision: 1,
    label: "",
    note: "",
    visible: true,
    saved_at: observed_at,
    evidence: {
      ...projection,
      observation_id: "2".repeat(64),
      observed_at: earlier,
      standing_observed_at: earlier,
      rank: 7,
    },
  }
  let writes = 0,
    reads = 0,
    stale = false
  await page.route("**/api/explore-wallet?*", (route) =>
    route.fulfill({
      json: stale
        ? {
            ...standing,
            address: board.rows[1].address,
            rows: [board.rows[1]],
            stale: true,
            observation_id: null,
            projection: null,
          }
        : standing,
    })
  )
  await page.route("**/api/selection", (route) => {
    expect(route.request().postDataJSON().observation_id).toBe(projection.observation_id)
    ++writes
    return route.abort()
  })
  await page.route("**/api/workspace", async (route) => {
    const response = await route.fetch()
    if (!writes) return route.fulfill({ response })
    ++reads
    return route.fulfill({ response, json: { ...(await response.json()), selections: [saved] } })
  })
  await page.locator("tbody .person").first().click()
  await button("Check standing").click()
  await button("Save to Library").click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("A different standing is already in Library")
  await expect(dialog).toContainText(earlier)
  const previous = reads
  await button("Check saved research").click()
  await expect.poll(() => reads).toBeGreaterThan(previous)
  await expect(button("Check saved research")).toBeEnabled()
  await expect(dialog).toContainText("Attribution unknown")
  await expect(button("Retry identical save")).toHaveCount(0)
  await expect(button("Save to Library")).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.locator("tbody .person").nth(1).click()
  stale = true
  await button("Check standing").click()
  await expect(dialog).toContainText("Refresh the standing before saving")
  await expect(button("Save to Library")).toHaveCount(0)
  expect(writes).toBe(1)
})
