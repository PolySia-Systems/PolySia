import { checkDestinations, sampleBoard, shadowTasks } from "./destinations.ts"
import { test, expect, type Page } from "./owner.ts"
import type { WalletOverview, WalletOverviewRow } from "../src/generated/api/types.gen.ts"
import { destinations } from "../src/app/destinations.js"
import { AxeBuilder } from "@axe-core/playwright"
import { createHash } from "node:crypto"

const reference = "e".repeat(32)
const revision = "c".repeat(40)
const workspace = "polysia-qa-synthetic"
const header = { "X-PolySia-Reference": reference }
const now = new Date().toISOString()
const health = {
  application: "polysia",
  mode: "shadow",
  live_enabled: false,
  environment: workspace,
  python: "3.15",
  release: {
    source_revision: revision,
    packages: { "nautilus-trader": "2", "polymarket-client": "public" },
  },
  diagnostic: {
    scope: "health",
    reference,
    reason: "ok",
    observed_at: now,
    next_action: "No action required.",
    release: revision,
  },
}
const readyHealth = { ...health, ready: true, database: "19", schema: 16 }
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
async function signals(page: Page) {
  await page.route("**/health", (route) => route.fulfill({ json: readyHealth, headers: header }))
  await page.route("**/api/release-status", (route) =>
    route.fulfill({ json: { phase: "unconfigured" } })
  )
  await page.route("**/api/supervision", (route) =>
    route.fulfill({
      json: { workspace, observed_ms: Date.now(), holders: [], occupied: 0, limit: 2 },
    })
  )
  await page.route("**/api/restriction*", (route) =>
    route.fulfill({
      json: {
        workspace,
        source: "Polymarket geoblock",
        subject: "server_egress",
        country: "FI",
        region: "18",
        blocked: false,
        valid_seconds: 60,
        observed_at: now,
        checked_at: now,
        stale: false,
      },
    })
  )
}

test("unready is a verified status during a Workspace outage, unrelated errors stay unknown", async ({
  page,
}) => {
  await signals(page)
  await page.route("**/api/workspace", (route) => route.abort())
  let bad = false
  await page.route("**/health", (route) =>
    route.fulfill({
      status: 503,
      headers: header,
      json: bad
        ? { error: "PRIVATE-MARKER" }
        : {
            ...health,
            ready: false,
            error: "database_unavailable",
            diagnostic: {
              ...health.diagnostic,
              reason: "database_unavailable",
              next_action: "Check the database service and read back durable state.",
            },
          },
    })
  )
  await page.goto("/?tool=operations")
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible()
  await expect(page.getByText("Not blocked", { exact: true })).toBeVisible()
  await button(page, "Timings").click()
  await page.getByText("Investigate & export diagnostics").click()
  const preview = page.locator("pre")
  await expect(preview).toContainText(reference)
  await expect(preview).toContainText("Check the database service and read back durable state.")
  // Elapsed time continues to tick while the browser streams the file.
  // Capture the exact visible bytes at the user's click, before the export handler.
  await preview.evaluate((node) => {
    document.addEventListener(
      "click",
      () => {
        node.dataset.atExport = node.textContent ?? ""
      },
      { capture: true, once: true }
    )
  })
  const downloaded = page.waitForEvent("download")
  await button(page, "Download this diagnostic").click()
  const content = await (await downloaded).createReadStream()
  const chunks = []
  for await (const chunk of content) chunks.push(chunk)
  expect(Buffer.concat(chunks).toString()).toBe(await preview.getAttribute("data-at-export"))
  await page.route(
    "**/health",
    (route) =>
      route.fulfill({
        status: 503,
        headers: header,
        json: {
          ...health,
          ready: false,
          schema: 999,
          error: "schema_mismatch",
          diagnostic: {
            ...health.diagnostic,
            reason: "schema_mismatch",
            next_action: "Check the installed database schema.",
          },
        },
      }),
    { times: 1 }
  )
  await button(page, "Refresh status").click()
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible()
  await expect(preview).toContainText("schema_mismatch")
  await button(page, "Overview").click()
  await button(page, "Service details").click()
  await expect(page.getByText("Database unknown · Schema 999")).toBeVisible()
  await page.route(
    "**/health",
    (route) =>
      route.fulfill({
        status: 503,
        headers: header,
        json: {
          ...health,
          ready: false,
          core_ready: true,
          matching: "unavailable",
          error: "matching_unavailable",
          diagnostic: {
            ...health.diagnostic,
            reason: "matching_unavailable",
            next_action: "Check the locked engine and reconcile pending simulations.",
          },
        },
      }),
    { times: 1 }
  )
  await button(page, "Refresh status").click()
  await expect(page.getByRole("heading", { name: "Matching unavailable" })).toBeVisible()
  await expect(page.getByText(/Public research remains available/)).toBeVisible()
  bad = true
  await button(page, "Refresh status").click()
  await expect(page.getByRole("heading", { name: "Readiness unknown" })).toBeVisible()
  await expect(page.locator("body")).not.toContainText("PRIVATE-MARKER")
  await expect(preview).not.toContainText(reference)
})

test("Discovery mounts on its first visit and survives leaving it", async ({ page }) => {
  await signals(page)
  await sampleBoard(page)
  let reads = 0
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/workspace") reads++
  })
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem
    Storage.prototype.getItem = function (key) {
      if (key === "polysia.discovery.stars") performance.mark("read-discovery-stars")
      return get.call(this, key)
    }
  })
  const starReads = () =>
    page.evaluate(() => performance.getEntriesByName("read-discovery-stars").length)
  const navigation = page.getByRole("navigation", { name: "Workspace" })
  const discovery = navigation.locator('a[href="/"]')
  await page.goto("/?tool=operations")
  await expect(page.getByRole("heading", { level: 1, name: "Command Center" })).toBeVisible()
  await button(page, "Maintenance").press("Enter")
  await expect(page.getByText("Private backup", { exact: true })).toBeVisible()
  // Watchlist is shared across tools. Only the Discovery surface is lazy.
  expect(await starReads()).toBe(1)
  const surface = page.locator("#discovery")
  await expect(surface).toHaveCount(0)
  await expect(button(page, "Watchlist")).toBeVisible()
  await discovery.click()
  await expect(surface).toHaveCount(1)
  const pick = page.getByRole("checkbox", { name: "Compare Northstar" })
  await pick.click()
  await navigation.locator('a[href="/?tool=operations"]').click()
  await expect(pick).toBeHidden()
  await expect(surface).toHaveCount(0)
  await discovery.click()
  await expect(pick).toBeChecked()
  expect(await starReads()).toBe(1)
  expect(reads).toBe(1)
})

test("empty backup request verifies actual bytes before offering a file", async ({ page }) => {
  await signals(page)
  const bytes = Buffer.from("-- Dedicated synthetic transfer fixture")
  const digest = createHash("sha256").update(bytes).digest("hex")
  let kind = "short"
  const receiving = Promise.withResolvers<void>(),
    finishTransfer = Promise.withResolvers<void>()
  let count = 0
  await page.route("**/operations/backup", async (route) => {
    expect(route.request().method()).toBe("POST")
    expect(route.request().postDataBuffer()).toBeNull()
    count++
    if (kind === "held") {
      receiving.resolve()
      await finishTransfer.promise
    }
    if (kind === "json") return route.fulfill({ status: 503, json: { error: "unverified" } })
    return route.fulfill({
      body: kind === "corrupt" ? Buffer.alloc(bytes.length) : bytes,
      contentType: "application/octet-stream",
      headers: {
        ...header,
        "Cache-Control": "private, no-store",
        "X-Backup-SHA256": digest,
        "Content-Disposition": 'attachment; filename="polysia-' + digest + '.sql"',
        "Content-Length":
          kind === "large" ? "268435456" : String(bytes.length + (kind === "short" ? 1 : 0)),
      },
    })
  })
  await page.goto("/?tool=operations")
  await button(page, "Maintenance").click()
  await page.getByText("Private backup", { exact: true }).click()
  await expect(
    page.getByText(/under 256 MiB.*under 320 MiB.*python3 tools\/maintenance\.py backup --help/)
  ).toBeVisible()
  const save = button(page, "Download verified file")
  for (const sample of ["short", "large", "corrupt", "json"]) {
    kind = sample
    const response = page.waitForResponse("**/operations/backup")
    await button(page, "Receive and verify backup").click()
    await response
    await expect(page.getByText(/Transfer could not be verified/)).toBeVisible()
    await expect(save).toHaveCount(0)
  }
  kind = "held"
  await button(page, "Receive and verify backup").click()
  await receiving.promise
  await button(page, "Cancel transfer").click()
  finishTransfer.resolve()
  await expect(page.getByText(/Transfer cancelled/)).toBeVisible()
  await expect(save).toHaveCount(0)
  kind = "ok"
  await button(page, "Receive and verify backup").click()
  const downloaded = page.waitForEvent("download")
  await save.click()
  const file = await downloaded
  expect(file.suggestedFilename()).toBe("polysia-" + digest + ".sql")
  const chunks = []
  for await (const chunk of await file.createReadStream()) chunks.push(chunk)
  expect(Buffer.concat(chunks)).toEqual(bytes)
  await expect(page.getByText(/cannot confirm the file/)).toBeVisible()
  await page.route("**/health", (route) =>
    route.fulfill({
      json: { ...readyHealth, environment: "polysia-qa-other" },
      headers: header,
    })
  )
  await button(page, "Refresh status").click()
  await expect(page.getByRole("heading", { name: "Installation changed" })).toBeVisible()
  await expect(save).toHaveCount(0)
  await expect(page.getByText(/Verified transfer/)).toHaveCount(0)
  expect(count).toBe(6)
})

const sampleTasks = {
  discovery: {
    title: "Trader discovery",
    async exercise(page: Page) {
      const compare = page.getByRole("checkbox", { name: "Compare Northstar" })
      await compare.click()
      await button(page, "Compare 1 selected trader").click()
      const comparison = page.getByRole("dialog")
      await expect(comparison).toContainText("Northstar")
      await expect(comparison.locator("code")).toHaveCount(1)
      await page.keyboard.press("Escape")
      await expect(compare).toBeChecked()
      await page.evaluate(() => document.fonts.ready)
      const rows = page.getByRole("table").locator("tbody tr")
      const fit = async () =>
        rows.evaluateAll(
          (nodes) =>
            nodes.filter((el) => {
              const r = el.getBoundingClientRect()
              return (
                r.top >= 0 &&
                r.bottom <= innerHeight &&
                el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 2))
              )
            }).length
        )
      for (const [w, h, min] of [
        [390, 844, 6],
        [1440, 900, 10],
        [1024, 768, 8],
        [1280, 720, 8],
      ]) {
        await page.setViewportSize({ width: w, height: h })
        if (w === 1440) await button(page, "Show trader details").click()
        if (w === 1024)
          await expect(page.getByRole("combobox", { name: "Rank by", exact: true })).toBeVisible()
        await expect.poll(fit).toBeGreaterThanOrEqual(min)
        if (w >= 1024) {
          const details = page.getByRole("complementary")
          await expect(details.getByText(/Rank reflects PnL/)).toBeInViewport({ ratio: 1 })
          for (const name of ["Remove from comparison", "Standing & public profile"])
            await expect(details.getByRole("button", { name })).toBeInViewport({ ratio: 1 })
        }
      }
      const second = page.getByRole("button", { name: /Inspect meridian.eth/ })
      await second.click()
      const details = page.getByRole("complementary")
      await expect(details.getByText(/Rank reflects PnL/)).toBeInViewport({ ratio: 1 })
      await expect(compare).toBeChecked()
      await details.getByRole("button", { name: "Add to comparison" }).press("Enter")
      await page.getByRole("checkbox", { name: "Compare Quasar" }).click()
      await button(page, "Compare 3 selected traders").click()
      const go = button(page, "Check budget in Builder")
      const peers = comparison.getByRole("listitem")
      await expect(peers).toHaveCount(3)
      await expect(comparison.getByText("Each measure scaled to the largest shown")).toBeVisible()
      const exact = [
        ["Northstar", "0x0675cd822278152d8d416ab6506fa22b4468de56", "+284,730.58", "3,452,061.79"],
        [
          "meridian.eth",
          "0x9790e4401c4fdf8bb9dfde6e639230ecb03affde",
          "+219,405.20",
          "12,859,917.34",
        ],
        ["Quasar", "0x0aee1baad0e187ae1f05ca35ee62b80941a03a97", "+172,951.03", "1,640,232.00"],
      ]
      const aligned = async () =>
        peers.evaluateAll(
          (items, expected) =>
            items.every((item, i) => {
              const [name, address, pnl, volume] = expected[i]
              const facts = [...item.querySelectorAll("dt")].map((dt) => [
                dt.textContent,
                dt.nextElementSibling?.textContent,
              ])
              return (
                item.textContent?.includes(name) &&
                item.querySelector("code")?.textContent === address &&
                facts.some(([label, value]) => label === "PnL · USDC" && value === pnl) &&
                facts.some(([label, value]) => label === "Volume · shares" && value === volume)
              )
            }),
          exact
        )
      await expect.poll(aligned).toBe(true)
      const swap = () =>
        peers.evaluateAll((items) => {
          const [a, b] = items.map((el) => el.querySelector('[data-metric="change"]')!)
          const original = a.innerHTML
          a.innerHTML = b.innerHTML
          b.innerHTML = original
        })
      await swap()
      expect(await aligned()).toBe(false)
      await swap()
      expect(await aligned()).toBe(true)
      for (const w of [360, 390, 1440, 1280]) {
        await page.setViewportSize({
          width: w,
          height: w === 360 ? 800 : w === 390 ? 844 : w === 1440 ? 900 : 720,
        })
        await expect(go).toBeInViewport({ ratio: 1 })
        await expect(comparison.getByText(/No order is placed/)).toBeInViewport({ ratio: 1 })
        expect(
          await comparison.evaluate(
            (el) => el.scrollTop === 0 && el.scrollHeight <= el.clientHeight + 1
          )
        ).toBe(true)
        await expect(comparison.getByText("Each measure scaled to the largest shown")).toBeVisible({
          visible: w !== 360,
        })
      }
      await button(page, "Remove meridian.eth").press("Enter")
      await expect(comparison.getByRole("listitem", { name: "Quasar" })).toBeFocused()
      await page.keyboard.press("Tab")
      await expect(button(page, "Remove Quasar")).toBeFocused()
      await go.press("Enter")
      const pair = [exact[0], exact[2]]
      for (const [i, [name, address]] of pair.entries()) {
        const group = page.getByRole("group", { name: "Assessment " + (i + 1), exact: true })
        await expect(group).toContainText(name)
        await expect(group.locator("code")).toHaveText(address)
      }
      await button(page, "Back to comparison").click()
      await expect(go).toBeFocused()
      await expect(comparison.locator("code")).toHaveText(pair.map((x) => x[1]))
      await page.keyboard.press("Escape")
      await expect(button(page, "Compare 2 selected traders")).toBeFocused()
    },
  },
  wallets: {
    title: "Accounts",
    async exercise(page: Page) {
      const wallets = watches(1)
      let reads = 0
      await page.route("**/api/watched*", (route) => {
        if (!route.request().url().includes("overview")) return route.fulfill({ json: { wallets } })
        const amount = ++reads === 1 ? null : "1234.0500"
        return route.fulfill({
          json: values(
            wallets.map((w) =>
              amount
                ? { ...w, status: "fresh", observed_at: now, usdc: amount }
                : { ...w, status: "unavailable" }
            ),
            amount
          ),
        })
      })
      await page.reload()
      const refresh = button(page, "Check public values")
      await refresh.click()
      await expect(page.getByText("No fresh valuation")).toBeVisible()
      await refresh.click()
      await expect(page.getByText("Watch 1", { exact: true }).locator("..")).toContainText(
        "fresh 1,234.0500 USDC"
      )
      expect(reads).toBe(2)
    },
  },
}
for (const searched of [false, true]) {
  test(
    "menu focus follows the destination at 1215 to 1216" + (searched ? " after search" : ""),
    async ({ page }) => {
      const shell = page.locator("[data-navigation]")
      const resize = async (width: number, mode: string) => {
        await page.setViewportSize({ width, height: 720 })
        await expect(shell).toHaveAttribute("data-navigation", mode)
      }
      await page.setViewportSize({ width: 1100, height: 720 })
      await signals(page)
      await page.goto("/")
      const field = page.getByRole("textbox", { name: "Filter traders on this page" })
      await expect(field).toBeVisible()
      if (searched) await field.fill("North")
      const menu = page.getByRole("button", { name: /Workspace menu/ })
      await menu.press("Enter")
      const dialog = page.getByRole("dialog", { name: "Menu" })
      await expect(dialog.getByRole("link", { name: "Discovery" })).toBeFocused()
      await page.keyboard.press("Tab")
      await expect(dialog.getByRole("link", { name: "Research library" })).toBeFocused()
      await resize(1101, "wide")
      await expect(dialog).toHaveCount(0)
      const nav = page.getByRole("navigation", { name: "Workspace" })
      const library = nav.getByRole("link", { name: "Research library" })
      await expect(library).toBeFocused()
      // The former transition now stays in the same mode. Both sizes must keep focus.
      await resize(1215, "wide")
      await expect(library).toBeFocused()
      await resize(1216, "wide")
      await expect(library).toBeFocused()
      await page.keyboard.press("Tab")
      await expect(nav.getByRole("link").nth(2)).toBeFocused()
      await resize(1100, "rail")
      await expect(nav.getByRole("link").nth(2)).toBeFocused()
      await resize(740, "bar")
      await expect(menu).toBeFocused()
      await resize(1100, "rail")
      await expect(menu).toBeFocused()
      await resize(740, "bar")
      await expect(menu).toBeFocused()
      await menu.press("Enter")
      await page.keyboard.press("Escape")
      await expect(menu).toBeFocused()
      await page.keyboard.press("/")
      await expect(field).toBeFocused()
      await resize(1100, "rail")
      await expect(field).toBeFocused()
      await resize(1101, "wide")
      await expect(field).toBeFocused()
      if (searched) await expect(field).toHaveValue("North")
    }
  )
}

test("menu follows actual space across both boundaries with enlarged text", async ({ page }) => {
  await signals(page)
  await page.setViewportSize({ width: 1280, height: 850 })
  await page.goto("/")
  const shell = page.locator("[data-navigation]")
  await expect(shell).toHaveAttribute("data-navigation", "wide")
  await page.addStyleTag({ content: "html{font-size:200%}" })
  await expect(shell).toHaveAttribute("data-navigation", "bar")
  const resize = async (width: number) => {
    await page.setViewportSize({ width, height: 850 })
    await page.evaluate(() =>
      new Promise(requestAnimationFrame).then(() => new Promise(requestAnimationFrame))
    )
    return shell.getAttribute("data-navigation")
  }
  const boundary = async (mode: "rail" | "wide") => {
    let below = 1280
    let above = 3200
    while (above - below > 1) {
      const mid = Math.floor((above + below) / 2)
      const visible = await resize(mid)
      if (visible === mode || visible === "wide") above = mid
      else below = mid
    }
    await resize(above)
    await expect(shell).toHaveAttribute("data-navigation", mode)
    return above
  }
  const rail = await boundary("rail")
  const wide = await boundary("wide")
  const library = page.getByRole("link", { name: "Research library" })
  const menu = page.getByRole("button", { name: /Workspace menu/ })
  await library.focus()
  await resize(wide - 1)
  await expect(library).toBeFocused()
  await resize(rail - 1)
  await expect(menu).toBeFocused()
  await menu.press("Enter")
  await expect(page.getByRole("dialog", { name: "Menu" })).toBeVisible()
  await library.focus()
  await resize(rail)
  await expect(library).toBeFocused()
  await resize(wide)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(library).toBeFocused()
  await resize(rail - 1)
  await expect(menu).toBeFocused()
  await menu.press("Enter")
  await library.press("Enter")
  await expect(page.getByRole("heading", { name: "Research library", level: 1 })).toBeFocused()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(menu).toHaveAccessibleName("Workspace menu · Library")
})

const pages = { ...sampleTasks, ...shadowTasks }
checkDestinations(sampleTasks, "sample")
test("all workspace destinations have readable links and usable empty states", async ({ page }) => {
  test.setTimeout(80000)
  expect(destinations.map((d) => d.id).sort()).toEqual(Object.keys(pages).sort())
  await page.setViewportSize({ width: 1440, height: 900 })
  await signals(page)
  const reads: string[] = []
  for (const [path, json] of Object.entries({
    runs: { runs: [], next_cursor: null },
    "joint-list": { accounts: [], next_cursor: null },
    watched: { wallets: [] },
  }))
    await page.route("**/api/" + path + "*", (route) => {
      reads.push(path)
      if (path === "joint-list" && reads.filter((v) => v === path).length === 1)
        return route.fulfill({ status: 403 })
      return route.fulfill({ json })
    })
  await page.goto("/")
  const menu = page.getByRole("button", { name: /Workspace menu/ })
  const verifyLink = async (id: string, label: string, inMenu: boolean) => {
    const nav = inMenu
      ? page.getByRole("dialog")
      : page.getByRole("navigation", { name: "Workspace" })
    const link = nav.getByRole("link", { name: new RegExp(label, "i") })
    const caption = link
      .locator("span")
      .getByText(label, { exact: true })
      .or(link.getByText(label, { exact: true }))
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute("href", id === "discovery" ? "/" : "/?tool=" + id)
    await expect(link.locator("a, button, input, [role=button]")).toHaveCount(0)
    await expect(link).toHaveAccessibleName(new RegExp(label, "i"))
    await expect(caption).toBeVisible()
    const readable = () =>
      caption.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(el)
        const ink = range.getBoundingClientRect()
        return (
          rect.width >= ink.width - 1 &&
          rect.height >= 14 &&
          ink.width > 20 &&
          rect.left >= 0 &&
          rect.right <= innerWidth + 1 &&
          el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        )
      })
    await expect.poll(readable, { message: label }).toBe(true)
    if (inMenu && id === "wallets") {
      await caption.evaluate((el) => (el.style.opacity = "0"))
      await expect(link).toHaveAccessibleName(label)
      expect(await readable()).toBe(false)
      await caption.evaluate((el) => el.style.removeProperty("opacity"))
    }
    return link
  }
  for (const { id, label } of destinations) {
    const link = await verifyLink(id, label, false)
    await link.click()
    await expect(
      page.getByRole("heading", { level: 1, name: pages[id].title, exact: true })
    ).toBeVisible()
    await expect(page).toHaveTitle(label + " · PolySia")
    const empty = page.locator('main [data-slot="empty"]:visible')
    if (id === "library") {
      const open = page.getByRole("link", { name: "Open Discovery" })
      await expect(open).toBeInViewport({ ratio: 1 })
      await expect(open).toHaveAttribute("href", "/")
      await expect(page.getByText("Revision", { exact: true })).toHaveCount(0)
    }
    if (id === "independent") await expect(empty).toContainText("No simulations yet")
    if (id === "wallets") await expect(empty).toContainText("No watched wallets")
    if (id === "shared") {
      const denied = page.getByRole("alert").filter({ hasText: "Access denied" })
      await expect(denied).toBeVisible()
      await expect(empty).toHaveCount(0)
      const prior = [...reads]
      const retry = denied.getByRole("button", { name: "Retry", exact: true })
      await retry.press("Enter")
      await expect(empty).toContainText("No shared accounts yet")
      await expect(page.locator("#shared-results")).toBeFocused()
      await expect(denied).toHaveCount(0)
      expect(reads).toEqual([...prior, "joint-list"])
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      1440
    )
    const audit = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze()
    expect
      .soft(
        audit.violations.map((v) => [v.id, v.nodes.slice(0, 2).map((n) => n.target)]),
        id
      )
      .toEqual([])
    await expect(link).toHaveAttribute("aria-current", "page")
  }
  await page.setViewportSize({ width: 375, height: 900 })
  await menu.press("Enter")
  for (const { id, label } of destinations) await verifyLink(id, label, true)
  await page.keyboard.press("Escape")
  await expect(menu).toBeFocused()
  await page.setViewportSize({ width: 320, height: 780 })
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" })
  await page.addStyleTag({ content: "html{font-size:200%}" })
  await menu.press("Enter")
  const dialog = page.getByRole("dialog")
  const title = dialog.getByRole("heading")
  const close = dialog.getByRole("button", { name: "Close", exact: true })
  await expect(close).toBeVisible()
  const ink = await title.evaluate((el) => {
    const text = document.createRange()
    text.selectNodeContents(el)
    return text.getBoundingClientRect().right
  })
  expect(ink).toBeLessThan((await close.boundingBox())!.x)
  const current = dialog.getByRole("link", { name: "Settings" })
  await current.focus()
  await expect(current).toBeInViewport()
  await expect(current).toHaveAttribute("aria-current", "page")
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.keyboard.press("Escape")
  await expect(menu).toBeFocused()
})

function watches(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: "b0000000-1212-4c34-8dcb-" + String(i).padStart(12, "0"),
    address: "0x" + (i + 1).toString(16).padStart(40, "0"),
    revision: 1,
    label: "Watch " + (i + 1),
  }))
}
function values(wallets: WalletOverviewRow[], subtotal: string | null): WalletOverview {
  return {
    wallets,
    wallet_count: wallets.length,
    fresh_count: subtotal === null ? 0 : 1,
    subtotal_usdc: subtotal,
    currency: "USDC",
    complete: wallets.length === 1 && subtotal !== null,
    read_at: now,
    newest_observed_at: subtotal === null ? null : now,
    oldest_observed_at: subtotal === null ? null : now,
    source: "Polymarket Predictions Data API v2",
    page: 1,
    pages: Math.ceil(wallets.length / 4),
    limit: 4,
    fresh_seconds: 60,
  }
}

test("wallet valuation and held positions stay with the original directory", async ({ page }) => {
  const original = watches(5)
  const pages: number[] = []
  const retryResponse = Promise.withResolvers<void>()
  let rows = original
  const replacement = { ...original[0], label: "Replacement", id: watches(6)[5].id }
  const pending = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  let reads = 0,
    views = 0
  await page.route("**/api/watched*", async (route) => {
    if (!route.request().url().includes("overview"))
      return route.fulfill({ json: { wallets: rows } })
    const requested = Number(new URL(route.request().url()).searchParams.get("page"))
    pages.push(requested)
    if (requested === 2) {
      if (pages.length === 2 || pages.length === 4) return route.fulfill({ status: 503 })
      if (pages.length === 5) await retryResponse.promise
      const verified = values(
        rows.map((w, i) =>
          i === 4
            ? { ...w, status: "fresh", usdc: "432.109", observed_at: now }
            : { ...w, status: "deferred" }
        ),
        "432.109"
      )
      return route.fulfill({ json: { ...verified, page: 2 } })
    }
    const amount = ["0", null, "7.50", "1234.0500"][reads++]
    const reading = values(
      rows
        .map((w, i): WalletOverviewRow =>
          i === 0 && amount !== null
            ? { ...w, status: "fresh", usdc: amount, observed_at: now }
            : i === 1
              ? { ...w, status: "stale", usdc: "90", observed_at: now }
              : { ...w, status: i === 2 ? "incompatible" : i === 3 ? "unavailable" : "deferred" }
        )
        .reverse(),
      amount
    )
    if (reads === 3) {
      pending.resolve()
      await finish.promise
    }
    await route.fulfill({ json: reading })
  })
  const held = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  await page.route("**/api/watch-view?*", async (route) => {
    const wallet = rows.find((w) => w.id === new URL(route.request().url()).searchParams.get("id"))!
    views++
    if (wallet.id === original[0].id) {
      held.resolve()
      await release.promise
    }
    await route.fulfill({
      json: {
        ...wallet,
        portfolio:
          views === 3
            ? { unavailable: true, temporary: true }
            : {
                source: "Polymarket Predictions Data API v2",
                usdc: wallet === original[0] ? "888" : "123",
                observed_at: now,
                stale: false,
              },
        positions:
          views < 3 || views === 4
            ? { unavailable: true, temporary: true }
            : {
                wallet_id: wallet.id,
                address: wallet.address,
                source: "Polymarket Predictions Data API v2",
                observed_at: now,
                stale: false,
                currency: "USDC",
                cursor: null,
                next_cursor: null,
                more: false,
                limit_reached: false,
                items:
                  views === 3
                    ? [
                        {
                          market_identity: null,
                          asset_id: "75",
                          title: "Closing threshold",
                          outcome: "Yes",
                          status: "OPEN",
                          shares: "1.00",
                          value_usdc: "0.51",
                        },
                      ]
                    : [],
              },
      },
    })
  })
  await page.goto("/?tool=wallets")
  const check = button(page, "Check public values")
  await check.click()
  await expect(page.getByRole("heading", { name: "0 USDC fresh subtotal" })).toBeVisible()
  await expect(page.getByText(/1 of 5 watches fresh/)).toBeVisible()
  const statuses = ["fresh 0 USDC", "stale 90 USDC", "incompatible", "unavailable", "deferred"]
  for (const [index, status] of statuses.entries()) {
    const watch = page.getByText("Watch " + (index + 1), { exact: true })
    const row = page.getByRole("button").filter({ has: watch })
    await expect(row.getByText(status)).toBeVisible()
  }
  const next = button(page, "Next values")
  await next.press("Enter")
  const gap = page.getByRole("alert").filter({ hasText: "Valuation page 2" })
  await expect(gap).toContainText("last verified page")
  await expect(check).toHaveCount(0)
  await expect(next).toBeDisabled()
  await expect(page.getByRole("heading", { name: "0 USDC fresh subtotal" })).toBeVisible()
  await expect(page.getByText(/1 of 5 watches fresh/)).toBeVisible()
  await expect(page.getByText(/Valuation page 1 of 2/)).toBeVisible()
  await expect(page.getByText(/stale 90 USDC/)).toBeVisible()
  await gap.getByRole("button", { name: "Retry", exact: true }).press("Enter")
  await expect(page.getByRole("heading", { name: "432.109 USDC fresh subtotal" })).toBeVisible()
  await expect(gap).toHaveCount(0)
  await expect(page.getByText(/Valuation page 2 of 2/)).toBeVisible()
  await expect(next).toBeDisabled()
  await expect(button(page, "Previous values")).toBeEnabled()
  await expect(page.getByText(/Repeated page/)).toHaveCount(0)
  expect(pages).toEqual([1, 2, 2])
  await check.click()
  await expect(gap).toContainText("last verified page")
  await expect(check).toHaveCount(0)
  const retryValues = gap.getByRole("button", { name: "Retry", exact: true })
  try {
    await retryValues.evaluate((element) => {
      const button = element as HTMLButtonElement
      button.click()
      button.click()
    })
    await expect.poll(() => pages.length).toBe(5)
    await expect(page.getByRole("heading", { name: "432.109 USDC fresh subtotal" })).toBeVisible()
    await expect(retryValues).toBeDisabled()
  } finally {
    retryResponse.resolve()
  }
  await expect(gap).toHaveCount(0)
  expect(pages).toEqual([1, 2, 2, 2, 2])
  await button(page, "Previous values").click()
  await expect(page.getByText(/Valuation page 1 of 2/)).toBeVisible()
  await check.click()
  await expect(page.getByText("No fresh valuation")).toBeVisible()
  await page.getByText("Watch 1", { exact: true }).click()
  await held.promise
  await page.getByLabel("Watch label").fill("Private interrupted label")
  const other = page.getByText("Watch 2", { exact: true }).locator("..")
  await other.click()
  await expect(page.getByText(/123 USDC/)).toBeVisible()
  release.resolve()
  await expect(other).toBeFocused()
  await expect(page.getByText(/888 USDC/)).toHaveCount(0)
  expect(views).toBe(2)
  await expect(page.getByLabel("Watch label")).toHaveValue("Watch 2")
  await page.getByLabel("Watch label").fill("Private second edit")
  await page.setViewportSize({ width: 390, height: 844 })
  const retry = button(page, "Retry public positions")
  await expect(retry).toBeEnabled()
  await retry.press("Enter")
  await expect(page.getByText(/Last verified valuation · 123 USDC/)).toBeVisible()
  await expect(page.getByText("Token 75")).toBeVisible()
  await button(page, "Retry public valuation").press("Enter")
  await expect(page.getByText(/Last verified page/)).toBeVisible()
  await expect(page.getByText("Token 75")).toBeVisible()
  await expect(page.getByText(/1.00 shares · 0.51 USDC/)).toBeVisible()
  await expect(page.getByText(/Last verified valuation/)).toHaveCount(0)
  await retry.press("Enter")
  await expect(page.getByText("No public positions reported")).toBeVisible()
  await expect(page.getByText("Token 75")).toHaveCount(0)
  await expect(retry).toHaveCount(0)
  await expect(page.getByText(/123 USDC/)).toBeVisible()
  await expect(page.getByLabel("Watch label")).toHaveValue("Private second edit")
  expect(views).toBe(5)
  expect(pages).toEqual([1, 2, 2, 2, 2, 1])
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await button(page, "Review watch").click()
  await expect(page.getByLabel("Watch label")).toHaveValue("Private second edit")
  await button(page, "Discard label edit").click()
  await expect(page.getByLabel("Watch label")).toHaveValue("Watch 2")
  await check.click()
  await pending.promise
  rows = [replacement, ...rows.slice(1).reverse()]
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"))
    window.dispatchEvent(new Event("online"))
  })
  await expect(page.getByText("Replacement", { exact: true })).toBeVisible()
  await expect(page.getByLabel("Watch label")).toHaveValue("Watch 2")
  await expect(
    page.getByRole("group", { name: "Watched wallets" }).getByRole("button").last()
  ).toContainText("Watch 2")
  finish.resolve()
  await expect(page.getByText(/different watch list/)).toBeVisible()
  await expect(page.getByText(/7.50 USDC/)).toHaveCount(0)
  await check.click()
  await expect(page.getByRole("heading", { name: "1,234.0500 USDC fresh subtotal" })).toBeVisible()
  expect(reads).toBe(4)
  expect(views).toBe(5)
  await expect(page.getByText(/no longer listed.*Private interrupted label/)).toBeVisible()
  await button(page, "Discard label edit").click()
  await page.getByText("Replacement", { exact: true }).click()
  await expect(page.getByLabel("Watch label")).toHaveValue("Replacement")
  await expect(page.getByText(/Private interrupted label/)).toHaveCount(0)
})

test("restriction evidence expires and cannot travel with a changed installation", async ({
  page,
}) => {
  await signals(page)
  await page.clock.install()
  let mode = "blocked",
    reads = 0,
    writes = 0
  const arrived = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>(),
    pending = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>()
  page.on("request", (r) => {
    if (r.method() === "POST") writes++
  })
  await page.route("**/api/restriction*", async (route) => {
    reads++
    expect(new URL(route.request().url()).searchParams.get("refresh")).toBe(
      reads === 1 || mode === "automatic" ? null : "1"
    )
    if (mode === "late") {
      pending.resolve()
      await resume.promise
    }
    if (mode === "timeout") return route.abort("timedout")
    if (mode === "held") {
      arrived.resolve()
      await finish.promise
    }
    if (mode === "offline") return route.abort()
    return route.fulfill({
      json: {
        workspace: mode === "different" ? "polysia-qa-other" : workspace,
        source: "Polymarket geoblock",
        subject: "server_egress",
        country: mode === "automatic" ? "DE" : "FI",
        region: mode === "automatic" ? null : "18",
        blocked: mode === "blocked" || mode === "automatic",
        observed_at: mode === "expired" ? new Date(Date.parse(now) - 60000).toISOString() : now,
        checked_at: now,
        stale: false,
        valid_seconds: 60,
        ...(mode === "invalid" ? { ip: "PRIVATE-TEST-MARKER" } : {}),
      },
    })
  })
  await page.goto("/?tool=operations")
  await expect(page.getByText("Restricted", { exact: true })).toBeVisible()
  await page.getByText("Restriction check", { exact: true }).click()
  const check = button(page, "Check again")
  const panel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Server connection" }) })
  for (const sample of ["expired", "different", "invalid", "timeout", "offline"]) {
    mode = sample
    const read = page.waitForRequest("**/api/restriction?refresh=1")
    await check.click()
    await (await read).response()
    await expect(check).toBeEnabled()
    await expect(panel.getByText("Unknown", { exact: true })).toBeVisible()
    await expect(panel).not.toContainText("PRIVATE-TEST-MARKER")
  }
  mode = "held"
  await check.click()
  await arrived.promise
  await expect(panel.getByText("Checking…", { exact: true }).first()).toBeVisible()
  finish.resolve()
  await expect(panel.getByText("Not blocked", { exact: true })).toBeVisible()
  mode = "automatic"
  await page.clock.fastForward(61000)
  await expect(panel.getByText("Restricted", { exact: true })).toBeVisible()
  await expect(panel).toContainText(/DE · \d+ s ago/)
  await expect(panel).not.toContainText("Close only")
  mode = "late"
  await check.click()
  await pending.promise
  await expect(panel.getByRole("button", { name: "Checking…" })).toBeDisabled()
  await expect(panel.getByText("Restricted", { exact: true })).toHaveCount(0)
  await page.route("**/health", (route) =>
    route.fulfill({
      json: { ...readyHealth, environment: "polysia-qa-other" },
      headers: header,
    })
  )
  await button(page, "Refresh status").click()
  await expect(page.getByRole("heading", { name: "Installation changed" })).toBeVisible()
  resume.resolve()
  await expect(check).toBeEnabled()
  await expect(panel.getByText("Unknown", { exact: true })).toBeVisible()
  await expect(panel).not.toContainText("Not blocked")
  await expect(panel).not.toContainText("FI · 18")
  await expect(panel).not.toContainText("DE ·")
  expect(reads).toBe(9)
  expect(writes).toBe(0)
})

test("staged approval is withdrawn on a different offer or running revision", async ({ page }) => {
  await signals(page)
  let target = "d".repeat(40)
  let holds = ["execution"]
  let versioned = false
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST") writes.push(r.url())
  })
  await page.route("**/api/release-status", (route) =>
    route.fulfill({
      json: {
        id: "a".repeat(32),
        phase: "staged",
        target,
        holds,
        detail: "Isolated offer",
        ...(versioned && {
          version: "0.2.0",
          channel: { status: "available", checked: 1800000000 },
        }),
      },
    })
  )
  await page.goto("/?tool=operations")
  await button(page, "Maintenance").click()
  const review = button(page, "Review staged release"),
    confirm = button(page, "Request staged release")
  await expect(page.getByText(/Maintenance held.*settlements/)).toBeVisible()
  await expect(review).toHaveCount(0)
  holds = []
  await button(page, "Check release").click()
  await review.click()
  await expect(confirm).toBeVisible()
  holds = ["shadow"]
  await button(page, "Check release").click()
  await expect(page.getByText(/Maintenance held.*Shadow/)).toBeVisible()
  await expect(confirm).toHaveCount(0)
  holds = []
  await button(page, "Check release").click()
  await review.click()
  target = "1".repeat(40)
  await confirm.click()
  await expect(page.getByText(/Request refused/)).toBeVisible()
  await expect(confirm).toHaveCount(0)
  versioned = true
  await button(page, "Check release").click()
  await expect(page.getByText(/Stable releases · available/)).toBeVisible()
  await page.route("**/api/check-stable", (route) => route.fulfill({ json: "requested" }))
  await button(page, "Check stable releases now").click()
  await expect(page.getByText(/Check requested. The host limits/)).toBeVisible()
  await review.click()
  await expect(button(page, "Update to v0.2.0")).toBeVisible()
  versioned = false
  await button(page, "Check release").click()
  await expect(button(page, "Update to v0.2.0")).toHaveCount(0)
  await review.click()
  const changed = "2".repeat(40)
  await page.route("**/health", (route) =>
    route.fulfill({
      json: {
        ...readyHealth,
        release: { ...health.release, source_revision: changed },
        diagnostic: { ...health.diagnostic, release: changed },
      },
      headers: header,
    })
  )
  await confirm.click()
  await expect(page.getByRole("heading", { name: "Installation changed" })).toBeVisible()
  await expect(confirm).toHaveCount(0)
  await expect(review).toHaveCount(0)
  expect(writes.map((url) => new URL(url).pathname)).toEqual(["/api/check-stable"])
})

test("application readiness leaves old polls and diagnostic loss visible", async ({ page }) => {
  await signals(page)
  await page.clock.install()
  const target = "f7292976-8a8b-475b-8440-f8969ad25144"
  const observed = Date.parse("2026-12-15T00:00:00.005Z")
  let lag = 30000,
    degraded = false,
    writes = 0
  let healthGate: Promise<void> | undefined
  page.on("request", (r) => {
    if (r.method() === "POST") writes++
  })
  await page.route("**/health", async (route) => {
    if (healthGate) await healthGate
    return route.fulfill({
      json: {
        ...readyHealth,
        diagnostic: {
          ...health.diagnostic,
          ...(degraded ? { telemetry: "degraded", next_action: "PRIVATE-MARKER" } : {}),
        },
      },
      headers: header,
    })
  })
  await page.route("**/api/supervision", (route) =>
    route.fulfill({
      json: {
        workspace,
        observed_ms: observed,
        limit: 2,
        occupied: 1,
        holders: [{ target, mode: "independent", slots: 1, last_poll_ms: observed - lag }],
      },
    })
  )
  await page.goto("/?tool=operations")
  await expect(
    page.getByRole("heading", { level: 2, name: "Check worker progress", exact: true })
  ).toBeVisible()
  const holder = page.getByRole("button", { name: new RegExp(target) })
  await expect(page.getByRole("button", { name: "Inspect Independent activity" })).toBeVisible()
  await expect(holder).toContainText("Check the gap")
  await expect(holder).toContainText("2026-12-14 23:59:30.005 UTC")
  await page.getByText("Check worker progress privately").click()
  await expect(page.getByText("docker compose ps --all shadow-worker")).toBeVisible()
  await expect(page.getByText(/Missing telemetry leaves progress unknown/)).toBeVisible()
  degraded = true
  lag = 1000
  await button(page, "Refresh status").click()
  await expect(
    page.getByRole("heading", { level: 2, name: "Diagnostic collection degraded", exact: true })
  ).toBeVisible()
  await expect(holder).toContainText("2026-12-14 23:59:59.005 UTC")
  await expect(holder).not.toContainText("Check the gap")
  await button(page, "Timings").click()
  await page.getByText("Investigate & export diagnostics").click()
  const summary = page.locator("pre")
  await expect(summary).toContainText('"application_ready": true')
  await expect(summary).toContainText('"telemetry": "degraded"')
  await expect(summary).not.toContainText("PRIVATE-MARKER")
  await expect(summary).not.toContainText(target)
  await button(page, "Overview").click()
  // The last poll crosses the three-scan boundary before the next refresh.
  lag = 25000
  await button(page, "Refresh status").click()
  await expect(holder).toContainText("23:59:35.005 UTC")
  await page.clock.fastForward(6000)
  await expect(holder).toContainText("Check the gap")
  degraded = false
  lag = 1000
  await button(page, "Refresh status").click()
  await expect(holder).not.toContainText("Check the gap")
  await expect(
    page.getByRole("heading", { level: 2, name: "Application ready", exact: true })
  ).toBeVisible()
  const refresh = button(page, "Refresh status")
  await expect(refresh).toBeEnabled()
  await refresh.focus()
  // An explicit refresh and the periodic read must not discard the keyboard focus.
  for (const periodic of [false, true]) {
    const gate = Promise.withResolvers<void>()
    healthGate = gate.promise
    try {
      const requested = page.waitForRequest("**/health")
      if (periodic) await page.clock.fastForward(31000)
      else await refresh.press("Enter")
      await requested
      await expect(refresh).toBeDisabled()
      await expect(refresh).toBeFocused()
    } finally {
      healthGate = undefined
      gate.resolve()
    }
    await expect(refresh).toBeEnabled()
    await expect(refresh).toBeFocused()
  }
  const controls = page.getByRole("link", { name: "Review controls in Accounts" })
  await expect(controls).toHaveAttribute("href", "/?tool=wallets")
  await controls.click()
  const permission = page.getByRole("region", { name: "Account permission" })
  const hide = button(page, "Hide account details")
  await expect(permission).toBeVisible()
  await expect(hide).toHaveAttribute("aria-expanded", "true")
  await hide.click()
  await expect(permission).toHaveCount(0)
  await expect(button(page, "Check account access")).toHaveAttribute("aria-expanded", "false")
  await page.goBack()
  await expect(controls).toBeFocused()
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  const spacing = page.getByRole("group", { name: "Table spacing" })
  const compact = spacing.getByRole("button", { name: "Compact" })
  await compact.click()
  for (const [name, path] of [
    ["Edit strategy rules in Builder", "builder"],
    ["Review shared allocations", "shared"],
    ["Inspect public read limits in Operations", "operations&section=controls"],
  ]) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      "/?tool=" + path
    )
  }
  const link = page.getByRole("link", { name: "Inspect public read limits in Operations" })
  for (const options of [
    { modifiers: ["ControlOrMeta" as const] },
    { button: "middle" as const },
  ]) {
    const opened = page.context().waitForEvent("page")
    await link.click(options)
    const tab = await opened
    await expect(tab).toHaveURL(/\/\?tool=operations&section=controls$/)
    await tab.close()
    await expect(page).toHaveURL(/tool=settings/)
    await expect(compact).toHaveAttribute("aria-pressed", "true")
  }
  await link.press("Enter")
  await expect(button(page, "Controls")).toHaveAttribute("aria-pressed", "true")
  await expect(controls).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goBack()
  await expect(link).toBeFocused()
  await expect(link).toBeInViewport({ ratio: 1 })
  await page.keyboard.press("Shift+Tab")
  await expect(page.getByRole("link", { name: "Review shared allocations" })).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(link).toBeFocused()
  await expect(compact).toHaveAttribute("aria-pressed", "true")
  const reviewSpacing = button(page, "Review changes")
  const backToSpacing = button(page, "Back to table spacing")
  const reviewHeading = page.getByRole("heading", { name: "One unsaved change" })
  const zone = page.getByLabel("Time zone · IANA")
  await page.setViewportSize({ width: 867, height: 844 })
  const reviewBoundary = await zone.evaluate((field) => {
    let host = field.parentElement
    while (host && !getComputedStyle(host).containerName.split(" ").includes("preferences")) {
      host = host.parentElement
    }
    if (!host) throw new Error("Missing preferences container")
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
    return Math.ceil(innerWidth - host.getBoundingClientRect().width + 49 * rem)
  })
  await page.setViewportSize({ width: reviewBoundary - 1, height: 844 })
  await reviewSpacing.focus()
  await page.setViewportSize({ width: reviewBoundary, height: 844 })
  await expect(reviewSpacing).toBeFocused()
  await reviewSpacing.press("Enter")
  await expect(reviewHeading).toBeFocused()
  await expect(reviewSpacing).toBeHidden()

  await page.setViewportSize({ width: 390, height: 844 })
  await reviewSpacing.press("Enter")
  await expect(reviewHeading).toBeFocused()
  await expect(button(page, "Save defaults")).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: reviewBoundary - 1, height: 844 })
  await backToSpacing.focus()
  await page.setViewportSize({ width: reviewBoundary, height: 844 })
  await expect(backToSpacing).toBeFocused()
  await backToSpacing.press("Enter")
  await expect(compact).toBeFocused()
  await expect(backToSpacing).toBeHidden()
  await zone.focus()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(zone).toBeFocused()
  const entry = page.locator("#default-entry")
  const original = await entry.inputValue()
  const changed = original === "4.25" ? "4.50" : "4.25"
  await entry.fill(changed)
  await button(page, "Review changes").press("Enter")
  await expect(page.getByRole("heading", { name: "2 unsaved changes" })).toBeFocused()
  await expect(page.getByRole("region", { name: "Table spacing change" })).toContainText("Compact")
  await expect(page.getByRole("region", { name: "Per entry · USD change" })).toContainText(changed)
  await entry.fill(original)
  const discard = button(page, "Discard changes")
  const keep = button(page, "Keep editing")
  await discard.press("Enter")
  await expect(keep).toBeFocused()
  await expect(keep).toBeInViewport()
  await keep.press("Enter")
  await expect(discard).toBeFocused()
  await discard.press("Enter")
  await page.keyboard.press("Tab")
  await expect(button(page, "Confirm discard")).toBeFocused()
  await page.keyboard.press("Enter")
  const auto = spacing.getByRole("button", { name: "Auto" })
  await expect(auto).toBeFocused()
  await expect(auto).toBeInViewport({ ratio: 1 })
  await expect(button(page, "Save defaults")).toBeDisabled()
  expect(writes).toBe(0)
})
test("position continuation keeps the selected watch, page and focus through Builder", async ({
  page,
}) => {
  const watch = watches(1)[0]
  const position = (asset_id: string) => ({
    asset_id,
    title: "Closing threshold",
    outcome: "Yes",
    status: "OPEN",
    shares: "1.00",
    value_usdc: "0.51",
    market_identity: {
      asset_id,
      condition_id: "0x" + "ab".repeat(32),
      slug: "threshold-" + asset_id,
    },
  })
  const first = {
    address: watch.address,
    wallet_id: watch.id,
    currency: "USDC",
    observed_at: now,
    source: "Polymarket Predictions Data API v2",
    stale: false,
    cursor: null,
    next_cursor: "page-two",
    more: true,
    limit_reached: false,
    items: [position("75")],
  }
  const second = {
    ...first,
    cursor: first.next_cursor,
    next_cursor: null,
    more: false,
    items: [position("76")],
  }
  const faults = [
    { more: true },
    { next_cursor: "third" },
    { next_cursor: "third", more: true, items: [] },
    { next_cursor: "third", more: true, limit_reached: true },
    { more: true, next_cursor: "page-two" },
    { wallet_id: watches(2)[1].id },
    { items: [position("76"), position("76")] },
  ]
  let attempts = 0
  let missing = false
  let expired = false
  let refresh: Promise<void> | undefined
  await page.route("**/api/watched", (r) => r.fulfill({ json: { wallets: [watch] } }))
  await page.route("**/api/watch-view?*", (r) =>
    r.fulfill({
      json: {
        ...watch,
        portfolio: { unavailable: true, temporary: true },
        positions: first,
      },
    })
  )
  await page.route("**/api/watch-positions?*", async (r) => {
    const query = new URL(r.request().url()).searchParams
    expect(query.get("id")).toBe(watch.id)
    expect(query.get("cursor")).toBe("page-two")
    if (expired) return r.abort()
    if (refresh) await refresh
    const fault = faults[attempts++]
    return r.fulfill({ json: { ...second, ...(missing ? { items: [] } : fault) } })
  })
  await page.route("**/api/market-rules?*", (r) =>
    r.fulfill({
      json: {
        ...second.items[0].market_identity,
        source: "Polymarket Gamma market",
        observed_at: now,
        stale: false,
        question: "Above the threshold?",
        rules: "Higher at close.",
        closed: false,
        scheduled_end: null,
        source_url: "https://gamma-api.polymarket.com/markets/slug/threshold-76",
        outcome: "Yes",
      },
    })
  )
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.clock.install()
  await page.goto("/?tool=wallets")
  await page.getByText(watch.label, { exact: true }).click()
  await button(page, "Next positions").press("Enter")
  for (let n = 0; n < faults.length; n++) {
    await expect(page.getByText(/Last verified page/)).toBeVisible()
    await expect(page.getByText("Token 75", { exact: true })).toBeVisible()
    await expect(page.getByText("Token 76", { exact: true })).toHaveCount(0)
    expect(attempts).toBe(n + 1)
    const response = page.waitForResponse((r) => r.url().includes("/api/watch-positions?"))
    await button(page, "Retry").click()
    await response
  }
  const inspect = button(page, "Inspect market rules")
  await expect(page.getByText("Token 76", { exact: true })).toBeVisible()
  await expect(button(page, "Next positions")).toBeDisabled()
  const other = button(page, "Watch a public address")
  async function returnToPositions(interact = false) {
    await inspect.press("Enter")
    await button(page, "Use this market").click()
    const reply = Promise.withResolvers<void>()
    refresh = reply.promise
    await button(page, "Back to Accounts").click()
    await expect(page.getByText("Reading positions…")).toBeVisible()
    await page.clock.fastForward(5000)
    if (interact) await other.press("Escape")
    reply.resolve()
    await expect(page.getByText("Reading positions…")).toHaveCount(0)
    refresh = undefined
  }
  await returnToPositions()
  await expect(inspect).toBeFocused()
  await expect(page.getByText("Token 76", { exact: true })).toBeVisible()
  expect(page.url()).not.toContain("page-two")
  await returnToPositions(true)
  await expect(other).toBeFocused()
  await page.setViewportSize({ width: 390, height: 844 })
  missing = true
  await returnToPositions()
  await expect(page.getByText(/previous position could not be verified/)).toBeFocused()
  await expect(inspect).toHaveCount(0)
  await button(page, "Previous positions").click()
  await expect(page.getByText("Token 75", { exact: true })).toBeVisible()
  expired = true
  await button(page, "Next positions").click()
  await button(page, "Return to first positions").click()
  await expect(page.getByText("Token 75", { exact: true })).toBeVisible()
})
