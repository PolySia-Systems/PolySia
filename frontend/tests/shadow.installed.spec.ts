import { test, expect } from "./owner.ts"
import type { Page } from "@playwright/test"
import { readFile, writeFile } from "node:fs/promises"

const harbor = "550abb4a-116e-49b6-9f8b-b47e7987e921"
const second = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
const partner = "78f23215-80e1-4ad3-9bc5-b17b5d994610"
const leader = "0x" + "e03a".repeat(10)

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
async function enter(page: Page, name: string) {
  await page.goto("/")
  await page.getByRole("link", { name, exact: true }).click()
}
async function report(page: Page) {
  const download = page.waitForEvent("download")
  await button(page, "Download report").click()
  return JSON.parse(await readFile(await (await download).path(), "utf8"))
}
async function lost(page: Page, operation: string) {
  let writes = 0
  await page.route("**/api/" + operation, async (route) => {
    expect(++writes).toBe(1)
    const reply = await route.fetch({ maxRetries: 0 })
    expect(reply.ok()).toBe(true)
    await route.abort("connectionreset")
  })
  return () => writes
}
test("a supervised run preserves exact exposure through an offline interruption and a canceled stop", async ({
  page,
}) => {
  await enter(page, "Builder")
  const row = page.locator(".wrow").filter({ hasText: harbor })
  await row.getByRole("button", { name: "Edit", exact: true }).click()
  await button(page, "Review Live eligibility").click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Live eligibility")
  await expect(dialog).toContainText(harbor)
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: /^Open [a-f0-9-]{36}$/ }).click()
  const cash = page.getByText("2.000400 USD", { exact: true })
  await expect(cash).toBeVisible()
  await expect(page.getByText(/Frozen draft/)).toBeVisible()
  const stop = button(page, "Stop monitoring")
  await stop.click()
  await page.keyboard.press("Escape")
  await expect(stop).toBeFocused()
  await page.context().setOffline(true)
  await expect(stop).toBeDisabled()
  await expect(cash).toBeVisible()
  await page.context().setOffline(false)
  await button(page, "Refresh").click()
  await expect(stop).toBeEnabled()
  const run = await report(page)
  expect(run.config.draft.id).toBe(harbor)
  expect(run.spendable_usd).toBe("2.000400")
  expect(run.state.supervised).toBe(true)
  expect(run.latest_decision.evidence.required_entry_usd).toBe("4.00")
})
test("approval capacity distinguishes one micro-dollar from an exhausted count", async ({
  page,
}) => {
  await enter(page, "Independent")
  for (const [suffix, amount] of [
    ["1", "4.000000"],
    ["2", "3.999999"],
    ["3", "4.00"],
  ]) {
    const id = "da3b2fb0-8d90-48ca-bacd-9b349a50000" + suffix
    const row = page.locator(".wrow").filter({ hasText: id })
    await row.getByRole("button", { name: "Inspect run" }).click()
    await expect(page.getByText(amount + " USD", { exact: true }).first()).toBeVisible()
    const data = await report(page)
    expect(data.run).toBe(id)
    expect(data.spendable_usd).toBe(amount)
    expect(data.entry_capacity.remaining_approvals === 0).toBe(suffix === "3")
    expect(data.entry_capacity.full_allowance_entries).toBe(suffix === "1" ? 1 : 0)
  }
})

test("a paused paged journal and its download follow the verified UTC window after an interruption", async ({
  page,
}) => {
  await enter(page, "Independent")
  const id = "da3b2fb0-8d90-48ca-bacd-9b349a500003"
  await page
    .locator(".wrow")
    .filter({ hasText: id })
    .getByRole("button", { name: "Inspect run" })
    .click()
  const original = await report(page)
  expect(original.run).toBe(id)
  expect(original.journal.length).toBeGreaterThan(12)
  await button(page, "Pause display").click()
  await button(page, "Later").click()
  await expect(page.getByText(/^13 · /).first()).toBeVisible()
  const day = "2026-12-10"
  await page.getByLabel("From · UTC").fill(day)
  await page.getByLabel("Through · UTC").fill(day)
  await page.route("**/api/run-export?*", (route) => route.abort("connectionreset"), { times: 1 })
  const interrupted = page.waitForEvent("requestfailed", (req) =>
    req.url().includes("/api/run-export?")
  )
  await button(page, "View period").click()
  await interrupted
  await expect(button(page, "Download report")).toHaveCount(0)
  await expect(page.getByText(/^13 · /)).toHaveCount(0)
  await button(page, "Refresh").click()
  await expect(page.getByText("No journal entries in this scope.")).toBeVisible()
  await expect(button(page, "Resume latest")).toHaveCount(0)
  const dated = await report(page)
  expect(dated.period).toMatchObject({ first_utc: day, last_utc: day })
  expect(dated.journal).toEqual([])
  await button(page, "Latest").click()
  await expect(button(page, "Earlier")).toBeDisabled()
  await expect(page.getByText(/^1 · /).first()).toBeVisible()
  expect((await report(page)).journal).toEqual(original.journal)
})
test("one activation after an interrupted response preserves the reviewed draft and leaves monitoring off", async ({
  page,
}) => {
  await enter(page, "Builder")
  await page
    .locator(".wrow")
    .filter({ hasText: second })
    .getByRole("button", { name: "Edit", exact: true })
    .click()
  await button(page, "Review Shadow").click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText(second)
  await expect(dialog).toContainText("25.00 USD")
  const count = await lost(page, "activate")
  await button(page, "Create or find Shadow run").click()
  await expect(dialog).toContainText("Request attribution unknown")
  await button(page, "Open Independent").click()
  await expect(button(page, "Start monitoring")).toBeEnabled()
  await expect(page.getByText("25.00 USD", { exact: true })).toBeVisible()
  const run = await report(page)
  expect(run.config.draft.id).toBe(second)
  expect(run.state.supervised).toBe(false)
  expect(run.intents).toHaveLength(0)
  expect(count()).toBe(1)
})
test("public Forward and supplied Replay keep same-named leaders and fills distinct", async ({
  page,
}) => {
  await enter(page, "Forward & Replay")
  for (const n of ["1", "2"]) {
    const id = "9a0a9c11-30ba-426f-8fd9-2424b6c5000" + n
    await page
      .locator(".wrow")
      .filter({ hasText: id })
      .getByRole("button", { name: "Open account", exact: true })
      .click()
    await expect(page.getByText("Snapshot", { exact: true })).toBeVisible()
    const run = await report(page)
    expect(run.shared_account_id).toBe(id)
    expect("supervised" in run.state).toBe(n === "1")
    expect(
      run.state.journal.map((row: { financial_effect: string }) => row.financial_effect)
    ).toEqual(["reserve", "match", "reserve", "match"])
    expect(new Set(run.state.journal.map((row: { member: string }) => row.member)).size).toBe(2)
    expect(run.exposure.events[0].outcomes).toHaveLength(2)
  }
})
test("a single frozen replay verifies a lost start and a lost decision before handing off its matched intent", async ({
  page,
}) => {
  await enter(page, "Forward & Replay")
  const start = Date.UTC(2026, 11, 15, 6, 10),
    at = start + 240000
  const condition = "0x0164c30e431c93fd34dc10cf7879d25103000000000000000000000000000000"
  const buy = {
    id: "buy",
    leader,
    asset: "8090",
    condition,
    side: "BUY",
    outcome_index: 1,
    source_ms: at,
    received_ms: at + 5,
    clock: "recorded",
    price: "0.50",
    shares: "10",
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
      ask_size: "11",
      source_ms: at,
      received_ms: at + 5,
    },
  }
  await button(page, "Supplied replay").click()
  const member = (i: number) => page.getByRole("combobox", { name: "Member " + i, exact: true })
  await member(1).selectOption(harbor)
  await member(2).selectOption(harbor)
  await button(page, "Review simulation").click()
  await expect(page.getByText("Choose two different saved drafts.")).toBeVisible()
  await member(2).selectOption(partner)
  await page.getByLabel("Shared cash").fill("50.00")
  await page.getByLabel("Start time").fill(String(start))
  await page.getByLabel("Supplied recording JSON").fill(JSON.stringify([buy]))
  await button(page, "Review simulation").click()
  await expect(page.getByText("50.00 simulated USD", { exact: true })).toBeVisible()
  const starts = await lost(page, "joint-start")
  await button(page, "Create simulation").click()
  await expect(page.getByText(/The creating request is unknown/)).toBeVisible()
  await button(page, "Open simulation").click()
  const advance = button(page, "Advance one decision")
  await expect(advance).toBeEnabled()
  const before = await report(page)
  expect(before.state.journal).toHaveLength(0)
  const snapshot = before.config.snapshot_sha256
  expect(snapshot).toMatch(/^[a-f0-9]{64}$/)
  const steps = await lost(page, "joint-step")
  await advance.click()
  await expect(page.getByText(/Step [a-f0-9-]+ verified/)).toBeVisible()
  await expect(advance).toBeEnabled()
  await page.unroute("**/api/joint-step")
  await advance.click()
  await expect(page.locator(".wpair").filter({ hasText: "Replay" })).toContainText("Finished")
  const after = await report(page)
  expect(after.shared_account_id).toBe(before.shared_account_id)
  expect(after.config.snapshot_sha256).toBe(snapshot)
  expect(after.state.journal.map((r: { financial_effect: string }) => r.financial_effect)).toEqual([
    "reserve",
    "match",
  ])
  const [reservation, matched] = after.state.journal
  expect(matched.member).toBe(harbor)
  expect(matched.kind).toBe("matched")
  expect(after.config.members[harbor].revision).toBe(1)
  expect(reservation.intent_id).toMatch(/^[a-f0-9-]{36}$/)
  expect(steps()).toBe(1)
  expect(starts()).toBe(1)
  await writeFile(
    process.env.POLYSIA_REPLAY_FILE!,
    JSON.stringify({
      project: process.env.POLYSIA_TEST_PROJECT,
      release: process.env.POLYSIA_TEST_REVISION,
      account: after.shared_account_id,
      draft: harbor,
      revision: after.config.members[harbor].revision,
      snapshot,
      intent: reservation.intent_id,
    }),
    { flag: "wx" }
  )
})
