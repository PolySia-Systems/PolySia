import { sampleRead } from "./owner.ts"
import { readFileSync } from "node:fs"
import { frozenPair, sample, standingFacts } from "./observations.ts"
import { test, expect, type Locator, type Page, type TestInfo } from "./owner.ts"
import { AxeBuilder } from "@axe-core/playwright"
import { substitute } from "./substitution.ts"

test("resizing preserves the Discovery query and selection", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/")
  const rows = table(page).locator("tbody tr")
  await expect(rows).toHaveCount(12)
  const requests: string[] = []
  page.on("request", (r) => {
    if (r.method() !== "GET" || board.test(r.url()) || r.url().includes("/api/explore-search"))
      requests.push(r.url())
  })
  const label = "Filter traders on this page"
  const field = page.getByRole("textbox", { name: label })
  const opener = button(page, label)
  await page.keyboard.press("/")
  // Reading farther down the rankings leaves keyboard focus in the search field.
  await expect(field).toBeFocused()
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(550, 505)
  await page.mouse.wheel(0, 640)
  await expect(field).toBeInViewport()
  const readingPosition = await page.evaluate(() => scrollY)
  await page.setViewportSize({ width: 1281, height: 720 })
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))
  )
  await expect(field).toBeFocused()
  expect(await page.evaluate(() => scrollY)).toBe(readingPosition)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.setViewportSize({ width: 1280, height: 720 })
  await field.fill("North")
  await field.press("Shift+ArrowLeft")
  for (const width of [980, 620, 1280]) {
    await page.setViewportSize({ width, height: 720 })
    await expect(field).toBeFocused()
    const redundant = await opener.isVisible()
    if (redundant) await opener.click()
    await expect(field).toHaveValue("North")
    expect(redundant).toBe(false)
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText("Northstar")
    expect(
      await field.evaluate((el: HTMLInputElement) => [el.selectionStart, el.selectionEnd])
    ).toEqual([4, 5])
  }
  const lookup = button(page, "Find a trader")
  await lookup.click()
  const lookupSheet = page.getByRole("dialog", { name: "Find a trader" })
  const draft = lookupSheet.getByRole("textbox")
  await draft.fill("Unsubmitted lookup")
  await page.setViewportSize({ width: 620, height: 720 })
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue("Unsubmitted lookup")
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(draft).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(lookup).toBeFocused()
  await expect(field).toHaveValue("North")
  await field.press("Escape")
  await expect(rows).toHaveCount(12)
  await page.setViewportSize({ width: 620, height: 720 })
  await opener.focus()
  await page.setViewportSize({ width: 980, height: 720 })
  await expect(field).toBeFocused()
  await field.press("Escape")
  const source = page.getByRole("combobox", { name: "Data source" })
  const leaderboard = button(page, "Leaderboard")
  await page.setViewportSize({ width: 1280, height: 720 })
  await leaderboard.focus()
  await page.setViewportSize({ width: 930, height: 720 })
  await expect(source).toBeFocused()
  await expect(source).toContainText("Leaderboard")
  await source.press("Enter")
  await expect(page.getByRole("listbox")).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(leaderboard).toBeFocused()
  await field.focus()
  await page.setViewportSize({ width: 930, height: 720 })
  await expect(field).toBeFocused()
  await page.setViewportSize({ width: 620, height: 720 })
  await field.press("Escape")
  await opener.click()
  await expect(field).toBeFocused()
  await field.fill("North")
  await button(page, "Clear search").click()
  await expect(opener).toBeFocused()
  await expect(rows).toHaveCount(12)
  expect(requests).toEqual([])

  // A changed scope adds Reset filters to the toolbar. Preserve room for the query.
  await page.setViewportSize({ width: 1280, height: 720 })
  await button(page, "Combos").click()
  await expect(button(page, "Reset filters")).toBeVisible()
  await page.setViewportSize({ width: 784, height: 720 })
  await page.keyboard.press("/")
  await field.fill("North")
  await field.press("Shift+ArrowLeft")
  const queryFits = async () => {
    await expect(field).toBeFocused()
    await expect(field).toHaveValue("North")
    const reading = await field.evaluate((el: HTMLInputElement) => ({
      visible: el.clientWidth,
      content: el.scrollWidth,
      selection: [el.selectionStart, el.selectionEnd],
    }))
    expect(reading.visible).toBeGreaterThanOrEqual(reading.content)
    expect(reading.selection).toEqual([4, 5])
  }
  for (const width of [784, 840, 980]) {
    await page.setViewportSize({ width, height: 720 })
    await queryFits()
  }
  await page.setViewportSize({ width: 375, height: 844 })
  await page.addStyleTag({ content: "html{font-size:200%}" })
  await queryFits()
  await page.setViewportSize({ width: 320, height: 844 })
  await queryFits()
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(320)
})

const board = /\/api\/explore-board\?/
const button = (p: Page, name: string) =>
  p.getByRole("button", { name, exact: !name.startsWith("Inspect ") })
const table = (p: Page) => p.getByRole("table", { name: "Trader rankings" })
// Sample once. Waiting for the transition to finish would hide overlapping quotes.
async function openEvidence(page: Page, open: () => Promise<void>, amount: string) {
  const first = await page.evaluateHandle(() => {
    const frame: string[] = []
    document.addEventListener("focusin", function inspect(event) {
      const sheet = event.target instanceof Element && event.target.closest('[role="dialog"]')
      if (!(sheet instanceof HTMLElement)) return
      document.removeEventListener("focusin", inspect)
      requestAnimationFrame(() => {
        const style = getComputedStyle(sheet)
        frame.push(style.opacity, style.translate, sheet.innerText)
      })
    })
    return frame
  })
  await open()
  await page.waitForFunction((frame) => frame.length > 0, first)
  const [opacity, translate, text] = await first.jsonValue()
  await first.dispose()
  expect([opacity, translate], "Keep the first focused quote opaque and still").toEqual([
    "1",
    "none",
  ])
  expect(text).toContain("Northstar")
  expect(text).toContain("USDC")
  expect(text).toContain(amount)
}
const option = async (p: Page, label: string, name: string) => {
  if (label === "Data source") await p.locator("#rankings-heading").waitFor({ state: "attached" })
  const choices = p.getByRole("group", { name: label, exact: true })
  if ((label === "Research view" || label === "Data source") && (await choices.isVisible())) {
    if (
      label === "Research view" &&
      ["Trader evidence", "My layout", "Test simulation"].includes(name)
    ) {
      const more = p.getByRole("combobox", { name: "More views" })
      await more.click()
      await p.getByRole("option", { name, exact: true }).click()
      await expect(more).toContainText(name)
      return
    }
    const target = choices.getByRole("button", { name, exact: true })
    await target.click()
    await expect(target).toHaveAttribute("aria-pressed", "true")
    return
  }
  await p.getByRole("combobox", { name: label }).click()
  await p.getByRole("option", { name, exact: true }).click()
  // Base UI can keep a closed list mounted but hidden.
  await expect(p.locator('[role="option"]:visible')).toHaveCount(0)
}
async function capture(p: Page, info: TestInfo, id: string) {
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({
    path: info.outputPath(id + ".png"),
    animations: "disabled",
    fullPage: !(await p.getByRole("dialog").isVisible()),
  })
}
async function accessible(p: Page) {
  const { violations } = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
  expect(
    violations.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => n.target + " " + n.failureSummary)])
  ).toEqual([])
}
async function reflow(p: Page) {
  expect(
    await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  ).toBeLessThanOrEqual(1)
  const controls = p.locator(
    "button:visible, [role=combobox]:visible, label:has([role=checkbox]):visible, header a:visible, nav a:visible, [role=option]:visible"
  )
  expect(
    await controls.evaluateAll((els) =>
      els.flatMap((el) => {
        const { x, width, height } = el.getBoundingClientRect()
        if (width >= 43.99 && height >= 43.99 && x >= -1 && x + width <= innerWidth + 1) return []
        return [[el.getAttribute("aria-label") || el.textContent, width, height, x]]
      })
    )
  ).toEqual([])
}
// A viewport assertion alone misses an action covered by the sticky footer.
async function tabToBottomPick(page: Page, count: 1 | 2) {
  const pick = page.getByRole("checkbox", { name: "Compare Lyra" })
  await button(page, "Inspect Boreal").focus()
  await pick.evaluate((el) => {
    const box = el.getBoundingClientRect()
    window.scrollBy(0, box.y + box.height / 2 - innerHeight + 24)
  })
  const visibleTarget = () =>
    pick.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    })
  await expect(
    button(page, count === 1 ? "Compare 1 selected trader" : "Compare 2 selected traders")
  ).toBeInViewport({ ratio: 1 })
  await expect.poll(visibleTarget).toBe(false)
  await page.keyboard.press("Tab")
  await expect(pick).toBeFocused()
  await expect.poll(visibleTarget).toBe(true)
  if (count === 1) {
    await page.keyboard.press("Space")
    await expect(pick).toBeChecked()
    await expect(pick).toBeFocused()
    await expect.poll(visibleTarget).toBe(true)
    await page.keyboard.press("Space")
    await expect(pick).not.toBeChecked()
  }
}
test.beforeEach(async ({ page, baseURL }) => {
  page.on("pageerror", (error) => {
    throw error
  })
  // Keep the installed document, scripts, fonts and navigation intact. No provider or writer.
  await page.route("**/*", async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    expect(request.method()).toBe("GET")
    expect(url.origin).toBe(baseURL)
    if (!url.pathname.startsWith("/api/")) return route.continue()
    expect(["/api/workspace", "/api/explore-board"]).toContain(url.pathname)
    const response = await sampleRead(page, sample + url.pathname + url.search)
    return route.fulfill({ response })
  })
})
test("replace the entire feature without a ranking read or an appearance dependency", async ({
  page,
}, info) => {
  const reads: string[] = []
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname
    if (path.startsWith("/api/")) reads.push(path)
  })
  await substitute(page, info, "isolated")
  await expect(page.getByRole("navigation", { name: "Workspace" })).toBeVisible()
  await expect(page.getByText("Time zone UTC")).toBeVisible()
  await button(page, "Switch to dark mode").click()
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  await expect(page.getByRole("heading", { name: "Workspace preferences" })).toBeVisible()
  const height = async (name: string) => {
    const cell = page.getByRole("table", { name }).getByRole("cell")
    await expect(cell).toHaveText("12,345,678,901,234,567,890.0000")
    await expect(cell).toBeVisible()
    return cell.evaluate((td) => {
      if (td.scrollHeight > td.clientHeight || td.scrollWidth > td.clientWidth)
        throw new Error("Clipped amount")
      return td.getBoundingClientRect().height
    })
  }
  expect(await height("compact")).toBeLessThan(await height("standard"))
  await button(page, "Inspect sample").click()
  const sheet = page.getByRole("dialog")
  await expect(sheet).toContainText("−0.00001")
  await expect(sheet).toHaveCSS("bottom", "0px")
  await expect(sheet).toHaveCSS("width", page.viewportSize()!.width + "px")
  await page.keyboard.press("Escape")
  await expect(button(page, "Inspect sample")).toBeFocused()
  await expect(page.getByText("Revision 0", { exact: true })).toBeVisible()
  expect(reads).toEqual(["/api/workspace"])
  await page.route("**/api/workspace", async (route) => {
    const json = await (await sampleRead(page, sample + "/api/workspace")).json()
    json.revision = 1
    json.preferences.time_zone = "Asia/Tehran"
    await route.fulfill({ json })
  })
  await button(page, "Reload workspace").click()
  await expect(page.getByText("Revision 1", { exact: true })).toBeVisible()
  await expect(page.getByText("Time zone Asia/Tehran")).toBeVisible()
  expect(reads).toEqual(["/api/workspace", "/api/workspace"])
})
test("recompose inspection first, swap the avatar and brand, retain the same reads and interactions", async ({
  page,
}, info) => {
  const panelReads: string[] = []
  await page.route("**/api/explore-detail?*", (route) => {
    const request = route.request()
    expect(request.method()).toBe("GET")
    panelReads.push(new URL(request.url()).searchParams.get("address")!)
    return route.fulfill({ status: 503 })
  })
  // The actual inspector action and the portal's recovery share the outline variant.
  // Keep the adjacent comparison action unchanged through substitution and restoration.
  for (const [phase, probe] of [false, true, false].entries()) {
    const detach = await substitute(page, info, "inspection", probe)
    const area = page.getByRole("region", { name: "Inspection" })
    await expect(area.locator("dl dt").first()).toHaveText("PnL · USDC")
    const standing = area.getByRole("button", { name: "Review wallet standing" })
    const profile = area.getByRole("button", { name: "Public profile & positions" })
    await area.getByRole("button", { name: "Standing & public profile" }).press("Enter")
    const expected = probe ? "underline" : "none"
    await expect(standing).toHaveCSS("text-decoration-line", expected)
    await expect(area.getByRole("button", { name: "Add to comparison" })).toHaveCSS(
      "text-decoration-line",
      "none"
    )
    await profile.press("Enter")
    const portal = page.getByRole("dialog")
    const wallet = await portal.locator("code").innerText()
    await portal.getByRole("button", { name: "Activity", exact: true }).press("Space")
    const retry = portal.getByRole("button", { name: "Retry", exact: true })
    await expect(retry).toHaveCSS("text-decoration-line", expected)
    expect(panelReads.at(-1)).toBe(wallet)
    await page.keyboard.press("Escape")
    await expect(profile).toBeFocused()
    expect(panelReads).toHaveLength(phase + 1)
    if (phase < 2) await detach()
  }
  await expect(page.getByRole("heading", { name: "Wallet inspection" })).toBeVisible()
  await expect(page.locator("header .symbol img:visible")).toHaveJSProperty("complete", true)
  await expect
    .poll(() =>
      page
        .locator("header .symbol img:visible")
        .evaluate((el) => (el as HTMLImageElement).currentSrc)
    )
    .toContain("data:image/svg+xml,")
  const inspector = page.getByRole("region", { name: "Inspection" })
  await expect(inspector.locator("[data-initials]")).toHaveText("N")
  await expect(table(page).locator("[data-initials]")).toHaveCount(12)
  expect((await inspector.boundingBox())!.y).toBeLessThan((await table(page).boundingBox())!.y)
  await button(page, "Inspect Quasar").click()
  await expect(inspector).toContainText("Quasar")
  await button(page, "Add to comparison").click()
  await expect(page.getByRole("checkbox", { name: "Compare Quasar" })).toBeChecked()
  await button(page, "Switch to dark mode").click()
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  await expect(inspector.locator("[data-metric=change]")).toHaveText("+172,951.03")
  let writes = 0
  page.on("request", (r) => {
    if (r.method() !== "GET") writes++
  })
  const nav = page.getByRole("navigation", { name: "Workspace" })
  await expect(nav.getByRole("link").first()).toHaveAccessibleName("Research library")
  await nav.getByRole("link", { name: "Builder" }).click()
  await expect(page.getByRole("heading", { name: "Strategy Builder" })).toBeFocused()
  const draft = page.getByLabel("Draft name")
  await draft.fill("Keep these terms")
  await page.getByRole("link", { name: "PolySia home" }).press("Enter")
  await expect(page.getByRole("heading", { name: "Wallet inspection" })).toBeVisible()
  await expect(page.locator("#workspace")).toBeFocused()
  await expect(page.getByRole("checkbox", { name: "Compare Quasar" })).toBeChecked()
  await page.goBack()
  await expect(page.getByRole("heading", { name: "Strategy Builder" })).toBeVisible()
  await expect(draft).toBeFocused()
  await expect(draft).toBeInViewport()
  await expect(draft).toHaveValue("Keep these terms")
  expect(writes).toBe(0)
})

const appearance = "Appearance for this tab"
async function openAppearance(page: Page) {
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await expect(page.getByRole("combobox", { name: appearance })).toBeVisible()
}
async function backToRankings(page: Page) {
  await page.goBack()
  await expect(table(page)).toBeVisible()
}
test("workspace settings recover before ranking reads and a tab override survives the page", async ({
  page,
}) => {
  let boards = 0
  let settings = 0,
    writes = 0
  let mode = "dark"
  page.on("request", (r) => {
    if (r.method() !== "GET") writes++
  })
  page.on("request", (r) => {
    if (board.test(r.url())) boards++
  })
  await page.route("**/api/workspace", async (route) => {
    if (++settings === 1) return route.fulfill({ status: 403 })
    const json = await (await sampleRead(page, sample + "/api/workspace")).json()
    json.preferences.appearance = mode
    json.period = "month"
    return route.fulfill({ json })
  })
  await page.goto("/")
  await expect(page.getByRole("alert")).toContainText("Access denied")
  expect(boards).toEqual(0)
  await button(page, "Retry").click()
  await expect(table(page)).toBeVisible()
  await expect(page.getByRole("combobox", { name: "Period" })).toContainText("Month")
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  expect(settings).toBe(2)
  await button(page, "Switch to light mode").click()
  await page.reload()
  await expect(table(page)).toBeVisible()
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light")
  expect(settings).toBe(3)
  await page.emulateMedia({ colorScheme: "light" })
  await openAppearance(page)
  const style = await page.addStyleTag({ content: ":root { --part-control-curve: 19px; }" })
  const tab = page.getByRole("combobox", { name: "Appearance for this tab" })
  await expect(tab).toHaveCSS("border-radius", "19px")
  await tab.click()
  const popup = page.locator('[data-slot="select-content"]')
  await expect(popup).toHaveCSS("border-radius", "19px")
  await expect(popup.getByRole("option").first()).not.toHaveCSS("border-radius", "19px")
  await page.keyboard.press("Escape")
  await expect(tab).toBeFocused()
  await style.evaluate((el) => el.parentNode?.removeChild(el))
  await option(page, appearance, "System")
  await backToRankings(page)
  await page.reload()
  await expect(table(page)).toBeVisible()
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light")
  await openAppearance(page)
  await expect(page.getByRole("combobox", { name: appearance })).toContainText("System")
  await option(page, appearance, "Default · Dark")
  await expect(page.getByRole("combobox", { name: appearance })).toContainText("Default · Dark")
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  await backToRankings(page)
  await page.reload()
  await expect(table(page)).toBeVisible()
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  expect(await page.evaluate(() => sessionStorage.getItem("polysia.appearance"))).toBeNull()
  mode = "light"
  await page.reload()
  await expect(table(page)).toBeVisible()
  await openAppearance(page)
  await expect(page.getByRole("combobox", { name: appearance })).toContainText("Default · Light")
  await backToRankings(page)
  const search = button(page, "Find a trader")
  const text = page.getByLabel(/Name, @handle/)
  const unsent = "Orchid drafts"
  let lookups = 0
  page.on("request", (r) => {
    if (r.url().includes("/api/explore-search")) lookups++
  })
  await search.click()
  await page.evaluate(() => {
    const Original = window.Request
    window.Request = class extends Original {
      constructor(...args: ConstructorParameters<typeof Original>) {
        if (String(args[0]).includes("/api/explore-search"))
          document.documentElement.dataset.searchRequest = "formed"
        super(...args)
      }
    }
  })
  for (const prefix of [
    "",
    "@",
    "0x",
    "@0x",
    "https://polymarket.com/@",
    "https://polymarket.com/profile/0x",
  ]) {
    await text.fill(prefix + "0".repeat(64))
    await expect(text).toHaveValue("")
    await expect(page.getByText(/Keep private keys out of search/)).toBeVisible()
    await text.press("Enter")
    expect(await page.locator("html").getAttribute("data-search-request")).toBeNull()
  }
  expect(lookups).toBe(0)
  await text.fill(unsent)
  await text.press("Escape")
  await expect(search).toBeFocused()
  await search.press("Enter")
  await expect(text).toHaveValue(unsent)
  async function suspend() {
    await page.evaluate(() =>
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))
    )
    await expect(text).toHaveCount(0)
    await page.evaluate(() =>
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
    )
  }
  const delayed = Promise.withResolvers<void>()
  await page.route(
    "**/api/workspace",
    async (route) => {
      await delayed.promise
      await route.fallback()
    },
    { times: 1 }
  )
  await suspend()
  try {
    await expect(page.getByText(/Checking workspace access/)).toBeVisible()
    await expect(search).toHaveCount(0)
  } finally {
    delayed.resolve()
  }
  await search.click()
  await expect(text).toHaveValue(unsent)
  expect(
    await page.evaluate(() =>
      [location.href, history.state, { ...localStorage }, { ...sessionStorage }]
        .map((v) => JSON.stringify(v))
        .join("")
    )
  ).not.toContain(unsent)
  await text.fill("")
  await text.press("Escape")
  await search.click()
  await expect(text).toHaveValue("")
  await text.fill(unsent)
  await page.route("**/api/workspace", (r) => r.fulfill({ status: 403 }), { times: 1 })
  await suspend()
  await expect(page.getByRole("alert")).toContainText("Workspace access could not be verified")
  await button(page, "Retry").click()
  await search.click()
  await expect(text).toHaveValue("")
  expect(lookups).toBe(0)
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light")
  expect(writes).toBe(0)
})

test("a missing browser zone keeps public reads and saved settings accessible", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, {
      construct(target, args) {
        if (args[1]?.timeZone === "Asia/Tehran") throw new RangeError("Unavailable zone")
        return Reflect.construct(target, args)
      },
    })
  })
  let reads = 0,
    writes = 0
  page.on("request", (r) => {
    if (r.method() !== "GET") writes++
  })
  await page.route("**/api/workspace", async (route) => {
    const json = await (await route.fetch()).json()
    json.preferences.time_zone = "Asia/Tehran"
    await route.fulfill({ json })
  })
  await page.route("**/api/watched", (r) => {
    reads++
    return r.fulfill({ json: { wallets: [] } })
  })
  let attention = 0
  await page.route("**/api/order-attention", (route) => {
    expect(route.request().method()).toBe("GET")
    attention++
    return route.fulfill({ json: { pending: false } })
  })
  await page.goto("/?tool=wallets")
  await expect(page.getByText(/Showing times in UTC.*Asia/)).toBeVisible()
  await expect(page.getByRole("heading", { name: "Watching · 0" })).toBeVisible()
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  const zone = page.getByLabel("Time zone · IANA")
  await expect(zone).toHaveValue("Asia/Tehran")
  await zone.fill("Europe/Helsinki")
  await expect(zone).not.toHaveAttribute("aria-invalid", "true")
  expect(attention).toBe(1)
  expect(reads).toBe(1)
  expect(writes).toBe(0)
})

test("comparison groups reopen in order, deduplicate and end with the tab session", async ({
  page,
}) => {
  await page.goto("/")
  const first = page.getByRole("checkbox", { name: "Compare Northstar" })
  const second = page.getByRole("checkbox", { name: "Compare meridian.eth" })
  await first.check()
  await second.check()
  await button(page, "Compare 2 selected traders").click()
  const save = button(page, "Save to library")
  await save.press("Enter")
  const group = page.getByRole("region", { name: "Session comparisons" })
  await expect(group).toContainText(/Northstar.*meridian.eth/)
  await expect(button(page, "Comparisons")).toHaveAttribute("aria-pressed", "true")
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, "Open comparison").press("Enter")
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText(/Northstar.*meridian.eth/)
  await save.click()
  await expect(group).toContainText("Already in this session")
  await expect(button(page, "Open comparison")).toHaveCount(1)
  await page.reload()
  await button(page, "Comparisons").click()
  await expect(button(page, "Open comparison")).toHaveCount(0)
  await expect(group).toContainText("Compare two or three traders")
})

test("a superseded library observation cannot replace current picks", async ({ page }) => {
  await page.goto("/")
  const north = page.getByRole("checkbox", { name: "Compare Northstar" })
  const meridian = page.getByRole("checkbox", { name: "Compare meridian.eth" })
  await north.check()
  await meridian.check()
  await button(page, "Compare 2 selected traders").click()
  await button(page, "Save to library").click()
  const visit = (name: string) => page.getByRole("link", { name, exact: true }).click()
  await visit("Discovery")
  await north.uncheck()
  await meridian.uncheck()
  const fresh = await (
    await sampleRead(
      page,
      sample + "/api/explore-board?family=predictions&period=week&sort=pnl&category=overall"
    )
  ).json()
  fresh.observed_at = "2026-12-13T14:37:00+00:00"
  await page.route(board, (r) => r.fulfill({ json: fresh }))
  const changed = page.waitForResponse(board)
  await button(page, "Refresh rankings").click()
  await changed
  await north.check()
  await visit("Research library")
  await button(page, "Open comparison").click()
  await expect(page.getByRole("heading", { name: "Comparison unavailable" })).toBeVisible()
  await expect(button(page, "Save to library")).toHaveCount(0)
  await button(page, "Review current picks").click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Northstar")
  await expect(dialog).not.toContainText("meridian.eth")
})

test("one metric and scope rule reaches table, inspector, chart and comparison", async ({
  page,
}) => {
  await page.goto("/")
  await expect(table(page)).toBeVisible()
  await option(page, "Category", "Sports")
  const first = table(page).getByRole("row").nth(1)
  await expect(first).toContainText("+105,350.3146")
  const inspector = page.getByRole("complementary")
  const value = '[data-metric="change"]'
  await button(page, "Show trader details").click()
  const original = await first.locator(value).evaluate((el) => getComputedStyle(el).color)
  const exact = await first.locator(value).innerText()
  await expect(inspector.locator("dl").locator(value)).toHaveText(exact)
  await button(page, "Add to comparison").click()
  await openEvidence(page, () => button(page, "Compare 1 selected trader").click(), exact)
  const sheet = page.getByRole("dialog")
  await expect(sheet).toContainText("Predictions · Sports · Week · Rank by PnL")
  await expect(sheet.locator(value)).toHaveText(exact)
  const expand = button(page, "Expand comparison")
  const normalWidth = (await sheet.boundingBox())!.width
  await expand.press("Enter")
  await expect(button(page, "Restore comparison")).toBeFocused()
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeGreaterThan(normalWidth)
  await page.goBack()
  await expect(expand).toBeFocused()
  await expect(sheet.locator(value)).toHaveText(exact)
  const probe = await page.addStyleTag({ content: ":root { --gain: #10513c; }" })
  await expect(sheet.locator(value)).toHaveCSS("color", "rgb(16, 81, 60)")
  await page.keyboard.press("Escape")
  for (const block of [
    first,
    inspector.locator("dl"),
    inspector.getByRole("region", { name: "Rank profile" }),
  ])
    await expect(block.locator(value)).toHaveCSS("color", "rgb(16, 81, 60)")
  await page.locator(".recharts-bar-rectangle").first().hover()
  const tooltip = inspector.locator(".recharts-tooltip-wrapper").locator(value)
  await expect(tooltip).toHaveText(exact)
  await expect(tooltip).toHaveCSS("color", "rgb(16, 81, 60)")
  await probe.evaluate((node) => (node as Element).remove())
  await expect(first.locator(value)).toHaveCSS("color", original)
  await expect(tooltip).toHaveCSS("color", original)
  await button(page, "Expand chart").press("Enter")
  await button(page, "Compare 1 selected trader").press("Enter")
  await expand.press("Enter")
  await expect(button(page, "Restore comparison")).toBeFocused()
  const held = Promise.withResolvers<void>()
  let reads = 0
  await page.route("**/api/workspace", async (route) => {
    reads++
    await held.promise
    return route.fallback()
  })
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
  })
  try {
    await expect(page.getByText(/Checking workspace access/)).toBeVisible()
    await expect(sheet).toHaveCount(0)
  } finally {
    held.resolve()
  }
  await expect(button(page, "Restore comparison")).toBeVisible()
  expect(reads).toBe(1)
  await expect(sheet.locator(value)).toHaveText(exact)
  await page.keyboard.press("Escape")
  await expect(expand).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(button(page, "Restore chart")).toBeVisible()
  await page.goBack()
  await expect(sheet).toHaveCount(0)
  await expect(button(page, "Expand chart")).toBeFocused()
  await expect(first.locator(value)).toHaveText(exact)
  await button(page, "Combos").click()
  await expect(inspector.getByText("Rank profile")).toBeVisible()
  await expect(page.getByRole("group", { name: "Chart metric" })).toHaveCount(0)
  await expect(page.locator('[data-metric="amount"]')).toHaveCount(0)
  const requests: string[] = []
  page.on("request", (r) => {
    if (r.url().includes("/api/explore-detail?")) requests.push(r.url())
  })
  const options = inspector.getByRole("button", { name: "Standing & public profile" })
  const profile = inspector.getByRole("button", { name: "Public profile & positions" })
  await expect(profile).toHaveCount(0)
  await options.press("Enter")
  await profile.click()
  const scope = page.getByRole("group", { name: "Profile evidence" })
  await expect(scope).toBeVisible()
  await expect(scope.getByRole("button", { pressed: true })).toHaveCount(0)
  await expect(scope.getByRole("button", { name: "Statistics" })).toHaveCount(0)
  expect(requests).toEqual([])
})

test("ordinary entry serves the installed product, assets and licenses", async ({
  page,
  request,
}) => {
  const response = await page.goto("/")
  expect(response?.status()).toBe(200)
  expect(await response!.text()).toContain("Trader discovery")
  expect(response?.headers()["cache-control"]).toContain("no-store")
  await expect(table(page)).toBeVisible()
  const src = await page.locator("script[src]").getAttribute("src")
  expect(src).toMatch(/^\/assets\/index-[\w-]{8,}\.js$/)
  const script = await request.get(src!)
  expect(script.ok()).toBeTruthy()
  if (process.env.POLYSIA_TEST_URL) {
    const tag = script.headers().etag
    expect(tag).toMatch(/^"[0-9a-f]{64}"$/)
    expect((await request.get(src!, { headers: { "If-None-Match": tag } })).status()).toBe(304)
  }
  const notices = await (await request.get("/notices.txt")).text()
  for (const product of [
    "shadcn/ui",
    "Inter Variable",
    "@base-ui/react",
    "recharts",
    "react-dom",
    "Tailwind CSS",
  ])
    expect(notices).toContain(product)
  expect((await request.get("/assets/missing-12345678.js")).status()).toBe(404)
})
// Both early-paint paths must match the final workspace palette, even with JS and reads blocked.
const canvasColor = { light: "rgb(255, 255, 255)", dark: "rgb(14, 17, 23)" } as const
for (const [mode, system, expected] of [
  ["Light", "dark", "light"],
  ["Dark", "light", "dark"],
  ["System", "dark", "dark"],
  ["System", "light", "light"],
] as const) {
  test(
    "first paint " + mode + " on " + system + " with scripts and reads delayed",
    async ({ page }) => {
      await page.emulateMedia({ colorScheme: system })
      await page.goto("/")
      await expect(table(page)).toBeVisible()
      await button(
        page,
        system === "light" ? "Switch to dark mode" : "Switch to light mode"
      ).click()
      if (mode === "System") {
        await openAppearance(page)
        await option(page, appearance, "System")
        await backToRankings(page)
      }
      const hold = Promise.withResolvers<void>()
      const api = Promise.withResolvers<void>()
      await page.route("**/*.js", async (route) => {
        await hold.promise
        await route.fallback()
      })
      await page.route("**/api/workspace", async (route) => {
        await api.promise
        await route.fallback()
      })
      await page.addInitScript(() => {
        const frames: string[] = []
        Object.assign(window, { framesSeen: frames })
        const sample = () => {
          if (document.body) frames.push(getComputedStyle(document.documentElement).colorScheme)
          requestAnimationFrame(sample)
        }
        requestAnimationFrame(sample)
      })
      await page.reload({ waitUntil: "commit" })
      const root = page.locator("html")
      const ink = canvasColor[expected]
      const firstFrames = () => page.evaluate(() => Reflect.get(window, "framesSeen") as string[])
      try {
        await expect.poll(async () => (await firstFrames()).length).toBeGreaterThan(1)
        await expect(root).toHaveCSS("color-scheme", expected)
        await expect(page.locator("body")).toHaveCSS("background-color", ink)
        hold.resolve()
        await expect(page.getByRole("banner")).toBeVisible()
        await expect(root).toHaveCSS("color-scheme", expected)
      } finally {
        hold.resolve()
        api.resolve()
      }
      await expect(table(page)).toBeVisible()
      expect([...new Set(await firstFrames())]).toEqual([expected])
      await expect(page.locator("body")).toHaveCSS("background-color", ink)
    }
  )
}

for (const [saved, system] of [
  ["dark", "light"],
  ["light", "dark"],
  ["system", "dark"],
  ["system", "light"],
] as const) {
  test(
    "fresh tab paints saved " + saved + " on " + system + " before scripts and workspace",
    async ({ page }) => {
      const expected = saved === "system" ? system : saved
      const ink = canvasColor[expected]
      const bundle = Promise.withResolvers<void>()
      const settings = Promise.withResolvers<void>()
      const headers = { "X-Sample-Appearance": saved }
      await page.emulateMedia({ colorScheme: system })
      // The sample host renders the installed HTML using the same Python entry as the app.
      await page.route("**/", async (r) =>
        r.fulfill({ response: await sampleRead(page, sample + "/", { headers }) })
      )
      await page.route("**/*.js", async (r) => {
        await bundle.promise
        await r.fallback()
      })
      await page.route("**/api/workspace", async (r) => {
        await settings.promise
        await r.fulfill({
          response: await sampleRead(page, sample + "/api/workspace", { headers }),
        })
      })
      await page.addInitScript(() => {
        const paints: string[] = []
        Object.assign(window, { paints })
        function record() {
          if (document.body) paints.push(getComputedStyle(document.body).backgroundColor)
          requestAnimationFrame(record)
        }
        requestAnimationFrame(record)
      })
      const seen = () => page.evaluate(() => Reflect.get(window, "paints") as string[])
      const pixel = () => page.screenshot({ clip: { x: 230, y: 600, width: 1, height: 1 } })
      const request = page.waitForRequest("**/api/workspace")
      await page.goto("/", { waitUntil: "commit" })
      let initial: Buffer
      try {
        await expect.poll(async () => (await seen()).length).toBeGreaterThan(1)
        initial = await pixel()
        expect([...new Set(await seen())]).toEqual([ink])
        bundle.resolve()
        await request
        await expect(page.getByRole("banner")).toHaveCount(0)
        expect(await pixel()).toEqual(initial)
      } finally {
        bundle.resolve()
        settings.resolve()
      }
      await expect(table(page)).toBeVisible()
      await expect(page.locator("html")).toHaveCSS("color-scheme", expected)
      expect(await pixel()).toEqual(initial)
      expect([...new Set(await seen())]).toEqual([ink])
    }
  )
}
async function visiblePlot(page: Page) {
  const chart = page.getByRole("region", { name: "Rank profile" })
  await expect(chart).toBeFocused()
  for (const item of [
    chart.getByRole("button", { name: "Back to rankings" }),
    chart.getByRole("combobox"),
    chart.locator("strong").first(),
    chart.locator('[data-slot="chart"]'),
  ]) {
    await expect(item).toBeInViewport({ ratio: 1 })
    expect(
      await item.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
    ).toBe(true)
  }
}

for (const appearance of ["Light", "Dark"]) {
  test("desktop " + appearance + " rankings and chart", async ({ page }, info) => {
    const invalidSize: string[] = []
    page.on("console", (message) => {
      if (/width\(.*height\(.*chart should be greater than 0/i.test(message.text()))
        invalidSize.push(message.text())
    })
    await page.emulateMedia({ colorScheme: appearance === "Dark" ? "light" : "dark" })
    await page.goto("/")
    await expect(table(page)).toBeVisible()
    await expect(page.getByRole("combobox", { name: /appearance/i })).toHaveCount(0)
    await expect(page.getByRole("button", { name: /^Switch to (light|dark) mode$/ })).toHaveCount(1)
    await button(page, "Switch to " + appearance.toLowerCase() + " mode").click()
    await expect(page.getByRole("listbox")).toHaveCount(0)
    const id = "desktop-" + appearance.toLowerCase()
    await expect(page.locator("html")).toHaveCSS("color-scheme", appearance.toLowerCase())
    await expect(page.locator("header .symbol img:visible")).toHaveJSProperty("complete", true)
    expect(
      await page
        .locator("header .symbol img:visible")
        .evaluate((e) => (e as HTMLImageElement).naturalWidth)
    ).toBeGreaterThan(0)
    const bars = page.locator(".recharts-bar-rectangle")
    await expect(page.getByRole("complementary")).toBeHidden()
    await expect(button(page, "Advanced")).toHaveAttribute("aria-pressed", "true")
    await capture(page, info, id + "-board")
    await test.step("Mode switches retain watchlist and selected traders", async () => {
      const favorites = button(page, "Starred on this page")
      const star = button(page, "Star Northstar")
      const pick = page.getByRole("checkbox", { name: "Compare Northstar" })
      const volume = table(page).getByRole("columnheader", { name: /Volume/ })
      await expect(volume).toBeVisible()
      await star.click()
      await pick.check()
      await favorites.click()
      await expect(table(page).locator("tbody tr")).toHaveCount(1)
      await button(page, "Standard").click()
      await expect(volume).toHaveCount(0)
      await expect(pick).toBeChecked()
      await button(page, "Advanced").click()
      await expect(volume).toBeVisible()
      await expect(star).toHaveAttribute("aria-pressed", "true")
      await expect(favorites).toHaveAttribute("aria-pressed", "true")
      await button(page, "Watchlist").click()
      const watchlist = page.getByRole("dialog", { name: "Watchlist" })
      const search = watchlist.getByRole("searchbox")
      await search.fill("nobody-matches")
      await expect(watchlist).toContainText("No traders match")
      await page.keyboard.press("Escape")
      await expect(watchlist).toBeHidden()
      await expect(pick).toBeChecked()
      await button(page, "Watchlist").click()
      await expect(search).toHaveValue("nobody-matches")
      await watchlist.getByRole("button", { name: "Reset" }).click()
      await expect(watchlist).toContainText("1 of 1 starred")
      await page.keyboard.press("Escape")
      await expect(watchlist).toBeHidden()
      if (appearance === "Light") {
        const previous = page.viewportSize()!
        // The first tablet width keeps search visible and moves navigation into the drawer.
        await page.setViewportSize({ width: 741, height: 844 })
        await expect(
          page.getByRole("textbox", { name: "Filter traders on this page" })
        ).toBeInViewport({ ratio: 1 })
        await expect(page.locator("#rail")).toBeHidden()
        const opener = page.getByRole("button", { name: /^Workspace menu/ })
        await opener.press("Enter")
        const menu = page.getByRole("dialog", { name: "Menu" })
        await menu.getByRole("button", { name: "Compare traders" }).press("Enter")
        const comparison = page.getByRole("dialog").filter({ hasText: "Northstar" })
        await expect(comparison).toBeVisible()
        await page.keyboard.press("Escape")
        await expect(comparison).toBeHidden()
        await expect(opener).toBeFocused()
        await expect(pick).toBeChecked()
        await page.setViewportSize(previous)
      }
      await pick.uncheck()
      await favorites.click()
      await star.click()
      await expect(table(page).locator("tbody tr")).toHaveCount(12)
    })
    await button(page, "Show trader details").click()
    await expect(bars).toHaveCount(12)
    await capture(page, info, id)
    await reflow(page)
    await accessible(page)
    await bars.nth(2).click()
    await expect(page.getByRole("complementary")).toContainText("Quasar")
    await page
      .getByRole("group", { name: "Chart metric" })
      .getByRole("button", { name: "Volume" })
      .click()
    await expect(page.getByText("Volume in shares · This page only")).toBeVisible()
    await button(page, "Hide trader details").click()
    await expect(bars).toHaveCount(0)
    await button(page, "Show trader details").click()
    await expect(bars).toHaveCount(12)
    await expect(page.getByText("Volume in shares · This page only")).toBeVisible()
    expect(invalidSize).toEqual([])
    await expect(page.getByText("Rank by PnL", { exact: true })).toBeVisible()
    const chart = page.getByRole("region", { name: "Rank profile" })
    const point = chart.getByRole("combobox", { name: "Inspect chart trader" })
    const before = (await chart.boundingBox())!.width
    const enter = button(page, "Expand chart")
    await enter.focus()
    const anchor = await page.evaluate(() => scrollY)
    await enter.press("Enter")
    await expect(button(page, "Restore chart")).toBeFocused()
    await expect.poll(async () => (await chart.boundingBox())!.width).toBeGreaterThan(before)
    await expect(point).toContainText("Quasar")
    await expect(chart).toContainText("Volume in shares")
    await point.press("Enter")
    await expect(page.getByRole("listbox")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(button(page, "Restore chart")).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(enter).toBeFocused()
    await expect(point).toContainText("Quasar")
    await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(anchor, 0)
    await enter.press("Enter")
    await button(page, "Restore chart").click()
    await expect(enter).toBeFocused()
    await reflow(page)
    await button(page, "How rankings work").click()
    const dialog = page.getByRole("dialog")
    await expect(dialog).toContainText("Profit and loss (USDC)")
    await expect(dialog).toContainText("14:32:18.001002 UTC")
    await expect(dialog).toContainText("Unavailable")
    await expect(dialog).toHaveCSS("color-scheme", appearance.toLowerCase())
    await expect(dialog).toHaveCSS("opacity", "1")
    await accessible(page)
    await page.keyboard.press("Escape")
    await expect(button(page, "How rankings work")).toBeFocused()
    if (appearance === "Light")
      await test.step("Shortcuts work across research tools", async () => {
        await button(page, "Star Northstar").click()
        await page.getByRole("checkbox", { name: "Compare Northstar" }).check()
        const library = page.getByRole("link", { name: "Research library", exact: true })
        await library.click()
        await button(page, "Open watchlist").click()
        await button(page, "Open profile").click()
        await expect(page.getByRole("dialog", { name: "Trader profile" })).toBeVisible()
        await page.keyboard.press("Escape")
        await library.click()
        await button(page, "Compare traders").click()
        await expect(page.getByRole("dialog")).toContainText("Northstar")
        await page.keyboard.press("Escape")
        await button(page, "Watchlist").click()
        await dialog.getByRole("searchbox").fill("northst")
        await expect(dialog.getByText("Northstar", { exact: true })).toBeVisible()
        await button(page, "Unstar").click()
        await expect(page.getByText("Your watchlist is empty")).toBeVisible()
        await page.keyboard.press("Escape")
        await expect(button(page, "Star Northstar")).toHaveAttribute("aria-pressed", "false")
      })
  })
}
test("system changes, shared tokens and restoration", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" })
  await page.goto("/")
  await expect(table(page)).toBeVisible()
  const root = page.locator("html")
  const fit = () =>
    table(page)
      .locator("tbody tr")
      .evaluateAll(
        (rows) =>
          rows.filter((r) => r.getBoundingClientRect().bottom + scrollY <= innerHeight).length
      )
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.evaluate(() => document.fonts.ready)
  const quickReads: string[] = []
  const track = (request: { url(): string }) => {
    if (board.test(request.url())) quickReads.push(request.url())
  }
  page.on("request", track)
  await expect(page.getByRole("combobox", { name: "Appearance for this tab" })).toHaveCount(0)
  await expect(button(page, "Switch to light mode")).toBeVisible()
  await button(page, "Switch to light mode").click()
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(root).toHaveCSS("color-scheme", "light")
  await button(page, "Switch to dark mode").click()
  await expect(root).toHaveCSS("color-scheme", "dark")
  page.off("request", track)
  expect(quickReads).toEqual([])
  await openAppearance(page)
  await option(page, appearance, "System")
  await backToRankings(page)
  const anchor = button(page, "Inspect Quasar")
  const requests: string[] = []
  page.on("request", (r) => {
    if (board.test(r.url())) requests.push(r.url())
  })
  await button(page, "Show trader details").click()
  const detailsToggle = button(page, "Hide trader details")
  const differencesToggle = button(page, "Differences")
  await page.setViewportSize({ width: 996, height: 844 })
  await detailsToggle.focus()
  await page.setViewportSize({ width: 995, height: 844 })
  await expect(detailsToggle).toBeHidden()
  await expect(differencesToggle).toBeFocused()
  await page.setViewportSize({ width: 996, height: 844 })
  await expect(differencesToggle).toBeFocused()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.keyboard.press("/")
  const filter = page.getByRole("textbox", { name: "Filter traders on this page" })
  await expect(filter).toBeFocused()
  await filter.fill("not-on-this-page-437")
  await button(page, "Show all traders").click()
  await expect(filter).toBeFocused()
  await expect(anchor).toBeVisible()
  await anchor.focus()
  const constrained = await page.addStyleTag({ content: "main { max-width: 390px }" })
  await expect(button(page, "Chart")).toBeVisible()
  await expect(anchor).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toContainText("Quasar")
  await page.keyboard.press("Escape")
  await expect(anchor).toBeFocused()
  const selected = anchor.locator("xpath=ancestor::tr")
  await expect(selected.locator('[data-metric="change"]')).toHaveText("+172,951.03")
  await expect(table(page).getByRole("columnheader", { name: /PnL/ })).toHaveAttribute(
    "aria-sort",
    "descending"
  )
  await button(page, "Chart").press("Enter")
  await visiblePlot(page)
  const chart = page.getByRole("region", { name: "Rank profile" })
  await expect(chart.getByRole("combobox", { name: "Inspect chart trader" })).toContainText(
    "Quasar"
  )
  await expect(chart).toContainText("+172,951.03 USDC")
  await chart.getByRole("button", { name: "Back to rankings" }).press("Enter")
  await expect(anchor).toBeFocused()
  await reflow(page)
  await constrained.evaluate((node) => (node as Element).remove())
  await expect(button(page, "Chart")).toBeHidden()
  await expect(anchor).toBeFocused()
  await expect(anchor.locator("xpath=ancestor::tr")).toHaveAttribute("aria-current", "true")
  expect(requests).toEqual([])

  await expect.poll(fit).toBeGreaterThanOrEqual(8)
  const rank = table(page).locator("tbody tr").first()
  const original = await rank.evaluate((row) => getComputedStyle(row).fontSize)
  await expect(rank).toHaveCSS("height", "46px")
  const nested = await rank.evaluateHandle((row) => {
    const inner = document.createElement("table")
    const field = inner.insertRow().insertCell()
    field.textContent = "One line"
    row.querySelector("td:nth-child(3)")!.append(inner)
    return inner
  })
  const line = () => nested.evaluate((inner) => inner.rows[0].cells[0].offsetHeight)
  const plain = await line()
  expect(plain).toBeLessThan(30)
  const spacing = await page.addStyleTag({ content: ":root { --dense-row-height:58px }" })
  const neighbor = table(page).locator("tbody > tr").filter({ hasText: "Quasar" })
  await expect(neighbor).toHaveCSS("height", "58px")
  expect(await line()).toBe(plain)
  await spacing.evaluate((node) => (node as Element).remove())
  await nested.evaluate((inner) => inner.remove())
  await expect(neighbor).toHaveCSS("height", "46px")
  await expect(rank).toHaveCSS("height", "46px")
  const masthead = page.locator("#masthead")
  const collapse = masthead.getByRole("button", { name: "Collapse navigation" })
  const expand = masthead.getByRole("button", { name: "Expand navigation" })
  await expect(expand).toHaveAttribute("aria-expanded", "false")
  await expand.press("Enter")
  await expect(collapse).toHaveAttribute("aria-expanded", "true")
  await expect(collapse).toBeInViewport({ ratio: 1 })
  await collapse.click()
  await expect(expand).toBeFocused()
  await expect(expand).toHaveAttribute("aria-expanded", "false")
  await expect.poll(fit).toBeGreaterThanOrEqual(8)
  await expand.press("Enter")
  await expect(collapse).toBeFocused()
  await page.setViewportSize({ width: 1440, height: 980 })
  await expect(rank).toHaveCSS("height", "53px")
  expect(original).toBe("12.5px")
  await expect(rank).toHaveCSS("font-size", "13px")
  await expect(root).toHaveCSS("color-scheme", "dark")
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" })
  await expect(root).toHaveCSS("color-scheme", "light")
  const consumers = page.locator("nav [aria-current],[aria-sort=descending] button,[data-rank]")
  const styles = () =>
    consumers.evaluateAll((els) =>
      els.map((el) => {
        const { color, fontFamily } = getComputedStyle(el)
        return [color, fontFamily]
      })
    )
  const before = await styles()
  expect(before).toHaveLength(3)
  const probe = await page.addStyleTag({
    content:
      ":root { --base-blue-700:#85169c; --base-sans:monospace; --base-curve:0px; --part-button-fill:var(--gain); }",
  })
  await expect.poll(styles).toEqual(Array(3).fill(["rgb(133, 22, 156)", "monospace"]))
  await expect(page.locator("main [data-slot=card]").first()).toHaveCSS("border-radius", "0px")
  await expect(button(page, "Copy in Builder")).toHaveCSS("background-color", "rgb(0, 114, 86)")
  await expect(page.getByRole("combobox", { name: "Period" })).toHaveCSS("border-radius", "0px")
  await probe.evaluate((node) => (node as Element).remove())
  await expect.poll(styles).toEqual(before)
  await expect(button(page, "Copy in Builder")).toHaveCSS("background-color", before[0][0])
  await expect(page.locator("main [data-slot=card]").first()).not.toHaveCSS("border-radius", "0px")
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" })
  await button(page, "Inspect Quasar").focus()
  await page.keyboard.press("Enter")
  await expect(button(page, "Inspect Quasar")).toBeFocused()
  await expect(page.locator("aside")).toContainText("Quasar")
  const marker = page.locator("[data-rank-marker]")
  const marked = async (metric: string) => {
    await expect(marker).toHaveAttribute("data-rank-marker", metric)
    await expect(marker).toBeVisible()
    const bar = page.locator(".recharts-bar-rectangle").nth(2)
    const center = async (item: typeof marker) => {
      const area = (await item.boundingBox())!
      return area.x + area.width / 2
    }
    await expect
      .poll(async () => Math.abs((await center(marker)) - (await center(bar))))
      .toBeLessThan(1)
  }
  await marked("pnl")
  await page.emulateMedia({ forcedColors: "active", colorScheme: "dark", reducedMotion: "reduce" })
  await page
    .getByRole("group", { name: "Chart metric" })
    .getByRole("button", { name: "Volume" })
    .click()
  await marked("volume")
  await button(page, "Expand chart").click()
  await marked("volume")
  await page.keyboard.press("Escape")
  await expect(button(page, "Expand chart")).toBeFocused()
  await marked("volume")
  await button(page, "Inspect Quasar").focus()
  await expect(button(page, "Inspect Quasar")).toHaveCSS("outline-style", "solid")
  expect(
    await button(page, "Refresh rankings").evaluate((e) =>
      parseFloat(getComputedStyle(e).transitionDuration)
    )
  ).toBe(0)
  const data = await (
    await sampleRead(
      page,
      sample + "/api/explore-board?family=predictions&period=week&sort=pnl&category=overall"
    )
  ).json()
  await page.route(board, (r) => r.fulfill({ json: data }))
  const changed = "Rankings changed. Check the trader and try again."
  const north = button(page, "Inspect Northstar")
  const refresh = button(page, "Refresh rankings")
  const again = async (minute: number) => {
    data.observed_at = "2026-12-13T14:" + minute + ":00Z"
    await refresh.evaluate((el) => (el as HTMLButtonElement).click())
    await expect(page.locator("main time").first()).toContainText("14:" + minute)
  }
  requests.length = 0
  await north.focus()
  await north.dispatchEvent("pointerdown")
  await again(33)
  await expect(table(page)).not.toContainText(changed)
  await north.dispatchEvent("click", { detail: 1 })
  await expect(table(page).getByRole("status")).toHaveText(changed)
  await expect(north).toBeFocused()
  await expect(chart).toContainText("Quasar")
  await north.press("Enter")
  await expect(table(page)).not.toContainText(changed)
  const bar = page.locator(".recharts-bar-rectangle path").nth(2)
  await bar.dispatchEvent("mousedown")
  await again(34)
  await bar.dispatchEvent("click", { detail: 1 })
  await expect(chart.getByRole("status")).toHaveText(changed)
  await expect(chart).toContainText("Northstar")
  await bar.click()
  await expect(chart).toContainText("Quasar")
  await expect(chart).not.toContainText(changed)
  const [, b, c] = data.rows
  data.rows[1] = { ...c, rank: b.rank, pnl: b.pnl }
  data.rows[2] = { ...b, rank: c.rank, pnl: c.pnl }
  await again(35)
  await expect(chart).toContainText("2 · Quasar")
  const x = await marker.evaluate((el) => el.getBoundingClientRect().x)
  for (const [minute, amount] of [
    [36, "0"],
    [37, null],
  ] as const) {
    data.rows[1].volume = amount
    await again(minute)
    await expect(chart).toContainText(amount === null ? "— shares" : "0 shares")
    await expect(marker).toBeVisible()
    await expect.poll(() => marker.evaluate((el) => el.getBoundingClientRect().x)).toBeCloseTo(x, 0)
    const heights = await page
      .locator(".recharts-bar-rectangle path")
      .evaluateAll(
        (bars, x) =>
          bars
            .map((bar) => bar.getBoundingClientRect())
            .filter((box) => Math.abs(box.x + box.width / 2 - (x + 5)) < 1 && box.height > 0)
            .length,
        x
      )
    expect(heights).toBe(0)
  }
  expect(requests).toHaveLength(5)
})
test("keyboard and wallet selection stay scoped through pagination and history", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.goto("/")
  await expect(table(page)).toBeVisible()
  await page.keyboard.press("Tab")
  await expect(page.getByText("Skip to content")).toBeFocused()
  await page.keyboard.press("Enter")
  const first = page.getByRole("checkbox", { name: "Compare Northstar" })
  await first.focus()
  await page.keyboard.press("Space")
  await expect(first).toBeChecked()
  await expect(first).toBeFocused()
  const last = page.getByRole("checkbox", { name: "Compare Lyra" })
  await button(page, "Show trader details").click()
  await expect(page.locator("[data-rank-marker]")).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.setViewportSize({ width: 1280, height: 720 })
  await tabToBottomPick(page, 1)
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(last).toBeInViewport({ ratio: 1 })
  await last.click()
  const preview = page.getByRole("region", { name: "Comparison preview" })
  await expect(preview).toContainText("236,334.83 USDC")
  await button(page, "Inspect Lyra").click()
  await expect(preview).toHaveCount(0)
  const launch = button(page, "Copy in Builder")
  const pair = button(page, "Compare 2 selected traders")
  await expect(launch).toHaveAccessibleDescription("Lyra · 0x7cd4…47e7")
  for (const action of [launch, pair]) {
    await expect(action).toBeInViewport({ ratio: 1 })
    expect(
      await action.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
    ).toBe(true)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await expect(launch).toBeInViewport({ ratio: 1 })
  await expect(launch).toHaveAccessibleDescription("Lyra · 0x7cd4…47e7")
  await expect(launch.getByText("Lyra", { exact: true })).toBeInViewport({ ratio: 1 })
  expect(
    await launch.getByText("Lyra", { exact: true }).evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    })
  ).toBe(true)
  await expect(pair).toBeInViewport({ ratio: 1 })
  await pair.press("Enter")
  await expect(page.getByRole("dialog")).toContainText("Lyra")
  await page.keyboard.press("Escape")
  await expect(pair).toBeFocused()
  await last.click()
  await page.setViewportSize({ width: 1440, height: 980 })
  await expect(first).toBeChecked()
  await button(page, "Next page").click()
  await expect(table(page)).toContainText("−0.00000001")
  await expect(table(page)).toContainText("0.00")
  await page.evaluate(() => document.fonts.ready)
  const axes = async () =>
    table(page)
      .locator('tbody [data-metric="change"]')
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const cursor = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
          for (let text = cursor.nextNode(); text; text = cursor.nextNode()) {
            const offset = text.textContent!.indexOf(".")
            if (offset < 0) continue
            const part = new Range()
            part.setStart(text, offset)
            part.setEnd(text, offset + 1)
            const box = part.getBoundingClientRect()
            const cell = node.closest("td")!.getBoundingClientRect()
            if (!box.width || box.x < cell.left || box.right > cell.right)
              throw Error("Hidden decimal")
            return box.x
          }
          throw Error("Expected a visible decimal in every sample change")
        })
      )
  const by = page.getByRole("combobox", { name: "Rank by", exact: true })
  const volume = table(page).getByRole("button", { name: /Rank by Volume/ })
  const cold: string[] = []
  page.on("request", (r) => {
    if (board.test(r.url())) cold.push(r.url())
  })
  await volume.focus()
  for (const width of [1024, 1035, 1036, 320, 390, 1024, 1440, 1280]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 })
    // Wait for the sidebar and the table container to both adopt this layout.
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    )
    const sorts = (await volume.isVisible()) ? volume : by
    await expect(sorts).toBeVisible()
    await expect(sorts, "Sort focus at " + width).toBeFocused()
    if (sorts === by) {
      await expect(by).toContainText("PnL")
      // Capture the first interactive frame. The final dimensions alone missed
      // an invisible 41.8 px target moving under a stationary pointer.
      const firstOption = await page.evaluateHandle(() => {
        const sample: number[] = []
        function measure() {
          const popup = document.querySelector('[data-slot="select-content"][data-open]')
          const option = popup?.querySelector('[role="option"]')
          if (!popup || !option?.getClientRects().length) {
            requestAnimationFrame(measure)
            return
          }
          sample.push(
            Number(getComputedStyle(popup).opacity),
            option.getBoundingClientRect().height
          )
        }
        requestAnimationFrame(measure)
        return sample
      })
      await by.press("Enter")
      await page.waitForFunction((sample) => sample.length > 0, firstOption)
      const [opacity, targetHeight] = await firstOption.jsonValue()
      await firstOption.dispose()
      expect(opacity).toBe(1)
      expect(targetHeight).toBeGreaterThanOrEqual(43.99)
      await expect(page.getByRole("option", { name: "Volume" })).toBeVisible()
      await expect(page.getByRole("option", { name: "PnL" })).toBeVisible()
      await page.keyboard.press("Escape")
      await expect(by).toBeFocused()
    }
    const positions = await axes()
    expect(positions).toHaveLength(12)
    expect(
      Math.max(...positions) - Math.min(...positions),
      JSON.stringify({ width, positions })
    ).toBeLessThanOrEqual(1)
    await reflow(page)
  }
  expect(cold).toEqual([])
  await page.getByRole("checkbox", { name: "Compare Nadir" }).click()
  await button(page, "Compare 2 selected traders").click()
  const dialog = page.getByRole("dialog")
  await test.step("Compare the selected traders across pages", async () => {
    await expect(dialog).toContainText(/Northstar.*Nadir/)
    await expect(dialog).toContainText("313,811.97 USDC")
    await expect(dialog).not.toContainText("Earlier snapshot")
    await expect(dialog.locator("code")).toHaveCount(2)
    await capture(page, info, "two-traders")
    await page.keyboard.press("Escape")
    await expect(button(page, "Compare 2 selected traders")).toBeFocused()
  })
  await test.step("Return through paging and browser history", async () => {
    await button(page, "Previous page").click()
    await expect(first).toBeChecked()
    await page.goForward()
    await expect(page.getByRole("checkbox", { name: "Compare Nadir" })).toBeChecked()
    await button(page, "Compare 2 selected traders").click()
    await expect(dialog).toBeVisible()
    await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect(first).toBeChecked()
    await page.goForward()
    await expect(page.getByRole("checkbox", { name: "Compare Nadir" })).toBeChecked()
    await expect(dialog).toHaveCount(0)
  })
  await button(page, "Combos").click()
  await expect(page.getByText(/2 picks saved in this tab for/)).toContainText("Predictions")
  await expect(page.getByText(/2 picks saved in this tab for/)).toContainText("Week")
  await expect(button(page, "2 picks in another ranking")).toBeDisabled()
  await expect(table(page).getByRole("checkbox").first()).toHaveAccessibleDescription(
    "2 picks in another ranking"
  )
  await expect(button(page, "Compare 0 selected traders")).toBeDisabled()
  await expect(table(page).getByRole("columnheader", { name: /Volume/ })).toHaveCount(0)
  await expect(by).toHaveCount(0)
  await capture(page, info, "saved-picks")
  await button(page, "Return to ranking").click()
  await expect(first).toBeChecked()
  await expect(pair).toBeEnabled()
  await button(page, "Perps").click()
  await expect(table(page)).toContainText("USD notional")
  await expect(table(page)).not.toContainText("USDC")
  await button(page, "Reset filters").click()
  await expect(first).toBeChecked()
  await page.setViewportSize({ width: 1024, height: 720 })
  await expect(by).toBeVisible()
  const leaders = table(page).locator("tbody tr").first()
  cold.length = 0
  await page
    .getByRole("group", { name: "Chart metric" })
    .getByRole("button", { name: "Volume" })
    .click()
  await expect(leaders).toContainText("Northstar")
  await expect(by).toContainText("PnL")
  expect(cold).toEqual([])
  const sortReply = Promise.withResolvers<void>()
  await page.route(
    board,
    async (route) => {
      await sortReply.promise
      await route.fallback()
    },
    { times: 1 }
  )
  try {
    await option(page, "Rank by", "Volume")
    await expect.poll(() => cold.length).toBe(1)
    await expect(by).toBeFocused()
    await expect(by).toBeInViewport({ ratio: 1 })
  } finally {
    sortReply.resolve()
  }
  await expect(leaders).toContainText("meridian.eth")
  await expect(by).toContainText("Volume")
  await expect(by).toBeFocused()
  expect(cold).toHaveLength(1)
  await page.goBack()
  await expect(by).toContainText("PnL")
  await expect(first).toBeChecked()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/")
  const north = page.getByRole("checkbox", { name: "Compare Northstar" })
  const second = page.getByRole("checkbox", { name: "Compare meridian.eth" })
  const profile = button(page, "Standing & public profile")
  await button(page, "Show trader details").click()
  await profile.click()
  await north.check()
  await second.check()
  await expect(preview).toContainText("65,325.38 USDC")
  await capture(page, info, "comparison-preview")
  await button(page, "Return to trader details").press("Enter")
  await expect(button(page, "Inspect Northstar")).toBeFocused()
  await expect(profile).toHaveAttribute("aria-expanded", "true")
  await profile.click()
  await second.uncheck()
  await second.check()
  await expect(preview).toContainText("65,325.38 USDC")
  await second.uncheck()
  await test.step("Return from comparison to the inspected trader", async () => {
    await button(page, "Inspect meridian.eth").click()
    await button(page, "Add to comparison").press("Enter")
    const backToTrader = button(page, "Return to trader details")
    await expect(backToTrader).toBeFocused()
    await backToTrader.press("Enter")
    await expect(button(page, "Remove from comparison")).toBeFocused()
  })
  await button(page, "Inspect Northstar").click()
  await button(page, "Compare 2 selected traders").click()
  await expect(dialog).not.toContainText("Earlier snapshot")
  await expect(dialog).toContainText("14:32")
  await page.keyboard.press("Escape")
  const old = await (
    await sampleRead(
      page,
      sample + "/api/explore-board?family=predictions&period=week&sort=pnl&category=overall"
    )
  ).json()
  const fresh = structuredClone(old)
  const disclosure = button(page, "Standing & public profile")
  await disclosure.click()
  await expect(disclosure).toHaveAttribute("aria-expanded", "true")
  const [a, b] = old.rows
  fresh.rows[0] = { ...b, pnl: a.pnl, rank: a.rank }
  fresh.rows[1] = { ...a, pnl: b.pnl, rank: b.rank }
  fresh.observed_at = "2026-12-13T14:37:00+00:00"
  await page.route(board, (r) => r.fulfill({ json: fresh }))
  cold.length = 0
  await button(page, "Refresh rankings").click()
  await expect(leaders).toContainText("meridian.eth")
  await expect(table(page).locator('tr[aria-current="true"]')).toContainText("Northstar")
  await expect(button(page, "Copy in Builder")).toHaveAttribute("id", "try-" + a.address)
  await expect(disclosure).toHaveAttribute("aria-expanded", "true")
  await button(page, "Compare 2 selected traders").click()
  await expect(dialog).toContainText(/14:32.*Earlier snapshot.*14:37/)
  await expect(dialog).toContainText("No verified difference")
  await expect(dialog).not.toContainText("65,325.38")
  await expect(dialog).not.toContainText("Each measure scaled")
  await expect(dialog.locator("#choice-" + a.address)).toContainText("+284,730.58")
  await expect(dialog).not.toContainText("Stale evidence")
  await button(page, "Check budget in Builder").click()
  await expect(page.getByText(/Earlier snapshot · Original picks retained/)).toContainText("14:37")
  await expect(page.getByRole("group", { name: "Assessment 1" })).toContainText(/Northstar.*14:32/)
  await page.setViewportSize({ width: 390, height: 844 })
  for (const item of [button(page, "Assess budget"), page.locator("#assessment-effect")]) {
    await expect(item).toBeInViewport({ ratio: 1 })
    expect(
      await item.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return (
          scrollY === 0 &&
          el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        )
      })
    ).toBe(true)
  }
  await page.setViewportSize({ width: 360, height: 740 })
  const jump = button(page, "Review budget")
  await expect(jump).toBeInViewport({ ratio: 1 })
  expect(
    await jump.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return (
        scrollY === 0 &&
        el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      )
    })
  ).toBe(true)
  await jump.focus()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(jump).toHaveCount(0)
  await expect(page.locator("#budget-check")).toBeFocused()
  await page.setViewportSize({ width: 360, height: 740 })
  await jump.press("Enter")
  await expect(page.locator("#budget-check")).toBeFocused()
  await expect(button(page, "Assess budget")).toBeInViewport({ ratio: 1 })
  await expect(page.locator("#assessment-effect")).toBeInViewport({ ratio: 1 })
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(jump).toHaveCount(0)
  await page.goBack()
  await expect(dialog).toContainText("Earlier snapshot")
  await page.keyboard.press("Escape")
  await second.uncheck()
  await second.check()
  await button(page, "Compare 2 selected traders").click()
  await expect(dialog).toContainText("Observed at different times")
  await expect(dialog).toContainText("Earlier snapshot")
  await page.keyboard.press("Escape")
  expect(cold).toHaveLength(1)
  fresh.stale = true
  await button(page, "Refresh rankings").click()
  await expect(page.getByText(/Stale evidence/)).toBeVisible()
  await button(page, "Compare 2 selected traders").click()
  await expect(dialog).toContainText("Stale evidence")
  await expect(dialog).toContainText("Earlier snapshot")
  await page.keyboard.press("Escape")
  fresh.rows = fresh.rows.filter((row: { address: string }) => row.address !== a.address)
  await button(page, "Refresh rankings").click()
  await expect(north).toHaveCount(0)
  await expect(page.getByText(/inspected wallet is no longer/)).toContainText(a.address)
  await expect(button(page, "Copy in Builder")).toHaveCount(0)
  await button(page, "Compare 2 selected traders").click()
  await expect(dialog).not.toContainText("Earlier snapshot")
  await expect(dialog).toContainText("Observed at different times")
  expect(cold).toHaveLength(3)
})
test("stale, unavailable, empty, retry and expired cursor recovery", async ({ page }, info) => {
  await page.goto("/")
  await option(page, "Category", "Esports")
  await expect(page.getByText(/Stale evidence/)).toBeVisible()
  await expect(table(page)).toContainText("—")
  await option(page, "Period", "Day")
  await expect(page.getByText("Current results unknown")).toBeVisible()
  await expect(page.getByText("No traders in this ranking")).toHaveCount(0)
  await page.route(
    board,
    async (r) => {
      const requested = new URL(r.request().url())
      expect(requested.searchParams.get("category")).toBe("esports")
      expect(requested.searchParams.get("period")).toBe("day")
      const response = await sampleRead(page, sample + requested.pathname + requested.search)
      const observed = await response.json()
      expect(observed.stale).toBe(true)
      expect(observed.rows).toEqual([])
      await r.fulfill({ json: { ...observed, stale: false } })
    },
    { times: 1 }
  )
  await button(page, "Refresh rankings").click()
  await expect(page.getByText("No traders in this ranking")).toBeVisible()
  await expect(button(page, "Compare 0 selected traders")).toBeDisabled()
  await page.getByRole("main").getByRole("button", { name: "Reset filters" }).last().click()
  await expect(table(page)).toContainText("Northstar")
  const reference = "ae".repeat(16)
  for (const contentType of ["text/plain", "application/json"]) {
    await page.route(
      board,
      (r) =>
        r.fulfill({
          status: 503,
          headers: { "X-PolySia-Reference": reference },
          contentType,
          body: "private upstream detail",
        }),
      { times: 1 }
    )
    await button(page, "Refresh rankings").click()
    await expect(page.getByRole("alert")).toContainText("Showing the last verified page")
    await expect(page.getByRole("alert")).toContainText("Support reference " + reference)
    await expect(page.getByRole("alert")).not.toContainText("private upstream detail")
    await expect(table(page)).toContainText("Northstar")
    if (contentType === "text/plain") await capture(page, info, "last-verified")
    await button(page, "Retry").press("Enter")
    await expect(page.getByRole("alert")).toHaveCount(0)
    await expect(page.getByRole("heading", { name: "Trader discovery", exact: true })).toBeFocused()
    await expect(button(page, "Refresh rankings")).toBeEnabled()
  }
  await page.goto("/?cursor=expired")
  await expect(page.getByRole("alert")).toContainText("expired")
  await button(page, "First page").click()
  await expect(table(page)).toBeVisible()
})

for (const width of [375, 720, 1440]) {
  test(
    "double text keeps names, amounts and controls distinct at " + width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto("/")
      await expect(table(page)).toBeVisible()
      await page.addStyleTag({ content: "html {font-size:200%}" })
      await expect(page.getByRole("group", { name: "View", exact: true })).toBeVisible()
      await expect(
        page.getByRole("button", { name: /Switch to (light|dark) mode/ })
      ).toBeInViewport()
      await capture(page, info, "type-200-" + width)
      await reflow(page)
      const overlaps = await page
        .locator(
          "header button:visible,main button:visible, [role=combobox]:visible,main label:has([role=checkbox]):visible"
        )
        .evaluateAll((nodes) => {
          const items = nodes.map((n) => ({ el: n, r: n.getBoundingClientRect() }))
          return items.flatMap(({ el, r }, i) =>
            items
              .slice(i + 1)
              .filter(
                ({ el: b, r: s }) =>
                  !el.contains(b) &&
                  !b.contains(el) &&
                  Math.min(r.right, s.right) - Math.max(r.left, s.left) > 1 &&
                  Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) > 1
              )
              .map(({ el: b }) => [el.textContent, b.textContent])
          )
        })
      expect(overlaps).toEqual([])
      const first = table(page).getByRole("row").filter({ hasText: "Northstar" })
      const name = first.getByRole("button", { name: /Inspect Northstar/ })
      await expect(name).toBeVisible()
      const a = await name.boundingBox()
      const b = await first.locator('[data-metric="change"]').boundingBox()
      expect(a!.width).toBeGreaterThan(100)
      expect(a!.x + a!.width <= b!.x + 1 || a!.y + a!.height <= b!.y + 1).toBeTruthy()
      await name.click()
      await expect(page.getByRole("dialog")).toContainText("Northstar")
      await expect(page.getByRole("dialog")).toHaveCSS("opacity", "1")
      await reflow(page)
      await page.keyboard.press("Escape")
      await expect(name).toBeFocused()
      await button(page, "Chart").click()
      for (const metric of ["PnL", "Volume"]) {
        const toggle = page.getByRole("group", { name: "Chart metric" })
        if (metric === "Volume") await toggle.getByRole("button", { name: metric }).click()
        const chart = page.getByRole("group", { name: new RegExp(metric + " in .* by rank") })
        const labels = chart.locator("svg text")
        await expect(
          labels.filter({ hasText: metric === "PnL" ? /K$/ : /M$/ }).first()
        ).toBeVisible()
        await expect(labels.filter({ hasText: /^[1-9]\d*$/ }).first()).toBeVisible()
        await expect
          .poll(() =>
            labels.evaluateAll((ticks) =>
              ticks.flatMap((tick) => {
                const bounds = tick.closest("svg")!.getBoundingClientRect()
                const box = tick.getBoundingClientRect()
                return box.left >= bounds.left &&
                  box.top >= bounds.top &&
                  box.right <= bounds.right &&
                  box.bottom <= bounds.bottom
                  ? []
                  : [tick.textContent]
              })
            )
          )
          .toEqual([])
        await reflow(page)
      }
      if (width === 375) {
        await expect(page.getByText("Skip to content")).not.toBeInViewport()
        await page.getByRole("group", { name: /Volume in .* by rank/ }).screenshot({
          path: info.outputPath("type-200-chart.png"),
          animations: "disabled",
        })
      }
      await button(page, "Rankings").click()
      await option(page, "Category", "Sports")
      await expect(table(page)).toContainText("+105,350.3146")
      await reflow(page)
    }
  )
}
test.describe("constrained layouts", () => {
  test.use({ viewport: { width: 375, height: 812 } })
  test("refresh cannot redirect an open inspection to another wallet", async ({ page }) => {
    const by = page.getByRole("combobox", { name: "Rank by", exact: true })
    const leader = table(page).locator("tbody tr").first()
    const switchSort = async (width: number, reply: "rows" | "empty" | "error") => {
      await page.setViewportSize({ width, height: width === 320 ? 740 : 844 })
      await page.goto("/")
      await expect(leader).toContainText("Northstar")
      const releaseSort = Promise.withResolvers<void>()
      const requests: string[] = []
      const record = (request: import("@playwright/test").Request) => {
        if (board.test(request.url())) requests.push(request.url())
      }
      page.on("request", record)
      await page.route(
        board,
        async (route) => {
          await releaseSort.promise
          if (reply === "error") return route.fulfill({ status: 503 })
          if (reply === "empty") {
            const url = new URL(route.request().url())
            const response = await sampleRead(page, sample + url.pathname + url.search)
            return route.fulfill({
              json: { ...(await response.json()), rows: [], next_cursor: null },
            })
          }
          await route.fallback()
        },
        { times: 1 }
      )
      await by.click()
      await page.getByRole("option", { name: "Volume" }).click()
      await expect(page.getByText("Loading rankings").first()).toBeVisible()
      await expect(by).toBeFocused()
      await expect(table(page)).toHaveCount(0)
      await expect(button(page, "How rankings work")).toBeDisabled()
      const box = (await by.boundingBox())!
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      releaseSort.resolve()
      try {
        if (reply === "rows") await expect(leader).toContainText("meridian.eth")
        else {
          await expect(
            reply === "error" ? button(page, "Retry") : page.getByText("No traders in this ranking")
          ).toBeVisible()
          await expect(table(page)).toHaveCount(0)
          await expect(button(page, "Copy in Builder")).toHaveCount(0)
        }
        expect(
          await by.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point),
          `${reply} at ${width}px must preserve the pressed target`
        ).toBe(true)
      } finally {
        await page.mouse.up()
      }
      await expect(by, "Release at the original position must still open Rank by").toHaveAttribute(
        "aria-expanded",
        "true"
      )
      await expect(page.getByRole("option", { name: "PnL" })).toBeVisible()
      await page.keyboard.press("Escape")
      await expect(by).toBeFocused()
      expect(requests).toHaveLength(1)
      if (reply === "rows") {
        await page.keyboard.press("Tab")
        await expect(page.locator("#rank-by-volume")).toBeFocused()
        const volume = table(page).getByRole("columnheader", { name: /Volume.*shares/ })
        await expect(volume).toHaveAttribute("aria-sort", "descending")
        await expect(volume.getByText("shares", { exact: true })).toBeVisible()
        const primary = leader.getByRole("cell").last()
        await expect(primary).toContainText(/12,859,917\.34.*PnL.*219,405\.20.*USDC/)
        const filters = page.getByRole("combobox", { name: /^(Category|Period|Rank by)$/ })
        await expect(filters).toHaveCount(3)
        const bounds = await filters.evaluateAll((controls) =>
          controls.map((control) => {
            const { top, bottom } = control.getBoundingClientRect()
            return [Math.round(top), Math.round(bottom)]
          })
        )
        expect(bounds[0]).toEqual(bounds[1])
        expect(bounds[0]).toEqual(bounds[2])
      } else {
        await button(page, reply === "error" ? "Retry" : "Refresh rankings").click()
        await expect(leader).toContainText("meridian.eth")
      }
      await expect(button(page, "How rankings work")).toBeEnabled()
      await option(page, "Rank by", "PnL")
      await expect(leader).toContainText("Northstar")
      await option(page, "Rank by", "Volume")
      await expect(leader).toContainText("meridian.eth")
      await expect(by).toBeFocused()
      await expect(leader.getByRole("button", { name: /Inspect meridian.eth/ })).toHaveAttribute(
        "id",
        "inspect-0x9790e4401c4fdf8bb9dfde6e639230ecb03affde"
      )
      for (const url of requests) expect(new URL(url).searchParams.get("sort")).toBe("volume")
      expect(requests).toHaveLength(reply === "rows" ? 1 : 2)
      page.off("request", record)
    }
    for (const width of [390, 320]) {
      for (const reply of ["error", "empty", "rows"] as const) await switchSort(width, reply)
    }
    await page.setViewportSize({ width: 375, height: 812 })
    let chartFailures = 0
    await page.route("**/assets/rank-chart-*.js", (r) => {
      chartFailures++
      return r.abort()
    })
    const load = page.waitForResponse(board)
    await page.goto("/")
    const original = await (await load).json()
    const explanation = "Rankings changed. Check the trader and try again."
    const fresh = structuredClone(original)
    fresh.observed_at = "2026-12-13T14:33:01.001002+00:00"
    const [, meridian, quasar] = original.rows
    fresh.rows[1] = { ...quasar, rank: meridian.rank, pnl: meridian.pnl }
    fresh.rows[2] = { ...meridian, rank: quasar.rank, pnl: quasar.pnl }
    let reads = 0
    page.on("request", (r) => {
      if (board.test(r.url())) reads++
    })
    const update = Promise.withResolvers<void>()
    await page.route(
      board,
      async (route) => {
        await update.promise
        await route.fulfill({ json: fresh })
      },
      { times: 1 }
    )
    await button(page, "Refresh rankings").click()
    await button(page, "Inspect Northstar").click()
    const forward = button(page, "Next trader")
    const panel = page.getByRole("dialog")
    await forward.dispatchEvent("pointerdown")
    await forward.dispatchEvent("pointercancel")
    await expect(panel).not.toContainText(explanation)
    await forward.focus()
    const position = (await forward.boundingBox())!
    await page.mouse.move(position.x + position.width / 2, position.y + position.height / 2)
    await page.mouse.down()
    update.resolve()
    try {
      await expect(panel).toContainText("14:33:01")
      await expect(panel).not.toContainText(explanation)
    } finally {
      await page.mouse.up()
    }
    await expect(panel.locator("code")).toHaveText(original.rows[0].address)
    await expect(panel.getByRole("status").filter({ hasText: explanation })).toBeVisible()
    await expect(forward).toBeFocused()
    await forward.click()
    await expect(panel.locator("code")).toHaveText(quasar.address)
    await expect(panel).not.toContainText(explanation)
    await page.keyboard.press("Escape")
    expect(reads).toBe(1)
    await page.goto("/")
    await expect(table(page)).toContainText("Northstar")
    const changed = structuredClone(original)
    changed.observed_at = "2026-12-13T14:33:15.001002+00:00"
    changed.stale = true
    const [firstRow, second, third] = changed.rows
    changed.rows[1] = { ...third, rank: second.rank, pnl: second.pnl }
    changed.rows[2] = { ...second, rank: third.rank, pnl: third.pnl }
    firstRow.pnl = "-123456789.12345678"
    const reordered = Promise.withResolvers<void>()
    await page.route(
      board,
      async (r) => {
        await reordered.promise
        return r.fulfill({ json: changed })
      },
      { times: 1 }
    )
    await button(page, "Refresh rankings").click()
    await button(page, "Inspect Northstar").click()
    const details = page.getByRole("dialog")
    const next = button(page, "Next trader")
    await expect(details.locator("code")).toHaveText(firstRow.address)
    await next.focus()
    const rect = (await next.boundingBox())!
    await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.mouse.down()
    reordered.resolve()
    try {
      await expect(details).toContainText("−123,456,789.12345678")
      await expect(details).toContainText("Stale evidence")
      await expect(button(page, "Copy in Builder")).toHaveCount(0)
    } finally {
      await page.mouse.up()
    }
    await expect(next).toBeFocused()
    await expect(details).toContainText(explanation)
    await expect(details.locator("code")).toHaveText(firstRow.address)
    await next.press("Enter")
    await expect(details.locator("code")).toHaveText(third.address)
    await page.keyboard.press("Escape")
    await expect(button(page, "Inspect Quasar")).toBeFocused()
    await expect(table(page)).toBeVisible()
    const release = Promise.withResolvers<void>()
    await page.route(
      board,
      async (r) => {
        const u = new URL(r.request().url())
        const data = await (await sampleRead(page, sample + u.pathname + u.search)).json()
        data.rows = data.rows.filter((row: { name: string }) => row.name !== "Quasar")
        data.observed_at = "2026-12-13T14:33:19.001002+00:00"
        await release.promise
        await r.fulfill({ json: data })
      },
      { times: 1 }
    )
    await button(page, "Refresh rankings").click()
    const dialog = page.getByRole("dialog")
    try {
      await button(page, "Inspect Quasar").click()
      await expect(dialog).toContainText("Quasar")
      await expect(dialog.getByRole("button", { name: "Add to comparison" })).toBeVisible()
    } finally {
      release.resolve()
    }
    await expect(dialog).toContainText("no longer on this page")
    await expect(dialog).not.toContainText("Northstar")
    await expect(dialog.getByRole("button", { name: /to comparison/ })).toHaveCount(0)
    await button(page, "Close").click()
    await expect(page.getByRole("heading", { name: "Trader discovery" })).toBeFocused()
    await expect(button(page, "Compare 0 selected traders")).toBeVisible()
    await expect(button(page, "Compare 0 selected traders")).toContainText("0/3")
    await option(page, "Category", "Esports")
    const first = button(page, "Inspect Northstar")
    await first.click()
    await expect(dialog).toContainText("Stale evidence")
    await page.keyboard.press("Escape")
    await expect(first).toBeFocused()
    const exact = await first
      .locator("xpath=ancestor::tr")
      .locator('[data-metric="change"]')
      .innerText()
    await button(page, "Chart").click()
    await expect(page.getByText(/Chart unavailable/)).toBeVisible()
    expect(chartFailures).toBe(1)
    await button(page, "View exact rankings").click()
    await expect(first).toBeFocused()
    await first.press("Enter")
    await expect(dialog).toContainText(exact)
    await expect(dialog).toContainText("USDC")
    await expect(dialog).toContainText("Stale evidence")
    await expect(button(page, "Copy in Builder")).toHaveCount(0)
  })
  test("same-position activation, full address, denied copy and comparison limit", async ({
    page,
  }) => {
    const reads: string[] = []
    page.on("request", (r) => {
      if (board.test(r.url())) reads.push(r.url())
    })
    await page.route(
      board,
      async (r) => {
        const url = new URL(r.request().url())
        const fixture = await (await sampleRead(page, sample + url.pathname + url.search)).json()
        fixture.rows[2].name = fixture.rows[1].name
        await r.fulfill({ json: fixture })
      },
      { times: 1 }
    )
    const firstPage = page.waitForResponse(board)
    await page.goto("/")
    const source = await (await firstPage).json()
    expect(source.rows[1].name).toBe(source.rows[2].name)
    expect(source.rows[1].address).not.toBe(source.rows[2].address)
    await button(page, "Filter traders on this page").click()
    await page
      .getByRole("textbox", { name: "Filter traders on this page" })
      .fill(source.rows[0].address)
    await expect(table(page).locator("tbody tr")).toHaveCount(1)
    await button(page, "Clear search").click()
    await expect(table(page).locator("tbody tr")).toHaveCount(source.rows.length)
    await expect(button(page, "Filter traders on this page")).toBeFocused()
    const twins = page.getByRole("checkbox", { name: /Compare meridian.eth/ })
    for (const [index, row] of source.rows.slice(1, 3).entries()) {
      await expect(twins.nth(index)).toHaveAccessibleName(
        "Compare meridian.eth · " + row.address.slice(0, 6) + "…" + row.address.slice(-4)
      )
    }
    await openEvidence(page, () => button(page, "Inspect Northstar").click(), "+284,730.58")
    const dialog = page.getByRole("dialog")
    await expect(dialog.locator("code")).toHaveText(/^0x[0-9a-f]{40}$/)
    const step = button(page, "Next trader")
    const previous = button(page, "Previous trader")
    await expect(previous).toBeDisabled()
    for (const [index, row] of source.rows.slice(0, 3).entries()) {
      if (index === 1) await step.click()
      if (index === 2) await step.press("Enter")
      await expect(dialog.locator("code")).toHaveText(row.address)
      await expect(dialog).toContainText(`${index + 1} of ${source.rows.length} on this page`)
    }
    const writes: string[] = []
    page.on("request", (r) => {
      if (r.method() !== "GET" && !r.url().endsWith("/api/entry-example")) writes.push(r.url())
    })
    await page.route("**/api/entry-example", (r) => r.continue())
    const trigger = button(page, "Copy in Builder")
    const anchorId = await trigger.getAttribute("id")
    expect(anchorId).toBe("try-" + source.rows[2].address)
    await expect(page.locator("#" + anchorId)).toHaveCount(1)
    await trigger.click()
    await expect(page.getByRole("article")).toContainText(source.rows[2].address)
    await expect(page.getByRole("article")).not.toContainText(source.rows[1].address)
    await page.getByLabel("Draft name").fill("Keep my pending draft")
    await button(page, "Back to Discovery").click()
    await expect(dialog.locator("code")).toHaveText(source.rows[2].address)
    await expect(trigger).toBeFocused()
    await expect(trigger).toBeInViewport()
    await previous.press("Enter")
    await expect(dialog.locator("code")).toHaveText(source.rows[1].address)
    await page.goBack()
    await expect(dialog).toHaveCount(0)
    await expect(button(page, "Inspect meridian.eth").first()).toBeFocused()
    await button(page, "Inspect Lyra").click()
    await expect(step).toBeDisabled()
    await previous.click()
    await expect(dialog.locator("code")).toHaveText(source.rows.at(-2).address)
    await button(page, "Back to rankings").click()
    await expect(button(page, "Inspect Boreal")).toBeFocused()
    expect(reads).toHaveLength(1)
    await expect(button(page, "Compare 0 selected traders")).toBeVisible()
    await expect(button(page, "Compare 0 selected traders")).toContainText("0/3")
    await page.setViewportSize({ width: 360, height: 732 })
    await button(page, "Inspect Northstar").click()
    const add = button(page, "Add to comparison")
    await expect(add).toBeInViewport({ ratio: 1 })
    const hit = (await add.boundingBox())!
    const point = { x: hit.x + hit.width / 2, y: hit.y + hit.height / 2 }
    const clickHere = async (target: Locator) => {
      expect(
        await target.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), point)
      ).toBe(true)
      await page.mouse.click(point.x, point.y)
      await expect(dialog.locator("code").first()).toHaveText(source.rows[0].address)
    }
    await clickHere(add)
    const remove = button(page, "Remove from comparison")
    await expect(remove).toBeFocused()
    await expect(remove).toBeInViewport({ ratio: 1 })
    await clickHere(remove)
    await expect(add).toBeFocused()
    await clickHere(add)
    await expect(remove).toBeFocused()
    await button(page, "Close").click()
    await page.setViewportSize({ width: 375, height: 812 })
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole("checkbox", { name: "Compare Northstar" })).toBeChecked()
    await tabToBottomPick(page, 1)
    await page
      .getByRole("checkbox", { name: /Compare meridian.eth/ })
      .nth(1)
      .click()
    await page.getByRole("checkbox", { name: "Compare Atlas Capital" }).click()
    const fourth = page.getByRole("checkbox", { name: "Compare Tidal" })
    await expect(fourth).toBeDisabled()
    await expect(fourth).toHaveAccessibleDescription("3 traders selected")
    await expect(button(page, "Compare 3 selected traders")).toContainText("3/3")
    await button(page, "Compare 3 selected traders").click()
    await expect(dialog.locator("code")).toHaveCount(3)
    await button(page, "Remove Northstar").click()
    await expect(dialog.locator("code")).toHaveCount(2)
    await button(page, "Close").click()
    await expect(button(page, "Compare 2 selected traders")).toContainText("2/3")
    await expect(page.getByRole("checkbox", { name: "Compare Tidal" })).toBeEnabled()
    await tabToBottomPick(page, 2)
    await button(page, "Inspect Tidal").click()
    await page.context().grantPermissions([])
    await button(page, "Copy full wallet address").click()
    await expect(dialog.getByRole("status").filter({ hasText: "Copy unavailable" })).toContainText(
      "Select the full address"
    )
    await button(page, "Close").click()
    await button(page, "Workspace menu · Discovery").click()
    await page.getByRole("link", { name: "Builder", exact: true }).click()
    await expect(page.getByLabel("Draft name")).toHaveValue("Keep my pending draft")
    expect(writes).toEqual([])
  })
  test("extreme decimals, fractional clock, 320 reflow and doubled text", async ({
    page,
  }, info) => {
    await page.route(board, async (r) => {
      const samplePage = await sampleRead(
        page,
        sample + new URL(r.request().url()).pathname + new URL(r.request().url()).search
      )
      const json = await samplePage.json()
      json.rows[0].pnl = "90071992547409931234.0100"
      json.rows[0].name = "Long Research Wallet Name " + "A".repeat(55)
      json.observed_at = "2026-12-10T20:00:00.001002+03:30"
      await r.fulfill({ json })
    })
    await page.setViewportSize({ width: 320, height: 740 })
    await page.goto("/")
    await expect(table(page)).toContainText("+90,071,992,547,409,931,234.0100")
    await expect(page.getByRole("time")).toContainText("16:30 UTC")
    await reflow(page)
    await capture(page, info, "extreme-320")
    await button(page, "How rankings work").click()
    await expect(page.getByRole("dialog")).toContainText("16:30:00.001002 UTC")
    await button(page, "Close").click()
    await page.setViewportSize({ width: 720, height: 780 })
    await page.addStyleTag({ content: "html {font-size:200%}" })
    await capture(page, info, "double-text")
    await reflow(page)
  })
})

test("malformed evidence, late response, denied read and recovery", async ({ page }, info) => {
  const pending = Promise.withResolvers<void>()
  await page.route(
    board,
    async (r) => {
      await pending.promise
      await r.fallback()
    },
    { times: 1 }
  )
  const first = page.waitForRequest(board)
  await page.goto("/")
  await first
  await expect(page.getByText("Loading rankings").first()).toBeVisible()
  await capture(page, info, "loading")
  await button(page, "Perps").click()
  await expect(table(page)).toContainText("USD notional")
  pending.resolve()
  await option(page, "Period", "Month")
  await expect(table(page)).toContainText("USD notional")
  await expect(page).toHaveURL(/period=month/)
  for (const kind of ["wrongScope", "badAddress", "denied"]) {
    await page.route(
      board,
      async (r) => {
        if (kind === "denied") return r.fulfill({ status: 403 })
        const url = new URL(r.request().url())
        const json = await (await sampleRead(page, sample + url.pathname + url.search)).json()
        if (kind === "badAddress") json.rows[0].address = "0x1"
        else json.period = "day"
        json.rows[0].name = "Unverified"
        return r.fulfill({ json })
      },
      { times: 1 }
    )
    await button(page, "Refresh rankings").click()
    await expect(page.getByRole("alert")).toContainText(
      kind === "denied" ? "Access denied" : "verified"
    )
    await expect(table(page)).not.toContainText("Unverified")
    await button(page, "Retry").click()
    await expect(page.getByRole("alert")).toHaveCount(0)
  }
})

test("ranking controls traverse pages after visiting other destinations", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto("/")
  const first = page.getByRole("checkbox", { name: "Compare Northstar" })
  const second = page.getByRole("checkbox", { name: "Compare Nadir" })
  await first.check()
  await button(page, "Next page").click()
  await second.check()
  const footer = page.locator("#foot")
  await footer.scrollIntoViewIfNeeded()
  await expect(footer.getByText(/distinct wallets in loaded pages/)).toBeInViewport()
  await expect(footer).toContainText(/on (?:this )?page.*total/i)
  const next = page.url()
  for (const name of ["Builder", "Research library", "Discovery"]) {
    await page.getByRole("button", { name: /Workspace menu/ }).click()
    await page.getByRole("link", { name, exact: true }).click()
  }
  await expect(second).toBeChecked()
  await button(page, "Previous page").click()
  await expect(first).toBeChecked()
  await expect(button(page, "Previous page")).toBeDisabled()
  await page.goBack()
  await expect(page).toHaveURL(next)
  await expect(second).toBeChecked()
  await page.goBack()
  await expect(page.getByRole("heading", { name: "Research library", level: 1 })).toBeVisible()
  await page.goForward()
  await expect(second).toBeChecked()
  await page.goForward()
  await expect(first).toBeChecked()
  await button(page, "Next page").click()
  await expect(second).toBeChecked()
  await button(page, "Previous page").click()
  await expect(first).toBeChecked()
  await page.goForward()
  await expect(second).toBeChecked()
})

test("a long RTL reading keeps the signed amount, unit and clipboard identity", async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
  const label = "محفظة للمراجعة مع معلومات تجريبية طويلة " + "Alpha 21"
  let address = ""
  await page.route(board, async (r) => {
    const url = new URL(r.request().url())
    const json = await (await sampleRead(page, sample + url.pathname + url.search)).json()
    address = json.rows[0].address
    json.rows[0].name = label
    json.rows[0].pnl = "-19002.0100"
    await r.fulfill({ json })
  })
  await page.goto("/")
  await expect(table(page)).toContainText("−19,002.0100")
  await page.evaluate(() => {
    document.documentElement.dir = "rtl"
  })
  const trigger = button(page, "Inspect محفظة")
  await trigger.click()
  const sheet = page.getByRole("dialog")
  await expect(sheet).toContainText(label)
  await expect(sheet.locator("code")).toHaveText(address)
  await expect(sheet.locator("code")).toHaveCSS("direction", "ltr")
  await expect(sheet.getByText("−19,002.0100", { exact: true })).toHaveCSS("direction", "ltr")
  await expect(sheet).toContainText("USDC")
  await button(page, "Copy full wallet address").click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address)
  await page.keyboard.press("Escape")
  await expect(trigger).toBeFocused()
  await reflow(page)
  await expect(button(page, "Next page").locator("svg")).toHaveCSS("scale", "-1 1")
  await button(page, "Workspace menu · Discovery").click()
  await expect(page.getByRole("navigation", { name: "Workspace" })).toHaveCSS("direction", "rtl")
  await page.keyboard.press("Escape")
  await expect(button(page, "Workspace menu · Discovery")).toBeFocused()
})

test("one search retains an event buyer and a leader through interrupted Shadow comparison", async ({
  page,
}, info) => {
  // The image type-checks this spec without the repository's test fixtures.
  const fixture = new URL("../../tests/study.json", import.meta.url)
  const study = JSON.parse(readFileSync(fixture, "utf8"))
  const ranked = await sampleLeaders(page)
  const address = (digit: string) => "0x" + "1".repeat(10) + digit + "1".repeat(29)
  const leader = { ...ranked.rows[0], address: address("a"), name: "Namesake" }
  const observed_at = ranked.observed_at
  const receipt = {
    revision: "b".repeat(64),
    window: { page: 1, order: "seed", total: 1 },
    ranked: { ...ranked, rows: [leader], next_cursor: null },
    basis: {
      method: "overall-buyers.v1",
      observed_at,
      participants: 5,
      buyers: 3,
      additional: 1,
      overlap: 2,
      rejected: 0,
      more: true,
      boards: ["all", "week"].map((period) => ({ period, observed_at, size: 13, more: true })),
    },
    buyers: [
      {
        address: address("b"),
        name: "Namesake",
        study: { ...study, revision: "b".repeat(64) },
        at: observed_at,
        activity: {
          days: 2,
          markets: 2,
          purchases: 3,
          purchased_markets: 2,
          bought_usdc: "18",
          turnover_usdc: "22",
          ambiguous: 0,
          latest: observed_at,
        },
        events: 1,
        event: "Final",
        condition: "0x" + "a".repeat(64),
        asset: "1",
        transaction: "0x" + "b".repeat(64),
        side: "BUY",
        priority: "recent",
      },
    ],
  }
  let reads = 0
  const grantFlow = await searchReplies(
    page,
    () => {
      reads++
      return receipt
    },
    true
  )
  const workspace = await (await sampleRead(page, sample + "/api/workspace")).json()
  const drafts = ["a", "b"].map((digit) => ({
    id: digit + "73016db-a050-453d-8201-930b575c4224",
    address: address(digit),
    revision: 1,
    name: "Namesake",
    budget_usd: "10.00",
    entry_usd: "1.00",
    policy: "hold_to_resolution",
    preview: "Inactive draft",
    edit_base: digit.repeat(64),
    terms_id: digit.repeat(64),
  }))
  const linked_runs = drafts.map(({ id, address, name, revision }, i) => ({
    run_id: (i ? "b" : "a") + "53016db-a050-453d-8201-930b575c4224",
    address,
    name,
    draft_id: id,
    draft_revision: revision,
    source: "public",
    start_ms: Math.floor(Date.now() / 86400000) * 86400000 - 14 * 86400000 - 1,
  }))
  const selections = drafts.map(({ address, name }, i) => ({
    address,
    name,
    family: "predictions",
    revision: 1,
    visible: true,
    label: "",
    note: "",
    saved_at: observed_at,
    evidence: standingFacts(
      ranked,
      { ...ranked.rows[i], address, name },
      (i ? "c" : "d").repeat(64)
    ),
  }))
  await page.route("**/api/workspace", (r) =>
    r.fulfill({ json: { ...workspace, drafts, linked_runs, selections } })
  )
  await substitute(page, info, "follower")
  await option(page, "Data source", "Buyer research")
  await button(page, "Advanced").click()
  expect(reads).toBe(0)
  const limits = page.getByRole("button", { name: /Scope and limits/ })
  await limits.click()
  await option(page, "Cycles", "Every 2 weeks · 8 weeks")
  const consent = page.getByRole("checkbox", { name: "Simulate copying with local recordings" })
  await expect(consent).not.toBeChecked()
  for (const label of [
    "Include market outcomes",
    "Include standing and PnL history",
    "Simulate copying with local recordings",
  ]) {
    const target = page.locator("label").filter({ hasText: label })
    expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  }
  await consent.press("Space")
  const startTrial = button(page, "Start 4 checks with simulation")
  const budget = page.locator("input[name=trial-budget]")
  await budget.fill("1")
  await expect(budget).toHaveAttribute("aria-invalid", "true")
  await expect(startTrial).toBeDisabled()
  await budget.fill("100")
  await page.locator("input[name=trial-entry]").fill("۴٫۰۴")
  await expect(startTrial).toBeEnabled()
  await limits.click()
  await expect(limits).toContainText("Every 2 weeks · 8 weeks · Continues after you leave")
  await expect(limits).toContainText(
    "12 local runs maximum · 100 USD per run · 4.04 USD per copy entry"
  )
  await limits.click()
  await option(page, "Cycles", "Every 5 min · 15 min")
  await expect(consent).not.toBeChecked()
  await page.getByRole("checkbox", { name: "Include market outcomes" }).click()
  expect(grantFlow.writes).toEqual([])
  await option(page, "Cycles", "Twice · 90 s apart")
  await button(page, "Start two checks").click()
  for (let i = 0; i < 3; i++) {
    await button(page, "Check search receipt").click()
    await expect(page.getByText(/Search receipt mismatch/)).toBeVisible()
    await expect(button(page, "Start two checks")).toBeDisabled()
    await expect(page.getByRole("table", { name: "Traders in the sample" })).toHaveCount(0)
  }
  await button(page, "Check search receipt").click()
  const grid = page.getByRole("table", { name: "Traders in the sample" })
  await test.step("Read the interrupted search", async () => {
    await expect(grid).toContainText("Rank unchecked")
    // Guard the active Premier content, including descendants inside stable slots.
    const discovery = page.locator("main #discovery")
    const heading = discovery.locator(":scope > #heading")
    await expect(heading.locator(":scope > .title > h1 + #count")).toHaveText(/^\d+$/)
    const basis = heading
      .locator(":scope > .headingContext")
      .getByRole("button", { name: "Copy basis Unavailable" })
    await expect(basis).toBeVisible()
    await expect(heading.locator(":scope > .headbtn")).toContainText("Buyer research")
    await basis.focus()
    await page.keyboard.press("Enter")
    const details = page.getByRole("dialog", { name: "Simulated copy basis" })
    await expect(details).toContainText("verified and uninterrupted replay")
    const title = details.getByRole("heading", { name: "Simulated copy basis" })
    await expect(title).toBeInViewport()
    expect(
      await title.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight))
    ).toBeLessThanOrEqual(2)
    expect(await details.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.keyboard.press("Escape")
    await expect(basis).toBeFocused()
    await expect(heading.locator(":scope > .headbtn [data-act=ws-budget]")).toHaveAccessibleName(
      "Start with a budget"
    )
    const controls = discovery.locator(":scope > #controls")
    await expect(controls.locator("#views")).toContainText("Overview")
    await expect(controls.locator("#tools [data-act=columns]")).toHaveAccessibleName("Columns")
    const firstIdentity = grid.locator("tbody tr[data-row] th[scope=row] > .identity").first()
    await expect(firstIdentity.locator("button.fav")).toHaveCount(1)
    await expect(firstIdentity.locator("button.person .who b")).toHaveCount(1)
    await expect(discovery.locator(":scope > #foot")).toHaveAccessibleName("Sample information")
    await page.setViewportSize({ width: 390, height: 844 })
    await option(page, "Pause and change limit for search 1", "2 attempts")
  })
  const warning = page.getByRole("alert").filter({ hasText: "Requested cap" })
  await expect(warning).toBeInViewport({ ratio: 1 })
  await expect(button(page, "Check search receipt")).toBeFocused()
  await test.step("Reject inconsistent search receipts", async () => {
    for (let i = 0; i < 13; i++) {
      await button(page, "Check search receipt").click()
      await expect(page.getByText(/Search receipt mismatch/)).toBeVisible()
      await expect(button(page, "Start two checks")).toBeDisabled()
      await expect(button(page, "Resume within grant")).toHaveCount(0)
      await expect(warning).toContainText("3 of 6 attempts spent")
    }
  })
  await limits.click()
  await expect(limits).toHaveAttribute("aria-expanded", "false")
  await button(page, "Check search receipt").click()
  await expect(limits).toHaveAttribute("aria-expanded", "true")
  await expect(
    page.getByText(/Confirmed cap 2 · 3 spent at change.*Current cap 5 · 4 spent/)
  ).toBeVisible()
  await expect(page.getByRole("group", { name: "Search allowance 1" })).toBeFocused()
  await expect(button(page, "Open dated result")).toBeInViewport({ ratio: 1 })
  await expect(page.getByText(/1 attempt left/)).toBeVisible()
  await expect(button(page, "Resume within grant")).toBeInViewport({ ratio: 1 })
  // The directory arrives after a verified receipt. It cannot acknowledge
  // a command, replace the tab's evidence or change its identity.
  const back = () => option(page, "Data source", "Leaderboard")
  const enter = () => option(page, "Data source", "Buyer research")
  type Grant = import("../src/generated/api/types.gen.ts").SearchGrant
  const retry = button(page, "Check search history")
  // A repeated warning can still describe the preceding read. Keep each
  // directory substitution in force until its own response has arrived.
  async function recheck() {
    const read = page.waitForResponse(
      (r) =>
        r.request().method() === "GET" &&
        new URL(r.url()).pathname === "/api/explore-sample" &&
        !new URL(r.url()).searchParams.has("reference")
    )
    await retry.click()
    const response = await read
    expect(response.ok()).toBe(true)
    expect(await response.finished()).toBeNull()
    return (await response.json()).history as Grant[]
  }
  const conflict = page.getByRole("alert").filter({ hasText: "Current allowance unknown" })
  // A settled pause cannot be rewritten under the same server control, even
  // if a contradictory directory also offers an action. No mutation follows.
  grantFlow.refresh = (rows) => [{ ...(rows[0] as Grant), generation: 8, used: 5 }]
  await back()
  await enter()
  await expect(conflict).toContainText("Confirmed cap 2 · 3 spent at change.")
  await limits.click()
  await expect(button(page, "Resume within grant")).toHaveCount(0)
  await expect(page.getByText(/Current cap 5 · 5 spent/)).toHaveCount(0)
  expect(grantFlow.writes).toEqual(["start", "limit"])
  grantFlow.refresh = (rows) => [{ ...(rows[0] as Grant), runs: 1 }]
  await recheck()
  await expect(conflict).toBeVisible()
  await expect(button(page, "Resume within grant")).toHaveCount(0)
  // The same paused state can be read-only. Only the server grants actions.
  grantFlow.refresh = (rows) => [{ ...(rows[0] as Grant), actions: [] }]
  await recheck()
  await expect(conflict).toHaveCount(0)
  await expect(button(page, "Resume within grant")).toHaveCount(0)
  await expect(button(page, "Stop & retire")).toHaveCount(0)
  await expect(page.getByRole("combobox", { name: /Pause and change/ })).toHaveCount(0)
  await expect(button(page, "Open dated result")).toBeEnabled()
  grantFlow.refresh = (rows) => rows
  await back()
  await enter()
  await expect(button(page, "Start two checks")).toBeEnabled()
  await expect(
    page.getByText(/Confirmed cap 2 · 3 spent at change.*Current cap 5 · 4 spent/)
  ).toBeVisible()
  expect(grantFlow.writes).toEqual(["start", "limit"])
  await limits.click()
  await button(page, "Resume within grant").click()
  await expect(page.getByText(/Resume requested/)).toBeInViewport({ ratio: 1 })
  await button(page, "Check search receipt").click()
  await grantFlow.requested.promise
  await back()
  await expect(table(page)).toBeVisible()
  grantFlow.release.resolve()
  await grantFlow.delivered.promise
  await enter()
  await expect(button(page, "Start two checks")).toBeEnabled()
  await limits.click()
  expect(grantFlow.writes).toEqual(["start", "limit", "resume"])
  await expect(
    page.getByText(/Confirmed resume · cap 5 · 4 spent at change.*Current cap 1 · 5 spent/)
  ).toBeVisible()
  await expect(page.getByText(/0 attempts left/)).toBeVisible()
  await expect(button(page, "Resume within grant")).toHaveCount(0)
  await expect(button(page, "Start two checks")).toBeEnabled()
  await limits.click()

  // A directory cannot rewrite the latest control, even if it is newer than
  // this tab's command. A separate grant remains usable throughout.
  const other = "417bcdb3-a3f1-4d4a-9c95-510a40645698"
  const newer = "4b5a06ec-5276-40c3-8de6-532d36289baf"
  const changeDirectory = (generation: number, distinct: boolean, spent = 5, invalid = false) => {
    grantFlow.refresh = (rows) => {
      const original = rows[0] as Grant
      const sibling: Grant = {
        ...original,
        search: other,
        control: other,
        generation: 2,
        used: 3,
        ceiling: 6,
        phase: "ready",
        reason: "",
        settled: false,
        actions: ["limit", "stop"],
      }
      return [
        sibling,
        {
          ...original,
          generation,
          used: spent,
          ceiling: 6,
          control: distinct ? newer : original.control,
          actions: invalid ? null : ["limit", "resume", "stop"],
        },
      ]
    }
  }
  changeDirectory(10, false)
  await back()
  await enter()
  await expect(conflict).toContainText("Search 1 · Confirmed resume · cap 5 · 4 spent at change.")
  await expect(conflict).toBeInViewport()
  await limits.click()
  async function withheld() {
    await expect(retry).toBeEnabled()
    await expect(conflict).toBeVisible()
    await expect(button(page, "Resume within grant")).toHaveCount(0)
    await expect(page.getByRole("group", { name: "Search allowance 1" })).toHaveCount(0)
    await expect(
      page.getByRole("group", { name: "Search allowance 2" }).getByRole("combobox")
    ).toBeEnabled()
    await expect(page.getByText(/Current cap 6/)).toHaveCount(0)
    await expect(grid).toBeVisible()
  }
  await withheld()
  for (const [generation, distinct, spent, invalid] of [
    [10, true, 5, false],
    [11, false, 5, false],
    [11, true, 4, false],
    [11, true, 5, true],
  ] as const) {
    changeDirectory(generation, distinct, spent, invalid)
    const [, observed] = await recheck()
    expect(observed).toMatchObject({ generation, used: spent })
    expect(observed.control === newer).toBe(distinct)
    expect(observed.actions === null).toBe(invalid)
    await withheld()
  }
  changeDirectory(11, true)
  await recheck()
  await expect(conflict).toHaveCount(0)
  await expect(page.getByRole("group", { name: "Search allowance 1" })).toBeFocused()
  await expect(
    page.getByText(
      /Confirmed resume · cap 5 · 4 spent at change.*A later edit applies.*Current cap 6 · 5 spent/
    )
  ).toBeVisible()
  await expect(button(page, "Resume within grant")).toBeEnabled()
  expect(grantFlow.writes).toEqual(["start", "limit", "resume"])
  await limits.click()
  await page.setViewportSize({ width: 1440, height: 900 })
  await test.step("Compare the original buyer and ranked trader", async () => {
    await grid.getByRole("checkbox").nth(0).check()
    await grid.getByRole("checkbox").nth(1).check()
    await button(page, "Compare 2 selected traders").click()
  })
  const sheet = page.getByRole("dialog")
  await expect(sheet).toContainText("Outside both sampled lists")
  await expect(sheet.getByText(/Completed server days .* UTC/)).toBeVisible()
  await button(page, "Compare 14 days of Shadow results").click()
  const result = page.getByRole("region", { name: "Shadow comparison" })
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(result).toContainText("After fees, B led by 0.30 USD")
    await expect(result).toContainText("Before fees, A led by 0.10 USD")
    await expect(result).toContainText("A paid 0.40 USD more in fees")
    const budget = sheet.getByRole("button", { name: "Check budget in Builder" })
    await expect(budget).toHaveCount(1)
    await expect(budget).toBeInViewport({ ratio: 1 })
    expect(
      await budget.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
    ).toBe(true)
    const keyFigure = result.getByText("After fees, B led by 0.30 USD.", { exact: true })
    await expect(keyFigure).toBeInViewport({ ratio: 1 })
    const controls = await keyFigure.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    const rankedSize = await sheet
      .locator("dd")
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(controls).toBeGreaterThan(rankedSize)
    for (const [id, digit] of [
      ["A", "a"],
      ["B", "b"],
    ])
      await expect(result).toContainText(id + " · " + address(digit))
    await reflow(page)
    await capture(page, info, "costs-" + width)
    await page.evaluate(() => {
      window.dispatchEvent(new Event("coverage"))
    })
    await expect(result).toContainText("Closing receipt unavailable")
    await expect(result).not.toContainText("led by")
    await expect(result).toContainText("Previous comparison")
    await expect(result).toContainText("B ahead by 0.30 USD")
    await expect(result).toContainText("0.50")
    await button(page, "Check report again").click()
    await expect(result).toContainText("B led by 0.30 USD")
  }
  await test.step("Separate valid results when the frozen terms differ", async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("different-terms")))
    await expect(result).toContainText("Separate results only")
    await expect(result).not.toContainText("led by")
    await expect(button(page, "Compare daily changes")).toHaveCount(0)
    await expect(result.getByRole("button", { name: "Daily changes and receipt" })).toHaveCount(2)
    await page.evaluate(() => window.dispatchEvent(new Event("same-terms")))
    await expect(result).toContainText("B led by 0.30 USD")
  })
  const receipts = result.getByRole("button", { name: "Daily changes and receipt" })
  for (const [i, amount] of ["−0.24", "0.02"].entries()) {
    await receipts.nth(i).click()
    const recent = result.getByText(/Latest 20 of 21 observed markets/)
    await expect(recent).toContainText(amount)
    await expect(recent).toContainText("17 missed")
    await receipts.nth(i).click()
  }
  await button(page, "Compare daily changes").click()
  const series = page.getByRole("region", { name: "Daily copy PnL", exact: true })
  await expect(series).toContainText("14/14 days covered")
  await expect(series).toContainText("0.20")
  await expect(series).toContainText("0.10")
  await button(page, "Previous UTC day").click()
  await expect(series).toContainText("0.00")
  await option(page, "Chart range", "±1 day")
  await expect(series).toContainText("3/3 days covered")
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(series).toContainText("3/3 days covered")
  await button(page, "Next UTC day").click()
  await expect(series).toContainText("0.20")
  await option(page, "Chart range", "Full period")
  await expect(series).toContainText("14/14 days covered")
  await button(page, "Day evidence · A").click()
  await expect(series).toContainText("Same-day matches · fees included once.")
  await expect(series).toContainText("buy-1 · 1 fill · gross 0.54 USD · fee 0.50 USD")
  await page.evaluate(() => window.dispatchEvent(new Event("allocation-example")))
  await expect(result).toContainText("Difference unavailable")
  for (let i = 0; i < 9; i++) await button(page, "Previous UTC day").click()
  await button(page, "Day evidence · B").click()
  await expect(series).toContainText("Equity 100.00 → 115.00 USD · net inflow 10.00 USD")
  await expect(series.locator("p").filter({ hasText: /^\+?5\.00 USD$/ })).toHaveCount(1)
  await expect(series).toContainText("No match recorded this day.")
  await page.evaluate(() => window.dispatchEvent(new Event("unmarked")))
  await expect(series).toContainText("12/14 days covered")
  await button(page, "Daily evidence · B").click()
  await expect(result).toContainText("Valuation unavailable")
  await expect(result).toContainText("buy-1 · 1 fill · gross 0.18 USD · fee 0.10 USD")
  await expect(result).not.toContainText("led by")
  await button(page, "Daily evidence · B").click()
  await page.evaluate(() => window.dispatchEvent(new Event("original")))
  await expect(result).toContainText("B led by 0.30 USD")
  await page.keyboard.press("Escape")
  await back()
  await expect(table(page)).toBeVisible()
  await enter()
  await expect(button(page, "Compare 2 selected traders")).toBeEnabled()
  await test.step("Persist and reopen the same column choices", () =>
    exerciseColumns(page, info, { ...workspace, drafts, linked_runs, selections }))
  expect(reads).toBe(1)
})

// This route starts at a fresh document and uses the installed application.
// It has no dependency on the preceding test's substituted Shadow reports.
async function sampleLeaders(page: Page) {
  return (
    await sampleRead(
      page,
      sample + "/api/explore-board?family=predictions&category=overall&period=all&sort=pnl"
    )
  ).json()
}

test("recover a running allowance and reopen the frozen pair across sample pages", async ({
  page,
}) => {
  const ranked = await sampleLeaders(page)
  const workspace = await (await sampleRead(page, sample + "/api/workspace")).json()
  await test.step("Read the remaining grant without resubmitting", () => checkRunningLimit(page))
  await test.step("Reopen the original buyer and board evidence", () =>
    checkFrozenPair(page, ranked, workspace))
})

test("retained public history cannot hide missing copy reasons; buyer research returns to the same selection", async ({
  page,
}) => {
  const ranked = await sampleLeaders(page)
  const { buyer, revision } = frozenPair
  const observed_at = ranked.observed_at
  const buyers = ["capacity", "no_replay"].map((copy_status, i) => {
    const address = "0x" + (i + 7101).toString(16).padStart(40, "0")
    return {
      ...buyer,
      name: "Replay gap " + (i + 1),
      address,
      at: observed_at,
      automatic: {
        address,
        revision,
        copy_status,
        public: { address, captured_at: observed_at, standing_at: observed_at, realized: "0" },
      },
    }
  })
  const frame = {
    ranked,
    revision,
    basis: {
      method: "overall-buyers.v1",
      observed_at,
      participants: 2,
      buyers: 2,
      additional: 2,
      overlap: 0,
      rejected: 0,
      more: false,
      boards: ["all", "week"].map((period) => ({
        period,
        observed_at,
        size: ranked.rows.length,
        more: false,
      })),
    },
    window: { page: 1, order: "seed", total: 2 },
    buyers,
  }
  const searches = await searchReplies(page, () => frame)
  let historyReads = 0
  await page.route("**/api/explore-detail?*", (route) => {
    const query = new URL(route.request().url()).searchParams
    expect(query.get("panel")).toBe("history")
    const address = query.get("address")
    expect(address).toBe(buyers[0].address)
    historyReads++
    return route.fulfill({
      json: {
        address,
        family: "predictions",
        panel: "history",
        observed_at,
        next_cursor: null,
        reason: null,
        stale: false,
        coverage: "Retained public history only",
        source: "Polymarket Predictions Data API v2",
        rows: [
          { at: new Date(Date.parse(observed_at) - 86400000).toISOString(), value: "5" },
          { at: observed_at, value: "7" },
        ].map(({ at, value }) => ({
          at,
          value,
          label: "Cumulative PnL",
          unit: "USDC",
          market: null,
          action: null,
        })),
      },
    })
  })
  await page.setViewportSize({ width: 1440, height: 980 })
  await page.goto("/")
  await option(page, "Data source", "Buyer research")
  await button(page, "Search once").click()
  const grid = page.getByRole("table", { name: "Traders in the sample" })
  const periods = button(page, "Observation period")
  await periods.click()
  const periodPanel = page.getByRole("dialog", { name: "Observation period" })
  await expect(periodPanel.getByRole("status")).toContainText("No complete 30-day replays")
  for (const days of [90, 14]) {
    await periodPanel.getByRole("button", { name: days + "D" }).click()
    await expect(periodPanel.getByRole("status")).toContainText(
      "No complete " + days + "-day replays"
    )
  }
  await page.keyboard.press("Escape")
  await expect(periods).toBeFocused()
  const notice = page.getByRole("status").filter({ hasText: "No recorded copies for these buyers" })
  async function missing() {
    await expect(notice).toContainText("Replay batch full for 1")
    await expect(notice).toContainText("1 without a recording")
    await expect(grid.locator("[data-reading=copy_net]")).toHaveCount(0)
  }
  await expect(grid).toBeVisible()
  await expect(button(page, "Advanced")).toHaveAttribute("aria-pressed", "true")
  await expect(grid.getByRole("columnheader")).toHaveCount(14) // selection and Premier overview
  await page.setViewportSize({ width: 741, height: 795 })
  const selectedSource = page
    .getByRole("combobox", { name: "Data source" })
    .getByText("Buyer research")
  await expect(selectedSource).toBeInViewport()
  expect(await selectedSource.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(1)
  await expect(grid.getByRole("columnheader", { name: "Leader PnL history" })).toBeVisible()
  await expect(grid.getByRole("columnheader", { name: "Copy win rate" })).toBeVisible()
  await expect(grid.getByRole("columnheader")).toHaveCount(7)
  await reflow(page)
  await page.setViewportSize({ width: 740, height: 795 })
  await expect(grid.getByRole("columnheader")).toHaveCount(2)
  await page.setViewportSize({ width: 1440, height: 980 })
  await expect(grid.getByRole("columnheader")).toHaveCount(14)
  await option(page, "Research view", "All 17")
  await expect(grid.getByRole("columnheader")).toHaveCount(18)
  await button(page, "Standard").click()
  await missing()
  await button(page, "Advanced").press("Enter")
  await option(page, "Research view", "Copy results")
  const row = grid.locator("tbody tr").filter({ hasText: buyers[0].name })
  await row.getByRole("checkbox").check()
  await row.getByRole("button", { name: /^Inspect/ }).press("Enter")
  const details = page.getByRole("dialog", { name: "Trader details" })
  await details.getByRole("button", { name: "Standing & public profile" }).press("Enter")
  await details.getByRole("button", { name: "Public profile & positions" }).press("Enter")
  const profile = page.getByRole("dialog", { name: /Predictions profile/ })
  await profile.getByRole("button", { name: "PnL history" }).press("Enter")
  await expect(profile.getByRole("heading", { name: "PnL history · 2 on this page" })).toBeVisible()
  await expect(profile.getByText(/Change .*2.* USDC/).first()).toBeVisible()
  await page.keyboard.press("Escape")
  await details.getByRole("button", { name: "Back to rankings" }).press("Enter")
  await expect(details).toBeHidden()
  await expect(row.getByRole("button", { name: /^Inspect/ })).toBeFocused()
  await button(page, "Standard").press("Enter")
  await expect(button(page, "Standard")).toHaveAttribute("aria-pressed", "true")
  await missing()
  await expect(row.getByRole("checkbox")).toBeChecked()
  expect(historyReads).toBe(1)
  await row.getByRole("checkbox").uncheck()

  // Use the existing action, without changing its eligibility or the selected leaderboard context.
  await option(page, "Data source", "Leaderboard")
  const leader = table(page).locator("tbody tr").filter({ hasText: "Quasar" }).first()
  await leader.getByRole("button", { name: /^Inspect/ }).press("Enter")
  await leader.getByRole("checkbox").check()
  const wallet = (await leader.locator("[id^=inspect-]").getAttribute("id"))!.slice(
    "inspect-".length
  )
  await button(page, "Differences").press("Enter")
  const find = button(page, "Find in buyer research")
  await expect(find).toBeVisible()
  await expect(
    page.getByText("Check activity, PnL history and simulated copy results when available.")
  ).toBeVisible()
  await find.press("Enter")
  await expect(button(page, "Advanced")).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByRole("textbox", { name: "Filter traders on this page" })).toHaveValue(
    wallet
  )
  await expect(grid.locator('[id="inspect-' + wallet + '"]')).toBeVisible()
  await expect(page.getByRole("region", { name: "Sample information" })).toContainText("USD sim.")
  await option(page, "Data source", "Leaderboard")
  await expect(leader.getByRole("checkbox")).toBeChecked()
  await expect(leader).toHaveAttribute("aria-current", "true")
  await page.setViewportSize({ width: 390, height: 844 })
  await leader.getByRole("button", { name: /^Inspect/ }).press("Enter")
  await expect(find).toBeVisible()
  await find.press("Enter")
  await expect(button(page, "Advanced")).toHaveAttribute("aria-pressed", "true")
  await expect(grid.locator('[id="inspect-' + wallet + '"]')).toBeVisible()
  await option(page, "Data source", "Leaderboard")
  await expect(leader.getByRole("checkbox")).toBeChecked()
  expect(searches.writes).toEqual(["start"])
})

async function exerciseColumns(
  page: Page,
  info: TestInfo,
  workspace: import("../src/generated/api/types.gen.ts").WorkspaceResponse
) {
  const grid = page.getByRole("table", { name: "Traders in the sample" })
  const boxes = grid.getByRole("checkbox")
  let writes = 0,
    readback = 0
  let current = workspace
  const save = async (route: import("@playwright/test").Route) => {
    const body = route.request().postDataJSON()
    expect(body.revision).toBe(current.revision)
    expect(Object.keys(body.preferences)).toEqual(["discovery_layout"])
    const view = body.preferences.discovery_layout.predictions_advanced
    expect(view.pinned).toBe(writes === 0 ? "markets" : null)
    expect(view.widths).toEqual(writes === 0 ? { markets: 224 } : {})
    writes++
    current = {
      ...current,
      revision: current.revision + 1,
      preferences: { ...current.preferences, ...body.preferences },
    }
    Object.assign(current, { command: body.command })
    if (writes === 1) {
      // The response disappears and another tab changes an unrelated preference.
      const { revision, period, preferences, command } = current
      const next = crypto.randomUUID()
      current = {
        ...current,
        revision: revision + 1,
        command: next,
        preferences: { ...preferences, time_zone: "Europe/Helsinki" },
        change: {
          command: next,
          previous: { revision, period, preferences, command },
          keys: ["time_zone"],
          changed_at: new Date().toISOString(),
        },
      }
      return route.abort()
    }
    return route.fulfill({
      json: {
        period: current.period,
        preferences: current.preferences,
        revision: current.revision,
      },
    })
  }
  const read = async (route: import("@playwright/test").Route) => {
    readback++
    return route.fulfill({ json: current })
  }
  await page.route("**/api/settings", save)
  await page.route("**/api/workspace", read)
  await page.setViewportSize({ width: 1440, height: 900 })
  const keys = () => boxes.evaluateAll((nodes) => nodes.map((el) => el.getAttribute("aria-label")))
  const original = await keys()
  expect(new Set(original).size).toBe(2)
  for (const name of ["Trader evidence", "Exposure", "Copy results", "My layout"]) {
    await option(page, "Research view", name)
    expect(await keys()).toEqual(original)
    await expect(grid.getByRole("checkbox", { checked: true })).toHaveCount(2)
    if (name === "Copy results") {
      await expect(grid.getByText("66.7", { exact: true })).toHaveCount(2)
      await expect(grid.getByText("0.23", { exact: true })).toHaveCount(1)
      await expect(grid.getByText("6.00", { exact: true })).toHaveCount(1)
      await expect(grid).toContainText("-0.20")
    }
    if (name === "Trader evidence") {
      await expect(grid).toContainText("62.50")
      await expect(grid).toContainText("7.69")
      await expect(grid).toContainText("/ 100 · test simulation")
    }
    if (name === "Exposure") {
      await expect(grid).toContainText("100.00")
      await expect(grid).toContainText("1/1 classified")
      await expect(grid).toContainText("9.00")
      await button(page, "Columns").click()
      await button(page, "Hide Two-sided exposure").click()
      await button(page, "Cancel").click()
      await expect(grid.getByRole("columnheader", { name: "Two-sided exposure" })).toHaveCount(1)
    }
  }
  expect(writes).toBe(0)
  await button(page, "Columns").click()
  const editor = page.getByRole("dialog", { name: "Research columns" })
  await expect(editor).toContainText("4 of 17 selected")
  for (const name of [
    "Review priority",
    "Daily copy PnL",
    "Leader PnL history",
    "Simulated net PnL",
    "Copy win rate",
    "Copy profit gap",
    "Copy profit factor",
    "Recent copy PnL",
    "Recent copy win rate",
    "Recent copy profit gap",
    "PnL / cash turnover",
    "Average bought per market",
    "Two-sided exposure",
  ])
    await button(page, "Show " + name).click()
  await expect(editor).toContainText("17 of 17 selected")
  await button(page, "Move Markets traded earlier").click()
  await button(page, "Pin Markets traded").click()
  await option(page, "Markets traded width", "224 px")
  await button(page, "Apply layout").click()
  await expect(editor).toContainText("Matching values found")
  await expect(editor).toContainText(
    /Your request was confirmed at revision .*A later edit is saved/
  )
  await button(page, "Done").click()
  await expect(grid.getByRole("columnheader")).toHaveCount(18)
  // An active Shadow cohort must never inherit either gap from a different study.
  await expect(grid.getByText("10.00", { exact: true })).toHaveCount(0)
  await expect(grid.getByText(/test simulation$/)).toHaveCount(3)
  expect([writes, readback]).toEqual([1, 1])
  const markets = grid.getByRole("columnheader", { name: "Markets traded" })
  await expect(markets).toHaveCSS("position", "sticky")
  await expect(markets).toHaveCSS("width", "224px")
  await capture(page, info, "columns-wide")
  await option(page, "Research view", "Test simulation")
  await expect(grid.getByText("10.00", { exact: true })).toHaveCount(2)
  await expect(grid.getByText(/test simulation$/)).toHaveCount(5)
  await expect(grid).not.toContainText("66.7")
  await capture(page, info, "study-wide")
  await option(page, "Research view", "My layout")
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByText(/pin paused/)).toBeVisible()
  await expect(grid.getByRole("checkbox", { checked: true })).toHaveCount(2)
  const priority = grid.locator("tbody tr")
  await expect(priority.nth(0)).toContainText(/Markets traded.*Unavailable/)
  await expect(priority.nth(1)).toContainText(/Markets traded.*2.*observed/)
  // The action observer can move Compare during resize. Verify the one
  // actionable target before measuring every control on the settled layout.
  const compare = button(page, "Compare 2 selected traders")
  await expect(compare).toHaveCount(1)
  await expect(compare).toBeInViewport({ ratio: 1 })
  await compare.click({ trial: true })
  // Leave the bottom of the heading on screen after the action row has left.
  await page.getByRole("heading", { name: "Trader discovery" }).evaluate((heading) => {
    window.scrollBy(0, heading.parentElement!.getBoundingClientRect().bottom - 12)
  })
  await expect(compare).toHaveCount(1)
  await expect(compare).toBeInViewport({ ratio: 1 })
  await compare.click({ trial: true })
  await reflow(page)
  await capture(page, info, "columns-narrow")
  await option(page, "Research view", "Test simulation")
  await compare.click()
  const measures = page.getByRole("dialog")
  await measures.getByRole("button", { name: /Compare research measures/ }).click()
  const gap = measures.getByRole("button", { name: "Evidence for Copy profit gap", exact: true })
  await gap.scrollIntoViewIfNeeded()
  await expect(gap).toHaveAttribute("aria-expanded", "false")
  await expect(measures).toContainText("10.00 % · test simulation")
  await capture(page, info, "study-summary")
  for (const trigger of await measures.getByRole("button", { name: /^Evidence for / }).all()) {
    await trigger.click()
    await expect(trigger).toHaveAttribute("aria-expanded", "true")
  }
  await expect(measures).toContainText("2 of 5 below, 2 tied")
  await expect(measures).toContainText("Leader net 10.00 USD")
  await expect(measures).toContainText("1000 ms summed across markets")
  const full = measures.getByText(/Full window · 2\/2 markets paired/)
  await expect(full).toContainText("Gap 1.00 USD")
  await expect(full).toContainText("Matched execution cost 0.00 USD")
  await expect(measures).toContainText("Latest first buys · up to 20 · 2/2 markets paired")
  await full.scrollIntoViewIfNeeded()
  await expect(full).toBeInViewport()
  await page.keyboard.press("Escape")
  await expect(measures).toHaveCount(0)
  await option(page, "Research view", "My layout")
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(markets).toHaveCSS("position", "sticky")
  await button(page, "Columns").click()
  await option(page, "Markets traded width", "Auto")
  await button(page, "Hide Markets traded").click()
  await button(page, "Hide Trader").click()
  await button(page, "Apply layout").click()
  await expect(editor).toContainText("Saved.")
  await button(page, "Done").click()
  await expect(markets).toHaveCount(0)
  await expect(grid.getByRole("button", { name: /Inspect/ })).toHaveCount(2)
  await button(page, "Columns").click()
  await button(page, "Show Markets traded").click()
  await expect(button(page, "Pin Markets traded")).toBeVisible()
  await button(page, "Cancel").click()
  expect([writes, readback]).toEqual([2, 1])
  await page.unroute("**/api/settings", save)
  await page.unroute("**/api/workspace", read)
}
async function searchReplies(
  page: Page,
  response: (cursor?: string) => unknown,
  loseFirst = false
) {
  const lifetime = "f025abd3-938e-40f5-8561-6bf1041da911"
  let stored: { reference: string; [key: string]: unknown } | undefined
  let sample: unknown
  const flow = {
    requested: Promise.withResolvers<void>(),
    release: Promise.withResolvers<void>(),
    delivered: Promise.withResolvers<void>(),
    writes: [] as string[],
    refresh: (rows: unknown[]) => rows,
  }
  let listed: unknown[] = []
  let checks = 0
  let expires = 0
  await page.route(/\/api\/explore-sample(?:\?.*)?$/, async (route) => {
    const now_ms = Date.now()
    const lookup = new URL(route.request().url()).searchParams.get("reference")
    if (route.request().method() === "GET" && !lookup)
      return route.fulfill({
        json: {
          lifetime,
          now_ms,
          selected: null,
          request: null,
          applied: null,
          can_start: true,
          sample: null,
          history: flow.refresh(listed),
        },
      })
    if (!lookup) {
      flow.writes.push(route.request().postDataJSON().action)
      if (loseFirst && stored) {
        if (stored.action === "limit") {
          stored = route.request().postDataJSON()
          expect(stored).toMatchObject({
            lifetime,
            action: "resume",
            generation: 7,
            search: "ab154ac3-4ba8-4a47-8df9-52ac155f1381",
          })
          checks = 0
          return route.abort()
        }
        expect(stored.action).toBe("start")
        stored = route.request().postDataJSON()
        expect(stored).toMatchObject({
          lifetime,
          action: "limit",
          search: "ab154ac3-4ba8-4a47-8df9-52ac155f1381",
          generation: 2,
          ceiling: 2,
        })
        checks = 0
        return route.abort()
      }
      stored = route.request().postDataJSON()
      expires = now_ms + 300000
      sample = response()
      if (loseFirst) return route.abort()
    } else {
      expect(lookup).toBe(stored?.reference)
      checks++
    }
    const { reference, ...terms } = stored!
    const selected = loseFirst ? "ab154ac3-4ba8-4a47-8df9-52ac155f1381" : reference
    const resuming = terms.action === "resume"
    const editing = terms.action === "limit" || resuming
    const restored = loseFirst && !editing && checks === 1
    const units = loseFirst && checks === 2 ? 12 : 6
    const cycles = loseFirst ? 2 : 1
    const previous = {
      reference: selected,
      lifetime,
      search: selected,
      generation: 1,
      phase: "ready",
      units: 6,
      ceiling: 6,
      minutes: 5,
      expires_ms: expires,
      cycles,
      used: 0,
      completed: 0,
    }
    const applied = editing
      ? {
          ...previous,
          reference,
          phase: resuming ? "ready" : "paused",
          generation: resuming ? 8 : 3,
          used: resuming ? 4 : 3,
          completed: 1,
          ceiling: resuming ? 5 : 2,
        }
      : { ...previous, reference }
    // Exercise broken identity, changed terms, a refunded charge and an
    // explicit refusal. Worker/control history is tested at its database owner.
    const verifying = editing && !resuming
    const worker = "3199a856-80a3-4f34-963b-be0c8ff6aa35"
    const control = resuming
      ? "5cbcaff6-a805-4fb6-add6-9678dab70934"
      : verifying
        ? checks === 1
          ? reference
          : worker
        : selected
    const json = {
      lifetime: restored ? "e036293b-4b19-4a47-8576-97854e35c243" : lifetime,
      can_start: true,
      now_ms,
      selected,
      applied: verifying
        ? {
            ...applied,
            ...(checks === 4 && { reference: worker }),
            ...(checks === 5 && { search: worker }),
            ...(checks === 6 && { lifetime: worker }),
            ...(checks === 7 && { ceiling: 5 }),
            ...(checks === 8 && { used: 5 }),
            // An authentic current state cannot repair a contradictory receipt.
            ...(checks === 10 && { used: 2 }),
            ...(checks === 11 && { completed: 0 }),
            ...(checks === 12 && { generation: 4 }),
            ...(checks === 13 && { used: 4 }),
          }
        : applied,
      request: editing ? stored : { ...stored, units, enrich: loseFirst && checks === 3 },
      sample:
        lookup && !loseFirst
          ? response(new URL(route.request().url()).searchParams.get("cursor") ?? undefined)
          : sample,
      history: [
        {
          search: selected,
          control,
          closed: restored,
          settled: editing || !loseFirst,
          generation: resuming ? 10 : editing ? 7 : 2,
          phase: editing ? "paused" : loseFirst ? "ready" : "complete",
          reason: resuming ? "adjusted" : editing ? "rate_limited" : "",
          units,
          ceiling: resuming ? 1 : editing ? 5 : units,
          minutes: verifying && checks === 2 ? 30 : 5,
          cycles,
          completed: 1,
          used: resuming ? 5 : editing ? (checks === 3 ? 1 : 4) : 3,
          due_ms: now_ms + 90000,
          expires_ms: expires + (verifying && checks === 2 ? 1500000 : 0),
          pages: 0,
          available: true,
          actions:
            verifying && checks === 9
              ? null
              : verifying
                ? ["stop", "limit", "resume"]
                : restored
                  ? []
                  : loseFirst
                    ? ["stop", "limit"]
                    : ["stop"],
          current: !restored,
        },
      ],
    }
    if (resuming) {
      flow.requested.resolve()
      await flow.release.promise
    }
    if (!loseFirst || resuming || (verifying && checks === 14)) listed = json.history
    await route.fulfill({ json })
    if (resuming) flow.delivered.resolve()
  })
  return flow
}
// A direct reply and a later readback must name the same interrupted edit.
// Check both the original settled command and one superseded by another tab.
async function checkRunningLimit(page: Page) {
  const lifetime = "45780194-c35a-49e3-9a7a-f14c91b0a7b3"
  const search = "c1abbcdb-42f3-4986-abfc-165314c8f477"
  const terms = {
    search,
    units: 6,
    minutes: 5,
    cycles: 2,
    completed: 0,
    expires_ms: Date.now() + 300000,
  }
  const route = /\/api\/explore-sample(?:\?.*)?$/
  for (const mode of ["same", "later", "directory-first", "receipt-first", "no-debit"]) {
    const later = mode !== "same"
    const overlap = mode.endsWith("-first")
    const spent = mode === "no-debit" ? 3 : 4
    const reading = Promise.withResolvers<void>()
    const listing = Promise.withResolvers<void>()
    const receipt = Promise.withResolvers<void>()
    const directory = Promise.withResolvers<void>()
    const now = Date.now()
    const basis = {
      ...terms,
      control: "0a3de50a-42f2-4c20-ac4a-0a1c796fa83f",
      generation: 5,
      phase: "running",
      reason: "",
      used: 3,
      ceiling: 4,
      current: true,
      closed: false,
      settled: false,
      available: false,
      pages: 0,
      due_ms: Date.now(),
      actions: ["stop", "limit"],
    }
    const replies = overlap ? [3, 4] : mode === "no-debit" ? [3] : [later ? 5 : 3, 4]
    const writes: string[] = []
    const handler = async (r: import("@playwright/test").Route) => {
      const request = r.request()
      const lookup = new URL(request.url()).searchParams.get("reference")
      const base = { lifetime, now_ms: now, sample: null, can_start: true }
      const checkpoint = {
        ...basis,
        phase: "paused",
        settled: true,
        reason: "adjusted",
        used: spent,
        control: writes[0],
        generation: 6,
        ceiling: 2,
      }
      if (request.method() === "GET" && !lookup) {
        if (writes.length) {
          listing.resolve()
          await directory.promise
        }
        return r.fulfill({
          json: {
            ...base,
            now_ms: now + writes.length,
            request: null,
            applied: null,
            selected: null,
            history: [writes.length ? checkpoint : basis],
          },
        })
      }
      const command = { search, lifetime, action: "limit", generation: 5, ceiling: 2 }
      if (lookup) {
        expect(writes).toEqual([lookup])
        if (overlap) {
          reading.resolve()
          await receipt.promise
        }
      } else {
        const body = request.postDataJSON()
        expect(body).toEqual({ ...command, reference: body.reference })
        writes.push(body.reference)
        if (overlap) return r.abort()
      }
      const reference = writes[0]
      const applied = {
        ...terms,
        lifetime,
        reference,
        phase: "paused",
        generation: 6,
        ceiling: 2,
        used: replies.shift(),
      }
      const current = {
        ...basis,
        phase: "paused",
        settled: true,
        used: later ? 5 : spent,
        control: later ? "243be9f5-ca49-4711-a91e-25908b648322" : reference,
        generation: later ? 10 : 6,
        ceiling: later ? 6 : 2,
        reason: later ? "rate_limited" : "adjusted",
        actions: later ? ["stop", "limit", "resume"] : ["stop", "limit"],
      }
      return r.fulfill({
        json: {
          ...base,
          now_ms: now + 2,
          selected: search,
          request: { ...command, reference },
          applied,
          history: [current],
        },
      })
    }
    await page.route(route, handler)
    await page.goto("/")
    await option(page, "Data source", "Buyer research")
    await page.getByRole("button", { name: /Scope and limits/ }).click()
    await option(page, "Pause and change limit for search 1", "2 attempts")
    const check = button(page, "Check search receipt")
    if (overlap) {
      await check.click()
      await reading.promise
      await option(page, "Data source", "Leaderboard")
      await option(page, "Data source", "Buyer research")
      await listing.promise
      // The settled edit is older than the current directory and newer than
      // submission. Neither delivery order can erase it or acknowledge a write.
      const first = mode === "directory-first" ? directory : receipt
      const arrived = page.waitForResponse(
        (r) =>
          r.url().includes("/api/explore-sample") &&
          new URL(r.url()).searchParams.has("reference") === (first === receipt)
      )
      first.resolve()
      await (await arrived).finished()
      await expect(page.getByText(/Confirmed cap/)).toHaveCount(0)
      ;(first === receipt ? directory : receipt).resolve()
    }
    if (mode !== "no-debit") {
      await expect(page.getByText(/Search receipt mismatch/)).toBeVisible()
      await expect(page.getByText(/Confirmed cap/)).toHaveCount(0)
      await expect(check).toBeFocused()
      await check.click()
    }
    const current = later
      ? "A later edit applies. Current cap 6 · 5 spent."
      : "Current cap 2 · 4 spent."
    await expect(
      page.getByText("Confirmed cap 2 · " + spent + " spent at change. " + current, { exact: true })
    ).toBeVisible()
    await expect(button(page, "Resume within grant")).toHaveCount(later ? 1 : 0)
    expect(writes).toHaveLength(1)
    expect(replies).toEqual([])
    await page.unroute(route, handler)
  }
}

async function checkPinnedReadings(page: Page, grid: Locator) {
  // Center the same amount under each pinned control after reading it in the open.
  await page.setViewportSize({ width: 840, height: 820 })
  const firstRow = grid.locator("tbody tr").first()
  await expect(firstRow.getByRole("cell").first()).toHaveCSS("position", "sticky")
  const amount = firstRow.locator("[data-reading=realized]")
  const readout = page.getByRole("status").filter({ hasText: "Lifetime realized PnL" })
  await amount.scrollIntoViewIfNeeded()
  for (const control of [
    firstRow.getByRole("button", { name: /^Inspect/ }),
    firstRow.getByRole("checkbox"),
  ]) {
    const target = (await control.boundingBox())!
    const x = target.x + target.width / 2
    const box = (await amount.boundingBox())!
    const y = box.y + box.height / 2
    await page.mouse.move(box.x + box.width / 2, y)
    await expect(readout).toContainText("USDC")
    await grid.evaluate(
      (table, shift) => {
        table.parentElement!.scrollLeft = shift
      },
      box.x + box.width / 2 - x
    )
    await expect
      .poll(async () => Math.abs((await amount.boundingBox())!.x + box.width / 2 - x))
      .toBeLessThan(1)
    await expect(readout).toHaveCount(0)
    await page.mouse.move(x, y)
    await page.evaluate(() => new Promise(requestAnimationFrame))
    await expect(readout).toHaveCount(0)
    await grid.evaluate((table) => {
      table.parentElement!.scrollLeft = 0
    })
  }
}

async function checkFrozenPair(
  page: Page,
  board: import("../src/generated/api/types.gen.ts").ResearchBoard,
  workspace: import("../src/generated/api/types.gen.ts").WorkspaceResponse
) {
  const { records, basis, revision, buyer } = frozenPair
  const [a, b] = records
  let crossed = false,
    writes = 0,
    lookups = 0
  const row = (who: typeof a, values = who) => ({
    address: who.user_id,
    name: who.user_name,
    rank: values.rank_pnl,
    pnl: values.pnl,
    volume: values.volume,
  })
  const ranked = {
    ...board,
    observed_at: basis.boards[0].observed_at,
    next_cursor: null,
    rows: [row(a), ...board.rows.slice(1, 12)],
  }
  const frame = {
    ranked,
    revision,
    basis,
    window: { page: 1, order: "seed", total: basis.additional },
    buyers: [
      buyer,
      ...Array.from({ length: 11 }, (_, i) => ({
        ...buyer,
        address: "0x" + (i + 101).toString(16).padStart(40, "0"),
      })),
    ],
  }
  let current = frame
  const walks: string[] = []
  const searches = await searchReplies(page, (cursor) => {
    if (!cursor) return current
    walks.push(cursor)
    const n = walks.length + 1
    expect(cursor).toBe(revision + ":seed:" + n)
    return {
      ...frame,
      revision: n === 3 ? "f".repeat(64) : revision,
      window: { ...frame.window, page: n },
      ranked: { ...ranked, rows: [] },
      buyers: frame.buyers.map((r, i) => ({
        ...r,
        name: "Later buyer " + i,
        address: "0x" + (i + 201).toString(16).padStart(40, "0"),
      })),
    }
  })
  let mismatch = false
  function standing(who: typeof a) {
    const item = row(who, crossed ? (who === a ? b : a) : who)
    const { next_cursor: _, ...rest } = ranked
    const { observed_at, observation_id } = who
    return {
      ...rest,
      observed_at,
      address: item.address,
      observation_id,
      rows: [item],
      projection: {
        ...standingFacts({ ...ranked, observed_at }, item, observation_id),
        ...(who === b ? { discovery: { revision, basis, buyer } } : {}),
      },
    }
  }
  await page.route("**/api/explore-wallet?*", (r) => {
    const q = new URL(r.request().url()).searchParams
    const who = records.find((rec) => rec.user_id === q.get("address"))!
    expect(q.get("discovery")).toBe(who === b ? revision : null)
    lookups++
    return r.fulfill({ json: standing(who) })
  })
  await page.route("**/api/workspace", (r) => {
    const evidence = standing(b).projection
    return r.fulfill({
      json: mismatch
        ? {
            ...workspace,
            selections: [
              {
                address: b.user_id,
                name: b.user_name,
                family: "predictions",
                revision: 1,
                visible: true,
                label: "",
                note: "Different receipt",
                saved_at: b.observed_at,
                evidence: {
                  ...evidence,
                  observation_id: "e".repeat(64),
                  discovery: { ...evidence.discovery, revision: "d".repeat(64) },
                },
              },
            ],
          }
        : workspace,
    })
  })
  await page.route("**/api/selection", (r) => {
    expect(r.request().postDataJSON().observation_id).toBe(b.observation_id)
    writes++
    return r.abort()
  })
  await page.goto("/")
  await option(page, "Data source", "Buyer research")
  await button(page, "Search once").click()
  const grid = page.getByRole("table", { name: "Traders in the sample" })
  await expect(grid).toBeVisible()
  const buyerDetails = page.getByRole("dialog", { name: "Trader details" })
  const openBuyer = grid
    .locator("tbody tr")
    .getByRole("button", { name: /^Inspect/ })
    .nth(1)
  const mark = grid.getByRole("button", { name: /^Star / }).nth(1)
  await mark.click()
  await openBuyer.click()
  await expect(buyerDetails).toBeVisible()
  await page.reload()
  await expect(grid).toBeVisible()
  await expect(mark).toHaveAttribute("aria-pressed", "true")
  const starredOnly = button(page, "Show starred traders only")
  const before = await grid.locator("tbody tr").count()
  await starredOnly.click()
  await expect(starredOnly).toHaveAttribute("aria-pressed", "true")
  await expect(grid.locator("tbody tr")).toHaveCount(1)
  await expect(grid.getByRole("button", { name: /^Star / })).toHaveAttribute("aria-pressed", "true")
  await starredOnly.press("Enter")
  await expect(starredOnly).toHaveAttribute("aria-pressed", "false")
  await expect(grid.locator("tbody tr")).toHaveCount(before)
  await button(page, "Filters").click()
  const filterDraft = page.getByRole("dialog", { name: "Filter traders" })
  await filterDraft.getByLabel("Min. markets").fill("1")
  await filterDraft.getByRole("button", { name: /^Show \d+ traders?$/ }).click()
  await button(page, "Remove filter · Min. markets 1").press("Enter")
  await expect(button(page, "Filters")).toBeFocused()
  await mark.click()
  await expect(mark).toHaveAttribute("aria-pressed", "false")
  await expect(buyerDetails).toHaveCount(0)
  await openBuyer.click()
  await expect(buyerDetails).toBeVisible()
  await buyerDetails.getByRole("button", { name: "Back to rankings" }).click()
  await expect(buyerDetails).toHaveCount(0)
  const originalSize = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(button(page, "Advanced")).toHaveAttribute("aria-pressed", "true")
  await button(page, "Standard").click()
  await expect(button(page, "Standard")).toHaveAttribute("aria-pressed", "true")
  await expect(button(page, "Differences")).toHaveCount(0)
  const infoBar = page.getByRole("region", { name: "Sample information" })
  await expect(infoBar).toBeInViewport({ ratio: 1 })
  await expect(infoBar.getByRole("button", { name: "Review buyer evidence" })).toBeInViewport({
    ratio: 1,
  })
  await expect(infoBar).toContainText("USDC")
  await expect(infoBar).toContainText("USD sim.")
  await infoBar.getByRole("button", { name: "How to read this sample" }).click()
  const guide = page.getByRole("dialog", { name: "How to read this sample" })
  await expect(guide).toContainText("observed participants")
  await expect(guide).toContainText("14 completed UTC days")
  await expect(guide).toContainText("up to 20 markets")
  await page.keyboard.press("Escape")
  await expect(guide).toHaveCount(0)
  // The guide returns to the bottom bar. Check the appearance action in the first frame.
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }))
  const scheme = await page.locator("html").evaluate((el) => getComputedStyle(el).colorScheme)
  const appearanceSwitch = page.getByRole("button", { name: /Switch to (light|dark) mode/ })
  await expect(appearanceSwitch).toHaveCount(1)
  await expect(appearanceSwitch).toBeInViewport({ ratio: 1 })
  await appearanceSwitch.click()
  await expect(page.locator("html")).toHaveCSS("color-scheme", scheme === "dark" ? "light" : "dark")
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await button(page, "Filters").click()
  const filters = page.getByRole("dialog", { name: "Filter traders" })
  await filters.getByLabel("Min. priority").fill("101")
  await expect(filters.getByRole("button", { name: "Check limits" })).toBeDisabled()
  await page.keyboard.press("Escape")
  await expect(filters).toHaveCount(0)
  const metric = page.getByRole("combobox", { name: "Visible metric" })
  await button(page, "Advanced").click()
  await expect(metric).toHaveCount(0)
  await expect(grid.locator("tbody tr").first().locator("[data-reading=realized]")).toBeVisible()
  await button(page, "Standard").click()
  const readings = grid.locator("tbody tr").first()
  await expect(readings.locator("[data-reading=realized]")).toBeVisible()
  // This sample has no copy terms. Keep all three public readings visible.
  await expect(readings.locator("[data-reading=markets]")).toBeVisible()
  await expect(readings.locator("[data-reading=active_days]")).toBeVisible()
  await expect(readings.locator("[data-reading=copy_net]")).toHaveCount(0)
  await metric.click()
  await expect(page.getByRole("listbox")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(page.locator('[role="option"]:visible')).toHaveCount(0)
  await expect(metric).toHaveAttribute("aria-expanded", "false")
  await expect(metric).toBeFocused()
  await page.keyboard.press("/")
  const localFilter = page.getByRole("textbox", { name: "Filter traders on this page" })
  await expect(localFilter).toBeFocused()
  await localFilter.press("Escape")
  await metric.click()
  await page
    .getByRole("option", {
      name: "Lifetime realized PnL · All-time Predictions · USDC",
      exact: true,
    })
    .click()
  await expect(metric.locator('[data-slot="select-value"]')).toHaveText("Lifetime · USDC")
  await page.getByRole("button", { name: /Workspace menu/ }).click()
  await page.getByRole("link", { name: "Research library", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Research library", level: 1 })).toBeVisible()
  await page.goBack()
  await expect(metric.locator('[data-slot="select-value"]')).toHaveText("Lifetime · USDC")
  await page.setViewportSize(originalSize)
  await page.goto("/")
  await expect(button(page, "Differences")).toHaveAttribute("aria-pressed", "false")
  await expect(button(page, "Advanced")).toHaveAttribute("aria-pressed", "true")
  await expect(table(page)).toBeVisible()
  await button(page, "Inspect Quasar").first().click()
  await table(page).getByRole("checkbox").nth(2).check()
  await button(page, "Differences").click()
  await expect(button(page, "Differences")).toHaveAttribute("aria-pressed", "true")
  await expect(table(page).getByRole("checkbox", { checked: true })).toHaveCount(1)
  await expect(table(page).locator("tr[aria-current=true]")).toContainText("Quasar")
  await expect(table(page).getByText("Reference").first()).toBeVisible()
  const wallet = (await table(page)
    .locator("tr[aria-current=true] [id^=inspect-]")
    .first()
    .getAttribute("id"))!.slice("inspect-".length)
  await button(page, "Find in buyer research").click()
  const term = page.getByRole("textbox", { name: "Filter traders on this page" })
  await expect(term).toHaveValue(wallet)
  await expect(grid.locator('[id="inspect-' + wallet + '"]')).toBeVisible()
  await expect(grid.locator("tbody tr")).toHaveCount(1)
  await term.press("Escape")
  await expect(grid.locator("tbody tr")).toHaveCount(frame.buyers.length + ranked.rows.length)
  await expect(grid.getByRole("columnheader")).toHaveCount(18) // selection plus 17 research columns
  const views = page.getByRole("group", { name: "Research view" })
  if (await views.isVisible())
    await expect(views.getByRole("button", { name: "All 17" })).toHaveAttribute(
      "aria-pressed",
      "true"
    )
  else await expect(page.getByRole("combobox", { name: "Research view" })).toContainText("All 17")
  await expect(button(page, "Advanced")).toHaveAttribute("aria-pressed", "true")
  await checkPinnedReadings(page, grid)
  await page.setViewportSize({ width: 1920, height: 720 })
  await button(page, "Focus table").click()
  await expect(button(page, "Exit table focus")).toBeVisible()
  await expect.poll(() => grid.evaluate((el) => el.clientWidth / innerWidth)).toBeGreaterThan(0.95)
  await expect(infoBar).toBeInViewport({ ratio: 1 })
  await expect(grid.locator("thead")).toHaveCSS("position", "sticky")
  await page.keyboard.press("Escape")
  await expect(button(page, "Focus table")).toBeFocused()
  await button(page, "Focus table").click()
  const budgetEntry = button(page, "Start with a budget")
  await budgetEntry.click()
  await expect(budgetEntry).toHaveAttribute("aria-expanded", "true")
  await expect(button(page, "Use the Predictions leaderboard")).toBeVisible()
  await expect(button(page, "Focus table")).toBeVisible()
  await budgetEntry.click()
  await expect(button(page, "Use the Predictions leaderboard")).toHaveCount(0)
  await page.setViewportSize(originalSize)
  const lifetime = grid.getByRole("columnheader", { name: "Lifetime realized PnL" })
  const sort = lifetime.getByRole("button")
  await grid.evaluate((table) => {
    table.parentElement!.scrollLeft = table.scrollWidth
  })
  await sort.focus()
  await expect
    .poll(() =>
      sort.evaluate((button) => {
        const rect = button.getBoundingClientRect()
        return button.contains(
          document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        )
      })
    )
    .toBe(true)
  await sort.press("Enter")
  await expect(lifetime).toHaveAttribute("aria-sort", "descending")
  const inspectIds = () =>
    grid.locator("tbody [id^=inspect-]").evaluateAll((nodes) => nodes.map((node) => node.id))
  const ids = await inspectIds()
  const pick = grid.getByRole("checkbox").first()
  await pick.check()
  await button(page, "Standard").click()
  await expect(pick).toBeChecked()
  expect(await inspectIds()).toEqual(ids)
  await button(page, "Advanced").click()
  await expect(pick).toBeChecked()
  expect(await inspectIds()).toEqual(ids)
  await pick.uncheck()
  await expect(lifetime).toHaveAttribute("aria-sort", "descending")
  await sort.click()
  await expect(lifetime).toHaveAttribute("aria-sort", "ascending")
  const ordered = grid.locator("tbody tr").getByRole("button", { name: /^Inspect/ })
  const nextId = await ordered.nth(1).getAttribute("id")
  await ordered.first().click()
  const inspector = page.getByRole("dialog", { name: "Trader details" })
  await inspector.getByRole("button", { name: "Next trader" }).click()
  await expect(inspector.locator("code").first()).toHaveText(nextId!.slice("inspect-".length))
  await inspector.getByRole("button", { name: "Back to rankings" }).click()
  await sort.click()
  await expect(lifetime).not.toHaveAttribute("aria-sort", /.+/)
  await option(page, "Data source", "Leaderboard")
  await expect(table(page).getByRole("checkbox", { checked: true })).toHaveCount(1)
  await expect(table(page).locator("tr[aria-current=true]")).toContainText("Quasar")
  await option(page, "Data source", "Buyer research")
  await expect(grid.getByRole("checkbox", { checked: true })).toHaveCount(0)
  expect(searches.writes).toEqual(["start"])
  const boxes = grid.getByRole("checkbox")
  await boxes.nth(1).check()
  const compare = button(page, "Compare 2 selected traders")
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    for (const i of [12, 22]) {
      await boxes.nth(i).check()
      await expect(compare).toBeInViewport({ ratio: 1 })
      expect(
        await compare.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        })
      ).toBe(true)
      await boxes.nth(i).uncheck()
    }
  }
  await button(page, "Next buyers").click()
  await expect(grid).toContainText("Later buyer 0")
  await expect(boxes).toHaveCount(12)
  await boxes.first().check()
  await expect(compare).toBeVisible()
  await boxes.first().uncheck()
  await button(page, "Next buyers").click()
  await expect(page.getByText(/Could not verify the next page/)).toBeVisible()
  await expect(grid).toContainText("Later buyer 0")
  await button(page, "Back to first sample page").click()
  await expect(boxes.nth(1)).toBeChecked()
  expect(walks).toHaveLength(2)
  await boxes.first().check()
  current = {
    ...frame,
    revision: "c".repeat(64),
    buyers: [buyer, { ...frame.buyers[1], at: "2027-01-03T00:00:00Z" }, ...frame.buyers.slice(2)],
    ranked: { ...ranked, rows: ranked.rows.slice(1) },
  }
  await button(page, "Check again").click()
  await expect(page.getByText(/buyer records withheld/)).toBeVisible()
  await expect(boxes).toHaveCount(frame.buyers.length + ranked.rows.length - 2)
  await expect(button(page, "Copy in Builder")).toHaveCount(0)
  // Same wallet, new sample. An earlier selection must never replace the inspected evidence.
  await page.route(
    "**/api/explore-wallet?*",
    (r) => {
      const query = new URL(r.request().url()).searchParams
      expect(query.get("address")).toBe(b.user_id)
      expect(query.get("discovery")).toBe(current.revision)
      return r.fulfill({ json: standing(b) })
    },
    { times: 1 }
  )
  await grid.locator('[id="inspect-' + b.user_id + '"]').click()
  await inspector.getByRole("button", { name: "Standing & public profile" }).click()
  await inspector.getByRole("button", { name: "Review wallet standing" }).click()
  await expect(inspector.getByRole("button", { name: "Retry standing" })).toBeVisible()
  await expect(
    inspector.getByRole("button", { name: /Save research|Assess this wallet/ })
  ).toHaveCount(0)
  await inspector.getByRole("button", { name: "Back to rankings" }).click()
  await compare.click()
  const sheet = page.getByRole("dialog")
  await expect(sheet).toContainText("Earlier sample")
  const review = async (who: typeof a) => {
    const item = sheet.locator('[id="choice-' + who.user_id + '"]')
    await item
      .getByRole("button", { name: /standing/i })
      .first()
      .click()
    if (crossed) {
      await expect(item).toContainText("An observation conflicts")
      await expect(
        sheet.getByRole("button", { name: /Save research|Assess this wallet/ })
      ).toHaveCount(0)
    } else {
      const expected = who.user_id === b.user_id ? "17,728.225424" : "22,053,933.752321"
      const standing = item
        .locator("div")
        .filter({ has: page.getByRole("heading", { name: /PnL standing/ }) })
        .last()
      await expect(standing).toContainText(expected)
      await expect(standing).toContainText("Rank " + who.rank_pnl)
    }
  }
  for (const who of [b, a]) await review(who)
  crossed = true
  for (const who of [b, a]) await review(who)
  crossed = false
  for (const who of [a, b]) await review(who)
  const saveButton = sheet.getByRole("button", { name: "Save research" })
  const original = await saveButton.elementHandle()
  await saveButton.click()
  const check = sheet.getByRole("button", { name: "Check saved research" })
  const notice = sheet.getByRole("alert").filter({ hasText: "Save unconfirmed" })
  async function visibleOutcome() {
    await expect(notice).toBeInViewport({ ratio: 1 })
    expect(
      await notice.evaluate((el) => {
        const range = new Range()
        range.selectNodeContents(el)
        const lines = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
        return (
          lines.length > 0 &&
          lines.every(
            (r) =>
              r.top >= 0 &&
              r.bottom <= innerHeight &&
              r.left >= 0 &&
              r.right <= innerWidth &&
              el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
          )
        )
      })
    ).toBe(true)
  }
  await expect(check).toBeFocused()
  expect(await check.evaluate((el, original) => el === original, original)).toBe(true)
  await expect(check).toBeInViewport({ ratio: 1 })
  await expect(sheet).toContainText("Save unconfirmed")
  await visibleOutcome()
  mismatch = true
  await check.click()
  await expect(sheet).toContainText("A different standing is on file")
  await visibleOutcome()
  await expect(check).toBeInViewport({ ratio: 1 })
  await expect(check).toBeEnabled()
  await expect(sheet.getByText(/Saved · revision|Retry identical bookmark/)).toHaveCount(0)
  expect([lookups, writes]).toEqual([6, 1])
}
