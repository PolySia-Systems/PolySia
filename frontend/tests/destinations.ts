import { sampleRead } from "./owner.ts"
import { sample } from "./observations.ts"
import { expect, test, type Page } from "./owner.ts"
import { destinations, type Destination } from "../src/app/destinations.js"

type Exercise = (page: Page) => Promise<void>
type Task = { title: string; exercise: Exercise }

export async function sampleBoard(page: Page) {
  await page.route("**/api/explore-board?*", async (route) => {
    const url = new URL(route.request().url())
    const response = await sampleRead(page, sample + url.pathname + url.search)
    await route.fulfill({ response })
  })
}

// Navigation and the two installed fixtures must all cover the same production registry.
export function checkDestinations<T extends Partial<Record<Destination, Task>>>(
  tasks: T,
  fixture: "sample" | "shadow"
) {
  for (const { id, label } of destinations) {
    const task = tasks[id]
    if (!task) continue
    // Keep the wallet exercise's reviewed identity as its destination becomes Accounts.
    const subject = id === "wallets" ? "Wallets" : label
    test(subject + " · populated decision and recovery", async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 })
      const effects: string[] = []
      page.on("request", (r) => {
        if (r.method() !== "GET") effects.push(new URL(r.url()).pathname)
      })
      if (fixture === "sample") await sampleBoard(page)
      const service =
        id === "independent" ? "runs*" : id === "operations" ? "supervision" : "workspace"
      await page.route("**/api/" + service, (r) => r.fulfill({ status: 403 }), { times: 1 })
      await page.goto("/?tool=" + id)
      if (id === "operations") {
        await expect(page.getByRole("heading", { name: "Monitoring status unknown" })).toBeVisible()
      } else {
        await expect(page.getByRole("alert").filter({ hasText: "Access denied" })).toBeVisible()
        await page.getByRole("button", { name: "Retry", exact: true }).click()
      }
      await expect(page).toHaveTitle(label + " · PolySia")
      if (id !== "operations") {
        // Retry can replace the navigation while the title stays unchanged.
        const heading = page.getByRole("heading", { level: 1, name: task.title, exact: true })
        await expect(heading).toBeVisible()
        const visit = async (name: string) => {
          await page
            .getByRole("navigation", { name: "Workspace" })
            .getByRole("link", { name, exact: true })
            .press("Enter")
          await expect(page.getByRole("dialog")).toHaveCount(0)
        }
        await visit("Operations")
        const refresh = page.getByRole("button", { name: "Refresh status", exact: true })
        await expect(refresh).toBeVisible()
        const departed = await refresh.elementHandle()
        const name = id === "library" ? "Research library" : label
        await visit(name)
        await expect(page).toHaveTitle(label + " · PolySia")
        await expect(heading).toBeInViewport({ ratio: 1 })
        const isolated = () => departed.evaluate((el) => !el.getClientRects().length)
        await expect.poll(isolated).toBe(true)
        await expect(refresh).toHaveCount(0)
        if (id === "discovery") {
          await departed.evaluate((el) => {
            const shell = el.closest<HTMLElement>("[hidden]")!
            shell.setAttribute("aria-hidden", "true")
            shell.hidden = false
          })
          await expect(refresh).toHaveCount(0)
          expect(await isolated()).toBe(false)
          await departed.evaluate((el) => {
            const shell = el.closest<HTMLElement>("[inert]")!
            shell.hidden = true
            shell.removeAttribute("aria-hidden")
          })
          await page.goBack()
          await expect(refresh).toBeVisible()
          await page.goForward()
          await expect(heading).toBeInViewport({ ratio: 1 })
          expect(await isolated()).toBe(true)
        }
        await expect(
          page
            .getByRole("navigation", { name: "Workspace" })
            .getByRole("link", { name, exact: true })
        ).toHaveAttribute("aria-current", "page")
        await expect(page.locator("main h1:visible")).toHaveCount(1)
      }
      await task.exercise(page)
      expect(effects).toEqual(id === "builder" ? ["/api/preview"] : [])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        1280
      )
    })
  }
}
export const shadowTasks = {
  library: {
    title: "Research library",
    async exercise(page) {
      const atlas = page.locator('[data-slot="collapsible"]').filter({ hasText: "Atlas" }).first()
      await atlas.getByRole("button", { name: /Atlas/ }).click()
      await expect(
        atlas.locator("code").filter({ hasText: "0x" + "e03a".repeat(10) })
      ).toBeVisible()
      const note = atlas.getByLabel("Private note")
      await note.fill("Local research")
      await atlas.getByRole("button", { name: /Atlas/ }).click()
      await atlas.getByRole("button", { name: /Atlas/ }).click()
      await expect(note).toHaveValue("Local research")
      await expect(atlas.getByRole("button", { name: "Assess in Builder" })).toBeVisible()
    },
  },
  builder: {
    title: "Strategy Builder",
    async exercise(page) {
      const id = "550abb4a-116e-49b6-9f8b-b47e7987e921"
      const saved = page.getByRole("group", { name: new RegExp(id) })
      const live = saved.getByRole("button", { name: "Review for Live" })
      await expect(live).toBeVisible()
      const usable = async () =>
        (await live.isVisible()) &&
        (await live.isEnabled()) &&
        (await saved.innerText()).includes("Harbor")
      await saved.evaluate((el) => el.setAttribute("hidden", ""))
      await expect(page.getByRole("heading", { level: 1, name: "Strategy Builder" })).toBeVisible()
      expect(await usable()).toBe(false)
      await page
        .getByRole("group", { name: new RegExp(id), includeHidden: true })
        .evaluate((el) => el.removeAttribute("hidden"))
      expect(await usable()).toBe(true)
      await live.press("Enter")
      const proposal = page.getByRole("region", { name: "Live review" })
      await expect(proposal).toContainText(id)
      await expect(proposal).toContainText("0 USD authorized")
      await expect(proposal.getByText("Draft budget", { exact: true }).locator("+ dd")).toHaveText(
        "6.00 USD"
      )
      await expect(proposal.getByText("Max per buy", { exact: true }).locator("+ dd")).toHaveText(
        "4.00 USD"
      )
      await proposal.getByRole("button", { name: "Back to saved drafts" }).press("Enter")
      await expect(live).toBeFocused()
    },
  },
  independent: {
    title: "Independent Shadow",
    async exercise(page) {
      const row = page.getByRole("button", { name: /Harbor.*Public reading/ }).first()
      const next = page.getByRole("button", { name: "Next page", exact: true })
      const results = page.getByText(/matching simulations on this page/)
      await expect(results).toBeVisible()
      while (!(await row.isVisible()) && (await next.isVisible()) && (await next.isEnabled())) {
        const response = page.waitForResponse((r) => r.url().includes("/api/runs?cursor="))
        await next.click()
        expect((await response).ok()).toBe(true)
        await expect(results).toBeVisible()
      }
      await row.click()
      await expect(page.getByRole("heading", { name: /Harbor.*Frozen revision 1/ })).toBeVisible()
      await expect(page.locator("p > bdi").filter({ hasText: /^2[.]000400$/ })).toBeVisible()
      await expect(
        page.getByText(/No order or cash movement/).filter({ visible: true })
      ).toBeVisible()
    },
  },
  shared: {
    title: "Forward & Replay",
    async exercise(page) {
      for (const suffix of [1, 2]) {
        if (suffix === 2)
          await page.getByRole("button", { name: "Back to shared accounts" }).click()
        const id = "9a0a9c11-30ba-426f-8fd9-2424b6c5000" + suffix
        await page.getByLabel("Shared account ID").fill(id)
        await page.getByRole("button", { name: "Open account", exact: true }).click()
        const risk = page.getByRole("region", { name: "Shared exposure" })
        await expect(risk).toContainText("Event 47008 · 2 outcomes with shared event risk")
        await expect(risk).toContainText(
          suffix === 1 ? "Public observations" : "Supplied tape only"
        )
        await expect(page.getByText("Account " + id, { exact: true })).toBeVisible()
      }
    },
  },
  operations: {
    title: "Application ready",
    async exercise(page) {
      await expect(page.getByText(/Shadow · Live disabled/).first()).toBeVisible()
      await expect(page.getByText(/Running revision/)).toContainText(
        process.env.POLYSIA_TEST_REVISION!.slice(0, 12)
      )
      await page.getByRole("button", { name: "Refresh status", exact: true }).click()
      await expect(page.getByText(/Pausing entries can leave a reader in use/)).toBeVisible()
      await expect(page.getByText(/Awaiting first recorded poll/).first()).toBeVisible()
    },
  },
  settings: {
    title: "Settings",
    async exercise(page) {
      const entry = page.getByLabel("Per entry · USD", { exact: true })
      const saved = page.getByRole("definition").filter({ hasText: "50.00 USD" })
      const budget = page.getByLabel("Budget · USD", { exact: true })
      const zone = page.getByLabel("Time zone · IANA")
      const original = await zone.inputValue()
      const current = await budget.inputValue()
      const apply = page.getByRole("button", { name: "Save defaults" })
      await entry.fill("5.001")
      await expect(entry).toHaveAccessibleDescription(/two decimals/)
      await expect(budget).not.toHaveAttribute("aria-invalid", "true")
      await zone.fill("Invalid zone")
      await expect(zone).toHaveAccessibleDescription(/Europe\/Helsinki/)
      await expect(entry).toHaveAccessibleDescription(/two decimals/)
      await expect(apply).toBeDisabled()
      await zone.press("Enter")
      await expect(entry).toBeFocused()
      await entry.fill("50.01")
      if (current === "50.00") {
        await expect(entry).toHaveAccessibleDescription(/must fit the budget/)
        await expect(budget).toHaveAccessibleDescription(/must cover/)
      }
      await zone.fill(original)
      await expect(zone).not.toHaveAttribute("aria-invalid", "true")
      await entry.fill("1000001")
      await expect(entry).toHaveAccessibleDescription(/two decimals/)
      await expect(budget).not.toHaveAttribute("aria-invalid", "true")
      await expect(apply).toBeDisabled()
      await entry.fill("4.50")
      if (current === "50.00") {
        const change = page.getByRole("region", { name: "Per entry · USD change" })
        await expect(change).toContainText("New drafts")
        await expect(change).toContainText(/Saved5.00Proposed4.50/)
        await expect(change).toBeInViewport({ ratio: 1 })
        await expect(saved.first()).toBeInViewport()
        await expect(apply).toBeInViewport({ ratio: 1 })
        await expect(page.getByRole("button", { name: "Discard changes" })).toBeInViewport()
        await entry.fill("5")
        await expect(apply).toBeDisabled()
        await expect(change).toHaveCount(0)
      }
      await entry.fill("1.00")
      await expect(entry).not.toHaveAttribute("aria-invalid", "true")
      await expect(entry).toHaveValue("1.00")
    },
  },
} satisfies Partial<Record<Destination, Task>>

export async function accountFixture(page: Page) {
  const account = {
    wallet: "0x" + "7".repeat(40),
    signer: "0x" + "8".repeat(40),
    operation: crypto.randomUUID(),
    session: crypto.randomUUID(),
    network: "Polygon",
    label: "Harbor",
    status: "readable",
    permission: "read",
    paused: false,
    revision: 3,
    expires: "2026-12-14T01:00:00Z",
  }
  const scope = {
    mode: "isolated",
    verified_at: "2026-12-14T00:00:03Z",
    lifetime: crypto.randomUUID(),
    accounts: [account],
  }
  await page.route("**/api/joint-list", (r) =>
    r.fulfill({ json: { accounts: [], next_cursor: null } })
  )
  const commands: { action: string; operation: string }[] = []
  await page.route("**/api/order-control", (r) => {
    commands.push(r.request().postDataJSON())
    return r.abort("connectionreset")
  })
  const reads: string[] = []
  const state = { restored: false, book: "buys", historyAge: 0 }
  await page.route("**/api/watched", (r) => r.fulfill({ json: { wallets: [] } }))
  await page.route("**/api/connections", (r) => r.fulfill({ json: scope }))
  await page.route("**/api/account-section", async (r) => {
    const query = r.request().postDataJSON()
    const subject = scope.accounts.find((item) => item.wallet === query.wallet)!
    expect(subject).toBeDefined()
    expect(query).toMatchObject({
      lifetime: scope.lifetime,
      wallet: subject.wallet,
      session: subject.session,
      revision: subject.revision,
    })
    const { book, restored, historyAge } = state
    reads.push(query.section)
    const observed =
      query.section === "positions" ? "2026-12-13T23:59:58.900Z" : "2026-12-14T00:00:02.700Z"
    if (query.section === "history" && !restored) return r.abort("timedout")
    const funds = query.section === "funds"
    return r.fulfill({
      json: {
        ...query,
        coverage: "complete",
        observed:
          query.section === "history"
            ? new Date(Date.parse(observed) - historyAge).toISOString()
            : observed,
        verified_at: observed,
        holdings: [],
        history_count: query.section === "history" ? 12 : null,
        source: funds
          ? {
              wallet: subject.wallet,
              session: subject.session,
              currency: "pUSD",
              cash: "150.00",
              reserved: book === "buys" ? "23.80" : "0.00",
              observed,
            }
          : null,
        ...(funds && scope.mode === "provider" && book === "empty"
          ? { closed_only: false, allowances: { reported: 4, covering_cash: 4 } }
          : {}),
        balance: funds ? "150.00" : null,
        available: funds ? (book === "buys" ? "126.20" : "150.00") : null,
        sell_commitments: funds ? (book === "sells" ? { "1": "17" } : {}) : null,
        orders: funds
          ? (book === "buys" ? ["1", "2", "3", "4"] : book === "sells" ? ["1"] : []).map(
              (asset) => ({
                asset,
                side: book === "sells" ? "SELL" : "BUY",
                original: "17",
                matched: "0",
                price: "0.35",
              })
            )
          : null,
      },
    })
  })
  return { scope, account, commands, state, reads }
}

export async function interruptedHistory(page: Page, name: string) {
  const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
  const { state, reads } = await accountFixture(page)
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  await button(page, "Check account access").click()
  const cash = page.getByRole("group", { name: "Available cash in pUSD" })
  await expect(cash).toHaveText("126.20 pUSD")
  const retry = button(page, "Retry history")
  await expect(page.getByText(/History missing/)).toBeVisible()
  const notice = page
    .getByRole("region", { name: "Needs review" })
    .filter({ hasText: "Save unconfirmed" })
  await expect(notice).toContainText(name)
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    for (const element of [
      cash,
      page.getByText("23.80 pUSD", { exact: true }),
      page.getByText(/4 open buys may still fill/),
      page.getByText(/New buys disabled/),
      retry,
      notice,
    ]) {
      await expect(element).toBeInViewport({ ratio: 1 })
      expect(
        await element.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return (
            r.top + scrollY >= 0 &&
            r.bottom + scrollY <= innerHeight &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          )
        })
      ).toBe(true)
    }
  }
  await expect(page.getByText("Held 2026-12-13 23:59:58.900 UTC")).toBeVisible()
  await expect(page.getByText(/Orders 2026-12-14 00:00:02.700 UTC/)).toBeVisible()
  const count = reads.length
  const orders = button(page, "4 open orders")
  await orders.click()
  await expect(page.getByRole("table", { name: "Open orders" })).toHaveCount(0)
  await button(page, "Review open orders").press("Enter")
  await expect(orders).toBeFocused()
  await expect(orders).toHaveAttribute("aria-expanded", "true")
  await button(page, "Back to cash and order risk").click()
  const risk = button(page, "Review open orders")
  await expect(risk).toBeFocused()
  for (const item of [cash, page.getByText(/4 open buys may still fill/), risk]) {
    await expect(item).toBeInViewport({ ratio: 1 })
    expect(
      await item.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      })
    ).toBe(true)
  }
  expect(reads.length).toBe(count)
  state.restored = true
  await retry.press("Enter")
  await expect(page.getByText("12 history records")).toBeVisible()
  expect(reads.slice(count)).toEqual(["history"])
  await expect(notice).toBeVisible()
  await expect(page.getByRole("table", { name: "Open orders" }).getByRole("row")).toHaveCount(5)
  await page.setViewportSize({ width: 1280, height: 720 })
  await button(page, "Hide account details").click()
  for (const book of ["sells", "empty"]) {
    state.book = book
    await button(page, "Check account access").click()
    await expect(cash).toHaveText("150.00 pUSD")
    await expect(page.getByText(/open buys may still fill/)).toHaveCount(0)
    if (book === "sells") {
      await expect(page.getByText(/1 open sell may still fill/)).toBeVisible()
      await button(page, "Review open orders").click()
      await expect(button(page, "1 open order")).toBeFocused()
    } else {
      await expect(page.getByText("No open orders", { exact: true })).toBeVisible()
      await expect(button(page, "Review open orders")).toHaveCount(0)
    }
    await button(page, "Hide account details").click()
  }
  await button(page, "Review draft save").click()
  await expect(button(page, "Check saved draft")).toBeFocused()
}
