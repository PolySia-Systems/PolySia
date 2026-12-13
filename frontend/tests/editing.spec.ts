import { test, expect, type Page } from "@playwright/test"
import { AxeBuilder } from "@axe-core/playwright"
import type { Result as Workspace } from "../src/generated/workspace.cjs"
import type { Result as Board } from "../src/generated/exploreBoard.cjs"
import type { Request as Draft } from "../src/generated/draft.cjs"
const sample = "http://127.0.0.1:18791"
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
async function setup(page: Page) {
  const data: Workspace = await (await page.request.get(sample + "/api/workspace")).json()
  const board: Board = await (
    await page.request.get(
      sample + "/api/explore-board?family=predictions&period=week&sort=pnl&category=overall"
    )
  ).json()
  const [a, b, c] = board.rows
  data.selections = [a, b, c].map(({ address, name, ...row }) => ({
    address,
    name,
    visible: true,
    revision: 1,
    label: "",
    note: "",
    family: "predictions",
    saved_at: board.observed_at,
    evidence: {
      address,
      name,
      ...row,
      source: board.source,
      period: board.period,
      stale: false,
      observed_at: board.observed_at,
    },
  }))
  const plan = { budget_usd: "50.00", entry_usd: "5.00", policy: "hold_to_resolution" as const }
  const saved = {
    ...plan,
    address: c.address,
    revision: 1,
    id: "baba0000-3030-4060-8000-012345678900",
    name: "Plan C",
    preview: "Inactive draft",
  }
  data.drafts = [saved]
  const writes: Draft["body"][] = []
  const assessed: string[][] = []
  await page.route("**/api/**", async (r) => {
    const req = r.request()
    switch (new URL(req.url()).pathname) {
      case "/api/workspace":
        return r.fulfill({ json: data })
      case "/api/explore-board":
        return r.fulfill({ json: board })
      case "/api/preview":
        return r.fulfill({ json: { preview: saved.preview } })
      case "/api/draft": {
        const value = req.postDataJSON()
        writes.push(value)
        const receipt = { ...value, revision: value.revision + 1, preview: saved.preview }
        data.drafts = [receipt, ...data.drafts.filter((d) => d.id !== value.id)]
        return r.fulfill({ json: receipt })
      }
      case "/api/research-shortlist": {
        const { addresses } = req.postDataJSON()
        assessed.push(addresses)
        return r.fulfill({
          json: {
            ...plan,
            considered: addresses.length,
            eligible: 0,
            excluded: 0,
            unknown: addresses.length,
            universe: "Selected Predictions wallets",
            entry_capacity: {
              basis: "initial_budget",
              spendable_usd: "50.00",
              entry_usd: "5.00",
              cash_allowances: 10,
              remaining_approvals: 64,
              hold: null,
              full_allowance_entries: 10,
            },
            results: addresses.map((address: string) => ({
              address,
              status: "insufficient_evidence",
              sample: null,
              observation_id: null,
              entry_quote: null,
              reason: "No verified activity.",
            })),
          },
        })
      }
      default:
        throw Error("Unexpected API request")
    }
  })
  return { a, b, c, saved, data, writes, assessed, board }
}
test("a draft wallet and ordered comparison remain distinct across history and retargeting", async ({
  page,
}) => {
  const { a, b, c, writes, assessed } = await setup(page)
  await page.goto("/")
  for (const wallet of [a, b])
    await page.getByRole("checkbox", { name: "Compare " + wallet.name, exact: true }).click()
  await button(page, "Compare 2 selected traders").click()
  await button(page, "Check budget in Builder").click()
  await button(page, "Reopen").click()
  const entry = page.getByLabel("Per entry · USD", { exact: true })
  await entry.fill("5")
  await expect(entry).toHaveValue("5")
  await button(page, "Preview draft").click()
  await expect(page.getByText("Server preview")).toBeVisible()
  await expect(button(page, "Save inactive draft")).toBeDisabled()
  expect(writes.length).toBe(0)
  await button(page, "Assess budget").click()
  await expect(page.getByText(/1 insufficient evidence/)).toBeVisible()
  expect(assessed).toEqual([[c.address]])
  await button(page, "Return to comparison · 2").click()
  await expect(page.getByText("Server preview")).toHaveCount(0)
  await button(page, "Assess budget").click()
  await expect(page.getByText(/2 insufficient evidence/)).toBeVisible()
  expect(assessed[1]).toEqual([a.address, b.address])
  await expect(page.getByRole("article").first()).toContainText(a.address)
  await expect(page.getByRole("article").nth(1)).toContainText(b.address)
  await entry.fill("6")
  await button(page, "Preview draft").click()
  await button(page, "Save inactive draft").click()
  await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
  expect(writes.map((r) => [r.address, r.revision, r.entry_usd])).toEqual([[c.address, 1, "6.00"]])
  await page.goBack()
  await expect(button(page, "Compare 2 selected traders")).toBeVisible()
  await page.goForward()
  await expect(entry).toHaveValue("6.00")
  await button(page, "Back to Discovery").click()
  await page.getByRole("checkbox", { name: "Compare " + a.name, exact: true }).click()
  await button(page, "Compare 1 selected trader").click()
  await button(page, "Check budget in Builder").click()
  await expect(page.getByRole("article")).toHaveCount(1)
  await expect(page.getByRole("article")).toContainText(b.address)
  await expect(page.getByLabel("Draft name")).toHaveValue("Plan C")
})
test("a late commit stays recoverable after negative readback, discard and navigation", async ({
  page,
}) => {
  const { a, data, saved } = await setup(page)
  let create: Draft["body"] | undefined
  let count = 0
  await page.route("**/api/draft", (r) => {
    count++
    create = r.request().postDataJSON()
    return r.abort("connectionreset")
  })
  await page.goto("/?tool=builder")
  await button(page, "Use wallet").first().click()
  await page.getByLabel("Draft name").fill("Delayed")
  await button(page, "Preview draft").click()
  const save = button(page, "Save inactive draft")
  await expect(save).toBeEnabled()
  await save.evaluate((b) => {
    if (!(b instanceof HTMLButtonElement)) throw Error("Expected button")
    b.click()
    b.click()
  })
  await expect(page.getByText(/first request may still complete/)).toBeVisible()
  expect(count).toBe(1)
  expect(create?.address).toBe(a.address)
  await button(page, "Discard changes").click()
  await button(page, "Confirm discard").click()
  await button(page, "Research library").click()
  await expect(page.getByText(/Builder has a pending save/)).toBeVisible()
  data.drafts.push({ ...create!, revision: 1, preview: saved.preview })
  await button(page, "Builder").click()
  await expect(page.getByText(create!.id, { exact: true })).toBeVisible()
  await button(page, "Check this draft").click()
  await expect(page.getByText(/Readback found the exact inactive draft/)).toBeVisible()
  await expect(button(page, "Check this draft")).toHaveCount(0)
  expect(count).toBe(1)
  expect(data.drafts.map((r) => r.id)).toEqual([saved.id, create?.id])
})
test("one visible shell preserves a dirty private edit through both independent and overlapping changes", async ({
  page,
  context,
}, info) => {
  const { data, a } = await setup(page)
  const item = data.selections[0]
  let changes = 0
  await page.route("**/api/selection-edit", (r) => {
    const body = r.request().postDataJSON()
    expect(body.revision).toBe(item.revision)
    expect(body.visible).toBe(false)
    changes++
    Object.assign(item, body, { revision: item.revision + 1 })
    const { address, family, name, revision, visible } = item
    return r.fulfill({ json: { address, family, name, revision, visible } })
  })
  await page.goto("/?tool=library")
  const record = page.locator("details").filter({ hasText: a.name }).first()
  await record.locator("summary").first().click()
  const note = page.getByLabel("Private note")
  const marker = "Synthetic private edit 602"
  await note.fill(marker)
  await button(page, "Builder").click()
  await expect(page.locator("main")).toHaveCount(1)
  await expect(page.locator("#workspace")).toHaveCount(1)
  await page.goBack()
  await expect(note).toHaveValue(marker)
  await context.setOffline(true)
  item.visible = false
  item.revision++
  await context.setOffline(false)
  await button(page, "Combine independent changes").click()
  await expect(note).toHaveValue(marker)
  await expect(page.getByRole("checkbox", { name: "Show in saved research" })).not.toBeChecked()
  await context.setOffline(true)
  item.note = "Synthetic concurrent edit"
  item.revision++
  await context.setOffline(false)
  await expect(page.getByText("Both edits changed note.")).toBeVisible()
  await expect(note).toHaveValue(marker)
  await button(page, "Keep my conflicting fields").click()
  await button(page, "Save bookmark changes").click()
  await expect(page.getByText(/Saved. Confirmed revision 4/)).toBeVisible()
  expect([item.note === marker, item.visible, changes]).toEqual([true, false, 1])
  expect(
    await page.evaluate(
      (text) =>
        JSON.stringify([localStorage, sessionStorage, history.state, location.href]).includes(text),
      marker
    )
  ).toBe(false)
  await record.locator("summary").first().click()
  await expect(note).toHaveCount(0)
  await page.screenshot({ path: info.outputPath("library.png"), fullPage: true })
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
})
