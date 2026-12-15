import { test, expect, type Page } from "@playwright/test"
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
  python: "3.14",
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
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
async function signals(page: Page) {
  await page.route("**/health", (route) =>
    route.fulfill({ json: { ...health, ready: true, database: "19", schema: 7 }, headers: header })
  )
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
              next_action: "Check the database.",
            },
          },
    })
  )
  await page.goto("/?tool=operations")
  await expect(page.getByRole("heading", { name: "Workspace unavailable" })).toBeVisible()
  await expect(page.getByText("Not blocked", { exact: true })).toBeVisible()
  await page.getByText("Investigate & export diagnostics").click()
  const preview = page.locator("pre")
  await expect(preview).toContainText(reference)
  const downloaded = page.waitForEvent("download")
  await button(page, "Download this diagnostic").click()
  const content = await (await downloaded).createReadStream()
  const chunks = []
  for await (const chunk of content) chunks.push(chunk)
  expect(Buffer.concat(chunks).toString()).toBe(await preview.textContent())
  bad = true
  await button(page, "Refresh status").click()
  await expect(page.getByRole("heading", { name: "Readiness unknown" })).toBeVisible()
  await expect(page.locator("body")).not.toContainText("PRIVATE-MARKER")
  await expect(preview).not.toContainText(reference)
})

test("empty backup request verifies actual bytes before offering a file", async ({ page }) => {
  await signals(page)
  const bytes = Buffer.from("-- Dedicated synthetic transfer fixture")
  const digest = createHash("sha256").update(bytes).digest("hex")
  let kind = "short"
  let count = 0
  await page.route("**/operations/backup", async (route) => {
    expect(route.request().method()).toBe("POST")
    expect(route.request().postDataBuffer()).toBeNull()
    count++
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
  await page.getByText("Private backup", { exact: true }).click()
  const save = button(page, "Download verified file")
  for (const sample of ["short", "large", "corrupt", "json"]) {
    kind = sample
    const response = page.waitForResponse("**/operations/backup")
    await button(page, "Receive and verify backup").click()
    await response
    await expect(page.getByText(/Transfer could not be verified/)).toBeVisible()
    await expect(save).toHaveCount(0)
  }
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
  expect(count).toBe(5)
})

const pages = {
  discovery: "Trader discovery",
  library: "Research library",
  wallets: "Public wallets",
  builder: "Strategy Builder",
  independent: "Independent Shadow",
  shared: "Forward & Replay",
  operations: "Application ready",
  settings: "Settings",
}
for (const width of [1440, 375])
  test("all workspace destinations remain readable and usable at " + width, async ({ page }) => {
    test.setTimeout(80000)
    expect(destinations.map((d) => d.id).sort()).toEqual(Object.keys(pages).sort())
    await page.setViewportSize({ width, height: 900 })
    await signals(page)
    for (const [path, json] of Object.entries({
      runs: { runs: [], next_cursor: null },
      "joint-list": { accounts: [], next_cursor: null },
      watched: { wallets: [] },
    }))
      await page.route("**/api/" + path + "*", (route) => route.fulfill({ json }))
    await page.goto("/")
    const menu = page.getByRole("button", { name: /Workspace menu/ })
    const phone = width === 375
    if (phone) await menu.click()
    for (const { id, label } of destinations) {
      const nav = phone
        ? page.getByRole("dialog")
        : page.getByRole("navigation", { name: "Workspace" })
      const link = nav.getByRole("button", { name: new RegExp(label, "i") })
      const caption = link
        .locator("span")
        .getByText(label, { exact: true })
        .or(link.getByText(label, { exact: true }))
      await expect(link).toBeVisible()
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
      if (phone && id === "wallets") {
        await caption.evaluate((el) => (el.style.opacity = "0"))
        await expect(link).toHaveAccessibleName(label)
        expect(await readable()).toBe(false)
        await caption.evaluate((el) => el.style.removeProperty("opacity"))
      }
      await link.click()
      if (phone) await expect(page.getByRole("dialog")).toHaveCount(0)
      await expect(
        page.getByRole("heading", { level: 1, name: pages[id], exact: true })
      ).toBeVisible()
      await expect(page).toHaveTitle(label + " · PolySia")
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width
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
      if (phone) await menu.click()
      await expect(link).toHaveAttribute("aria-current", "page")
    }
    if (phone) {
      await page.keyboard.press("Escape")
      await expect(menu).toBeFocused()
    }
  })
