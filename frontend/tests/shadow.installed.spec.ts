import { writeFileSync } from "node:fs"
import { captureDiagnostics, test, expect, type Locator, type Page, type Request } from "./owner.ts"
import type { AccountBalance } from "../src/generated/api/types.gen.ts"
import { status200 as periodSchema } from "../src/generated/checks/jointPeriod.validator.js"
import { substitute } from "./substitution.ts"
import { AxeBuilder } from "@axe-core/playwright"

import { checkDestinations, shadowTasks, interruptedHistory } from "./destinations.ts"
checkDestinations(shadowTasks, "shadow")

async function resolveWallet(page: Page, fixed?: string) {
  await page.route("**/api/resolve-wallet?*", (route) => {
    const address = fixed ?? new URL(route.request().url()).searchParams.get("address")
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
}

async function independentDownload(page: Page, scope: "lifetime" | "period") {
  const file = page.waitForEvent("download")
  await page
    .getByRole("button", { name: "Download independent-" + scope + " JSON", exact: true })
    .click()
  const { readFile } = await import("node:fs/promises")
  return JSON.parse(await readFile(await (await file).path(), "utf8"))
}

async function selectMembers(page: Page, first: string, second: string) {
  const box = (n: number) => page.getByRole("combobox", { name: "Member " + n })
  await box(1).press("Enter")
  const option = (id: string) => page.getByRole("option").filter({ hasText: id })
  await expect(option(first)).toBeEnabled()
  await option(first).click()
  await expect(box(1)).toContainText(first)
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await box(2).click()
  await expect(option(first)).toBeDisabled()
  await option(second).click()
  await expect(box(2)).toContainText(second)
  await expect(page.getByRole("listbox")).toHaveCount(0)
}

async function checkDisconnect(page: Page, shared: boolean) {
  const endpoint = shared ? "/api/joint-report?" : "/api/run-export?"
  const control = page
    .getByRole("button", {
      name: shared ? /^(Start monitoring|Pause member .*)$/ : /^Pause entries$/,
    })
    .first()
  await expect(control).toBeEnabled()
  const traffic: string[] = []
  const track = (request: Request) => {
    if (request.method() !== "GET" || request.url().includes(endpoint))
      traffic.push(request.method())
  }
  page.on("request", track)
  const status = page.getByRole("status").filter({ hasText: /Offline. Reconnect to verify/ })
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

test("Wallets on a normal installation preserves public watching without a read grant", async ({
  page,
}) => {
  const writes: string[] = []
  await page.goto("/?tool=wallets")
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
  })
  await page.clock.install()
  let reads = 0
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/connections") reads++
  })
  const denied = page.waitForResponse("**/api/connections")
  await page.getByRole("button", { name: "Check account access" }).click()
  const response = await denied
  expect(response.status()).toBe(403)
  expect((await response.json()).diagnostic.reason).toBe("account_unsupported")
  await expect(page.getByRole("heading", { name: "Private access unavailable" })).toBeVisible()
  const section = page.getByRole("region", { name: "Account permission" })
  await expect(section.getByText(/pUSD|Allow simulated/)).toHaveCount(0)
  await page.clock.fastForward(5100)
  await page.clock.fastForward(5100)
  expect(reads).toBe(1)
  await page.getByRole("button", { name: "Hide account details" }).click()
  const reopen = page.waitForResponse("**/api/connections")
  await page.getByRole("button", { name: "Check account access" }).click()
  await reopen
  expect(reads).toBe(2)
  await page.route(
    "**/api/connections",
    async (route) => {
      const reply = await route.fetch()
      const json = await reply.json()
      json.diagnostic.reason = "rejected"
      await route.fulfill({ response: reply, json })
    },
    { times: 1 }
  )
  await section.getByRole("button", { name: "Check availability" }).click()
  await expect(section.getByText(/Access denied/)).toBeVisible()
  await page.clock.fastForward(5100)
  await expect(section.getByRole("heading", { name: "Private access unavailable" })).toBeVisible()
  expect(reads).toBe(4)
  await section.getByRole("button", { name: /View public wallets/ }).click()
  await expect(page.getByRole("heading", { name: "Public wallets" })).toBeFocused()
  await expect(page.getByLabel("Public signer or profile address")).toBeEditable()
  expect(writes).toEqual([])
})

test.describe("shared draft choice", () => {
  test("a portal cannot choose a blocked member or dispatch while the form is locked", async ({
    page,
  }) => {
    const writes: string[] = []
    page.on("request", (r) => {
      if (r.method() === "POST") writes.push(r.url())
    })
    await page.goto("/?tool=shared")
    const first = page.getByRole("combobox", { name: "Member 1" })
    const second = page.getByRole("combobox", { name: "Member 2" })
    const member = (n: number) => page.getByRole("option").filter({ hasText: "b17b5d99461" + n })
    // Disabled options ignore pointer events. Witness a real press within the
    // rendered option bounds after positioning, even when the popup receives it.
    const clickMember = async (index: number, disabled = false) => {
      const row = member(index)
      await row.evaluate(async (el) => {
        const popup = el.closest('[data-slot="select-content"]')!
        await Promise.all(popup.getAnimations().map((animation) => animation.finished))
      })
      await row.scrollIntoViewIfNeeded()
      const press = await row.evaluateHandle((el) => {
        const observed = { inside: false }
        document.addEventListener(
          "pointerdown",
          (event) => {
            const { left, right, top, bottom } = el.getBoundingClientRect()
            observed.inside =
              el.closest('[data-slot="select-content"]')!.contains(event.target as Node) &&
              event.clientX >= left &&
              event.clientX < right &&
              event.clientY >= top &&
              event.clientY < bottom
          },
          { capture: true, once: true }
        )
        return observed
      })
      await row.click({ force: disabled })
      expect(await press.jsonValue()).toEqual({ inside: true })
      await press.dispose()
    }
    await expect(first).toContainText("Choose a saved draft")
    await first.click()
    await expect(page.getByRole("option").filter({ hasText: "Harbor" }).first()).toBeDisabled()
    await expect(member(0)).toBeEnabled()
    await expect(page.locator("fieldset").getByRole("option")).toHaveCount(0)
    await clickMember(0)
    await expect(first).toContainText("b17b5d994610")
    await expect(page.getByRole("listbox")).toHaveCount(0)
    await second.press("Enter")
    await expect(member(0)).toBeDisabled()
    await expect(member(1)).toBeEnabled()
    await clickMember(0, true)
    await expect(second).toContainText("Choose a saved draft")
    await expect(first).toContainText("b17b5d994610")
    expect(writes).toEqual([])
    await page.context().setOffline(true)
    await expect(second).toBeDisabled()
    await expect(member(1)).toBeDisabled()
    await clickMember(1, true)
    await page.keyboard.press("Enter")
    await expect(second).toContainText("Choose a saved draft")
    await expect(first).toContainText("b17b5d994610")
    expect(writes).toEqual([])
    await page.keyboard.press("Escape")
    await page.context().setOffline(false)
    await expect(second).toBeEnabled()
    await expect(page.getByRole("listbox")).toHaveCount(0)
    await second.click()
    await clickMember(1)
    await expect(page.getByRole("listbox")).toHaveCount(0)
    await expect(second).toContainText("b17b5d994611")
    const amount = page.getByLabel("Shared cash")
    await amount.fill("11.00")
    for (const width of [1024, 944, 900, 320]) {
      await page.setViewportSize({ width, height: 768 })
      await expect(amount).toBeFocused()
      await expect(amount).toHaveValue("11.00")
      await expect(first).toContainText("b17b5d994610")
      await expect(second).toContainText("b17b5d994611")
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width
      )
    }
    expect(writes).toEqual([])
  })
})

test("read-only alternate composition follows the shared button variant and posted quantities", async ({
  page,
}, info) => {
  const id = "9a0a9c11-30ba-426f-8fd9-2424b6c50003"
  const url = "/api/joint-report?shared_account_id=" + id
  const initial = await (await page.request.get(url)).json()
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url())
  })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  let original: string | undefined
  for (const probe of [false, true, false]) {
    await substitute(page, info, "statement", probe)
    await button("Execution record").click()
    const report = page.getByRole("article")
    await expect(report).toContainText("Shared Forward · Shadow")
    await expect(report).toContainText("5 of 12.69 bought · 7.69 canceled")
    await expect(report).toContainText(
      "Available now · " + initial.shared_spendable_usd + " simulated USD"
    )
    await expect(report).toContainText("−1.9695 simulated USD including 0.019500 USD fee")
    await expect(report).toContainText("Monitoring off")
    await expect(report.getByText(/Entries paused/)).toHaveCount(2)
    for (const name of ["Overview", "Record identity"])
      await expect(button(name)).toHaveCSS("text-decoration-line", probe ? "underline" : "none")
    await expect(button("Execution record")).toHaveCSS("text-decoration-line", "none")
    await button("Activity").focus()
    await button("Activity").press("ArrowRight")
    await expect(button("Access")).toBeFocused()
    await button("Access").press("Space")
    await expect(report).toContainText("No submission rights")
    // Resolve the intended theme color independently of the animated toggle.
    // Wait for that exact result instead of sampling a transition frame.
    const expected = await button("Access").evaluate(
      (el, token) => {
        const sample = document.createElement("span")
        sample.style.backgroundColor = "var(" + token + ")"
        el.append(sample)
        const value = getComputedStyle(sample).backgroundColor
        sample.remove()
        return value
      },
      probe ? "--picked" : "--surface"
    )
    expect(expected).not.toBe("rgba(0, 0, 0, 0)")
    if (probe) expect(expected).not.toEqual(original)
    else original = expected
    await expect(button("Access")).toHaveAttribute("aria-pressed", "true")
    await expect(button("Access")).toHaveCSS("background-color", expected)
    await expect(button("Activity")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)")
    await expect(button("Live")).toBeDisabled()
    await page.unrouteAll({ behavior: "wait" })
  }
  expect(writes).toEqual([])
  expect(await (await page.request.get(url)).json()).toEqual(initial)
  await page.goto("/?tool=shared")
  await expect(page.getByRole("heading", { name: "Forward & Replay" })).toBeVisible()
  await expect(button("Execution record")).toHaveCount(0)
})

test("five independent runs separate source, interruption and gap and restore the chosen row", async ({
  page,
}) => {
  const id = "f63bc09c-bf4f-4696-9dc8-7fd382fc48ae"
  type Directory = import("../src/generated/api/types.gen.ts").RunDirectoryV1Schema
  const rows: Directory["runs"] = []
  let cursor: string | null = null
  do {
    const response = await page.request.get("/api/runs", { params: cursor ? { cursor } : {} })
    const data: Directory = await response.json()
    rows.push(...data.runs)
    cursor = data.next_cursor
  } while (cursor && (!rows.some((r) => r.id === id) || rows.length < 5))
  const gap = rows.find((r) => r.id === id)!
  expect(gap).toMatchObject({ paused: true, gap: true, name: "Replay", source: "public" })
  const others = rows.filter((r) => r.id !== id).slice(0, 4)
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url())
  })
  await page.route("**/api/runs", (r) =>
    r.fulfill({
      json: {
        runs: [{ ...gap, interrupted_ms: gap.last_poll_ms ?? gap.started_ms }, ...others],
        next_cursor: null,
      },
    })
  )
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/?tool=independent")
  const filter = page.getByLabel("Filter this page")
  await expect(filter).toHaveAttribute("placeholder", /Name, run ID or wallet/)
  const runs = page.locator('button[id^="row-"]')
  await expect(runs).toHaveCount(5)
  await page.evaluate(() => document.fonts.ready)
  expect(
    await runs.evaluateAll((rows) =>
      rows.every((r) => {
        const { height, top, bottom } = r.getBoundingClientRect()
        return (
          height >= 44 && top >= 0 && bottom <= innerHeight && r.clientWidth >= r.scrollWidth - 1
        )
      })
    )
  ).toBe(true)
  for (const row of [gap, ...others])
    await expect(page.locator("#row-" + row.id)).toContainText(row.id)
  const selected = page.locator("#row-" + id)
  await expect(selected).toHaveAccessibleName(
    /Replay.*Public reading.*Entries paused.*Read interrupted.*Coverage gap/
  )
  await filter.fill(id.slice(0, 12))
  await expect(runs).toHaveCount(1)
  await selected.press("Enter")
  await expect(page.getByText("Independent Shadow · Simulation only")).toBeVisible()
  await page.getByRole("button", { name: "Back to simulations" }).press("Enter")
  await expect(selected).toBeFocused()
  await expect(selected).toBeInViewport({ ratio: 1 })
  await expect(filter).toHaveValue(id.slice(0, 12))
  await page.setViewportSize({ width: 620, height: 720 })
  await expect(selected).toBeFocused()
  await expect(selected).toBeInViewport({ ratio: 1 })
  await expect(filter).toHaveValue(id.slice(0, 12))
  expect(writes).toEqual([])
})

test("a partial purchase remains visible through resize and a canceled monitoring review", async ({
  page,
}) => {
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST") writes.push(r.url())
  })
  await page.goto("/?tool=shared")
  const filter = page.getByLabel("Shared account ID")
  const forward = "9a0a9c11-30ba-426f-8fd9-2424b6c50003"
  await filter.fill(forward)
  const row = page
    .getByRole("button", { name: /^Forward · Breakwater r1/ })
    .filter({ hasText: forward })
  // CI also has later accounts from the installed backend exercises. The filter
  // is deliberately page-local. Follow only the server's published continuation.
  const next = page.getByRole("button", { name: "Next page", exact: true })
  await expect(row.or(next).first()).toBeVisible()
  while (!(await row.count()) && (await next.isEnabled())) {
    const response = page.waitForResponse((r) => r.url().includes("/api/joint-list?"))
    await page.keyboard.press("Tab")
    const previous = page.getByRole("button", { name: "Previous page", exact: true })
    const clear = page.getByRole("button", { name: "Clear filter", exact: true })
    if (await previous.isEnabled()) {
      if (await clear.isVisible()) {
        await expect(clear).toBeFocused()
        await page.keyboard.press("Tab")
      }
      await expect(previous).toBeFocused()
    } else {
      await expect(page.getByRole("button", { name: "Open account", exact: true })).toBeFocused()
      await page.keyboard.press("Tab")
      await expect(page.getByRole("button", { name: "New simulation", exact: true })).toBeFocused()
      if (await clear.isVisible()) {
        await page.keyboard.press("Tab")
        await expect(clear).toBeFocused()
      }
    }
    await page.keyboard.press("Tab")
    await expect(next).toBeFocused()
    await page.keyboard.press("Enter")
    expect((await response).status()).toBe(200)
    await expect(page.getByText("Reading accounts…")).toHaveCount(0)
    await expect(page.getByRole("status").filter({ hasText: /matching accounts/ })).toBeFocused()
    if (await row.count()) {
      await page.keyboard.press("Tab")
      await expect(row).toBeFocused()
    }
  }
  await expect(row).toContainText("Monitoring off")
  await row.press("Enter")
  await expect(page.getByRole("heading", { name: /Shared Forward.*Breakwater r1/ })).toBeFocused()
  const fill = page.getByRole("heading", { name: "5 of 12.69 bought · 7.69 canceled" })
  const trigger = page.getByRole("button", { name: "Start monitoring", exact: true })
  for (const width of [1920, 1440, 1024, 320]) {
    await page.setViewportSize({
      width,
      height: width === 1920 ? 1080 : width === 1024 ? 768 : 900,
    })
    await expect(fill).toBeVisible()
    await expect(page.getByText("8.030500", { exact: true })).toBeVisible()
    await expect(page.getByText("Both entries paused", { exact: true })).toBeVisible()
    await expect(fill.locator("..")).toContainText("Cash change −1.9695 simulated USD")
    await expect(fill.locator("..")).toContainText("5.00 shares held now")
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width
    )
  }
  await page.setViewportSize({ width: 320, height: 568 })
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"))
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  expect(
    await page.getByText("8.030500", { exact: true }).evaluate((el) => el.getClientRects().length)
  ).toBe(1)
  await page.evaluate(() => document.documentElement.style.removeProperty("font-size"))
  await trigger.press("Enter")
  const review = page.getByRole("heading", { name: /Start monitoring/ })
  await expect(review).toBeFocused()
  await expect(review).toBeInViewport()
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect(review).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(trigger).toBeFocused()
  for (const focused of ["confirm", "cancel"]) {
    await page.setViewportSize({ width: 320, height: 568 })
    await trigger.click()
    await expect(review).toContainText("Shadow Forward")
    await expect(review.locator("..")).toContainText("Breakwater r1 + Breakwater r1")
    const confirm = page.getByRole("button", { name: "Confirm change" })
    await page.keyboard.press("Tab")
    await expect(confirm).toBeFocused()
    const action =
      focused === "confirm" ? confirm : page.getByRole("button", { name: "Cancel", exact: true })
    if (focused === "cancel") await page.keyboard.press("Tab")
    await expect(action).toBeFocused()
    await page.context().setOffline(true)
    await expect(confirm).toBeDisabled()
    await expect(action).toBeFocused()
    await expect(action).toBeInViewport({ ratio: 1 })
    if (focused === "confirm") {
      await page.keyboard.press("Enter")
      await page.keyboard.press("Space")
    }
    await expect(review.locator("..")).toContainText("Current account unverified")
    await expect(review.locator("..")).toContainText("Occupancy unknown")
    await page.keyboard.press("Escape")
    await expect(review).toHaveCount(0)
    await expect(page.getByRole("heading", { name: /Shared Forward.*Breakwater r1/ })).toBeFocused()
    await page.context().setOffline(false)
    await expect(trigger).toBeEnabled()
  }
  await page.getByRole("button", { name: "Back to shared accounts" }).click()
  await expect(filter).toHaveValue(forward)
  await expect(row).toBeFocused()
  expect(writes).toEqual([])
})

test("a restored snapshot without the linked run cannot turn a review into a new start", async ({
  page,
}) => {
  const id = "550abb4a-116e-49b6-9f8b-b47e7987e921"
  const row = page.getByRole("group", { name: new RegExp(id) })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST" && !r.url().endsWith("/api/entry-example"))
      writes.push(new URL(r.url()).pathname)
  })
  await page.goto("/?tool=builder")
  await row.getByText("Reopen").click()
  const name = page.getByLabel("Draft name")
  await page.setViewportSize({ width: 620, height: 844 })
  await name.fill("Retained local edit")
  await page.route("**/api/draft", (route) => route.abort("connectionreset"))
  await button("Preview draft").click()
  await button("Save inactive draft").click()
  await expect(button("Check saved draft")).toBeEnabled()
  await expect(button("Retry same draft")).toHaveCount(0)
  await expect(button("Save inactive draft")).toBeDisabled()
  await row.getByText("Review Shadow").click()
  const find = button("Find existing simulation")
  await expect(find).toBeEnabled()
  await find.focus()
  await expect(find).toBeFocused()
  await page.route("**/api/workspace", async (route) => {
    const response = await route.fetch()
    const snapshot: import("../src/generated/api/types.gen.ts").WorkspaceResponse =
      await response.json()
    const saved = snapshot.drafts.find((d) => d.id === id)!
    saved.edit_base = (saved.edit_base[0] === "f" ? "e" : "f").repeat(64)
    snapshot.linked_runs = snapshot.linked_runs.filter((link) => link.draft_id !== id)
    await route.fulfill({ response, json: snapshot })
  })
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(page.getByRole("region", { name: "Shadow review" })).toContainText(
    "Review no longer verified"
  )
  await expect(button("Create Shadow simulation")).toHaveCount(0)
  await expect(button("Find existing simulation")).toHaveCount(0)
  await expect(name).toHaveValue("Retained local edit")
  await expect(button("Save inactive draft")).toBeDisabled()
  await expect(page.getByText(/Closing this tab loses unsaved edits/)).toBeVisible()
  await expect(button("Retry same draft")).toHaveCount(0)
  await expect(button("Check saved draft")).toBeEnabled()
  const recovery = page.getByRole("link", { name: "open Builder in a fresh tab" })
  await expect(recovery).toBeFocused()
  await expect(recovery).toBeInViewport()
  // A scoped settings receipt cannot verify an unrelated draft or its missing run.
  const snapshot = await (await page.request.get("/api/workspace")).json()
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "GET") return route.continue()
    const body = route.request().postDataJSON()
    expect(Object.keys(body.preferences)).toEqual(["time_zone"])
    return route.fulfill({
      json: {
        period: snapshot.period,
        preferences: { ...snapshot.preferences, ...body.preferences },
        revision: body.revision + 1,
      },
    })
  })
  const menu = page.getByRole("button", { name: /Workspace menu/ })
  await menu.click()
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  const zone = page.getByLabel("Time zone · IANA")
  await zone.fill((await zone.inputValue()) === "UTC" ? "Europe/Helsinki" : "UTC")
  await button("Save defaults").click()
  await expect(page.getByText(/Saved. Confirmed revision/)).toBeVisible()
  await menu.click()
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await expect(recovery).toBeVisible()
  await expect(name).toHaveValue("Retained local edit")
  await expect(find).toHaveCount(0)
  await expect(button("Create Shadow simulation")).toHaveCount(0)
  await expect(button("Retry same draft")).toHaveCount(0)
  await expect(button("Save inactive draft")).toBeDisabled()
  const opened = page.context().waitForEvent("page")
  await recovery.press("Enter")
  const fresh = await opened
  const saved = fresh.getByRole("group", { name: new RegExp(id) })
  await saved.getByText("Review Shadow").click()
  await expect(fresh.getByRole("button", { name: "Find existing simulation" })).toBeEnabled()
  await fresh.close()
  await button("Cancel").press("Enter")
  await expect(recovery).toBeFocused()
  await expect(recovery).toBeInViewport()
  await expect(name).toHaveValue("Retained local edit")
  expect(writes).toEqual(["/api/preview", "/api/draft", "/api/preview", "/api/settings"])
})

test("saved work, frozen cash decision and both interrupted activations", async ({ page }) => {
  expect(process.env.POLYSIA_TEST_EFFECTS).toBe("1")
  const primary = "550abb4a-116e-49b6-9f8b-b47e7987e921"
  const other = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
  const row = (id: string) => page.getByRole("group", { name: new RegExp(id) })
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
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await row(primary).getByText("Reopen").click()
  await page.getByLabel("Draft name").fill("PRIVATE-TEST-MARKER")
  const link = row(primary).getByRole("button", { name: /View Shadow/ })
  await page.setViewportSize({ width: 1280, height: 720 })
  await link.press("Enter")
  for (const [width, height] of [
    [1280, 720],
    [1440, 900],
    [1024, 768],
    [320, 900],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole("heading", { name: /Harbor.*Frozen revision 1/ })).toBeVisible()
    await expect(page.locator("p > bdi").filter({ hasText: /^2[.]000400$/ })).toBeVisible()
    await expect(
      page.locator("dd").filter({ hasText: /^4[.]00 USD$/, visible: true })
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
    if (width === 1440 || width === 320) {
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze()
        ).violations
      ).toEqual([])
    }
  }
  await button("Back to Builder").click()
  await expect(link).toBeFocused()
  await expect(page.getByLabel("Draft name")).toHaveValue("PRIVATE-TEST-MARKER")
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect(link).toBeFocused()
  expect(writes).toEqual([])
  for (const [id, label, monitor] of [
    [other, "Create Shadow simulation", "Monitoring off"],
    [primary, "Find existing simulation", "Monitoring requested"],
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

test("first read and restored controls require journal evidence before use", async ({ page }) => {
  const workspace = await (await page.request.get("/api/workspace")).json()
  const run = workspace.linked_runs.find(
    (link: { draft_id: string }) => link.draft_id === "550abb4a-116e-49b6-9f8b-b47e7987e921"
  ).run_id
  const actual = await (await page.request.get("/api/run-export", { params: { run } })).json()
  expect(actual.state).toMatchObject({ supervised: true, paused: false, last_poll_ms: null })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const inject = (json: typeof actual) =>
    page.route("**/api/run-export?*", (r) => r.fulfill({ json }), { times: 1 })
  const failure = page.getByText(/export snapshot conflicts/)
  // Exercise the journal evidence rendered inside the selected row.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/?tool=independent")
  await page.getByLabel("Filter this page").fill(run)
  for (const [i, change] of [
    { supervised: false },
    { paused: true },
    { generation: actual.state.generation + 1 },
    { last_poll_ms: actual.state.cursor_ms },
    { floor_ms: actual.state.floor_ms + 1 },
    { recovered_ms: actual.state.floor_ms + 1 },
  ].entries()) {
    const bad = structuredClone(actual)
    Object.assign(bad.state, change)
    if (bad.state.paused) bad.entry_capacity.hold = "paused"
    await inject(bad)
    const read = page.waitForResponse((r) => r.url().includes("run-export?"))
    await (i ? button("Retry") : page.locator("#row-" + run)).click()
    await (await read).finished()
    await expect(failure).toBeVisible()
    await expect(button("Download independent-lifetime JSON")).toHaveCount(0)
    await expect(button("Pause entries")).toHaveCount(0)
    await expect(page.getByText("Monitoring off", { exact: true })).toHaveCount(0)
  }
  await button("Retry").click()
  await expect(button("Pause entries")).toBeEnabled()
  const resumeDisplay = button("Resume journal updates")
  const pauseDisplay = button("Pause journal updates")
  const held = page.getByText("Display paused · This affects the list only")
  await expect(held).toBeVisible()
  const stamp = new Date(actual.journal.at(-1).occurred_ms).toISOString()
  await expect(page.locator("main ol time").first()).toHaveText(
    stamp.replace("T", " ").replace("Z", " UTC")
  )
  await resumeDisplay.press("Enter")
  await expect(held).toHaveCount(0)
  await expect(pauseDisplay).toBeFocused()
  await pauseDisplay.press("Space")
  await expect(resumeDisplay).toBeFocused()
  await resumeDisplay.press("Space")
  const evidence = page
    .locator("main ol")
    .getByRole("button", { name: "Original evidence", exact: true })
  await evidence.press("Enter")
  await expect(resumeDisplay).toBeVisible()
  await expect(page.locator("main ol pre")).toContainText('"seq": ' + actual.journal.at(-1).seq)
  await expect(held).toBeVisible()
  await expect(page.getByText(/Journal · Through/)).toContainText(
    stamp.replace("T", " ").replace("Z", " UTC")
  )
  await expect(button("Pause entries")).toBeEnabled()
  expect(await independentDownload(page, "lifetime")).toEqual(actual)

  const restored = structuredClone(actual)
  const generation = actual.state.generation + 1
  const last = actual.journal.at(-1)
  restored.control_version = "d".repeat(64)
  restored.latest_decision = {
    kind: "restored_paused",
    occurred_ms: last.occurred_ms + 1,
    evidence: { generation, pending: null },
  }
  restored.journal.push({ ...restored.latest_decision, seq: last.seq + 7 })
  Object.assign(restored.state, { supervised: false, generation, paused: true, gap: true })
  restored.entry_capacity.hold = "gap"
  await inject(restored)
  await button("Refresh").click()
  await expect(button("Resume entries")).toBeEnabled()
  await expect(page.getByText("Monitoring off", { exact: true })).toBeVisible()
  await expect(resumeDisplay).toHaveCount(0)
  await expect(pauseDisplay).toHaveCount(0)
  await expect(button("Show latest activity")).toBeVisible()
  await expect(held).toHaveCount(0)
  await expect(page.locator("main ol pre")).toContainText('"seq": ' + last.seq)
  expect(await independentDownload(page, "lifetime")).toEqual(restored)
  const bad = structuredClone(restored)
  bad.state.last_poll_ms = last.occurred_ms
  await inject(bad)
  await button("Refresh").click()
  await expect(failure).toBeVisible()
  await expect(button("Resume entries")).toBeDisabled()
  await expect(button("Start monitoring")).toBeDisabled()
  expect(await independentDownload(page, "lifetime")).toEqual(restored)
})

test("retain verified cash and focus when evidence, dates or the connection fail", async ({
  page,
}) => {
  const workspace = await (await page.request.get("/api/workspace")).json()
  const run = workspace.linked_runs.find(
    (link: { draft_id: string }) => link.draft_id === "550abb4a-116e-49b6-9f8b-b47e7987e921"
  ).run_id
  await page.clock.install()
  await page.goto("/")
  await page.getByRole("link", { name: "Independent", exact: true }).click()
  const filter = page.getByLabel("Filter this page")
  await filter.fill(run)
  const open = page.locator("#row-" + run)
  await open.click()
  await expect(page).toHaveTitle("Independent · PolySia")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const cash = page.locator("p > bdi").filter({ hasText: /^2[.]000400$/ })
  await expect(cash).toBeVisible()
  const lifetime = await independentDownload(page, "lifetime")
  expect(lifetime).toEqual(
    await (await page.request.get("/api/run-export", { params: { run } })).json()
  )
  for (const field of [
    "draft",
    "amount",
    "capacity",
    "approvals",
    "hold",
    "fee_usd",
    "settled_cash_usd",
  ]) {
    await page.route(
      "**/api/run-export?*",
      async (route) => {
        const json = await (await route.fetch()).json()
        if (field === "draft") json.config.draft.id = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
        else if (field === "fee_usd" || field === "settled_cash_usd")
          json.journal.find((r: { kind: string }) => r.kind === "matched").evidence[field] =
            "0.000000"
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
    if (field === "fee_usd" || field === "settled_cash_usd")
      expect(await independentDownload(page, "lifetime")).toEqual(lifetime)
    await expect(page.getByText(/Last verified available cash/)).toBeVisible()
    await button("Retry").click()
    await expect(page.getByText(/Showing the last verified page/)).toHaveCount(0)
  }
  await checkDisconnect(page, false)
  await expect(cash).toBeVisible()
  await page.setViewportSize({ width: 620, height: 844 })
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
  await from.fill("2026-12-14")
  const actual = page.waitForResponse(
    (r) => r.url().includes("run-export?") && r.url().includes("from=")
  )
  await button("Show period").click()
  let served = await (await actual).json()
  await expect(page.getByText(/Opening cash 6.00.*Closing cash 2.000400/)).toBeVisible()
  expect(await independentDownload(page, "period")).toEqual(served)
  expect(served.period.journal_through_seq).toBe(lifetime.journal.at(-1).seq)
  const reads: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.pathname === "/api/run-export")
      reads.push(url.searchParams.has("from") ? "period" : "lifetime")
  })
  await page.clock.fastForward(31000)
  await expect(button("Lifetime")).toBeVisible()
  expect(reads).toEqual([])
  expect(served.observations[0].event.source_ms).toBe(Date.parse("2026-12-13T23:59:59.995Z"))
  await page
    .getByRole("button", {
      name: /Order checked.*Filled · 7[.]92 bought · Cash after trade check 2[.]000400/,
    })
    .click()
  const evidence = page.getByRole("listitem").filter({ hasText: "Order checked" })
  await expect(evidence).toContainText("Outcome 8011")
  await expect(evidence).toContainText("2026-12-14 00:00:00.005 UTC")
  await expect(evidence).not.toContainText("Outcome 8012")
  for (const field of [
    "spendable_usd",
    "reserved_usd",
    "fees",
    "supervised",
    "paused",
    "gap",
  ] as const) {
    const bad = structuredClone(served)
    if (field === "fees") bad.snapshot_at_export.state.fees = "0.000000"
    else if (field === "supervised") bad.snapshot_at_export.state.supervised = false
    else if (field === "paused" || field === "gap") {
      bad.snapshot_at_export.state[field] = true
      bad.snapshot_at_export.entry_capacity.hold = field
    } else bad.period.closing[field] = field === "reserved_usd" ? "1.000000" : "999.000000"
    await page.route("**/api/run-export?*", (r) => r.fulfill({ json: bad }), { times: 1 })
    const response = page.waitForResponse((r) => r.url().includes("from=2026-12-14"))
    await button("Refresh").click()
    await (await response).finished()
    await expect(
      page.getByText(
        field.endsWith("_usd") ? /period totals do not match/ : /export snapshot conflicts/
      )
    ).toBeVisible()
    await expect(page.getByText("Monitoring requested")).toBeVisible()
    await expect(page.getByText(/Entries enabled · No poll on record/)).toBeVisible()
    expect(await independentDownload(page, "period")).toEqual(served)
  }
  const recovered = page.waitForResponse((r) => r.url().includes("from=2026-12-14"))
  await button("Retry").click()
  served = await (await recovered).json()
  await expect(page.getByText(/Showing the last verified page/)).toHaveCount(0)
  expect(await independentDownload(page, "period")).toEqual(served)
  // An attempt can start without posting to the journal or changing control eligibility.
  const attempting = structuredClone(served)
  attempting.snapshot_at_export.state.last_attempt_ms =
    attempting.snapshot_at_export.state.cursor_ms + 1
  await page.route("**/api/run-export?*from=*", (r) => r.fulfill({ json: attempting }), {
    times: 1,
  })
  const updating = page.waitForResponse((r) => r.url().includes("from=2026-12-14"))
  await button("Refresh").click()
  await (await updating).finished()
  await expect(page.getByText(/Available at export/)).toBeVisible()
  expect(await independentDownload(page, "period")).toEqual(attempting)
  served = attempting
  const twoDays = (url: URL) =>
    url.pathname === "/api/run-export" &&
    url.searchParams.get("from") === "2026-12-13" &&
    url.searchParams.get("through") === "2026-12-14"
  for (const field of ["gross_usd", "settled_cash_usd"]) {
    await page.route(
      twoDays,
      async (route) => {
        const bad = await (
          await route.fetch({
            headers: { ...route.request().headers(), connection: "close" },
            maxRetries: 0,
          })
        ).json()
        bad.journal.find((r: { kind: string }) => r.kind === "matched").evidence[field] =
          "999.000000"
        await route.fulfill({ json: bad })
      },
      { times: 1 }
    )
    await from.fill("2026-12-13")
    // Both corruptions have the same diagnostic. Wait for this read before inspecting it.
    const attempted = page.waitForResponse((response) => twoDays(new URL(response.url())))
    await button(field === "gross_usd" ? "Show period" : "Retry").click()
    const delivered = await (await attempted).json()
    expect(
      delivered.journal.find((r: { kind: string }) => r.kind === "matched").evidence[field]
    ).toBe("999.000000")
    await expect(button("Refresh")).toBeEnabled()
    await expect(page.getByText(/period conflicts with the verified journal/)).toBeVisible()
    expect(await independentDownload(page, "period")).toEqual(served)
  }
  await from.fill("2026-12-13")
  await page.locator("input[name=through]").fill("2026-12-13")
  await page.route("**/api/run-export?*", (route) => route.fulfill({ json: served }), { times: 1 })
  await button("Show period").click()
  await expect(page.getByText("Showing the last verified period below.")).toBeVisible()
  expect(await independentDownload(page, "period")).toEqual(served)
  await page.route(
    "**/api/run-export?*",
    async (route) => {
      const response = await route.fetch({
        headers: { ...route.request().headers(), connection: "close" },
        maxRetries: 0,
      })
      const bad = await response.json()
      bad.period.activity.fees_usd = bad.period.modeled_fees_usd = "1.00"
      await route.fulfill({ json: bad })
    },
    { times: 1 }
  )
  await button("Retry").click()
  await expect(page.getByText(/period totals do not match/)).toBeVisible()
  expect(await independentDownload(page, "period")).toEqual(served)
  await button("Retry").click()
  await expect(page.getByText(/Opening cash 0.*Closing cash 6.00/)).toBeVisible()
  const prior = await independentDownload(page, "period")
  expect(prior.period.end_exclusive_ms).toBe(served.period.start_ms)
  expect(prior.period.closing).toEqual(served.period.opening)
  expect(prior.observations).toEqual([])
  // A quiet day cannot borrow both boundaries from before the purchase.
  await from.fill("2026-12-15")
  await page.locator("input[name=through]").fill("2026-12-15")
  const quietRead = page.waitForResponse((r) => r.url().includes("from=2026-12-15"))
  await button("Show period").click()
  const quiet = await (await quietRead).json()
  const balances = page.getByText(/Opening cash 2[.]000400.*Closing cash 2[.]000400/)
  await expect(balances).toBeVisible()
  expect(quiet.period.opening).toEqual(served.period.closing)
  expect(quiet.period.closing).toEqual(quiet.period.opening)
  expect(await independentDownload(page, "period")).toEqual(quiet)
  const shifted = structuredClone(quiet)
  for (const boundary of ["opening", "closing"]) {
    shifted.period[boundary] = prior.period.closing
    shifted.period[boundary + "_cash_usd"] = prior.period.closing.cash_usd
  }
  await page.route("**/api/run-export?*from=*", (r) => r.fulfill({ json: shifted }), { times: 1 })
  await button("Refresh").click()
  await expect(page.getByText(/opening balance conflicts/)).toBeVisible()
  await expect(balances).toBeVisible()
  expect(await independentDownload(page, "period")).toEqual(quiet)
  await from.fill("2026-12-12")
  await page.locator("input[name=through]").fill("2026-12-12")
  await button("Show period").click()
  await expect(page.getByText(/No journal entries/)).toBeVisible()
  await expect(from).toHaveValue("2026-12-12")
  await expect(page.getByText("Available at export", { exact: false })).toBeVisible()
  await expect(cash).toBeVisible()
  reads.length = 0
  const returning = page.waitForResponse((response) => response.url().includes("run-export?"))
  await button("Lifetime").click()
  await (await returning).finished()
  expect(reads).toEqual(["lifetime"])
  await expect(button("Pause entries")).toBeEnabled()
  await button("Back to simulations").click()
  await expect(filter).toHaveValue(run)
  await expect(open).toBeFocused()
  await expect(open).toBeInViewport()
})

test("a period needs the postings through its own cutoff before changing cash or the download", async ({
  page,
}) => {
  const run = "da3b2fb0-8d90-48ca-bacd-9b349a500001"
  const day = "2026-12-13"
  const read = async (period: boolean) =>
    (
      await page.request.get("/api/run-export", {
        params: period ? { run, from: day, through: day } : { run },
      })
    ).json()
  const ledger = await read(false)
  const current = await read(true)
  const cutoff = ledger.journal.at(-1).seq
  expect(current.period.journal_through_seq).toBe(cutoff)
  expect(current.period.closing_cash_usd).toBe("5.01")
  expect(current.snapshot_at_export.state).toMatchObject({ cash: "4.000000", fees: "0.010000" })
  expect(ledger.journal.find((r: { kind: string }) => r.kind === "matched").evidence).toMatchObject(
    {
      gross_usd: "1.000000",
      fee_usd: "0.010000",
      settled_cash_usd: "4.000000",
    }
  )

  // Replay only the activation in the initial browser read. The purchase and subsequent
  // full reads come from the installed producer. The purchase falls outside the UTC day.
  const initial = structuredClone(ledger)
  const [activation] = initial.journal
  expect(activation.kind).toBe("activated")
  initial.journal = [activation]
  initial.intents = []
  initial.observations = []
  initial.observation_coverage.recorded_observations = 0
  initial.last_observation = null
  initial.latest_decision = {
    kind: activation.kind,
    evidence: activation.evidence,
    occurred_ms: activation.occurred_ms,
  }
  initial.settlement_scenarios = {}
  initial.entry_approvals = 0
  initial.spendable_usd = initial.config.budget
  Object.assign(initial.state, {
    cash: initial.config.budget,
    fees: "0",
    lots: {},
    cursor_ms: activation.occurred_ms,
  })
  Object.assign(initial.entry_capacity, {
    spendable_usd: initial.config.budget,
    remaining_approvals: initial.config.capacity.max_intents,
  })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const history = (url: URL) => url.pathname === "/api/run-export" && !url.searchParams.has("from")
  const dated = (url: URL) => url.pathname === "/api/run-export" && url.searchParams.has("from")
  const reads: string[] = []
  page.on("request", (r) => {
    const url = new URL(r.url())
    if (history(url) || dated(url)) reads.push(history(url) ? "ledger" : "period")
  })
  for (const corruption of ["none", "cash", "fees"]) {
    await page.route(history, (r) => r.fulfill({ json: initial }), { times: 1 })
    await page.goto("/?tool=independent")
    await page.getByLabel("Filter this page").fill(run)
    await page.locator("#row-" + run).click()
    await expect(page.locator("p > bdi").filter({ hasText: /^5[.]01$/ })).toBeVisible()
    for (const field of ["from", "through"])
      await page.locator("input[name=" + field + "]").fill(day)
    reads.length = 0
    if (corruption !== "none") {
      const bad = structuredClone(current)
      const snapshot = bad.snapshot_at_export
      if (corruption === "fees") snapshot.state.fees = "0.000000"
      else
        snapshot.state.cash =
          snapshot.spendable_usd =
          snapshot.entry_capacity.spendable_usd =
            "5.010000"
      await page.route(dated, (r) => r.fulfill({ json: bad }), { times: 1 })
    }
    const served = page.waitForResponse((r) => dated(new URL(r.url())))
    await button("Show period").click()
    let response = await served
    if (corruption !== "none") {
      await expect(page.getByText(/export snapshot conflicts/)).toBeVisible()
      await expect(page.getByText(/Last verified available cash/)).toBeVisible()
      await expect(button("Download independent-period JSON")).toHaveCount(0)
      expect(await independentDownload(page, "lifetime")).toEqual(ledger)
      expect(reads).toEqual(["period", "ledger"])
      const retry = page.waitForResponse((r) => dated(new URL(r.url())))
      await button("Retry").click()
      response = await retry
    }
    await expect(page.getByText(/Available at export/)).toBeVisible()
    await expect(page.locator("p > bdi").filter({ hasText: /^4[.]000000$/ })).toBeVisible()
    await expect(page.getByRole("heading", { name: "Cash available for entries" })).toBeVisible()
    const file = await independentDownload(page, "period")
    expect(file).toEqual(await response.json())
    expect(reads).toEqual(
      corruption === "none" ? ["period", "ledger"] : ["period", "ledger", "period"]
    )
    if (corruption !== "none") continue

    const forged = structuredClone(file)
    Object.assign(forged.period.equity.boundaries.at(-1), {
      status: "verified flat",
      equity_usd: "999",
    })
    await page.route(dated, (r) => r.fulfill({ json: forged }), { times: 1 })
    await button("Refresh").click()
    await expect(page.getByText(/export snapshot conflicts/)).toBeVisible()
    expect(await independentDownload(page, "period")).toEqual(file)
    await button("Retry").click()
    await expect(page.getByText(/Available at export/)).toBeVisible()

    // A fabricated cutoff cannot be confirmed even by a successful second read.
    const recovered = await independentDownload(page, "period")
    const ahead = structuredClone(recovered)
    ahead.period.journal_through_seq += 500
    await page.route(dated, (r) => r.fulfill({ json: ahead }), { times: 1 })
    reads.length = 0
    await button("Refresh").click()
    await expect(page.getByText(/journal does not cover this export/)).toBeVisible()
    await expect(page.getByText(/Last verified available cash/)).toBeVisible()
    expect(await independentDownload(page, "period")).toEqual(recovered)
    expect(reads).toEqual(["period", "ledger"])
    await button("Retry").click()
    await expect(page.getByText(/Available at export/)).toBeVisible()
    expect(reads).toEqual(["period", "ledger", "period"])

    // A delayed lifetime response cannot roll the trusted ledger back either.
    const retained = await independentDownload(page, "period")
    await page.route(history, (r) => r.fulfill({ json: initial }), { times: 1 })
    await page.route(dated, (r) => r.fulfill({ json: ahead }), { times: 1 })
    reads.length = 0
    await button("Refresh").click()
    await expect(page.getByText(/simulation history is incomplete/)).toBeVisible()
    expect(await independentDownload(page, "period")).toEqual(retained)
    expect(reads).toEqual(["period", "ledger"])

    // At activation the day-end cash is also the export cash. Later the same day-end
    // belongs to a different snapshot. The ledger now covers both cutoffs.
    const early = structuredClone(file)
    early.period.journal_through_seq = activation.seq
    for (const point of early.period.equity.boundaries) {
      if (point.at_ms > activation.occurred_ms)
        Object.assign(point, { status: "not observed", equity_usd: null })
    }
    for (const key of Object.keys(early.snapshot_at_export))
      early.snapshot_at_export[key] = initial[key]
    reads.length = 0
    await page.route(dated, (r) => r.fulfill({ json: early }), { times: 1 })
    await button("Refresh").click()
    await expect(page.locator("p > bdi").filter({ hasText: /^5[.]01$/ })).toBeVisible()
    expect(await independentDownload(page, "period")).toEqual(early)
    for (const invalid of [early, file]) {
      const bad = structuredClone(invalid)
      bad.snapshot_at_export.state.fees = invalid === early ? "0.010000" : "0.000000"
      await page.route(dated, (r) => r.fulfill({ json: bad }), { times: 1 })
      const attempted = page.waitForResponse((r) => dated(new URL(r.url())))
      await button("Refresh").click()
      await (await attempted).finished()
      await expect(page.getByText(/export snapshot conflicts/)).toBeVisible()
      expect(await independentDownload(page, "period")).toEqual(early)
    }
    expect(reads).toEqual(["period", "period", "period"])
  }
})

test("period capacity follows real cash, a one micro-dollar shortfall and exhausted approvals", async ({
  page,
}) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await page.goto("/?tool=independent")
  for (const [suffix, amount, remaining, heading] of [
    [1, "4.000000", 63, "Cash available for entries"],
    [2, "3.999999", 63, "Below the entry amount"],
    [3, "4.00", 0, "Entry limit reached"],
  ] as const) {
    const run = "da3b2fb0-8d90-48ca-bacd-9b349a50000" + suffix
    await page.getByLabel("Filter this page").fill(run)
    await page.locator("#row-" + run).click()
    const title = page.getByRole("heading", { level: 1, name: "Replay", exact: true })
    const identity = page.getByText("Run " + run, { exact: true })
    await expect(title).toHaveAccessibleDescription("Run " + run)
    for (const [width, height] of [
      [1280, 720],
      [620, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await expect(identity).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole("heading", { name: heading })).toBeInViewport({ ratio: 1 })
      await expect(page.getByText(amount, { exact: true }).first()).toBeInViewport({ ratio: 1 })
    }
    await page.setViewportSize({ width: 1280, height: 720 })
    const show = async () => {
      for (const field of ["from", "through"])
        await page.locator("input[name=" + field + "]").fill("2026-12-12")
      const reading = page.waitForResponse((r) => r.url().includes("from=2026-12-12"))
      await button("Show period").click()
      const json = await (await reading).json()
      await expect(page.getByText(/Available at export/)).toBeVisible()
      await expect(identity).toBeVisible()
      expect(await independentDownload(page, "period")).toEqual(json)
      return json
    }
    const good = await show()
    await expect(page.getByRole("heading", { name: heading })).toBeVisible()
    expect(good.snapshot_at_export.entry_capacity).toMatchObject({
      spendable_usd: amount,
      remaining_approvals: remaining,
      cash_allowances: suffix === 2 ? 0 : 1,
      full_allowance_entries: suffix === 1 ? 1 : 0,
    })
    const reject = async (verified: typeof good) => {
      const bad = structuredClone(verified)
      const capacity = bad.snapshot_at_export.entry_capacity
      capacity.full_allowance_entries = 1 - capacity.full_allowance_entries
      if (remaining && !capacity.hold) capacity.cash_allowances = capacity.full_allowance_entries
      await page.route("**/api/run-export?*from=*", (r) => r.fulfill({ json: bad }), { times: 1 })
      await button("Refresh").click()
      await expect(page.getByText(/Showing the last verified page/)).toBeVisible()
      expect(await independentDownload(page, "period")).toEqual(verified)
    }
    await reject(good)
    await button("Lifetime").click()
    if (suffix === 1) {
      for (const action of ["Pause entries", "Resume entries"]) {
        await button(action).click()
        await button("Confirm · " + action).click()
        if (action === "Pause entries") {
          await expect(button("Resume entries")).toBeEnabled()
          const held = await show()
          expect(held.snapshot_at_export.entry_capacity).toMatchObject({
            hold: "paused",
            full_allowance_entries: 0,
          })
          await expect(page.getByRole("heading", { name: "Entry hold · paused" })).toBeVisible()
          await reject(held)
          await button("Lifetime").click()
        } else await expect(button("Pause entries")).toBeEnabled()
      }
    }
    await button("Back to simulations").click()
  }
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
    if (steps.length === 1 || steps.length === 4) return route.abort("connectionreset")
    if (steps.length === 2) await new Promise((resolve) => setTimeout(resolve, 19000))
    await route.fulfill({ response: result })
  })
  await page.goto("/")
  await page.getByRole("link", { name: "Forward & Replay", exact: true }).click()
  await button("Replay JSON").click()
  await selectMembers(page, primary, other)
  await page.getByLabel("Shared cash").fill("10.00")
  await page.getByLabel("Start · Unix milliseconds").fill(String(report.config.start_ms))
  await page.locator("textarea").fill("[{}]")
  await button("Review shared simulation").click()
  await expect(page.locator("textarea")).toHaveAccessibleDescription(/Check the Replay JSON/)
  await expect(page.locator("textarea")).toHaveAttribute("spellcheck", "false")
  await page.locator("textarea").fill(JSON.stringify([event, event]))
  await button("Review shared simulation").click()
  const exposure = page.getByRole("region", { name: "Shared exposure" })
  await expect(exposure).toContainText("Supplied tape only")
  await expect(exposure).toContainText("Event overlap unknown")
  await expect(exposure).toContainText("Next possible entry · 4.00 simulated USD")
  await expect(exposure).toContainText(/Held cost 0\s*Reserved 0/)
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
  await page.getByRole("link", { name: "Operations", exact: true }).click()
  await expect(page.getByText(/Replay step unconfirmed/)).toContainText(steps[0])
  await button("Review Replay step").click()
  await expect(button("Advance one step")).toHaveCount(0)
  await expect(page.getByText("Step " + steps[0], { exact: true })).toBeVisible()
  await button("Check same step").click()
  await expect(page.getByText(/verified · Cash reserved/)).toBeVisible()
  expect(steps).toHaveLength(1)
  await expect(page.getByText("Match pending", { exact: true })).toBeVisible()
  const fee = page
    .getByText(/reserved ·/)
    .filter({ hasText: /fees/ })
    .locator('[data-metric="amount"]')
  await expect(fee).toBeVisible()
  expect(
    await fee.evaluate(
      (el) => getComputedStyle(el).color === getComputedStyle(el.parentElement!).color
    )
  ).toBe(true)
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
  await page.getByText(/#1 · Cash reserved/).click()
  await button("Advance one step").click()
  await expect(page.getByText(/verified · Filled/)).toBeVisible({ timeout: 56000 })
  await expect(page.getByText("Recorded step " + steps[0])).toBeVisible()
  await button("Show latest activity").click()
  expect(new Set(steps).size).toBe(2)
  expect(steps).toHaveLength(2)
  const current = await (
    await page.request.get("/api/joint-report", { params: { shared_account_id: account } })
  ).json()
  expect(current.state.journal.map((r: { step_id: string }) => r.step_id)).toEqual(steps)
  expect(current.state.pending).toBeNull()
  expect(current.request.events).toEqual([event])
  const match = page.locator('[data-slot="collapsible"]').filter({
    has: page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: "#2 · Filled" }),
  })
  await match.locator('[data-slot="collapsible-trigger"]').first().click()
  await expect(
    match.getByText("Observation " + event.id + " · Asset " + event.asset, { exact: false })
  ).toBeVisible()
  expect(current.state.journal[1].financial_effect).toBe("match")
  expect(current.reserved_usd).toBe("0")
  await page.reload()
  await page.getByLabel("Shared account ID").fill(account)
  await button("Open account").click()
  await expect(page.getByText("Account " + account, { exact: true })).toBeVisible()
  await expect(page.getByText(/#2 · Filled/)).toBeVisible()
  expect(steps).toHaveLength(2)
  const read = async () =>
    await (
      await page.request.get("/api/joint-report", {
        params: { shared_account_id: account },
        headers,
      })
    ).json()
  await button("Advance one step").click()
  await expect(page.getByText(/verified · Cash reserved/)).toBeVisible()
  const next = await read()
  expect(next.state.pending.member).not.toBe(pending.state.pending.member)
  expect(next.state.journal[2].event_index).toBe(0)
  const approval = page.locator('[data-slot="collapsible"]').filter({
    has: page
      .locator('[data-slot="collapsible-trigger"]')
      .filter({ hasText: "#3 · Cash reserved" }),
  })
  await approval.locator('[data-slot="collapsible-trigger"]').first().click()
  await expect(
    approval.getByText("Member " + next.state.pending.member, { exact: true })
  ).toBeVisible()
  await expect(
    approval.getByText("Observation " + event.id + " · Asset " + event.asset, { exact: false })
  ).toBeVisible()
  await page.route("**/api/joint-report?*", (route) => route.abort(), { times: 1 })
  await button("Advance one step").click()
  await expect(page.getByText(/Outcome unknown. Check the same step/)).toBeVisible()
  await expect(page.getByText("Step " + steps[3], { exact: true })).toBeVisible()
  const browser = page.context().browser()!
  const origin = new URL(page.url()).origin
  await page.close()
  const cold = await browser.newPage()
  const extra: string[] = []
  cold.on("request", (r) => {
    if (r.method() === "POST") extra.push(r.url())
  })
  await cold.goto(origin + "/?tool=shared")
  await cold.getByLabel("Shared account ID").fill(account)
  await cold.getByRole("button", { name: "Open account" }).click()
  await cold.getByText(/#4 · Filled/).click()
  await expect(cold.getByText("Recorded step " + steps[3])).toBeVisible()
  await expect(cold.getByRole("button", { name: "Advance one step" })).toBeDisabled()
  await expect(cold.getByText(/verified · Filled/)).toHaveCount(0)
  expect(extra).toEqual([])
  await cold.close()
  const done = await read()
  expect(done.finished).toBe(true)
  expect(done.state.journal[3].expected_version).toBe(next.version)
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
  await resolveWallet(page, address)
  for (const path of ["watch", "unwatch"])
    await page.route("**/api/" + path, async (route) => {
      const command = route.request().postDataJSON()
      const result = await route.fetch({
        headers: { ...route.request().headers(), connection: "close" },
        maxRetries: 0,
        maxRedirects: 0,
      })
      expect(result.status()).toBe(200)
      sent.push(command.id)
      await route.abort("connectionreset")
    })
  async function interrupt(name: string, path = "watch") {
    const failed = page.waitForEvent(
      "requestfailed",
      (request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/" + path
    )
    await button(name).click()
    await failed
  }
  await page.goto("/")
  await button("Public wallets").click()
  await page.getByLabel("Public signer or profile address").fill(address)
  await button("Verify public address").click()
  await page.getByLabel("Private label").fill("Harbor")
  await interrupt("Watch publicly")
  await expect(page.getByText(/revision 1 verified/)).toBeVisible()
  const [watch] = await directory()
  await button("Open existing watch").click()
  await page.getByLabel("Watch label").fill("New label")
  await interrupt("Rename watch")
  await expect(page.getByText(/revision 2 verified/)).toBeVisible()
  expect(await directory()).toEqual([{ ...watch, revision: 2, label: "New label" }])
  await button("Remove watch").click()
  await interrupt("Confirm removal", "unwatch")
  await expect(page.getByText(/is absent/)).toBeVisible()
  expect(await directory()).toHaveLength(0)
  await interrupt("Watch publicly")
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

test("the approved order, holding, permission and cumulative period must have independent witnesses", async ({
  page,
}) => {
  const id = "9a0a9c11-30ba-426f-8fd9-2424b6c50003"
  const params = { shared_account_id: id }
  const good = await (await page.request.get("/api/joint-report", { params })).json()
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST") writes.push(r.url())
  })
  await page.goto("/?tool=shared")
  const inject = async (json: typeof good) =>
    page.route("**/api/joint-report?*", (route) => route.fulfill({ json }), { times: 1 })
  const bad = structuredClone(good)
  bad.state.journal[1].order.size = "22.69"
  await inject(bad)
  await page.getByLabel("Shared account ID").fill(id)
  await button("Open account").click()
  const issue = page.getByText(/account, revision or evidence did not match/)
  await expect(issue).toBeVisible()
  await expect(button("Start monitoring")).toHaveCount(0)
  await expect(button("Download shared-lifetime JSON")).toHaveCount(0)
  const suppliedOnly = structuredClone(good)
  suppliedOnly.config.members[good.state.journal[1].member].sizing = { mode: "mirror" }
  await inject(suppliedOnly)
  const retry = page.waitForResponse((response) => response.url().includes("/api/joint-report?"))
  await button("Retry").click()
  expect(await (await retry).json()).toEqual(suppliedOnly)
  await expect(issue).toBeVisible()
  await expect(button("Start monitoring")).toHaveCount(0)
  await button("Retry").click()
  const start = button("Start monitoring")
  await expect(start).toBeEnabled()
  const download = async (scope: string) => {
    const file = page.waitForEvent("download")
    await button("Download shared-" + scope + " JSON").click()
    const { readFile } = await import("node:fs/promises")
    return JSON.parse(await readFile(await (await file).path(), "utf8"))
  }
  for (const field of ["holding", "member", "monitor", "same version"]) {
    const changed = structuredClone(good)
    const state = changed.state
    const key = state.journal[1].member
    if (field === "holding")
      Object.assign(state.members[key].lots["8090"], { shares: "7.00", acquired_shares: "7.00" })
    if (field === "member") state.members[key].paused = false
    if (field === "monitor") state.supervised = true
    if (field === "same version") {
      state.supervised = true
      state.controls.push({ action: "supervise", clock_ms: state.clock_ms })
      changed.resume_blocker = null
    }
    await inject(changed)
    await button("Refresh").click()
    await expect(issue).toBeVisible()
    await expect(start).toBeDisabled()
    expect(await download("lifetime")).toEqual(good)
    await button("Retry").click()
    await expect(start).toBeEnabled()
  }
  const day = "2026-12-14"
  const dates = async (value: string) => {
    for (const key of ["from", "through"]) await page.locator("input[name=" + key + "]").fill(value)
  }
  await dates("2026-12-13")
  await button("Show period").click()
  const previous = await download("period")
  await dates(day)
  const quiet = await (
    await page.request.get("/api/joint-period", { params: { ...params, from: day, through: day } })
  ).json()
  expect(quiet.period.decisions).toEqual([])
  for (const failure of [
    "return",
    "fees",
    "units",
    "purchase",
    "asset fee",
    "settlement",
    "missing",
    "foreign",
    "equal units",
    "receivable",
    "fee model",
    "extra member",
  ]) {
    const wrong = structuredClone(quiet)
    const { opening, closing } = wrong.period
    const key = good.state.journal[1].member
    const member = closing.members[key]
    const assets = member.assets
    const lot = assets["8090"]
    if (failure === "fee model") wrong.policy.fee_model = "Free"
    if (failure === "extra member") wrong.member_names[crypto.randomUUID()] = "Foreign"
    if (failure === "units") lot.open_units = "7.00"
    if (failure === "purchase") opening.members[key].assets["8090"].purchase_cost_usd = "3.00"
    if (failure === "asset fee") lot.fees_usd = "0.00"
    if (failure === "settlement") lot.settlement = "returned"
    if (failure === "missing") delete assets["8090"]
    if (failure === "foreign") assets["12345"] = lot
    if (failure === "equal units")
      opening.members[key].assets["8090"].open_units = lot.open_units = "7.00"
    if (failure === "receivable")
      lot.receivable_usd = member.receivable_usd = closing.receivable_usd = "1.00"
    if (failure === "return" || failure === "fees")
      for (const balance of [opening, closing]) {
        const member = balance.members[good.state.journal[1].member]
        if (failure === "return") member.returned_usd = balance.returned_usd = "1.00"
        else member.fees_usd = balance.fees_usd = "0.000000"
        member.available_usd =
          balance.cash_usd =
          balance.spendable_usd =
            failure === "return" ? "9.030500" : "8.050000"
      }
    expect(periodSchema(wrong), failure).toBe(true)
    await page.route("**/api/joint-period?*", (route) => route.fulfill({ json: wrong }), {
      times: 1,
    })
    const read = page.waitForResponse((r) => r.url().includes("/api/joint-period?"))
    await button(failure === "return" ? "Show period" : "Retry").click()
    expect(await (await read).json()).toEqual(wrong)
    await expect(page.getByText(/Showing the last verified period below/)).toBeVisible()
    expect(await download("period")).toEqual(previous)
  }
  const recovered = page.waitForResponse((r) => r.url().includes("/api/joint-period?"))
  await button("Retry").click()
  const fresh = await (await recovered).json()
  await expect(page.getByText(/Showing the last verified period below/)).toHaveCount(0)
  expect(fresh.period.closing).toEqual(quiet.period.closing)
  expect(await download("period")).toEqual(fresh)
  await page.context().setOffline(true)
  await button("Back to shared accounts").click()
  await expect(page.getByText(/Account states may be out of date/)).toBeVisible()
  await page.context().setOffline(false)
  expect(writes).toEqual([])
})

for (const [suffix, asset, expected] of [
  [
    "4",
    "8080",
    [
      ["3.01", "unresolved", "0", "0"],
      ["1.00", "unresolved", "0", "0"],
    ],
  ],
  [
    "5",
    "8075",
    [
      ["0", "awaiting_return", "4.00", "0"],
      ["0", "returned", "0", "4.00"],
      ["0", "disputed", "0", "4.00"],
    ],
  ],
] as const) {
  test("historical shared assets survive subsequent postings · " + asset, async ({ page }) => {
    const id = "9a0a9c11-30ba-426f-8fd9-2424b6c5000" + suffix
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await page.goto("/?tool=shared")
    await page.getByLabel("Shared account ID").fill(id)
    await button("Open account").click()
    let last: AccountBalance | undefined
    for (const [i, values] of expected.entries()) {
      for (const key of ["from", "through"])
        await page.locator("input[name=" + key + "]").fill("2026-12-" + (13 + i))
      const challenge = suffix === "5" && i === 1
      if (challenge) {
        await page.route(
          "**/api/joint-period?*",
          async (route) => {
            const response = await route.fetch()
            const json = await response.json()
            expect(json.period.decisions[0].kind).toBe("capital_return")
            json.period.decisions[0].asset = "9999"
            expect(periodSchema(json)).toBe(true)
            await route.fulfill({ response, json })
          },
          { times: 1 }
        )
        const rejected = page.waitForResponse((r) => r.url().includes("/api/joint-period?"))
        await button("Show period").click()
        expect((await (await rejected).json()).period.decisions[0].asset).toBe("9999")
        await expect(page.getByText(/Showing the last verified period below/)).toBeVisible()
        await expect(button("Retry")).toBeEnabled()
        await expect(page.getByText("9999", { exact: true })).toHaveCount(0)
      }
      const read = page.waitForResponse((r) => r.url().includes("/api/joint-period?"))
      await button(challenge ? "Retry" : "Show period").click()
      await expect(page.getByText(/Showing the last verified period below/)).toHaveCount(0)
      const current = await (await read).json()
      expect(periodSchema(current)).toBe(true)
      if (last) expect(current.period.opening).toEqual(last)
      const closing: AccountBalance = current.period.closing
      last = closing
      const members = Object.keys(closing.members).filter((k) => closing.members[k].assets[asset])
      expect(members).toHaveLength(suffix === "4" ? 1 : 2)
      for (const key of members) {
        const lot = closing.members[key].assets[asset]
        expect([lot.open_units, lot.settlement, lot.receivable_usd, lot.returned_usd]).toEqual(
          values
        )
      }
      const file = page.waitForEvent("download")
      await button("Download shared-period JSON").click()
      const { readFile } = await import("node:fs/promises")
      expect(JSON.parse(await readFile(await (await file).path(), "utf8"))).toEqual(current)
    }
  })
}

test("a fractional cost must agree with the recorded partial sale down to its last place", async ({
  page,
}) => {
  const id = "9a0a9c11-30ba-426f-8fd9-2424b6c50004"
  await page.goto("/?tool=shared")
  await page.getByLabel("Shared account ID").fill(id)
  const read = page.waitForResponse((r) => r.url().includes("/api/joint-report?"))
  await page.getByRole("button", { name: "Open account", exact: true }).click()
  const partial = await (await read).json()
  const group = partial.exposure.events[0]
  expect(group.held_usd).toBe("0.3366332225913621262458471761")
  const risk = page.getByRole("region", { name: "Shared exposure" })
  await expect(risk).toContainText("Combined held cost " + group.held_usd)
  await expect(page.getByRole("heading", { name: "2.01 of 3.01 sold · 1 canceled" })).toBeVisible()
  const wrong = structuredClone(partial)
  const changed = wrong.exposure.events[0]
  const positions = changed.outcomes[0].held_by_member
  changed.held_usd =
    changed.outcomes[0].held_usd =
    positions[Object.keys(positions)[0]] =
      "0.3366332225913621262458471762"
  await page.route("**/api/joint-report?*", (route) => route.fulfill({ json: wrong }), { times: 1 })
  await page.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(page.getByText(/Showing the last verified page/)).toBeVisible()
  const file = page.waitForEvent("download")
  await page.getByRole("button", { name: "Download shared-lifetime JSON" }).click()
  const { readFile } = await import("node:fs/promises")
  expect(JSON.parse(await readFile(await (await file).path(), "utf8"))).toEqual(partial)
})

const partner = (index: number) =>
  "0x" + "e030".repeat(4) + ("e03" + index).repeat(2) + "e030".repeat(4)

test("each leader retains ref-8 in Forward and Replay decisions, matches and exports", async ({
  page,
}) => {
  test.setTimeout(80000)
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
    const report = await (
      await page.request.get("/api/joint-report", { params, headers: { Connection: "close" } })
    ).json()
    await page.goto("/")
    await page.getByRole("link", { name: "Forward & Replay", exact: true }).click()
    await page.getByLabel("Shared account ID").fill(id)
    await button("Open account").click()
    const risk = page.getByRole("region", { name: "Shared exposure" })
    await expect(risk).toContainText("Event 47008 · 2 outcomes with shared event risk")
    await expect(risk).toContainText("Combined held cost " + report.exposure.events[0].held_usd)
    await expect(risk).toContainText(suffix === 1 ? "Public observations" : "Supplied tape only")
    for (const key of Object.keys(report.config.members)) {
      const facts = report.exposure.events[0].outcomes.find(
        (o: { held_by_member: Record<string, string> }) => Object.hasOwn(o.held_by_member, key)
      )
      const owner = risk.getByText("Outcome " + facts.asset, { exact: true }).locator("..")
      await expect(owner).toContainText("Partner · Member …" + key.slice(-6))
      await expect(owner.locator("..")).toContainText("Held cost " + facts.held_usd)
      const card = page
        .locator("section")
        .filter({ has: page.getByRole("heading", { name: "Partner · Member …" + key.slice(-6) }) })
        .last()
      await expect(card).toContainText(key)
      await expect(card.locator("code").first()).toHaveText(report.config.members[key].leader)
      await expect(
        card.getByRole("button", { name: /^(Resume|Pause) member / })
      ).toHaveAccessibleName(new RegExp(key.slice(-6) + "$"))
    }
    if (suffix === 1) await expect(page.getByText(/1 completed poll ·/)).toBeVisible()
    const decision = (n: number) =>
      page.locator('[data-slot="collapsible"]').filter({
        has: page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: "#" + n + " ·" }),
      })
    for (const n of [1, 2, 3, 4]) {
      const row = decision(n)
      await row.locator('[data-slot="collapsible-trigger"]').first().click()
      const index = n < 3 ? 0 : 1
      await expect(row.locator('[data-slot="collapsible-trigger"]').first()).toContainText(
        (n % 2 ? "Cash reserved" : "Filled · 4 bought") +
          " · Member …" +
          report.state.journal[n - 1].member.slice(-6)
      )
      await expect(
        row.getByText("Observation ref-8 · Asset 802" + index + " · Wallet " + partner(index))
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
      "approved order",
      "acquired and remaining",
      "approval identity",
      "aggregate",
      "fees",
      "member fees",
      "posted cash",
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
      const match = bad.state.journal[1]
      if (change === "approved order") match.order.size = "22.69"
      if (change === "approval identity") match.order.id = "060f9b9e-6cc0-402a-a480-6f138a3d3292"
      if (change === "acquired and remaining")
        Object.assign(bad.state.members[match.member].lots[match.order.asset], {
          shares: "7.00",
          acquired_shares: "7.00",
        })
      if (change === "aggregate") group.held_usd = "0"
      if (change === "fees") bad.state.fees_usd = "0.000000"
      if (change === "member fees")
        bad.state.members[Object.keys(report.config.members)[0]].fees_usd = "0"
      if (change === "posted cash") bad.state.journal[3].cash_after_usd = "0.000000"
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
    const first = report.exposure.events[0].outcomes[0]
    const unknown = structuredClone(report)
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
    const received = page.waitForResponse((response) => {
      const url = new URL(response.url())
      return (
        response.request().method() === "GET" &&
        url.pathname === "/api/joint-period" &&
        url.searchParams.size === 3 &&
        Object.entries({ ...params, ...dates }).every(
          ([key, value]) =>
            url.searchParams.getAll(key).length === 1 && url.searchParams.get(key) === value
        )
      )
    })
    await button("Show period").click()
    const reply = await received
    expect(reply.ok()).toBe(true)
    const period = await reply.json()
    await expect(page.getByText("4 recorded decisions in this period")).toBeVisible()
    const saved = await exported("period")
    expect(saved.period.decisions).toEqual(period.period.decisions)
    expect(saved.period.journal_through_seq).toBe(report.state.journal.length)
    await expect(
      page.getByText(
        "Through record 4 · Exported " +
          new Date(saved.period.exported_ms).toISOString().replace("T", " ").replace("Z", " UTC")
      )
    ).toBeVisible()
    const extendedRead = Promise.withResolvers<typeof period>()
    await page.route(
      "**/api/joint-period?*",
      async (route) => {
        try {
          const url = new URL(route.request().url())
          expect(url.searchParams.size).toBe(3)
          expect(Object.fromEntries(url.searchParams)).toEqual({
            ...params,
            ...dates,
            from: "2026-12-12",
          })
          const response = await route.fetch({
            headers: { ...route.request().headers(), Connection: "close" },
          })
          expect(response.ok()).toBe(true)
          const extended = await response.json()
          await route.fulfill({ json: saved })
          extendedRead.resolve(extended)
        } catch (error) {
          extendedRead.reject(error)
          await route.abort()
        }
      },
      { times: 1 }
    )
    await page.locator("input[name=from]").fill("2026-12-12")
    const [extended] = await Promise.all([extendedRead.promise, button("Show period").click()])
    await expect(page.getByText(/Showing the last verified period below/)).toBeVisible()
    expect(await exported("period")).toEqual(saved)
    expect(extended.period.activity.fees_usd).toBe("0.040000")
    for (const change of ["fees", "member", "closing", "spendable"]) {
      const bad = structuredClone(extended)
      if (change === "fees") bad.period.activity.fees_usd = "0.000000"
      if (change === "member")
        bad.period.activity.members[Object.keys(report.config.members)[0]].fees_usd = "0.000000"
      if (change === "closing") bad.period.closing.cash_usd = "0"
      if (change === "spendable") bad.period.closing.spendable_usd = "0"
      await page.route("**/api/joint-period?*", (route) => route.fulfill({ json: bad }), {
        times: 1,
      })
      const read = page.waitForResponse((r) => r.url().includes("joint-period?"))
      await button("Retry").click()
      await read
      await expect(page.getByText(/Showing the last verified period below/)).toBeVisible()
      await expect(page.getByText(/Fees 0.040000 simulated USD/)).toBeVisible()
      expect(await exported("period")).toEqual(saved)
    }
    await button("Retry").click()
    await expect(page.getByText(/Showing the last verified period below/)).toHaveCount(0)
    await expect(page.getByRole("heading", { name: /2026-12-12 through 2026-12-13/ })).toBeVisible()
    expect(saved.period.decisions.map((d: { asset: string }) => d.asset)).toEqual([
      "8020",
      "8020",
      "8021",
      "8021",
    ])
    for (const variant of ["other order", "wrong index", "ambiguous origin"]) {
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
          }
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
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  const row = page.getByRole("group", { name: new RegExp(draft.id) })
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
  await fresh.getByRole("link", { name: "Builder", exact: true }).click()
  const target = fresh.getByRole("group", { name: new RegExp(draft.id) })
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
  const dates = { from: "2026-12-13", through: "2026-12-14" }
  const previous = await (
    await request.get("/api/run-export", { params: { run, ...dates }, headers })
  ).json()
  expect(previous.period.journal_through_seq).toBe(initial.journal.at(-1).seq)
  expect(previous.snapshot_at_export.resume_blocker).toBe(initial.resume_blocker)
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
  await page.getByRole("link", { name: "Operations", exact: true }).click()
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
  await page.getByRole("link", { name: "Forward & Replay", exact: true }).click()
  await page.getByLabel("Shared account ID").fill(joint)
  await button("Open account").click()
  const resume = page.getByRole("button", { name: /^Resume member / }).first()
  await expect(resume).toBeDisabled()
  await expect(resume).toHaveAccessibleDescription(/Start monitoring/)
  await button("Start monitoring").click()
  await expect(page.getByText(/2 readers needed.*1 of 2 in use/)).toBeVisible()
  await button("Confirm change").click()
  await refused.promise
  await page.getByRole("link", { name: "Operations", exact: true }).click()
  await expect(page.getByRole("region", { name: "Needs review" })).toHaveCount(2)
  deliver.resolve()
  const sharedNotice = page.getByRole("region", { name: "Needs review" }).filter({ hasText: joint })
  await expect(sharedNotice).toContainText("Not enough reader slots")
  await expect(page.getByText("1 of 2 reader slots in use")).toBeVisible()
  await expect(page.locator("#row-" + run)).toBeVisible()
  await button("Review Shared control").click()
  await expect(button("Back to Operations")).toBeVisible()
  await expect(page.getByText(/Not enough reader slots/)).toBeVisible()
  await expect(button("Start monitoring")).toBeEnabled()
  expect(await jointReport()).toEqual(before)
  expect(subscriptions).toBe(1)
  await button("Review Independent control").click()
  await expect(page.getByText(/Reply interrupted. The current state alone/)).toBeVisible()
  await expect(button("Resume entries")).toBeEnabled()
  const paused = await snapshot()
  expect(paused.state.paused).toBe(true)
  // The committed pause is why Resume is available. The reviewed version must still match.
  expect(paused.resume_blocker).toBeNull()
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
  await press("Stop monitoring")
  await expect(page.getByText(/No snapshot in receipt/)).toBeVisible()
  const stopped = await snapshot()
  expect(stopped.state.supervised).toBe(false)
  expect(stopped.state.paused).toBe(true)
  const monitor = async (enable: boolean) => {
    const current = await jointReport()
    const result = await request.post("/api/joint-" + (enable ? "supervise" : "unsupervise"), {
      headers,
      data: { shared_account_id: joint, version: current.version },
    })
    expect(result.status()).toBe(200)
    const receipt = await result.json()
    expect(receipt.supervised).toBe(enable)
    expect(receipt.current).toEqual(await jointReport())
  }
  const tab = await page.context().newPage()
  const sharedButton = (name: string) => tab.getByRole("button", { name, exact: true })
  const resumePeer = tab.getByRole("button", { name: /^Resume member / }).first()
  await tab.goto("/?tool=shared")
  await tab.getByLabel("Shared account ID").fill(joint)
  await sharedButton("Open account").click()
  await expect(resumePeer).toHaveAccessibleDescription(/Start monitoring/)
  await monitor(true)
  await sharedButton("Refresh").click()
  await expect(resumePeer).toBeEnabled()
  await resumePeer.click()
  await expect(sharedButton("Confirm change")).toBeEnabled()
  await monitor(false)
  await sharedButton("Refresh").click()
  await expect(tab.getByText(/Controls changed/)).toBeVisible()
  await expect(sharedButton("Confirm change")).toBeDisabled()
  await sharedButton("Cancel").click()
  await expect(resumePeer).toBeDisabled()
  await expect(resumePeer).toHaveAccessibleDescription(/Start monitoring/)
  await tab.close()
  variant = "ok"
  await press("Start monitoring")
  await expect(button("Stop monitoring")).toBeEnabled()
  await expect(button("Resume entries")).toBeEnabled()
  await press("Resume entries")
  await expect(button("Pause entries")).toBeEnabled()
  const end = await snapshot()
  expect(end.state.supervised).toBe(true)
  expect(end.intents).toEqual(initial.intents)
  expect(end.state.cash).toBe(initial.state.cash)
  expect(end.state.reserved).toBe(initial.state.reserved)
  expect(sent).toEqual(["pause", "resume", "pause", "resume", "unsupervise", "supervise", "resume"])

  // The earlier export is genuine. Its booked cash and fees still have to match its own cutoff.
  const cutoff = previous.period.journal_through_seq
  expect(end.journal.at(-1).seq).toBeGreaterThan(cutoff)
  expect((await independentDownload(page, "lifetime")).journal).toEqual(end.journal)
  for (const [field, value] of Object.entries(dates))
    await page.locator("input[name=" + field + "]").fill(value)
  const inject = (json: typeof previous) =>
    page.route("**/api/run-export?*from=*", (r) => r.fulfill({ json }), { times: 1 })
  await inject(previous)
  await button("Show period").click()
  await expect(
    page.getByText("Through record " + cutoff + " · Exported", { exact: false })
  ).toBeVisible()
  expect(await independentDownload(page, "period")).toEqual(previous)
  expect(previous.snapshot_at_export.control_version).not.toBe(end.control_version)
  for (const field of [
    "fees",
    "cash",
    "supervised",
    "paused",
    "last_poll_ms",
    "coverage",
    "lots",
  ]) {
    const bad = structuredClone(previous)
    const current = bad.snapshot_at_export
    if (field === "coverage") current.observation_coverage.recorded_observations = 0
    else if (field === "lots") current.state.lots = {}
    else if (field === "supervised") current.state.supervised = false
    else if (field === "paused") {
      current.state.paused = true
      current.entry_capacity.hold = "paused"
    } else if (field === "last_poll_ms") current.state.last_poll_ms = current.state.cursor_ms
    else if (field === "fees") current.state.fees = "0.000000"
    else {
      current.state.cash = current.spendable_usd = "4.000000"
      Object.assign(current.entry_capacity, {
        spendable_usd: "4.000000",
        cash_allowances: 1,
        full_allowance_entries: 1,
      })
    }
    await inject(bad)
    const response = page.waitForResponse((r) => r.url().includes("from=" + dates.from))
    await button("Refresh").click()
    await (await response).finished()
    await expect(page.getByText(/export snapshot conflicts/)).toBeVisible()
    await expect(page.getByText("Cash available for entries")).toHaveCount(0)
    expect(await independentDownload(page, "period")).toEqual(previous)
  }
  const latest = page.waitForResponse((r) => r.url().includes("from=" + dates.from))
  await button("Retry").click()
  const restored = await (await latest).json()
  expect(restored.period.journal_through_seq).toBe(end.journal.at(-1).seq)
  await expect(page.getByText(/export snapshot conflicts/)).toHaveCount(0)
  expect(await independentDownload(page, "period")).toEqual(restored)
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
  // Check exposure and frozen terms with the member fields stacked.
  await page.setViewportSize({ width: 375, height: 812 })
  for (const forward of [false, true]) {
    const ids = forward ? [0, 1].map((n) => "78f23215-80e1-4ad3-9bc5-b17b5d99460" + n) : drafts
    const writes: string[] = []
    const path = forward ? "/api/joint-forward-start" : "/api/joint-start"
    await page.route("**" + path, async (route) => {
      const body = route.request().postDataJSON()
      writes.push(body.shared_account_id)
      await expect(button("Replay JSON")).toBeDisabled()
      await expect(page.getByRole("combobox", { name: "Member 1" })).toBeDisabled()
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
    await selectMembers(page, ids[0], ids[1])
    await page.getByLabel("Shared cash").fill("10.00")
    if (forward) {
      const cap = page.getByLabel("Per outcome")
      await cap.fill("1.00")
      await button("Review shared simulation").press("Enter")
      const warning = page.getByText(/Fit both entry amounts/)
      await expect(warning).toBeVisible()
      await expect(warning).toBeInViewport()
      await expect(cap).toBeFocused()
      await expect(cap).toHaveAccessibleDescription(/Fit both entry amounts/)
      await expect(cap).toHaveValue("1.00")
      await expect(page.getByLabel("Shared cash")).toHaveValue("10.00")
      await cap.fill("6.00")
    } else {
      await page.getByLabel("Independent run ID").fill(source)
      await button("Inspect recording").click()
      await page.getByRole("combobox", { name: "Recorded window" }).click()
      await page.getByRole("option").first().click()
    }
    await button("Review shared simulation").click()
    const risk = page.getByRole("region", { name: "Shared exposure" })
    await expect(risk).toContainText(
      forward ? "No holdings or pending commitments" : "Recorded window"
    )
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    const group = page.getByRole("group", { name: "Simulation source" })
    await expect(group.getByRole("button", { pressed: true })).toHaveCount(1)
    await expect(group.getByRole("button", { pressed: true })).toHaveText(
      forward ? "Shared Forward" : "Recorded window"
    )
    await expect(button("Replay JSON")).toBeDisabled()
    await expect(page.getByRole("combobox", { name: "Member 1" })).toBeDisabled()
    await button("Edit terms").press("Enter")
    await expect(button("Review shared simulation")).toBeFocused()
    await expect(page.getByLabel("Shared cash")).toHaveValue("10.00")
    expect(writes).toEqual([])
    await button("Review shared simulation").press("Enter")
    await expect(risk).toBeVisible()
    await button(forward ? "Create simulation" : "Start Replay").click()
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
  await resolveWallet(page)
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
  await button("Public wallets").click()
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

test("partial sale, disputed cash and limited coverage stay distinct from a quiet read", async ({
  page,
}) => {
  const run = "f63bc09c-bf4f-4696-9dc8-7fd382fc48ae"
  const report = await (await page.request.get("/api/run-export", { params: { run } })).json()
  const sale = report.intents.find(
    (row: { intent: { side: string } }) => row.intent.side === "SELL"
  )
  expect(sale.intent.size).toBe("10.00")
  expect(sale.result.status).toBe("CANCELED")
  expect(sale.result.fills[0].size).toBe("2.00")
  expect(report.state.cash).toBe("8.652200")
  expect(report.spendable_usd).toBe("0")
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST") writes.push(r.url())
  })
  // Exercise the journal evidence rendered inside the selected row.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/?tool=independent")
  await page.getByLabel("Filter this page").fill(run)
  await page.locator("#row-" + run).click()
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await expect(page.getByText(/Payout disputed for outcome 12/)).toContainText(
    "8.652200 simulated USD"
  )
  await expect(button("Resume entries")).toBeDisabled()
  await page.getByText("Holdings and payout examples").click()
  await expect(page.getByText(/Outcome 11 · 8.00 shares remaining/)).toBeVisible()
  await expect(page.getByText(/Previous sale/)).toBeVisible()
  await expect(page.getByText(/Disputed. No payout/)).toBeVisible()
  await expect(page.getByText(/Net 5.960000 USD/)).toBeVisible()
  await expect(page.getByText(/Net −4.040000 USD/)).toBeVisible()
  await button("Show earlier records").click()
  const sold = page.getByRole("button", { name: /Order checked.*16\.732200/ })
  await sold.click()
  const record = page.getByRole("listitem").filter({ has: sold })
  await expect(record.getByText(/2 of 10 sold · 8 canceled/).last()).toBeInViewport()
  for (const fact of [
    "2 of 10 sold · 8 canceled",
    "SELL · Requested 10.00 shares",
    "Available at best price 2 shares",
    "Filled 2.00 shares at 0.3900 USD",
    "Gross 0.780000 USD",
    "Fee 0.007800 USD",
    "Outcome 11",
  ])
    await expect(record).toContainText(fact)
  // A reader may receive many polls while inspecting an old fill.
  await sold.focus()
  const top = await sold.evaluate((e) => e.getBoundingClientRect().top)
  const incoming = structuredClone(report)
  const old = incoming.journal.at(-1)
  for (let i = 1; i <= 30; i++)
    incoming.journal.push({
      ...old,
      seq: old.seq + i,
      occurred_ms: old.occurred_ms + i,
      evidence: { ...old.evidence, count: 0, clipped: false },
    })
  const coverage = incoming.observation_coverage.public_polls
  coverage.completed += 30
  coverage.page_receipts += 30
  coverage.duplicate_receipts += 30
  coverage.last_receipt_ms = incoming.state.last_poll_ms = old.occurred_ms + 30
  await page.route("**/api/run-export?*", (r) => r.fulfill({ json: incoming }), { times: 1 })
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(button("Show latest activity")).toBeVisible()
  await expect(sold).toBeFocused()
  expect(Math.abs((await sold.evaluate((e) => e.getBoundingClientRect().top)) - top)).toBeLessThan(
    3
  )
  await expect(page.locator("main ol li")).toHaveCount(report.journal.length)
  await button("Show latest activity").click()
  await expect(page.getByRole("button", { pressed: true })).toContainText("0 rows received")
  await page.reload()
  await page.getByLabel("Filter this page").fill(run)
  await page.locator("#row-" + run).click()
  await button("Show earlier records").click()
  await sold.click()
  for (const field of ["coverage", "execution", "erased poll"]) {
    const json = structuredClone(report)
    if (field === "coverage") json.observation_coverage.public_polls.incomplete_pages = 0
    else if (field === "erased poll") json.state.last_poll_ms = null
    else
      json.journal.find(
        (r: { evidence: { intent_id?: string } }) => r.evidence.intent_id === sale.intent.id
      ).evidence.result.fills = []
    await page.route("**/api/run-export?*", (r) => r.fulfill({ json }), { times: 1 })
    await button("Refresh").click()
    await expect(page.getByText(/Showing the last verified page/)).toBeVisible()
    await expect(record).toContainText("Filled 2.00 shares")
    await button("Retry").click()
    await expect(page.getByText(/Showing the last verified page/)).toHaveCount(0)
  }
  for (const day of ["2026-12-13", "2026-12-14"]) {
    await page.locator("input[name=from]").fill(day)
    await page.locator("input[name=through]").fill(day)
    const result = page.waitForResponse((r) => r.url().includes("from=" + day))
    await button("Show period").click()
    const period = await (await result).json()
    const form = page.locator("form").filter({ has: button("Show period") })
    await expect(form).toContainText("Deferred attempts unknown")
    if (day.endsWith("13")) {
      await expect(form).toContainText("No activity recorded in completed reads")
      expect(period.period.observation_coverage.public_polls.completed).toBe(1)
    } else {
      await expect(form).toContainText("Incomplete pages 1")
      await expect(form).toContainText("No missed trade is proven")
      await expect(form).toContainText("Closing cash 8.652200")
      await expect(form).toContainText("Fees 0.127800")
      expect(period.period.closing_cash_usd).toBe(report.state.cash)
    }
    expect(await independentDownload(page, "period")).toEqual(period)
    await expect(page.getByRole("heading", { name: "Entry hold · disputes" })).toBeVisible()
    if (day.endsWith("14")) {
      const bad = structuredClone(period)
      const snapshot = bad.snapshot_at_export
      snapshot.spendable_usd = snapshot.entry_capacity.spendable_usd = snapshot.state.cash
      await page.route("**/api/run-export?*from=*", (r) => r.fulfill({ json: bad }), { times: 1 })
      await button("Refresh").click()
      await expect(page.getByText(/Showing the last verified page/)).toBeVisible()
      expect(await independentDownload(page, "period")).toEqual(period)
    }
  }
  expect(writes).toEqual([])
})

test("Forward keeps open evidence while the ledger and control version advance", async ({
  page,
}) => {
  const id = "9a0a9c11-30ba-426f-8fd9-2424b6c50005"
  const base = await (
    await page.request.get("/api/joint-report", { params: { shared_account_id: id } })
  ).json()
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const row = page
    .locator('[data-slot="collapsible-trigger"]')
    .filter({ hasText: "#1 · Cash reserved" })
  const evidence = row.locator("..").getByText("Original evidence")
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() === "POST") writes.push(r.url())
  })
  const firstUpdate = Promise.withResolvers<void>()
  let count = 7,
    reads = 0
  await page.route("**/api/joint-report?*", async (route) => {
    if (new URL(route.request().url()).searchParams.get("shared_account_id") !== id)
      return route.continue()
    reads++
    if (count === 13) await firstUpdate.promise
    const data = structuredClone(base)
    data.version = String(count).padStart(64, "0")
    data.state.supervised = true
    data.state.controls.push({ action: "supervise", clock_ms: base.state.clock_ms })
    data.resume_blocker = null
    // Keep the installed purchases, resolution and two actual returns in order.
    // Only the density of non-posting observations and the refresh cadence are synthetic.
    const state = data.state
    const resolution = state.journal[4]
    const credits = state.journal.slice(5, 7)
    expect(credits.map((row: { kind: string }) => row.kind)).toEqual([
      "capital_return",
      "capital_return",
    ])
    state.journal.length = 5
    state.observations.length = 3
    state.queue.length = 3
    delete state.disputes
    for (const [i, credit] of credits.entries()) {
      const member = state.members[credit.member]
      const lot = member.lots[credit.asset]
      delete lot.settlement_disputed
      if (count < (i === 0 ? 13 : 28)) {
        delete lot.returned_ms
        lot.receivable_usd = credit.returned_usd
        member.available_usd = "7.980000"
      }
    }
    for (let i = 6; i <= count; i++) {
      if (i === 13 || i === 28) {
        state.journal.push(credits[i === 13 ? 0 : 1])
        continue
      }
      const when = i < 13 ? resolution.booked_ms + i : credits[0].booked_ms + (i < 28 ? 0 : i)
      const sample = {
        ...state.observations[2],
        id: "repeat-" + i,
        source_ms: when - 1,
        received_ms: when,
      }
      const event_index = state.observations.push(sample) - 1
      state.queue.push([event_index, ""])
      state.journal.push({
        ...resolution,
        source_id: sample.id,
        event_index,
        received_ms: when,
        booked_ms: when,
        kind: "already resolved",
        financial_effect: "none",
      })
    }
    state.cursor = state.queue.length
    data.shared_spendable_usd = state.cash_usd =
      count < 13 ? "5.960000" : count < 28 ? "9.960000" : "13.960000"
    return route.fulfill({ json: data })
  })
  await page.goto("/?tool=shared")
  async function open(key: string) {
    await page.getByLabel("Shared account ID").fill(key)
    await button("Open account").click()
    await expect(page.getByText("Account " + key, { exact: true })).toBeVisible()
  }
  await open(id)
  await expect(page.locator("main pre")).toHaveCount(0)
  await button("Stop monitoring").click()
  const confirm = button("Confirm change")
  await expect(confirm).toBeEnabled()
  const inspect = async () => {
    await row.click()
    await evidence.click()
    await evidence.evaluate((el) => el.scrollIntoView({ block: "center" }))
    await evidence.focus()
    return evidence.evaluate((e) => e.getBoundingClientRect().top)
  }
  const receive = async (n: number, amount: string, top: number) => {
    count = n
    const read = page.waitForResponse((r) => r.url().includes("joint-report?"))
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
    if (n === 13) {
      try {
        await expect(page.getByText(/Current account unverified/)).toBeVisible()
        await expect(confirm).toBeDisabled()
        await expect(evidence).toBeFocused()
        expect(
          Math.abs((await evidence.evaluate((el) => el.getBoundingClientRect().top)) - top)
        ).toBeLessThan(3)
      } finally {
        firstUpdate.resolve()
      }
    }
    await (await read).finished()
    await expect(page.getByText(amount, { exact: true })).toBeVisible()
    await expect(confirm).toBeDisabled()
    await expect(page.getByText(/Controls changed/)).toBeVisible()
    await expect(resumeDisplay).toBeVisible()
    await expect(held).toBeVisible()
    await expect(notice).toHaveText("New activity available.")
    await expect(notice).toBeVisible()
    await expect(
      page.getByRole("alert").filter({ hasText: "New activity available." })
    ).toHaveCount(0)
    await expect(evidence).toBeFocused()
    await expect(evidence).toBeInViewport()
    const detail = evidence.locator("..").locator("pre")
    await expect(detail).toBeVisible()
    await expect(detail).toContainText(base.state.journal[0].intent_id)
    expect(
      Math.abs((await evidence.evaluate((e) => e.getBoundingClientRect().top)) - top)
    ).toBeLessThan(3)
    // Equal cash does not show which refresh was accepted. Observe without moving focus.
    const file = page.waitForEvent("download")
    await button("Download shared-lifetime JSON").evaluate((el) =>
      (el as HTMLButtonElement).click()
    )
    const { readFile } = await import("node:fs/promises")
    const received = JSON.parse(await readFile(await (await file).path(), "utf8"))
    expect(received.version).toBe(String(n).padStart(64, "0"))
    expect(received.state.journal).toHaveLength(n)
    await expect(evidence).toBeFocused()
  }
  const pauseDisplay = button("Pause journal updates")
  const resumeDisplay = button("Resume journal updates")
  await pauseDisplay.click()
  await expect(resumeDisplay).toBeFocused()
  const held = page.getByText("Display paused · This affects the list only")
  const description = page.getByText(/Journal · Through/)
  const notice = description.getByRole("status")
  await expect(held).toBeVisible()
  const boundary = (await description.innerText()).match(/Through .* UTC/)![0]
  const transitions = await notice.evaluateHandle((node) => {
    const seen: string[] = []
    const changes = new MutationObserver(() => seen.push(node.textContent ?? ""))
    changes.observe(node, { subtree: true, characterData: true, childList: true })
    return { seen, changes }
  })
  expect(reads).toBe(1)
  await expect(confirm).toBeEnabled()
  const top = await inspect()
  await receive(8, "5.960000", top)
  await expect(description).toContainText(boundary)
  await receive(12, "5.960000", top)
  await receive(13, "9.960000", top)
  await receive(14, "9.960000", top)
  await receive(28, "13.960000", top)
  await receive(33, "13.960000", top)
  const decisions = page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: /^#\d+ ·/ })
  await expect(decisions).toHaveCount(7)
  await expect(decisions.first()).toContainText("#7 ·")
  await expect(description).toContainText(boundary)
  expect(
    await transitions.evaluate(({ seen, changes }) => {
      changes.disconnect()
      return seen
    })
  ).toEqual(["New activity available."])
  await resumeDisplay.press("Enter")
  await expect(pauseDisplay).toBeFocused()
  await expect(confirm).toBeDisabled()
  await expect(held).toHaveCount(0)
  await expect(notice).toBeEmpty()
  await expect(decisions).toHaveCount(12)
  await expect(decisions.first()).toContainText("#33 ·")
  await expect(page.getByText(/#28 · Cash returned/)).toBeVisible()
  await button("Earlier decisions").click()
  await receive(48, "13.960000", await inspect())
  await button("Back to shared accounts").click()
  await expect(page.getByLabel("Shared account ID")).toHaveValue(id)
  await open("9a0a9c11-30ba-426f-8fd9-2424b6c50002")
  await expect(row).toBeVisible()
  await expect(evidence).not.toBeVisible()
  await expect(button("Show latest activity")).toHaveCount(0)
  await expect(resumeDisplay).toHaveCount(0)
  await expect(confirm).toHaveCount(0)
  expect(writes).toEqual([])
  expect(reads).toBe(8) // Initial read, then one per refresh at 8, 12, 13, 14, 28, 33 and 48.
})

test("interrupted dispatch preserves one start, one decision and attributable controls", async ({
  page,
}) => {
  test.setTimeout(80000)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const primary = "550abb4a-116e-49b6-9f8b-b47e7987e921",
    other = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
  await page.goto("/")
  const headers = { origin: new URL(page.url()).origin, connection: "close" }
  const workspace = await (await page.request.get("/api/workspace", { headers })).json()
  const run = workspace.linked_runs.find((r: { draft_id: string }) => r.draft_id === primary).run_id
  const report = await (
    await page.request.get("/api/run-export", { params: { run }, headers })
  ).json()
  const attempts = new Map<string, string[]>()
  let reads = 0,
    id = ""
  page.on("request", (r) => {
    if (r.url().includes("/api/joint-report?")) reads++
  })
  for (const name of ["start", "step"]) {
    const path = "/api/joint-" + name
    const sent: string[] = []
    attempts.set(name, sent)
    await page.route("**" + path, async (route) => {
      const body = route.request().postDataJSON()
      sent.push(route.request().postData()!)
      if (name === "start") id = body.shared_account_id
      if (sent.length === 1) return route.abort("connectionreset")
      expect(sent).toEqual([sent[0], sent[0]])
      // An earlier delivery wins after the last inspection but before the explicit retry.
      const prior = await page.request.post(path, { data: body, headers })
      expect((await prior.json()).outcome).toBe("committed")
      const response = await route.fetch({
        headers: { ...route.request().headers(), ...headers },
        maxRetries: 0,
      })
      expect(response.status()).toBe(200)
      await route.fulfill({ response })
    })
  }
  await page.getByRole("link", { name: "Forward & Replay", exact: true }).click()
  await button("Replay JSON").click()
  await selectMembers(page, primary, other)
  await page.getByLabel("Shared cash").fill("10.00")
  await page.getByLabel("Start · Unix milliseconds").fill(String(report.config.start_ms))
  await page.locator("textarea").fill(JSON.stringify([report.observations[0].event]))
  await button("Review shared simulation").click()
  const snapshot = async () =>
    (
      await page.request.get("/api/joint-report", { params: { shared_account_id: id }, headers })
    ).json()
  for (const name of ["start", "step"]) {
    await button(name === "start" ? "Start Replay" : "Advance one step").click()
    const retry = button("Retry identical " + name)
    await expect(retry).toBeEnabled()
    for (let i = 0; i < 2; i++) {
      const read = page.waitForResponse((r) => r.url().includes("/api/joint-report?"))
      await button(name === "start" ? "Check account" : "Check same step").click()
      expect((await read).status()).toBe(name === "start" ? 404 : 200)
      await expect(retry).toBeEnabled()
      expect(attempts.get(name)).toHaveLength(1)
    }
    const before = reads
    await retry.click()
    if (name === "start") {
      await expect(page.getByText(/Existing simulation returned/)).toBeVisible()
      await button("Open verified account").click()
      await expect(button("Advance one step")).toBeEnabled()
      expect(reads).toBe(before)
    } else {
      await expect(page.getByText(/Step .* verified ·/)).toBeVisible()
      expect(reads).toBe(before + 1)
    }
    expect(attempts.get(name)).toHaveLength(2)
  }
  const state = (await snapshot()).state
  expect(state.journal).toHaveLength(1)
  expect(state.journal[0].step_id).toBe(JSON.parse(attempts.get("step")![0]).step_id)
  const cases = [
    "member",
    "action",
    "reviewed",
    "outcome",
    "effect",
    "pre-command snapshot",
    "unchanged state",
    "missing",
    "later",
    "valid",
  ]
  for (const fault of cases) {
    const before = await snapshot()
    const member = Object.keys(before.config.members)[0]
    const second = Object.keys(before.config.members)[1]
    const pause = !before.state.members[member].paused
    const path = pause ? "pause" : "resume"
    const prior = reads
    await page.route(
      "**/api/joint-" + path,
      async (route) => {
        const command = route.request().postDataJSON()
        expect(command.member).toBe(member)
        const response = await route.fetch({
          headers: { ...route.request().headers(), ...headers },
          maxRetries: 0,
        })
        const receipt = await response.json()
        expect(receipt.current).toEqual(await snapshot())
        expect(receipt.paused[member]).toBe(pause)
        if (fault === "member") receipt.member = second
        if (fault === "action") receipt.action = "release"
        if (fault === "reviewed") receipt.reviewed_version = receipt.version
        if (fault === "outcome") receipt.outcome = "unchanged"
        if (fault === "effect") {
          receipt.paused[member] = !pause
          receipt.paused[second] = true
        }
        if (fault === "unchanged state") receipt.current.state.members[member].paused = !pause
        if (fault === "pre-command snapshot") receipt.current = before
        if (fault === "missing") receipt.current = null
        if (fault === "later") {
          const peer = await page.request.post("/api/joint-" + (pause ? "resume" : "pause"), {
            headers,
            data: { ...command, version: receipt.version },
          })
          expect(peer.status()).toBe(200)
          receipt.current = await snapshot()
          expect(receipt.current.version).not.toBe(receipt.version)
        }
        await route.fulfill({ json: receipt })
      },
      { times: 1 }
    )
    const action = button((pause ? "Pause member …" : "Resume member …") + member.slice(-6))
    await action.focus()
    await action.press("Enter")
    const confirm = page.locator("section").filter({ has: button("Confirm change") })
    await expect(confirm).toContainText("Member …" + member.slice(-6))
    await expect(confirm).toContainText(member)
    await button("Confirm change").click()
    const valid = ["missing", "later", "valid"].includes(fault)
    await expect(
      page.getByText(valid ? /Change committed\./ : /Outcome unknown\. This request/)
    ).toBeVisible()
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Member …" + member.slice(-6) })
        .first()
    ).toContainText(member)
    if (fault === "later") await expect(page.getByText(/changed since this result/)).toBeVisible()
    expect(reads - prior).toBe(valid && fault !== "missing" ? 0 : 1)
  }
  const final = await snapshot()
  expect(final.state.journal.filter((r: { step_id?: string }) => r.step_id)).toHaveLength(1)
  expect(final.state.pending).toBeNull()
})

test("a reviewed proposal belongs to the first claim and a competing pause fences a lost step", async ({
  page,
}) => {
  test.setTimeout(80000)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await page.goto("/?tool=shared")
  const headers = { origin: new URL(page.url()).origin, connection: "close" }
  const read = async (id: string) =>
    (
      await page.request.get("/api/joint-report", {
        params: { shared_account_id: id },
        headers,
      })
    ).json()
  const original = await read("9a0a9c11-30ba-426f-8fd9-2424b6c50002")
  const [[index, first], [, second]] = original.config.schedule
  await button("Replay JSON").click()
  await selectMembers(page, first, second)
  await page.getByLabel("Shared cash").fill("10.00")
  await page.getByLabel("Start · Unix milliseconds").fill(String(original.request.start_ms))
  await page.locator("textarea").fill(JSON.stringify(original.request.events))
  for (const change of ["later", "missing"]) {
    await page.route(
      "**/api/joint-review",
      async (route) => {
        const result = await route.fetch({
          headers: { ...route.request().headers(), ...headers },
          maxRetries: 0,
        })
        expect(result.status()).toBe(200)
        const json = await result.json()
        expect(json.replay.first_claim).toEqual([index, first])
        const [group] = json.exposure.events
        const [a, b] = group.outcomes
        expect([a.asset, a.proposed_member, b.asset]).toEqual(["8020", first, "8021"])
        if (change === "later") {
          b.proposed_member = second
          b.proposed_usd = a.proposed_usd
        } else group.proposed_usd = "0"
        a.proposed_member = null
        a.proposed_usd = "0"
        await route.fulfill({ json })
      },
      { times: 1 }
    )
    const response = page.waitForResponse((r) => r.url().endsWith("/api/joint-review"))
    await button("Review shared simulation").click()
    await response
    await expect(page.getByText(/account, revision or evidence did not match/)).toBeVisible()
    await expect(button("Start Replay")).toHaveCount(0)
  }
  await button("Review shared simulation").click()
  await expect(page.getByText(/Next possible entry/)).toContainText("2.02")
  const started = page.waitForResponse((r) => r.url().endsWith("/api/joint-start"))
  await button("Start Replay").click()
  const { shared_account_id: id } = await (await started).json()
  await button("Open verified account").click()
  const originalRun = await read(id)
  expect(originalRun.config.schedule).toEqual(original.config.schedule)
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.url().endsWith("/api/joint-step")) writes.push(r.postDataJSON().step_id)
  })
  await page.route("**/api/joint-step", (route) => route.abort("connectionreset"), { times: 1 })
  const lost = page.waitForRequest((r) => r.url().endsWith("/api/joint-step"))
  await button("Advance one step").click()
  const command = (await lost).postDataJSON()
  await expect(button("Retry identical step")).toBeEnabled()
  const peer = await page.context().newPage()
  const pause = await peer.request.post("/api/joint-pause", {
    headers,
    data: { shared_account_id: id, member: first, version: command.version },
  })
  expect(pause.status()).toBe(200)
  await peer.close()
  for (let n = 0; n < 2; n++) {
    await button("Check same step").click()
    await expect(button("Use current Replay")).toBeEnabled()
    await expect(page.getByText("Step " + command.step_id, { exact: true })).toBeVisible()
    await expect(button("Retry identical step")).toHaveCount(0)
    if (!n) {
      await button("Back to shared accounts").click()
      await page.getByLabel("Shared account ID").fill(id)
      await button("Open account").click()
    }
  }
  expect(writes).toEqual([command.step_id])
  const delayed = await page.request.post("/api/joint-step", { headers, data: command })
  expect((await delayed.json()).outcome).toBe("refused")
  expect((await read(id)).state.journal).toEqual([])
  await button("Use current Replay").click()
  await expect(page.getByText(/remains unattributed/)).toBeVisible()
  expect(writes).toHaveLength(1)
  await button("Advance one step").click()
  await expect(page.getByText(/Step .* verified ·/)).toBeVisible()
  const after = await read(id)
  expect(after.state.journal).toHaveLength(1)
  expect(after.state.journal[0].step_id).toBe(writes[1])
  expect(writes[1]).not.toBe(command.step_id)
  expect(after.state.pending).toBeNull()
  expect(after.state.cash_usd).toBe(originalRun.state.cash_usd)
})
test("two same-name strategies retain unequal fills under reordered and swapped allocations", async ({
  page,
}) => {
  const id = "9a0a9c11-30ba-426f-8fd9-2424b6c50006"
  const url = "/api/joint-report?shared_account_id=" + id
  const good = await (await page.request.get(url)).json()
  const [a, b] = Object.keys(good.state.members).sort()
  const fills = good.state.journal.filter((r: { kind: string }) => r.kind === "matched")
  expect(
    fills.map((r: { member: string; result: { fills: { size: string }[] } }) => [
      r.member,
      r.result.fills.map((f) => f.size),
    ])
  ).toEqual([
    [a, ["9.90"]],
    [b, ["2.10"]],
  ])
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(r.url())
  })
  await page.goto("/?tool=shared")
  for (const swap of [true, false]) {
    const wire = structuredClone(good)
    const members = wire.state.members
    const held = wire.exposure.unlinked[0].held_by_member
    wire.state.members = { [b]: members[swap ? a : b], [a]: members[swap ? b : a] }
    wire.exposure.unlinked[0].held_by_member = { [b]: held[swap ? a : b], [a]: held[swap ? b : a] }
    await page.route("**/api/joint-report?*", (route) => route.fulfill({ json: wire }), {
      times: 1,
    })
    if (swap) {
      await page.getByLabel("Shared account ID").fill(id)
      await button("Open account").click()
      await expect(page.getByText(/account, revision or evidence did not match/)).toBeVisible()
      await expect(button("Download shared-lifetime JSON")).toHaveCount(0)
    } else {
      await button("Retry").click()
      const file = page.waitForEvent("download")
      await button("Download shared-lifetime JSON").click()
      const { readFile } = await import("node:fs/promises")
      expect(JSON.parse(await readFile(await (await file).path(), "utf8"))).toEqual(good)
    }
  }
  expect(writes).toEqual([])
  expect(await (await page.request.get(url)).json()).toEqual(good)
  await page.goto("/?tool=builder")
  const draft = page.getByRole("group", { name: new RegExp(b) })
  const read = page.waitForResponse("**/api/preview")
  await draft.getByText("Review for Live").click()
  const proposal = await (await read).json()
  expect(proposal.live).toEqual({
    draft: b,
    revision: 1,
    terms_id: proposal.terms_id,
    account: null,
    mode: "live",
    decision: "disabled",
    authorized_debit: "0",
  })
  await expect(page.getByRole("region", { name: "Live review" })).toContainText(b)
  await button("Back to saved drafts").click()
  await page.goto("/?tool=shared")
  await page.getByLabel("Shared account ID").fill(id)
  await button("Open account").click()
  await button("Pause member …" + b.slice(-6)).press("Enter")
  await expect(
    page.getByText(/No unsent buy to cancel for this member. Replay finished/)
  ).toBeVisible()
  const paused = page.waitForRequest("**/api/joint-pause")
  await button("Confirm change").click()
  expect((await paused).postDataJSON()).toMatchObject({
    member: b,
    shared_account_id: id,
    version: good.version,
  })
  await expect(page.getByText(/Change committed\./)).toBeVisible()
  const after = await (await page.request.get(url)).json()
  expect(after.state.members[b]).toEqual({ ...good.state.members[b], paused: true })
  expect(after.state.members[a]).toEqual(good.state.members[a])
  expect(after.state.journal).toEqual(good.state.journal)
  expect(writes.map((r) => new URL(r).pathname).filter((p) => p !== "/api/entry-example")).toEqual([
    "/api/preview",
    "/api/joint-pause",
  ])
})

test("copy size explains two buys and Live review leaves the linked Shadow unchanged", async ({
  page,
}) => {
  const primary = "550abb4a-116e-49b6-9f8b-b47e7987e921"
  const row = page.getByRole("group", { name: new RegExp(primary) })
  const before = await (await page.request.get("/api/workspace")).json()
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
  })
  const choice = page.getByRole("combobox", { name: "Copy size" })
  const box = page.getByRole("region", { name: "Copy size example" })
  const rows = box.getByRole("row").filter({ has: page.getByRole("rowheader") })
  const firstView = async () => {
    await page.evaluate(() => document.fonts.ready)
    return rows.evaluateAll(
      (items) =>
        items.length === 2 &&
        items.every((el) => {
          const r = el.getBoundingClientRect()
          if (
            r.width <= 0 ||
            r.height <= 0 ||
            r.top + scrollY < 0 ||
            r.bottom + scrollY > innerHeight ||
            r.left < 0 ||
            r.right > innerWidth
          )
            return false
          for (
            let node: Element | null = el;
            node && node !== document.body;
            node = node.parentElement
          ) {
            const bounds = node.getBoundingClientRect(),
              style = getComputedStyle(node)
            if (
              style.overflowX !== "visible" &&
              (node.scrollWidth > node.clientWidth + 1 || node.scrollLeft !== 0)
            )
              return false
            if (
              style.overflowY !== "visible" &&
              (bounds.top > r.top + 1 || bounds.bottom < r.bottom - 1 || node.scrollTop !== 0)
            )
              return false
          }
          return el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
        })
    )
  }
  // The pending answer must preserve different neighboring controls in the
  // two-column and stacked editors. Limit repetition to this pointer check.
  const checkPending = async (holding: Locator, openMenu?: Locator) => {
    await page.goto("/")
    await openMenu?.click()
    await page.getByRole("link", { name: "Builder", exact: true }).click()
    await expect(page.getByRole("heading", { name: "Strategy Builder" })).toBeInViewport()
    await expect(rows).toHaveCount(2)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    expect(await firstView()).toBe(true)
    await expect(rows).toHaveText([
      /9 shares.*9[.]90 shares.*Size fits.*4[.]999500 USD/s,
      /11 shares.*9[.]90 shares.*Size fits.*4[.]999500 USD/s,
    ])
    const selected = page.getByRole("group", { name: /78f23215-80e1-4ad3-9bc5-b17b5d994600/ })
    await selected.getByRole("button", { name: "Duplicate" }).click()
    await page.getByLabel("Draft name").fill("Morning trades")
    await page.locator("#budget").fill("50.00")
    await page.locator("#entry").fill("5.00")
    const gate = Promise.withResolvers<void>()
    await page.route(
      "**/api/entry-example",
      async (route) => {
        if (route.request().postDataJSON().sizing.mode === "percentage") await gate.promise
        await route.continue()
      },
      { times: 1 }
    )
    await choice.press("Enter")
    await page.getByRole("option", { name: "Percentage of trader shares" }).press("Enter")
    const waiting = box.getByText("Checking simulated costs…")
    await expect(waiting).toBeVisible()
    await expect(box).not.toContainText("USD fee")
    await expect(box).not.toContainText("Size fits")
    const underPointer = (before?: number[]) =>
      holding.evaluate((el, prior) => {
        const r = el.getBoundingClientRect()
        const point = prior ?? [r.x + r.width / 2, r.y + r.height / 2]
        return {
          point,
          top: r.top + scrollY,
          hit: el.contains(document.elementFromPoint(point[0], point[1])),
        }
      }, before)
    const beforeAnswer = await underPointer()
    expect(beforeAnswer.hit).toBe(true)
    await page.mouse.move(beforeAnswer.point[0], beforeAnswer.point[1])
    await expect(choice).toBeFocused()
    gate.resolve()
    await expect(box).toContainText("2.777500 USD")
    const ready = await underPointer(beforeAnswer.point)
    expect(Math.abs(ready.top - beforeAnswer.top)).toBeLessThan(1)
    expect(ready.hit).toBe(true)
    await expect(choice).toBeFocused()
    await expect(page.getByLabel("Draft name")).toHaveValue("Morning trades")
    await expect(rows).toHaveCount(2)
    expect(await firstView()).toBe(true)
    await expect(rows.last()).toBeInViewport({ ratio: 1 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await expect(page.getByRole("banner")).toBeInViewport()
    await expect(choice).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole("heading", { name: "Copy settings" })).toBeInViewport()
    expect(
      await rows.evaluateAll((items) =>
        items.every((row) => {
          const r = row.getBoundingClientRect()
          return [r.left + 4, r.right - 4].every((x) =>
            [r.top + 4, r.bottom - 4].every((y) => row.contains(document.elementFromPoint(x, y)))
          )
        })
      )
    ).toBe(true)
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await checkPending(page.getByRole("combobox", { name: "Holding policy" }))
  await page.setViewportSize({ width: 390, height: 844 })
  await checkPending(
    box.getByRole("button", { name: "9 shares", exact: true }),
    page.getByRole("button", { name: /Workspace menu/ })
  )
  const valid = async () =>
    rows.evaluateAll((items) => {
      const expected = [
        ["9 shares", "4.50 USD", "4.50 shares", "Size fails", "0 USD", "0.022500 USD fee"],
        ["11 shares", "5.50 USD", "5.50 shares", "Size fits", "2.777500 USD", "0.027500 USD fee"],
      ]
      return (
        items.length === expected.length &&
        items.every((row, i) => {
          const [leader, cost, target, effect, debit, reason] = expected[i]
          const header = (
            row.querySelector("th,[role=rowheader]") as HTMLElement
          )?.innerText.replace(/\s+/g, " ")
          const content = (row as HTMLElement).innerText.replace(/\s+/g, " ")
          const words = content.split(" ")
          return (
            header?.includes(leader) &&
            header.includes(cost) &&
            content.includes(target) &&
            content.includes(effect) &&
            words.includes(debit.split(" ")[0]) &&
            content.includes(debit) &&
            content.includes(reason)
          )
        })
      )
    })
  expect(await valid()).toBe(true)
  // Cross the point where long amounts and the adjacent rows wrap.
  await page.emulateMedia({ colorScheme: "dark" })
  for (const [w, h] of [
    [375, 812],
    [360, 800],
    [359, 800],
    [390, 844],
  ]) {
    await page.setViewportSize({ width: w, height: h })
    await expect(page.getByRole("banner")).toBeInViewport()
    expect(await firstView()).toBe(true)
    expect(await valid()).toBe(true)
    await expect(rows.last()).toBeInViewport({ ratio: 1 })
  }
  await box.evaluate((el) => (el.style.paddingTop = "100vh"))
  expect(await firstView()).toBe(false)
  await box.evaluate((el) => el.style.removeProperty("padding-top"))
  expect(await firstView()).toBe(true)
  for (const [a, b] of [
    ["Size fails", "Size fits"],
    ["0", "2.777500"],
  ]) {
    const swap = async () =>
      box.getByRole("table").evaluate(
        (el, [a, b]) => {
          const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          const pair = new Map<string, Node>()
          for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
            if (node.textContent === a || node.textContent === b) pair.set(node.textContent, node)
          }
          pair.get(a)!.textContent = b
          pair.get(b)!.textContent = a
        },
        [a, b]
      )
    await swap()
    expect(await valid()).toBe(false)
    await swap()
    expect(await valid()).toBe(true)
  }
  await box.getByRole("button", { name: "Cost details" }).click()
  await expect(box).toContainText("2.272500 USD")
  await box.getByRole("button", { name: "Cost details" }).click()
  await choice.evaluate((el) => {
    const row = document.querySelector(
      '[aria-label="Illustrative Shadow buys"] tbody tr:last-child'
    )!
    window.scrollBy(
      0,
      Math.min(row.getBoundingClientRect().top, el.getBoundingClientRect().top) - 98
    )
  })
  await expect(rows.last()).toBeInViewport({ ratio: 1 })
  await expect(choice).toBeInViewport({ ratio: 1 })
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"))
  expect(await valid()).toBe(true)
  expect(
    await box
      .locator("bdi")
      .evaluateAll((nodes) => nodes.every((el) => el.getClientRects().length === 1))
  ).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.evaluate(() => document.documentElement.style.removeProperty("font-size"))
  await page.setViewportSize({ width: 1280, height: 720 })
  expect(await valid()).toBe(true)
  await page.emulateMedia({ colorScheme: "light" })
  await page.getByLabel("Share %").fill("100")
  await expect(page.getByLabel("Share %")).toHaveAccessibleDescription(/choose 1:1/)
  await page.route("**/api/entry-example", (route) => route.abort(), { times: 1 })
  await page.getByLabel("Share %").fill("60.1")
  // The one retry can sit beside the edit. It must still belong to this preview.
  const status = box.getByRole("status")
  const retry = page.getByRole("button", { name: "Retry example", exact: true })
  await expect(status).toContainText("Cannot verify · Debit unknown")
  await expect(status).toHaveAttribute("id", "example-error")
  await expect(retry).toHaveAttribute("aria-describedby", "example-error")
  await expect(retry).toHaveAccessibleDescription(/Cannot verify · Debit unknown/)
  await expect(page.getByLabel("Share %")).toBeFocused()
  await expect(retry).toBeInViewport({ ratio: 1 })
  const attempts = writes.filter((path) => path === "/api/entry-example").length
  await retry.click()
  await expect(status).toHaveAttribute("id", "example-result")
  await expect(status).toBeFocused()
  await expect(status).toHaveAttribute("aria-busy", "false")
  expect(writes.filter((path) => path === "/api/entry-example")).toHaveLength(attempts + 1)
  await test.step("Explain sizing and the per-buy limit", async () => {
    await expect(box).toContainText("6.61 shares")
    await choice.click()
    await page.getByRole("option", { name: "1:1 share target" }).click()
    await expect(box.getByRole("region", { name: "Strategy example" })).toContainText(
      "Over per-buy limit"
    )
    await expect(rows.last()).toContainText("0 USD")
    await expect(rows.last()).not.toContainText("5.555000 USD")
    await box.getByRole("button", { name: "Cost details" }).click()
    await expect(box).toContainText("Hypothetical cost 5.555000 USD")
    await box.getByRole("button", { name: "Cost details" }).click()
  })
  await choice.click()
  await page.getByRole("option", { name: "Percentage of trader shares" }).click()
  await expect(page.getByLabel("Share %")).toHaveValue("60.1")
  await expect(box).toContainText("5.40 shares")
  await page.getByLabel("Share %").fill("50")
  await expect(box).toContainText("2.777500 USD")
  await page.getByLabel("Draft name").fill("Partner")
  const other = page.getByRole("group", { name: /78f23215-80e1-4ad3-9bc5-b17b5d994601/ })
  const otherReview = other.getByRole("button", { name: "Review for Live" })
  await otherReview.press("Enter")
  const partnerReview = page.getByRole("region", { name: "Live review", exact: true })
  await expect(partnerReview).toContainText(partner(1))
  await expect(partnerReview).toContainText("2.02 USD")
  await expect(partnerReview).toContainText("0 USD authorized")
  await expect(rows).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Strategy example" })).toHaveCount(0)
  await partnerReview.getByRole("button", { name: "Back to saved drafts" }).press("Escape")
  await expect(otherReview).toBeFocused()
  await expect(page.getByLabel("Draft name")).toHaveValue("Partner")
  await expect(box).toContainText("2.777500 USD")
  await choice.click()
  await page.getByRole("option", { name: "1:1 share target" }).click()
  await row.getByText("Review for Live").click()
  const live = page.getByRole("region", { name: "Live review" })
  await expect(live).toContainText("0 USD authorized")
  await expect(live).toContainText("Harbor")
  await test.step("Return from Live review to the same simulation", async () => {
    await expect(live).toContainText("No trading authorization")
    await expect(live).not.toContainText("No trading account")
    const back = live.getByRole("button", { name: "Back to saved drafts" })
    const tryShadow = live.getByRole("button", { name: "Try in Shadow" })
    const checkActions = async () => {
      await expect(live.getByText("0 USD authorized")).toBeInViewport({ ratio: 1 })
      await expect(back).toBeInViewport({ ratio: 1 })
      await expect(tryShadow).toBeInViewport({ ratio: 1 })
    }
    await checkActions()
    await page.setViewportSize({ width: 620, height: 844 })
    await checkActions()
    await tryShadow.click()
    const simulation = page.getByRole("region", { name: "Shadow review" })
    await expect(simulation).toContainText(primary)
    await expect(simulation).toContainText("Harbor")
    await expect(simulation.getByRole("button", { name: "Find existing simulation" })).toBeVisible()
    await simulation.getByRole("button", { name: "Cancel" }).click()
    await expect(row.getByRole("button", { name: "Review for Live" })).toBeFocused()
    await expect(choice).toContainText("1:1 share target")
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(620)
  await page.setViewportSize({ width: 1280, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280)
  expect(writes.filter((p) => p !== "/api/preview" && p !== "/api/entry-example")).toEqual([])
  expect(await (await page.request.get("/api/workspace")).json()).toEqual(before)
})

test("a named outcome keeps one edited draft and the current server verdict through review", async ({
  page,
}, info) => {
  test.setTimeout(50000)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const watch = {
    id: "0c121d82-1341-4ccd-a1af-83444592afdd",
    revision: 1,
    label: "Public scope",
    address: "0x" + "7".repeat(40),
  }
  const positions = ["ab", "bc"].map((k, i) => ({
    condition_id: "0x" + k.repeat(32),
    asset_id: String(75 + i),
    slug: "late-" + i,
  }))
  const at = "2026-12-15T06:10:00+00:00"
  const title = "Threshold above 50?"
  let rules = 0
  let writes = 0
  const started = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>(),
    responded = Promise.withResolvers<void>()
  page.on("request", (r) => {
    if (
      r.method() !== "GET" &&
      !["/api/preview", "/api/entry-example"].includes(new URL(r.url()).pathname)
    )
      writes++
  })
  await page.route("**/api/workspace", async (route) => {
    const json = await (await route.fetch()).json()
    json.preferences.time_zone = "Asia/Tehran"
    await route.fulfill({ json })
  })
  await page.route("**/api/watched", (r) => r.fulfill({ json: { wallets: [watch] } }))
  await page.route("**/api/watch-view?*", (r) =>
    r.fulfill({
      json: {
        ...watch,
        portfolio: { unavailable: true, temporary: true },
        positions: {
          address: watch.address,
          wallet_id: watch.id,
          source: "Polymarket Predictions Data API v2",
          currency: "USDC",
          cursor: null,
          next_cursor: null,
          more: false,
          limit_reached: false,
          observed_at: at,
          stale: false,
          items: positions.map((m) => ({
            asset_id: m.asset_id,
            market_identity: m,
            title,
            outcome: "Yes",
            status: "OPEN",
            shares: "1.00",
            value_usdc: "0.51",
          })),
        },
      },
    })
  )
  await page.route("**/api/market-rules?*", (r) => {
    const query = Object.fromEntries(new URL(r.request().url()).searchParams)
    rules++
    return r.fulfill({
      json: {
        ...query,
        source: "Polymarket Gamma market",
        observed_at: at,
        stale: false,
        question: title,
        rules: "Higher at close.",
        closed: false,
        scheduled_end: null,
        source_url: "https://gamma-api.polymarket.com/markets/slug/" + query.slug,
        outcome: rules === 1 ? "No" : "Yes",
      },
    })
  })
  await page.route("**/api/entry-example", async (route) => {
    if (
      route.request().postDataJSON().rules?.price_max !== "0.60" ||
      route.request().postDataJSON().rules?.conditions
    )
      return route.continue()
    const response = await route.fetch()
    expect((await response.json()).examples[1].decision.status).toBe("copy")
    started.resolve()
    await release.promise
    try {
      await route.fulfill({ response })
    } finally {
      responded.resolve()
    }
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/?tool=builder")
  await page
    .getByRole("group", { name: /78f23215-80e1-4ad3-9bc5-b17b5d994600/ })
    .getByRole("button", { name: "Duplicate" })
    .click()
  const name = page.getByLabel("Draft name")
  await name.fill("Morning trades")
  await page.locator("#entry").fill("5.00")
  await page.locator("#budget").fill("50.00")
  await button("Advanced · Entry rules and protection").click()
  await button("Customize this draft").click()
  await button("Which buys to copy").click()
  const cap = page.getByLabel("Maximum · USD/share", { exact: true })
  const verdict = page.getByRole("region", { name: "Strategy example" })
  const against = page.getByLabel("Against trader · ¢/share", { exact: true })
  const slip = page.getByLabel("From my quote · ¢/share", { exact: true })
  const costs = page.getByRole("region", { name: "Copy size example" })
  const rows = costs.getByRole("row").filter({ has: page.getByRole("rowheader") })
  async function size(label: string) {
    await page.getByRole("combobox", { name: "Copy size" }).click()
    await page.getByRole("option", { name: label, exact: true }).click()
  }
  await against.fill("2")
  await slip.fill("2")
  await expect(costs).toContainText("Limit 0.52 USD/share")
  await expect(rows).toHaveText([/9[.]52 shares/, /9[.]52 shares/])
  await page.locator("#entry").fill("5.60")
  await size("1:1 share target")
  await expect(rows).toHaveText([/Size fits.*4[.]726800 USD/s, /Size fails.*0 USD/s])
  await expect(verdict).toContainText("Skip")
  await expect(verdict).toContainText("0 USD debit")
  await button("Cost details").click()
  await expect(costs).toContainText("Hypothetical cost 5.777200 USD")
  await button("Cost details").click()
  await against.fill("0")
  await expect(verdict).toContainText("5.555000 USD debit")
  await against.fill("2")
  await page.locator("#entry").fill("2.55")
  await size("Market minimum")
  await expect(rows).toHaveText([/Size fails.*0 USD/s, /Size fails.*0 USD/s])
  await expect(verdict).toContainText("Skip")
  await slip.fill("")
  await against.fill("")
  await expect(verdict).toContainText("2.525000 USD debit")
  await size("Fixed amount")
  await page.locator("#entry").fill("5.00")
  await cap.fill("0.40")
  await expect(verdict).toContainText("Trader price 0.50 exceeds 0.40")
  await expect(verdict).toContainText("0 USD debit")
  await expect(verdict).toContainText("Skip")
  await cap.fill("0.50")
  await expect(verdict).toContainText("Would copy")
  await button("Reduce exposure").click()
  const stop = page.getByLabel("Stop loss · %", { exact: true })
  const take = page.getByLabel("Take profit · %", { exact: true })
  const floor = page.getByLabel("Sell floor · USD/share", { exact: true })
  await stop.fill("10")
  await take.fill("20")
  await floor.fill("0.450001")
  await expect(verdict).toContainText("protective threshold cannot be reached")
  await floor.fill("0.45")
  const levels = page.getByRole("group", { name: "Illustrative exit levels" })
  await expect(levels).toContainText("at or below 0.4545 USD/share")
  await expect(levels).toContainText("at or above 0.606 USD/share")
  await expect(verdict).toContainText("Would copy")
  await take.fill("")
  await stop.fill("")
  await floor.fill("")
  await expect(levels).toHaveCount(0)
  await button("Reduce exposure").click()
  await cap.fill("0.60")
  await started.promise
  try {
    await cap.fill("0.40")
    await expect(verdict).toContainText("Skip")
  } finally {
    release.resolve()
  }
  await responded.promise
  await expect(verdict).toContainText("Trader price 0.50 exceeds 0.40")
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  await page.getByText("Public scope", { exact: true }).click()
  const inspect = button("Inspect market rules")
  await expect(inspect).toHaveCount(2)
  await inspect.last().click()
  await expect(page.getByRole("dialog")).toContainText("Token 76")
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible()
  await expect(button("Use this market")).toHaveCount(0)
  await button("Retry").click()
  await expect(page.getByRole("dialog")).toContainText("late-1")
  await button("Use this market").click()
  await expect(name).toHaveValue("Morning trades")
  await expect(verdict).toContainText("Trader price 0.50 exceeds 0.40")
  // Returning from Accounts preserves both disclosures. The correction must
  // reach the same field without toggling the open group closed.
  await expect(button("Which buys to copy")).toHaveAttribute("aria-expanded", "true")
  await button("Edit price ceiling").press("Enter")
  await expect(cap).toBeFocused()
  await expect(cap).toHaveValue("0.40")
  await button("Exclude market").click()
  await expect(button("Only Yes")).toBeDisabled()
  await expect(page.getByText(/Remove the conflicting exclusion/)).toBeVisible()
  await button("Markets and exclusions").click()
  const exclusion = page.getByLabel("Exclude condition IDs")
  await expect(exclusion).toHaveValue(positions[1].condition_id)
  await exclusion.fill("")
  await button("Markets and exclusions").click()
  await button("Only Yes").click()
  await page.getByRole("combobox", { name: "Entry timing" }).click()
  await page.getByRole("option", { name: "Late · last 20%" }).click()
  const time = page.getByRole("region", { name: "Timing example" })
  await expect(time).toContainText("09:44:00–09:45:00 Asia/Tehran")
  await expect(time).toContainText("06:14:00–06:15:00")
  await expect(time).toContainText("end excluded")
  await expect(verdict).toContainText("Trader price 0.50 exceeds 0.40")
  await cap.fill("0.50")
  await expect(verdict).toContainText("Cannot verify")
  await expect(verdict).toContainText("No verified market")
  await expect(verdict).not.toContainText("USD debit")
  const lower = page.getByLabel("From %", { exact: true })
  await lower.fill("80.000001")
  await expect(time).toContainText("09:44:00.000003")
  await expect(time).toContainText("06:14:00.000003")
  await expect(verdict).toContainText("Skip")
  await lower.fill("80")
  await expect(verdict).toContainText("Cannot verify")
  await button("Preview draft").click()
  const preview = page.locator("#preview-answer")
  await expect(preview).toContainText("Selected outcome · " + title + " · Yes")
  await expect(preview).toContainText(positions[1].condition_id)
  await expect(preview).not.toContainText(positions[0].condition_id)
  await expect(preview).toContainText("Include outcome tokens · 76")
  await expect(preview).toContainText("80–100%")
  await expect(preview).toContainText("Timing history unavailable")
  await page.setViewportSize({ width: 620, height: 844 })
  await expect(preview).toBeFocused()
  await expect(preview.getByRole("heading", { name: "Server preview" })).toBeInViewport({
    ratio: 1,
  })
  await expect(preview.getByText(/Selected outcome ·/)).toBeInViewport({ ratio: 1 })
  if (captureDiagnostics) {
    await page.screenshot({ path: info.outputPath("market-review.png"), animations: "disabled" })
  }
  await button("Back to Accounts").click()
  await expect(inspect.last()).toBeFocused()
  await expect(inspect.last()).toBeInViewport()
  expect(rules).toBe(2)
  expect(writes).toBe(0)
})

test("the same draft retains its exact timing, evidence and focused input", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const choose = async (label: string, name: string) => {
    await page.getByRole("combobox", { name: label, exact: true }).click()
    await page.getByRole("option", { name, exact: true }).click()
  }
  const waits = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const finished = Promise.withResolvers<void>()
  const requests: string[] = []
  let effects = 0
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      !["/api/preview", "/api/entry-example"].includes(new URL(r.url()).pathname)
    )
      effects++
  })
  await page.route("**/api/entry-example", async (route) => {
    const row = route.request().postDataJSON().rules?.windows?.[0]
    requests.push(row?.lower ?? "off")
    if (row?.lower === "20") {
      const response = await route.fetch()
      started.resolve()
      await waits.promise
      try {
        await route.fulfill({ response })
      } finally {
        finished.resolve()
      }
    } else await route.continue()
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/?tool=builder")
  const selected = page.getByRole("group", { name: /78f23215-80e1-4ad3-9bc5-b17b5d994600/ })
  await selected.getByRole("button", { name: "Duplicate" }).click()
  const name = page.getByLabel("Draft name")
  await name.fill("Morning trades")
  const entry = page.locator("#entry")
  const budget = page.locator("#budget")
  await budget.fill("50.00")
  await entry.fill("5.001")
  await expect(entry).toHaveAccessibleDescription(/two decimals/)
  await expect(budget).not.toHaveAttribute("aria-invalid", "true")
  await entry.fill("50.01")
  await expect(entry).toHaveAccessibleDescription(/must fit/)
  await expect(budget).toHaveAccessibleDescription(/must cover/)
  await entry.fill("5.00")
  await choose("Copy size", "Percentage of trader shares")
  await page.getByLabel("Share %").fill("0")
  await expect(page.getByLabel("Share %")).toHaveAccessibleDescription(/choose 1:1/)
  await page.getByLabel("Share %").fill("50")
  const rules = button("Advanced · Entry rules and protection")
  await rules.click()
  await button("Customize this draft").click()
  const example = page.getByRole("region", { name: "Timing example" })
  const plan = page.getByRole("complementary", { name: "Inactive drafts" })
  const visible = plan
    .getByRole("group", { name: "Entry and protection terms", exact: true })
    .first()
  const chooseTime = (name: string) => choose("Entry timing", name)
  const early = "Early · first 20%",
    late = "Late · last 20%"
  await chooseTime(early)
  await expect(example).toContainText("06:10:00–06:11:00")
  await expect(visible).toContainText("0–20%")
  await button("Preview draft").click()
  await expect(page.locator("#preview-answer")).toContainText("0–20%")
  await expect(button("Save inactive draft")).toBeEnabled()
  await chooseTime("Middle · 20–80%")
  await expect(button("Save inactive draft")).toBeDisabled()
  await started.promise
  try {
    await chooseTime(late)
    await expect(example).toContainText("06:14:00–06:15:00")
  } finally {
    waits.resolve()
  }
  await finished.promise
  await expect(example).toContainText("15 Dec 2026 UTC")
  await expect(example).not.toContainText("06:11:00")
  await expect(visible).toContainText("80–100%")
  const lower = page.getByLabel("From %", { exact: true })
  await expect(page.getByRole("slider")).toHaveCount(2)
  await expect(page.locator('[data-slot="slider-thumb"]')).toHaveCount(2)
  for (const control of [
    lower,
    ...(await page.locator('[data-slot="slider-thumb"]').all()),
    page.getByRole("combobox", { name: "Signal clock" }),
    example,
    visible,
    button("Preview draft"),
    name,
  ])
    await expect(control).toBeInViewport({ ratio: 1 })
  await lower.fill("100")
  await expect(lower).toHaveAccessibleDescription(/less than Until/)
  await expect(page.getByLabel("Until %", { exact: true })).toHaveAccessibleDescription(
    /greater than From/
  )
  await expect(button("Retry example")).toHaveCount(0)
  await expect(button("Preview draft")).toBeDisabled()
  await lower.fill("80")
  await expect(example).toContainText("06:14:00–06:15:00")
  await button("Add percentage range").click()
  await lower.last().fill("0")
  await page.getByLabel("Until %", { exact: true }).last().fill("20")
  await expect(example).toContainText("06:10:00–06:11:00")
  await expect(example).toContainText("06:14:00–06:15:00")
  await button("Reset timing to Anytime").click()
  await expect(example).toContainText("06:10:00–06:15:00")
  await chooseTime(late)
  await rules.click()
  const collapsed = page.getByRole("group", { name: "Entry and protection terms" }).first()
  await expect(collapsed).toContainText("80–100%")
  await expect(collapsed).toContainText("End excluded")
  await expect(collapsed).toContainText("Off")
  await page.setViewportSize({ width: 620, height: 844 })
  await rules.click()
  await lower.focus()
  await lower.press("Home")
  await lower.press("Shift+ArrowRight")
  await button("Inspect inactive draft").click()
  await expect(name).toBeFocused()
  await button("Back to timing").click()
  await expect(lower).toBeFocused()
  await expect(lower).toBeInViewport()
  expect(
    await lower.evaluate((el) => [
      (el as HTMLInputElement).selectionStart,
      (el as HTMLInputElement).selectionEnd,
    ])
  ).toEqual([0, 1])
  expect(requests.filter((k) => k === "80")).toHaveLength(2)
  expect(requests).not.toContain("100")
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/?tool=builder")
  const edited = "78f23215-80e1-4ad3-9bc5-b17b5d994601"
  await page
    .getByRole("group", { name: new RegExp(edited) })
    .getByRole("button", { name: "Reopen" })
    .click()
  await rules.click()
  const limitation = plan.getByText(/Maximum debit unavailable without a current quote/)
  await expect(limitation).toHaveText(
    "Live off. Maximum debit unavailable without a current quote."
  )
  await rules.click()
  await budget.fill("50.00")
  await entry.fill("5.00")
  await choose("Copy size", "Percentage of trader shares")
  await rules.click()
  await expect(limitation).toContainText("Supplied Replay only")
  await button("Customize this draft").click()
  await chooseTime(late)
  await expect(example).toContainText("06:14:00–06:15:00")
  await expect(visible).toContainText("80–100%")
  await expect(plan.getByText(edited, { exact: true }).first()).toBeInViewport({ ratio: 1 })
  await expect(limitation).toBeInViewport({
    ratio: 1,
  })
  await expect(button("Preview draft")).toBeInViewport({ ratio: 1 })
  await expect(plan.getByText("Saved revision 1 · Partner", { exact: true })).toBeVisible()
  expect(effects).toBe(0)
})

test("installed copy rules follow the reviewed revision through a timed Replay", async ({
  page,
}) => {
  test.setTimeout(120000)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const choose = async (label: string, name: string) => {
    await page.getByRole("combobox", { name: label, exact: true }).click()
    await page.getByRole("option", { name, exact: true }).click()
  }
  const row = (id: string) => page.getByRole("group", { name: new RegExp(id) })
  const cases = [
    ["Percentage of trader shares", "11", "5.50", "2.777500", "0.027500"],
    ["1:1 share target", "9", "9.00", "4.545000", "0.045000"],
    ["Market minimum", "11", "5.00", "2.525000", "0.025000"],
    ["Fixed amount", "9", "9.90", "4.999500", "0.049500"],
  ]
  const start = Date.UTC(2026, 11, 15, 6, 10)
  const condition = "0x0164c30e431c93fd34dc10cf7879d25103000000000000000000000000000000"
  for (const [mode, shares, size, debit, cost] of cases) {
    await page.goto("/")
    await page.getByRole("link", { name: "Builder", exact: true }).click()
    await row("550abb4a-116e-49b6-9f8b-b47e7987e921").getByText("Duplicate").click()
    await page.getByLabel("Draft name").fill("Interval · " + mode)
    await page.locator("#budget").fill("50")
    await page.locator("#entry").fill("5")
    await choose("Copy size", mode)
    if (mode === cases[0][0]) await choose("Holding policy", "Exit on a later sale")
    await button("Advanced · Entry rules and protection").click()
    await button("Customize this draft").click()
    const reopen = mode === "1:1 share target"
    if (reopen) {
      await button("Which buys to copy").click()
      await choose("Repeat buys", "Allow repeat buys")
      await button("Reduce exposure").click()
      await page.getByLabel("Stop loss · %", { exact: true }).fill("10")
      await page.getByLabel("Sell floor · USD/share", { exact: true }).fill("0.35")
    }
    await choose("Entry timing", "Late · last 20%")
    await expect(page.getByText(/^60 seconds · /)).toBeVisible()
    if (mode === cases[0][0]) {
      await page.getByRole("slider").first().press("ArrowLeft")
      await expect(page.getByLabel("From %")).toHaveValue("79")
      await page.getByLabel("From %").fill("80")
    }
    await button("Preview draft").click()
    let key: string
    if (mode === cases[0][0]) {
      // Only the account responses use the controlled peer. The installed
      // draft write, independent witness and covering read are real.
      let writes = 0
      const observe = (request: Request) => {
        if (request.url().endsWith("/api/draft") && request.method() === "POST") writes++
      }
      page.on("request", observe)
      const committed =
        Promise.withResolvers<import("../src/generated/api/types.gen.ts").PersistedDraft>()
      await page.route(
        "**/api/draft",
        async (route) => {
          const response = await route.fetch({ maxRedirects: 0, maxRetries: 0 })
          expect(response.status()).toBe(200)
          const record = await response.json()
          expect(record).toMatchObject({
            revision: 1,
            id: route.request().postDataJSON().id,
            name: "Interval · " + mode,
          })
          await page.route("**/api/workspace", (r) => r.abort("timedout"), { times: 1 })
          committed.resolve(record)
          await route.abort("connectionreset")
        },
        { times: 1 }
      )
      await button("Save inactive draft").click()
      const receipt = await committed.promise
      key = receipt.id
      const snapshot = async () => {
        const response = await page.request.get("/api/workspace", {
          maxRedirects: 0,
          maxRetries: 0,
        })
        expect(response.status()).toBe(200)
        const state: import("../src/generated/api/types.gen.ts").Workspace = await response.json()
        expect(state.drafts.filter((d) => d.id === key)).toEqual([receipt])
        expect(state.linked_runs.filter((r) => r.draft_id === key)).toEqual([])
      }
      await expect(page.getByText(/Readback unavailable/)).toBeVisible()
      await expect(button("Save inactive draft")).toBeDisabled()
      await snapshot()
      await interruptedHistory(page, receipt.name)
      const check = button("Check saved draft")
      await expect(check).toBeFocused()
      await expect(page.locator("#save-" + key)).toContainText(receipt.address)
      await check.press("Enter")
      const result = page.locator("#save-" + key)
      await expect(result).toContainText("Draft confirmed")
      await expect(result).toBeFocused()
      await expect(result).toContainText(receipt.address)
      await expect(page.getByLabel("Draft name")).toHaveValue(receipt.name)
      expect(writes).toBe(1)
      await snapshot()
      page.off("request", observe)
      for (const endpoint of ["account-section", "watched", "connections"])
        await page.unroute("**/api/" + endpoint)
    } else {
      const saved = page.waitForResponse((r) => r.url().endsWith("/api/draft"))
      await button("Save inactive draft").click()
      const response = await saved
      expect(response.ok()).toBe(true)
      key = response.request().postDataJSON().id
      await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
    }
    await page.reload()
    await row(key).getByText("Reopen").click()
    await expect(page.getByRole("combobox", { name: "Copy size" })).toContainText(mode)
    await page.getByRole("button", { name: /^Advanced · Entry rules and protection/ }).click()
    await expect(page.getByLabel("From %")).toHaveValue("80")
    await button("Preview draft").click()
    await expect(page.getByText("From saved revision 1")).toBeVisible()
    await row(key).getByText("Review for Live").click()
    await expect(page.getByRole("region", { name: "Live review" })).toContainText(
      "0 USD authorized"
    )
    await button("Back to saved drafts").click()
    await page.getByRole("link", { name: "Forward & Replay", exact: true }).click()
    await button("Replay JSON").click()
    await selectMembers(page, key, "78f23215-80e1-4ad3-9bc5-b17b5d994610")
    if (mode === cases[0][0]) {
      const first = page.getByRole("combobox", { name: "Member 1" })
      const review = button("Review shared simulation")
      for (const source of ["Shared Forward", "Recorded window"]) {
        await button(source).click()
        await expect(first).toContainText(key)
        await expect(page.getByText(/Use Replay JSON with complete actions/)).toBeVisible()
        await expect(review).toBeDisabled()
        await first.click()
        const item = page.getByRole("option").filter({ hasText: key })
        await expect(item).toContainText("Replay JSON only")
        await expect(item).toBeDisabled()
        await expect(
          page.getByRole("option").filter({ hasText: "78f23215-80e1-4ad3-9bc5-b17b5d994611" })
        ).toBeEnabled()
        await page.keyboard.press("Escape")
        await expect(page.getByRole("listbox")).toHaveCount(0)
      }
      await button("Replay JSON").click()
      await expect(first).toContainText(key)
      await expect(review).toBeEnabled()
    }
    await page.getByLabel("Shared cash").fill("50.00")
    await page.getByLabel("Start · Unix milliseconds").fill(String(start))
    const at = start + 240000
    // Actual interval. Synthetic instrument, availability, execution and depth.
    const buy = {
      id: "buy",
      leader: "0x" + "e03a".repeat(10),
      asset: "8090",
      condition,
      side: "BUY",
      outcome_index: 1,
      source_ms: at,
      received_ms: at + 5,
      clock: "recorded",
      price: "0.50",
      shares,
      market: {
        condition,
        cycle: "0610UTC",
        revision: "7810021",
        start_ms: start,
        end_ms: start + 300000,
        basis: "fixed",
        verified: true,
        status: "open",
        known_ms: start,
      },
      book: {
        ask: "0.50",
        bid: "0.49",
        tick: "0.001",
        minimum: "5",
        bid_size: "11",
        // The same ask level funds both buys. Selling at the bid does not replenish it.
        ask_size: reopen ? "15" : "11",
        source_ms: at,
        received_ms: at + 5,
      },
    }
    const later = (id: string, time: number, bid: string) => ({
      ...buy,
      id,
      source_ms: time,
      received_ms: time + 5,
      book: { ...buy.book, bid, source_ms: time, received_ms: time + 5 },
    })
    const events = reopen
      ? [
          buy,
          { ...later("stop", at + 1000, "0.44"), side: "TICK", book: undefined },
          { ...later("reopen", at + 2000, "0.49"), shares: "6" },
          // This separately timestamped book was already available at the protective check.
          {
            ...later("later-book", at + 4000, "0.44"),
            side: "TICK",
            book: { ...buy.book, bid: "0.44", source_ms: at + 1000, received_ms: at + 1005 },
          },
        ]
      : [buy]
    await page.locator("textarea").fill(JSON.stringify(events))
    await button("Review shared simulation").click()
    const started = page.waitForResponse((r) => r.url().endsWith("/api/joint-start"))
    await button("Start Replay").click()
    const { shared_account_id: id } = await (await started).json()
    await button("Open verified account").click()
    const steps: string[] = []
    const fill = async () => {
      for (const decision of ["approved", "matched"]) {
        const [response] = await Promise.all([
          page.waitForResponse((r) => r.url().endsWith("/api/joint-step")),
          button("Advance one step").click(),
        ])
        expect(response.ok()).toBe(true)
        const { step_id } = response.request().postDataJSON()
        expect(await response.json()).toMatchObject({
          shared_account_id: id,
          step_id,
          decision,
          outcome: "committed",
        })
        steps.push(step_id)
        await expect(page.getByText("Step " + step_id + " verified ·")).toBeVisible()
      }
    }
    await fill()
    const read = async () =>
      (await page.request.get("/api/joint-report?shared_account_id=" + id)).json()
    const report = await read()
    expect(report.config.members[key].revision).toBe(1)
    expect(report.state.journal).toHaveLength(2)
    const last = report.state.journal[1]
    expect(last).toMatchObject({ kind: "matched", member: key })
    expect(last.order.size).toBe(size)
    expect(last.fee_usd).toBe(cost)
    if (mode === cases[0][0]) {
      const match = {
        project: process.env.POLYSIA_TEST_PROJECT,
        release: process.env.POLYSIA_TEST_REVISION,
        account: id,
        draft: key,
        revision: report.config.members[key].revision,
        snapshot: report.config.snapshot_sha256,
        intent: report.state.journal[0].intent_id,
      }
      writeFileSync(process.env.POLYSIA_REPLAY_FILE!, JSON.stringify(match), { flag: "wx" })
    }
    expect(BigInt(report.state.cash_usd.replace(".", "")) + BigInt(debit.replace(".", ""))).toBe(
      50000000n
    )
    const reopenAccount = async () => {
      await page.goto("/?tool=shared")
      await page.getByLabel("Shared account ID").fill(id)
      await button("Open account").click()
      await expect(page.locator("#shared-" + id)).toContainText("Interval · " + mode + " r1")
      await expect(page.getByText("Account " + id, { exact: true })).toBeVisible()
    }
    await reopenAccount()
    expect((await read()).state).toEqual(report.state)
    if (reopen) {
      await fill()
      await fill()
      await reopenAccount()
      const member = page.getByText("Frozen revision 1 · " + key, { exact: true }).locator("..")
      await expect(member.getByRole("heading")).toContainText("Interval · " + mode)
      await expect(member.getByText(/^Outcome 8090 ·/)).toHaveText(
        "Outcome 8090 · 6.00 shares · Cost basis 3.030000 USD"
      )
      const current = await read()
      expect(current.shared_account_id).toBe(id)
      const matches = current.state.journal.filter(
        (row: { kind: string }) => row.kind === "matched"
      )
      expect(matches).toMatchObject([
        { order: { side: "BUY" }, result: { fills: [{ size: "9.00" }] } },
        { order: { side: "SELL" }, result: { fills: [{ size: "9.00" }] } },
        { order: { side: "BUY" }, result: { fills: [{ size: "6.00" }] } },
      ])
      expect(current.state.members[key].lots["8090"]).toMatchObject({
        shares: "6.00",
        cost_basis_usd: "3.030000",
        source_entry_ms: at + 2000,
      })
      expect(current.state.journal.map((row: { step_id: string }) => row.step_id)).toEqual(steps)
      for (const date of ["from", "through"])
        await page.locator("input[name=" + date + "]").fill("2026-12-15")
      await button("Show period").click()
      const file = page.waitForEvent("download")
      await button("Download shared-period JSON").click()
      const { readFile } = await import("node:fs/promises")
      const savedPeriod = JSON.parse(await readFile(await (await file).path(), "utf8"))
      expect(savedPeriod.shared_account_id).toBe(id)
      expect(savedPeriod.revisions[key]).toBe(1)
      const { period } = savedPeriod
      expect(period.status).toBe("reconciled")
      expect(period.decisions).toMatchObject(
        current.state.journal.map((evidence: unknown) => ({ member: key, asset: "8090", evidence }))
      )
      expect(period.decisions[2].observation.side).toBe("TICK")
      expect(period.decisions[3].evidence.order.side).toBe("SELL")
      expect(periodSchema(savedPeriod)).toBe(true)
      const unprotected = structuredClone(savedPeriod)
      delete unprotected.period.decisions[2].evidence.protection
      expect(periodSchema(unprotected)).toBe(false)
      expect(
        periodSchema({
          ...savedPeriod,
          mode: "joint_shadow_forward",
          policy: { ...savedPeriod.policy, sale_notices_allowed: false },
        })
      ).toBe(false)
      expect(period.closing.cash_usd).toBe("46.345400")
      expect(period.closing.members[key].assets["8090"]).toMatchObject({
        open_units: "6.00",
        purchase_cost_usd: "3.030000",
      })
    }
  }
})

test("choose both Partner wallets by their visible differences and return to the same unsaved note", async ({
  page,
}) => {
  const writes: string[] = []
  page.on("request", (r) => {
    if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
  })
  const open = (n: number) =>
    page.getByRole("button", { name: new RegExp("^Partner.*" + partner(n)) })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/?tool=library")
  const checkNames = async () => {
    await expect(page.getByRole("button", { name: /^Partner/ })).toHaveCount(2)
    for (const n of [0, 1]) {
      const row = open(n)
      await expect(row).toBeInViewport({ ratio: 1 })
      const address = row.locator("bdi").filter({ hasText: "0x" })
      await expect(address).toHaveText(partner(n))
      await expect(address.locator("strong")).toHaveText(["e03" + n, "e03" + n])
      await expect(address.locator("strong").first()).toHaveCSS("text-decoration-line", "underline")
    }
    await expect(page.getByRole("button", { name: /^Atlas/ }).locator("bdi strong")).toHaveCount(0)
  }
  await checkNames()
  await page.emulateMedia({ colorScheme: "dark" })
  await checkNames()
  await page.setViewportSize({ width: 620, height: 844 })
  await checkNames()
  for (const n of [0, 1]) {
    const row = open(n)
    await row.press("Enter")
    const note = page.getByLabel("Private note")
    await note.fill("Local note " + n)
    await expect(row).toContainText("Unsaved")
    const enter = page.getByRole("button", { name: "Assess in Builder" })
    await enter.press("Enter")
    const candidate = page.getByRole("group", { name: "Assessment 1", exact: true })
    await expect(candidate).toContainText(partner(n))
    await expect(candidate).toContainText("Partner")
    await expect(candidate).toContainText("No provider timestamp")
    await expect(page.getByRole("article").filter({ hasText: partner(n) })).toContainText(
      "No provider timestamp"
    )
    const savedWallet = page.getByRole("group", {
      name: "Saved wallet · Partner · " + partner(n),
    })
    await expect(savedWallet.locator("bdi")).toHaveText(partner(n))
    await expect(savedWallet.locator("bdi strong")).toHaveText(["e03" + n, "e03" + n])
    const pick = savedWallet.getByRole("button", { name: "Use wallet" })
    await expect(pick).toHaveAccessibleDescription("Partner · " + partner(n))
    const use = candidate.getByRole("button", { name: "Use for draft" })
    await expect(use).toBeInViewport({ ratio: 1 })
    const draft = page.getByLabel("Draft name")
    if (!n) await draft.fill("Keep these edits")
    await expect(draft).toHaveValue("Keep these edits")
    if (n) await pick.press("Enter")
    else await use.press("Enter")
    await expect(draft).toBeFocused()
    await expect(draft).toHaveValue("Keep these edits")
    await expect(
      page
        .getByRole("complementary", { name: "Inactive drafts" })
        .locator("code")
        .filter({ hasText: partner(n) })
        .first()
    ).toBeVisible()
    await page.getByRole("button", { name: "Back to selected wallet" }).press("Enter")
    await expect(candidate.getByRole("button", { name: "Selected for draft" })).toBeFocused()
    await page.getByRole("button", { name: "Back to Library" }).press("Enter")
    await expect(enter).toBeFocused()
    await expect(note).toHaveValue("Local note " + n)
    await row.click()
    if (n) {
      for (const name of ["Settings", "Builder"]) {
        await page.getByRole("button", { name: /Workspace menu/ }).click()
        await page.getByRole("link", { name, exact: true }).click()
      }
      await expect(draft).toHaveValue("Keep these edits")
      const settings = page.getByRole("heading", { name: "Copy settings" }).locator("..")
      await expect(settings.locator("bdi")).toHaveText(partner(n))
      await expect(settings).not.toContainText("No wallet selected")
      await expect(page.getByRole("article").filter({ hasText: partner(n) })).toBeVisible()
      await expect(page.getByRole("article").filter({ hasText: partner(0) })).toHaveCount(0)
    }
  }
  expect(writes).toEqual([])
})

test("Live review keeps the selected wallet through a competing edit and a missing draft", async ({
  page,
  context,
}) => {
  const id = (n: number) => "78f23215-80e1-4ad3-9bc5-b17b5d9946" + String(n).padStart(2, "0")
  const draft = (p: Page, n: number) => p.getByRole("group", { name: new RegExp(id(n)) })
  const writes: string[] = []
  context.on("request", (r) => {
    if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
  })
  const checkTerms = async (container: Locator) => {
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"))
    const fields = container.locator("dl dd")
    await expect(fields.first()).toBeVisible()
    expect(
      await fields.evaluateAll((elements) => {
        const broken = []
        const range = document.createRange()
        for (const el of elements) {
          const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
          for (let node = words.nextNode(); node; node = words.nextNode()) {
            for (const word of node.textContent!.matchAll(/\S+/g)) {
              range.setStart(node, word.index)
              range.setEnd(node, word.index + word[0].length)
              if (range.getClientRects().length > 1) broken.push(word[0])
            }
          }
        }
        return broken
      })
    ).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      page.viewportSize()!.width
    )
    await page.evaluate(() => document.documentElement.style.removeProperty("font-size"))
  }
  await page.goto("/?tool=builder")
  // Verify the same open review as doubled text forces its terms to stack.
  const checkReviewTerms = async (panel: Locator) => {
    await checkTerms(panel)
    await page.setViewportSize({ width: 390, height: 844 })
    await checkTerms(panel)
    await page.setViewportSize({ width: 1280, height: 720 })
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  for (const n of [10, 11]) {
    const row = draft(page, n)
    await expect(row).toHaveAttribute("data-slot", "item")
    await expect(row.locator("..")).toHaveAttribute("data-slot", "item-group")
    await expect(row.locator('[data-slot="item-content"]')).toContainText(id(n))
    await expect(row.locator('[data-slot="item-actions"]').first()).toContainText("Review Shadow")
    await expect(row.getByRole("heading")).toHaveText("Breakwater · revision 1")
    await expect(row.getByText(id(n), { exact: true })).toBeVisible()
    await expect(row.locator("code bdi")).toHaveText("0x" + "e03b".repeat(10))
    const trigger = row.getByRole("button", { name: "Review for Live" })
    await trigger.press("Enter")
    const review = page.getByRole("region", { name: "Live review", exact: true })
    await expect(review.getByText(id(n), { exact: true })).toBeVisible()
    await expect(review).toContainText("0 USD authorized")
    if (n === 10) await checkReviewTerms(review)
    await review.getByRole("button", { name: "Back to saved drafts" }).press("Escape")
    await expect(trigger).toBeFocused()
    if (n === 11) {
      const shadow = row.getByRole("button", { name: "Review Shadow" })
      await shadow.press("Enter")
      const panel = page.getByRole("region", { name: "Shadow review", exact: true })
      await expect(panel.getByText(id(n), { exact: true })).toBeVisible()
      await checkReviewTerms(panel)
      await panel.getByRole("button", { name: "Cancel", exact: true }).press("Escape")
      await expect(shadow).toBeFocused()
    }
  }
  for (const n of [0, 1]) {
    const row = draft(page, n)
    await expect(row.getByRole("heading")).toHaveText("Partner · revision 1")
    await expect(row).toContainText("10.00 USD")
    await expect(row).toContainText("Max 2.02 USD per buy")
    await expect(row.locator("code").filter({ hasText: partner(n) })).toBeVisible()
    await expect(row).not.toContainText(partner(1 - n))
    await expect(row).toHaveAccessibleName(
      new RegExp("Partner.*" + [...partner(n)].join("\\s*") + ".*" + id(n))
    )
  }
  const subject = draft(page, 0)
  const open = subject.getByRole("button", { name: "Review for Live" })
  const inspect = page.getByRole("region", { name: "Live review", exact: true })
  const edit = page.getByLabel("Draft name")
  await draft(page, 1).getByRole("button", { name: "Reopen" }).click()
  await edit.fill("Unsent edits for the other wallet")
  const form = page.locator("form").filter({ has: edit })
  const proposed = form.getByRole("heading", { name: "Proposed terms" })
  const savedAddress = form.locator("bdi").filter({ hasText: partner(1) })
  // Exercise the long proposed amount in both its aligned and stacked forms.
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(proposed).toBeVisible()
    await page.locator("#budget").fill("1000000.00")
    await checkTerms(form)
    await page.locator("#budget").fill("10.00")
    await expect(savedAddress).toHaveText(partner(1))
    const bottom = await proposed.evaluate((el) => el.getBoundingClientRect().bottom)
    expect(await savedAddress.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(
      bottom
    )
  }
  await open.press("Enter")
  await expect(inspect).toContainText("0 USD authorized")
  async function sameWallet() {
    await expect(inspect).toContainText(partner(0))
    await expect(inspect).not.toContainText(partner(1))
    const distinguishing = await subject.locator("code bdi strong").allTextContents()
    expect(distinguishing.length).toBeGreaterThan(0)
    await expect(inspect.locator("code bdi strong")).toHaveText(distinguishing)
    await expect(inspect.locator("code bdi")).toHaveText(partner(0))
  }
  await sameWallet()
  await inspect.getByRole("button", { name: "Back to saved drafts" }).press("Escape")
  await expect(open).toBeFocused()
  await open.press("Enter")
  await expect(inspect).toContainText("Partner · Revision 1")
  await inspect.getByRole("button", { name: "Back to saved drafts" }).focus()
  const other = await context.newPage()
  await other.goto("/?tool=builder")
  await draft(other, 0).getByRole("button", { name: "Reopen" }).click()
  await other.getByLabel("Draft name").fill("Revised Partner")
  const changeSale = async (label: string, customize = false) => {
    const rules = other.getByRole("button", { name: /^Advanced · Entry rules and protection/ })
    await rules.click()
    if (customize) await other.getByRole("button", { name: "Customize this draft" }).click()
    await other.getByRole("button", { name: "Reduce exposure" }).click()
    await other.getByRole("combobox", { name: "Sale quantity" }).click()
    await other.getByRole("option", { name: label }).click()
    await rules.click()
  }
  const terms = other.locator("form").filter({ has: other.getByLabel("Draft name") })
  const partial = "Follow fraction sold"
  const full = "Exit remaining shares"
  await changeSale(partial, true)
  await expect(terms.locator("dd").last()).toHaveText(partial)
  await expect(terms.getByText(/Fixed amount.*USD total/)).toContainText(full)
  await other.getByRole("button", { name: "Preview draft" }).click()
  await other.getByRole("button", { name: "Save inactive draft" }).click()
  await expect(draft(other, 0).getByRole("heading")).toHaveText("Revised Partner · revision 2")
  await expect(other.locator("#draft-answer")).toContainText(partial)
  await other.reload()
  await expect(draft(other, 0)).toContainText(partial)
  await draft(other, 0).getByRole("button", { name: "Reopen" }).click()
  await expect(terms.locator("dd").last()).toHaveText(partial)
  await changeSale(full)
  await expect(terms.locator("dd").last()).toContainText(full)
  await expect(terms.getByText(/Fixed amount.*USD total/)).toContainText(partial)
  await other.getByRole("button", { name: "Preview draft" }).click()
  await expect(other.locator("#preview-answer")).toContainText("all remaining shares")
  await expect(terms.getByText(/Fixed amount.*USD total/)).toContainText(partial)
  await other.close()
  const refresh = async (remove: boolean) => {
    await page.route(
      "**/api/workspace",
      async (route) => {
        const response = await route.fetch()
        const json: import("../src/generated/api/types.gen.ts").WorkspaceResponse =
          await response.json()
        const saved = json.drafts.find((row) => row.id === id(0))!
        expect(saved.revision).toBe(2)
        expect(saved.rules?.fraction_sold).toBe(true)
        json.drafts = json.drafts.filter((row) => row.id !== saved.id)
        if (!remove) json.drafts.push(saved)
        await route.fulfill({ response, json })
      },
      { times: 1 }
    )
    await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  }
  await refresh(false)
  await expect(subject.getByRole("heading")).toHaveText("Revised Partner · revision 2")
  const stale = async (retained: string) => {
    await expect(inspect.getByRole("alert")).toContainText("Review no longer verified")
    await expect(
      inspect.getByRole("heading", { name: "Live review · " + retained, exact: true })
    ).toBeVisible()
    await expect(inspect).toContainText(partner(0))
    await expect(inspect).toContainText(id(0))
    const buttons = inspect.getByRole("button")
    await expect(buttons).toHaveCount(2)
    await expect(buttons.first()).toHaveAccessibleName("Copy full wallet address")
    await expect(buttons.last()).toHaveAccessibleName("Cancel")
    await expect(edit).toHaveValue("Unsent edits for the other wallet")
  }
  await stale("Partner · Revision 1")
  await inspect.getByRole("button", { name: "Cancel" }).press("Enter")
  await expect(open).toBeFocused()
  await subject.getByText("Check earlier saves").click()
  await subject.getByLabel("Saved revision").fill("1")
  await subject.getByRole("button", { name: "Check save receipt" }).click()
  await expect(subject).toContainText("Recorded · revision 1")
  await open.press("Enter")
  await expect(inspect.getByRole("heading", { name: "Live review", exact: true })).toBeVisible()
  await expect(
    inspect.getByRole("heading", { name: "Revised Partner · Revision 2", exact: true })
  ).toBeVisible()
  await expect(inspect).toContainText(id(0))
  await sameWallet()
  await inspect.getByRole("button", { name: "Back to saved drafts" }).focus()
  await refresh(true)
  await stale("Revised Partner · Revision 2")
  const recovery = page.getByRole("link", { name: "open Builder in a fresh tab" })
  await expect(recovery).toBeFocused()
  await inspect.getByRole("button", { name: "Cancel" }).press("Escape")
  await expect(recovery).toBeFocused()
  await expect(open).toBeDisabled()
  await expect(edit).toHaveValue("Unsent edits for the other wallet")
  expect(writes.filter((p) => p !== "/api/preview" && p !== "/api/entry-example")).toEqual([
    "/api/draft",
  ])
})
