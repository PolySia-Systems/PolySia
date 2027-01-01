import { test, expect } from "./owner.ts"
import type { Page } from "@playwright/test"
import { createHash } from "node:crypto"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"

const first = "0x" + "1".repeat(40)
const second = "0x" + "2".repeat(40)
const third = "0x" + "3".repeat(40)
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
async function commit(page: Page, name: string, operation: string) {
  const result = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/" + operation
  )
  await button(page, name).click()
  const reply = await result
  expect(reply.ok(), operation + " confirmed by installed service").toBe(true)
  return reply.json()
}
// Interrupt only the first delivery. Its readback and subsequent retry reach the installed API.
async function interrupt(
  page: Page,
  operation: string,
  start: string,
  retry: string,
  revisit?: () => Promise<void>
) {
  const url = "**/api/" + operation
  let request: string | null = null
  // A directory refresh can use the same path. Never let a GET consume the interruption.
  await page.route(url, (route) => {
    if (route.request().method() !== "POST" || request !== null) return route.continue()
    request = route.request().postData()
    return route.abort()
  })
  await button(page, start).click()
  await expect.poll(() => request).toBeTruthy()
  if (revisit) await revisit()
  const repeated = page.waitForRequest(
    (r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/" + operation
  )
  const result = await commit(page, retry, operation)
  expect((await repeated).postData()).toBe(request)
  return result
}
test.beforeEach(async ({ page }) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Trader discovery" })).toBeVisible()
})
test("a verified standing leads to a recovered draft without duplicate writes", async ({
  page,
}) => {
  const choose = (name: string) => page.locator("tbody .person").filter({ hasText: name })
  await expect(choose("Aspen")).toBeVisible()
  const select = page.locator("tbody tr").filter({ hasText: "Aspen" })
  await select.locator(".add").click()
  await button(page, "Next page").click()
  await page.locator("tbody tr").filter({ hasText: "Cedar" }).locator(".add").click()
  await page.locator(".headbtn .primary").click()
  const dialog = page.getByRole("dialog")
  for (const address of [first, third]) await expect(dialog).toContainText(address)
  await page.keyboard.press("Escape")
  await button(page, "Previous page").click()
  await choose("Aspen").click()
  await expect(dialog).toContainText(first)
  await page.route("**/api/explore-wallet?*", (route) => route.abort(), { times: 1 })
  await button(page, "Check standing").click()
  await expect(dialog.getByRole("alert")).toBeVisible()
  await expect(button(page, "Save to Library")).toHaveCount(0)
  await button(page, "Check standing").click()
  await interrupt(page, "selection", "Save to Library", "Retry identical save", async () => {
    await expect(button(page, "Retry identical save")).toBeEnabled()
    await button(page, "Check saved research").click()
  })
  await expect(button(page, "Saved")).toBeVisible()
  await page.keyboard.press("Escape")
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  const name = page.getByLabel("Strategy name")
  const budget = page.getByLabel(/^Debit limit/),
    entry = page.getByLabel(/^Per entry/)
  const preview = async (total: string, amount: string) => {
    await budget.fill(total)
    await entry.fill(amount)
    await button(page, "Preview").click()
    await expect(page.getByText(total + " USD", { exact: true })).toBeVisible()
    await expect(button(page, "Save inactive draft")).toBeEnabled()
  }
  const start = async () => {
    await name.fill("Weekly check")
    await page.getByLabel("Saved Predictions trader").selectOption(first)
    await preview("50.00", "5.00")
  }
  await start()
  let writes = 0
  await page.route(
    "**/api/draft",
    async (route) => {
      writes++
      const reply = await route.fetch()
      expect(reply.ok()).toBe(true)
      await route.abort()
    },
    { times: 1 }
  )
  await button(page, "Save inactive draft").click()
  await expect(page.getByText("Verified revision")).toBeVisible()
  expect(writes).toBe(1)
})

test("reopen the exact saved revision, retain two budget observations and verify a second independent save", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await button(page, "Edit").click()
  const name = page.getByLabel("Strategy name")
  const budget = page.getByLabel(/^Debit limit/),
    entry = page.getByLabel(/^Per entry/)
  const preview = async (total: string, amount: string) => {
    await budget.fill(total)
    await entry.fill(amount)
    await button(page, "Preview").click()
    await expect(page.getByText(total + " USD", { exact: true })).toBeVisible()
    await expect(button(page, "Save inactive draft")).toBeEnabled()
  }
  await expect(name).toHaveValue("Weekly check")
  await preview("50.00", "7.25")
  await commit(page, "Save inactive draft", "draft")
  await expect(page.locator(".wpair").filter({ hasText: "Verified revision" })).toContainText("2 ·")
  await preview("65.00", "7.25")
  await commit(page, "Save inactive draft", "draft")
  await expect(page.locator(".wpair").filter({ hasText: "Verified revision" })).toContainText("3 ·")
  for (const total of ["65.00", "70.00"]) {
    if (total === "70.00") await budget.fill(total)
    await expect(budget).toHaveValue(total)
    const result = await commit(page, "Check budget", "research-shortlist")
    expect(result.budget_usd).toBe(total)
    await expect(page.locator(".wpair").filter({ hasText: "Checked budget" })).toContainText(
      total + " USD · 7.25 USD per entry"
    )
    const readback = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/workspace" && r.ok()
    )
    const release = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    await page.route(
      "**/api/workspace",
      async (route) => {
        started.resolve()
        await release.promise
        await route.continue()
      },
      { times: 1 }
    )
    try {
      const receipt = await commit(page, "Save decision", "selection-budget")
      expect(receipt.address).toBe(first)
      await started.promise
      await expect(budget).toBeDisabled()
      await expect(button(page, "Save decision")).toBeDisabled()
    } finally {
      release.resolve()
    }
    const state = await (await readback).json()
    const current = state.selections.find((r: { address: string }) => r.address === first)
    expect(current.budget_review.budget_usd).toBe(total)
    expect(current.budget_review.observation_id).toBe(result.results[0].observation_id)
    await expect(page.getByText(/Matching decision on file/)).toBeVisible()
    await expect(budget).toBeEditable()
    await expect(button(page, "Save decision")).toBeDisabled()
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.reload()
  await button(page, "New draft").click()
  await name.fill("Weekly check")
  await page.getByLabel("Saved Predictions trader").selectOption(first)
  await preview("50.00", "5.00")
  await commit(page, "Save inactive draft", "draft")
  await expect(page.getByText("Verified revision")).toBeVisible()
  await expect(button(page, "Duplicate")).toHaveCount(2)
})

test("private notes, visibility, defaults and pinned buyer evidence survive a return visit", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Library", exact: true }).click()
  const note = page.getByLabel("Research note")
  const navigate = async (label: string) =>
    page.getByRole("link", { name: label, exact: true }).click()
  const roundTrip = async () => {
    await navigate("Command Center")
    await expect(button(page, "Refresh limits")).toBeVisible()
    await navigate("Library")
    await button(page, "Show archived").click()
    await expect(note).toHaveCount(0)
    await button(page, "Show current").click()
    await expect(note).toHaveValue("Synthetic research note")
  }
  await note.fill("Synthetic research note")
  await roundTrip()
  await page.route("**/api/workspace", (route) => route.abort(), { times: 1 })
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await button(page, "Retry workspace").click()
  await navigate("Library")
  await expect(note).toHaveValue("Synthetic research note")
  await interrupt(page, "selection-edit", "Save changes", "Retry identical changes", async () => {
    await expect(button(page, "Retry identical changes")).toBeEnabled()
    await roundTrip()
    await expect(note).toBeDisabled()
    await button(page, "Check saved record").click()
  })
  await expect(note).toBeEditable()
  await note.fill("Synthetic local edit")
  const peer = await page.context().newPage()
  try {
    await peer.goto("/?tool=library")
    await peer.getByLabel("Research note").fill("Independent tab note")
    await peer.getByLabel("Show in Library").uncheck()
    await commit(peer, "Save changes", "selection-edit")
    await expect(peer.getByLabel("Research note")).toHaveCount(0)
  } finally {
    await peer.close()
  }
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(note).toHaveCount(0)
  await button(page, "Show archived").click()
  const conflict = page.getByRole("alert").filter({ hasText: "Compare both revisions" })
  await expect(conflict).toContainText("Your edit from revision 4")
  await expect(conflict).toContainText("Saved revision 5")
  await expect(conflict).toContainText("Synthetic local edit")
  await expect(conflict).toContainText("Independent tab note")
  await expect(button(page, "Save changes")).toBeDisabled()
  await button(page, "Review my changes").click()
  await expect(note).toHaveValue("Synthetic local edit")
  await expect(page.getByLabel("Show in Library")).not.toBeChecked()
  for (const [text, visible] of [
    ["Synthetic local edit", true],
    ["Synthetic local edit", false],
    ["Synthetic local edit", true],
  ] as const) {
    await note.fill(text)
    await page.getByLabel("Show in Library").setChecked(visible)
    await commit(page, "Save changes", "selection-edit")
    if (!visible) {
      await expect(note).toHaveCount(0)
      await button(page, "Show archived").click()
    } else if (await button(page, "Show current").isVisible())
      await button(page, "Show current").click()
    await expect(note).toHaveValue(text)
  }
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await page.getByLabel("Time zone").fill("Europe/Helsinki")
  await page.getByLabel("Appearance").selectOption("dark")
  await page.getByLabel("Table spacing").selectOption("compact")
  await commit(page, "Save settings", "settings")
  await expect(page.getByText(/Workspace defaults · Revision 1/)).toBeVisible()
  await page.getByRole("link", { name: "Discovery", exact: true }).click()
  await button(page, "Research tools").click()
  const result = await interrupt(
    page,
    "explore-sample",
    "Start research",
    "Retry identical research request",
    async () => {
      await expect(button(page, "Check original request")).toBeEnabled()
      await expect(button(page, "Retry identical research request")).toHaveCount(0)
      await expect(button(page, "Start research")).toHaveCount(0)
      await page.keyboard.press("Escape")
      await navigate("Command Center")
      await expect(button(page, "Refresh limits")).toBeVisible()
      await navigate("Discovery")
      await button(page, "Review pending research request").click()
      const original = page.waitForResponse(
        (r) => r.request().method() === "GET" && r.url().includes("/api/explore-sample?reference=")
      )
      await button(page, "Check original request").click()
      expect((await original).status()).toBe(404)
    }
  )
  expect(result.sample.buyers[0].address).toBe(third)
  await page.keyboard.press("Escape")
  await expect(page.locator("tbody")).toContainText("Cedar")
  await button(page, "Columns").click()
  await page.getByLabel("Pin beside trader").selectOption("markets")
  await interrupt(page, "settings", "Apply columns", "Retry identical settings", async () => {
    await expect(button(page, "Retry identical settings")).toBeEnabled()
    await button(page, "Close and keep request").click()
    await navigate("Command Center")
    await expect(button(page, "Refresh limits")).toBeVisible()
    await navigate("Discovery")
    await button(page, "Review pending column change").click()
    await expect(page.getByLabel("Pin beside trader")).toBeDisabled()
    await button(page, "Check saved settings").click()
  })
  await expect(page.getByRole("dialog")).toContainText("Saved. Confirmed revision 2")
  await page.keyboard.press("Escape")
})

test("an event standing retains its buyer evidence and saved layout on re-entry", async ({
  page,
}) => {
  await expect(page.locator("tbody")).toContainText("Cedar")
  await page.locator("tbody .person").filter({ hasText: "Cedar" }).click()
  await button(page, "Check standing").click()
  await commit(page, "Save to Library", "selection")
  await expect(button(page, "Saved")).toBeVisible()
  await page.goto("/")
  await expect(page.locator("tbody")).toContainText("Cedar")
  await expect(page.locator("thead th").nth(1)).toHaveAttribute("data-col", "markets")
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark")
})

async function select(page: Page, address: string) {
  await page
    .locator(".wrow")
    .filter({ hasText: address })
    .getByRole("button", { name: "Select account" })
    .click()
}
async function connect(page: Page) {
  await button(page, "Connect isolated account").click()
  await commit(page, "Confirm connect", "connection")
}
test("only the staged test offer can request a release", async ({ page }) => {
  await page.getByRole("link", { name: "Command Center", exact: true }).click()
  await button(page, "Review staged update").click()
  await expect(page.getByRole("dialog")).toContainText("a7d44e23".repeat(5))
  await commit(page, "Confirm update request", "release-request")
  await expect(button(page, "Review staged update")).toHaveCount(0)
})

test("a confirmed read grant permits a wallet statement", async ({ page }) => {
  await page.setViewportSize({ width: 1536, height: 720 })
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  await select(page, first)
  await connect(page)
  await expect(page.getByText("Wallet statement", { exact: true })).toBeVisible()
  await expect(page.getByText("5.00 pUSD", { exact: true })).toBeVisible()
  await expect(button(page, "Revoke access")).toHaveCount(1)
})
test("isolated read access rejects cross-wallet evidence and revocation hides prior amounts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 720 })
  await page.route("**/api/account-section", async (route) => {
    if (route.request().postDataJSON().section !== "funds") return route.continue()
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), wallet: second } })
  })
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  await select(page, first)
  await expect(
    page.getByText("Account access changed. Private evidence hidden.", { exact: false })
  ).toBeVisible()
  await expect(page.getByText("5.00 pUSD", { exact: true })).toHaveCount(0)
  await page.unroute("**/api/account-section")
  await button(page, "Check access").click()
  await expect(page.getByText("5.00 pUSD", { exact: true })).toBeVisible()
  await button(page, "Revoke access").click()
  await commit(page, "Confirm revoke", "connection")
  await expect(page.getByText("Wallet statement", { exact: true })).toHaveCount(0)
  await select(page, second)
  await connect(page)
  await expect(page.getByText("2.00 pUSD", { exact: true })).toBeVisible()
  await expect(page.getByText("5.00 pUSD", { exact: true })).toHaveCount(0)
  const firstFrame = async () => {
    const cash = page.locator(".wpair").filter({ hasText: "Cash after commitments" })
    await expect(cash).toContainText("1.60 pUSD")
    const identity = page.locator(".wpanel").filter({ has: button(page, "Revoke access") })
    await expect(identity).toContainText(second)
    await expect(identity).toContainText("isolated")
    for (const item of [
      identity.locator("code").first(),
      identity.locator(".wpair").filter({ hasText: "Scope" }),
      button(page, "Pause access"),
      button(page, "Revoke access"),
      page.getByText(/Read access grants no trading authority/),
      cash,
      page.getByText("2.00 pUSD", { exact: true }),
    ]) {
      await expect(item).toBeInViewport({ ratio: 1 })
    }
  }
  await firstFrame()
  if (process.env.RUNNER_TEMP) {
    const output = process.env.RUNNER_TEMP!
    const image = await page.screenshot({
      path: join(output, "account.png"),
      animations: "disabled",
      scale: "css",
    })
    await writeFile(
      join(output, "account.sha256"),
      createHash("sha256").update(image).digest("hex"),
      { flag: "wx" }
    )
  }
  for (const [width, height] of [
    [1528, 732],
    [1280, 720],
  ]) {
    await page.setViewportSize({ width, height })
    await firstFrame()
    if (!process.env.GITHUB_ACTIONS && process.env.RUNNER_TEMP)
      await page.screenshot({
        path: join(process.env.RUNNER_TEMP, "read-" + width + ".png"),
        animations: "disabled",
        scale: "css",
      })
  }
})
