import { captureDiagnostics, sampleRead } from "./owner.ts"
import { accountFixture, interruptedHistory } from "./destinations.ts"
import { researchPick, savedTarget } from "../src/domain/target.ts"
import rules from "../src/generated/entry.json" with { type: "json" }
import {
  sample,
  initialPlan,
  unknownShortlist,
  standingFacts,
  budgetFacts,
  rejection,
} from "./observations.ts"
import { exerciseWorkbench, railColumns, substitute } from "./substitution.ts"
import { test, expect, type Locator, type Page, type Request } from "./owner.ts"
import { AxeBuilder } from "@axe-core/playwright"
import type { WorkspaceResponse as Workspace } from "../src/generated/api/types.gen.ts"
import type { ExploreBoardResponse as Board } from "../src/generated/api/types.gen.ts"
import type { DraftData as Draft } from "../src/generated/api/types.gen.ts"
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
async function setup(page: Page) {
  const data: Workspace = await (await sampleRead(page, sample + "/api/workspace")).json()
  const board: Board = await (
    await sampleRead(
      page,
      sample + "/api/explore-board?family=predictions&period=week&sort=pnl&category=overall"
    )
  ).json()
  const [a, b, c] = board.rows
  data.selections = [a, b, c].map((row) => ({
    address: row.address,
    name: row.name,
    visible: true,
    revision: 1,
    label: "",
    note: "",
    family: "predictions",
    saved_at: board.observed_at,
    evidence: standingFacts(board, row, row.address.slice(2).padStart(64, "0")),
  }))
  const saved = {
    ...initialPlan,
    address: c.address,
    revision: 1,
    id: "baba0000-3030-4060-8000-012345678900",
    name: "Plan C",
    edit_base: "e".repeat(64),
    preview: "Inactive draft",
    terms_id: "a".repeat(64),
  }
  data.drafts = [saved]
  const writes: Draft["body"][] = []
  const assessed: string[][] = []
  await page.route("**/api/**", async (r) => {
    const req = r.request()
    switch (new URL(req.url()).pathname) {
      case "/api/entry-example":
        return r.continue()
      case "/api/workspace":
        return r.fulfill({ json: data })
      case "/api/order-attention":
        expect(req.method()).toBe("GET")
        expect(new URL(req.url()).search).toBe("")
        return r.fulfill({ json: { pending: false } })
      case "/api/explore-board":
        return r.fulfill({ json: board })
      case "/api/preview":
        return r.fulfill({
          json: {
            preview: saved.preview,
            base: req.postDataJSON(),
            rules: rules.reviews[req.postDataJSON().policy as keyof typeof rules.reviews],
            terms_id: saved.terms_id,
            review: "c".repeat(64),
            save_reference: "d".repeat(64),
            activation_review: null,
          },
        })
      case "/api/draft": {
        const value = req.postDataJSON()
        writes.push(value)
        const { review, ...fields } = value
        expect(review).toBe("c".repeat(64))
        const receipt = {
          ...fields,
          edit_base: "f".repeat(64),
          terms_id: saved.terms_id,
          revision: value.revision + 1,
          preview: saved.preview,
        }
        data.drafts = [receipt, ...data.drafts.filter((d) => d.id !== value.id)]
        return r.fulfill({ json: receipt })
      }
      case "/api/research-shortlist": {
        const { addresses } = req.postDataJSON()
        assessed.push(addresses)
        return r.fulfill({
          json: {
            ...unknownShortlist(initialPlan, addresses.length, "Selected Predictions wallets"),
            results: addresses.map((address: string) => ({
              address,
              status: "insufficient_evidence",
              sample: null,
              observation_id: null,
              projection: null,
              primary_reason: "No verified activity.",
              reason_code: "unavailable",
              entry_quote: null,
              reason: "No verified activity.",
            })),
          },
        })
      }
      default:
        throw Error("Unexpected API request " + new URL(req.url()).pathname)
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
  await expect(page.getByRole("dialog").locator("code")).toHaveCount(2)
  await page.goForward()
  await expect(entry).toHaveValue("6.00")
  await button(page, "Back to comparison").click()
  await expect(page.getByRole("dialog").locator("code")).toHaveCount(2)
  await page.keyboard.press("Escape")
  await expect(button(page, "Compare 2 selected traders")).toBeFocused()
  await page.getByRole("checkbox", { name: "Compare " + a.name, exact: true }).click()
  await button(page, "Compare 1 selected trader").click()
  await button(page, "Check budget in Builder").click()
  await expect(page.getByRole("article")).toHaveCount(1)
  await expect(page.getByRole("article")).toContainText(b.address)
  await expect(page.getByLabel("Draft name")).toHaveValue("Plan C")
  await button(page, "Back to comparison").click()
  await page.keyboard.press("Escape")
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await expect(page.getByRole("article")).toContainText(c.address)
  await expect(entry).toHaveValue("6.00")
  await button(page, "Assess budget").click()
  await expect(page.getByText(/The assessment does not match/)).toBeVisible()
  expect(assessed.at(-1)).toEqual([c.address])
  await entry.fill("5")
  await button(page, "Assess budget").click()
  await expect(page.getByText(/1 insufficient evidence/)).toBeVisible()
  expect(assessed.slice(-2)).toEqual([[c.address], [c.address]])
})
test("an error carrying a success diagnostic cannot disprove a committed edit", async ({
  page,
}) => {
  const { data } = await setup(page)
  let writes = 0
  await page.route("**/api/draft", async (r) => {
    writes++
    const body = r.request().postDataJSON()
    delete body.review
    data.drafts = [
      { ...body, revision: body.revision + 1, terms_id: "a".repeat(64), preview: "Reworded" },
    ]
    const problem = rejection("draft", "Rejected")
    problem.diagnostic.reason = "ok"
    await r.fulfill({
      status: 400,
      headers: { "X-PolySia-Reference": problem.diagnostic.reference },
      json: problem,
    })
  })
  await page.goto("/?tool=builder")
  await button(page, "Reopen").click()
  await page.getByLabel("Per entry · USD", { exact: true }).fill("7")
  await button(page, "Preview draft").click()
  const save = button(page, "Save inactive draft")
  await save.click()
  await expect(page.getByText(/Readback found the exact inactive draft/)).toBeVisible()
  await expect(save).toBeDisabled()
  expect(writes).toBe(1)
})

async function contradictoryPairs(page: Page) {
  const reference = await page.request.post(sample + "/api/entry-example", {
    data: rules.initial_example.plan,
    headers: { Origin: sample },
  })
  expect(await reference.json()).toEqual(rules.initial_example)
  const example = page.getByRole("region", { name: "Copy size example" })
  const result = page.locator("#example-result")
  const status = example.getByRole("status")
  const choose = async (name: string) => {
    await page.getByRole("combobox", { name: "Copy size" }).click()
    await page.getByRole("option", { name }).click()
  }
  let requests = 0
  type Change = "size" | "limit" | "mapping" | "refusal" | "copy"
  function substitution(change: Change, target: string, rows = [0, 1]) {
    return { change, target, rows, received: 0, delivered: 0 }
  }
  let pending: ReturnType<typeof substitution> | undefined
  // Revisiting an errored key exposes its old rejection before the new request starts.
  const revisited = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route("**/api/entry-example", async (r) => {
    requests++
    const plan = r.request().postDataJSON()
    const next = pending
    const target = next?.target
    const applies =
      next?.change === "size"
        ? plan.sizing.mode === target && plan.entry_usd === "5.01"
        : next?.change === "limit"
          ? plan.rules?.price_max === target
          : next?.change === "mapping"
            ? plan.rules?.exclude_tags?.map(String).includes(target)
            : next?.change === "copy"
              ? plan.entry_usd === target && !!plan.rules?.windows
              : next?.change === "refusal" && plan.entry_usd === target
    const injection = applies ? next : undefined
    if (injection) expect(++injection.received).toBe(1)
    const change = injection?.change
    const rows = injection?.rows ?? []
    if (change === "size" && rows.length === 1 && rows[0] === 1) {
      expect(plan.sizing.mode).toBe("minimum")
      expect(plan.entry_usd).toBe("5.01")
      revisited.resolve()
      await release.promise
    }
    const response = await r.fetch()
    const data = await response.json()
    if (change) {
      const other = structuredClone(plan)
      if (change === "size")
        other.sizing = { mode: plan.sizing.mode === "fixed" ? "minimum" : "fixed" }
      else if (change === "mapping") delete other.rules.exclude_tags
      else if (change === "refusal")
        other.rules = { version: 1, scope: "all", clock: "recorded", first_seconds: 15 }
      else if (change === "copy") delete other.rules.windows
      else other.rules.price_max = plan.rules.price_max === "0.51" ? "0.54" : "0.51"
      const substitute = await (await r.fetch({ postData: other })).json()
      data.limit = substitute.limit
      for (const index of rows) {
        const row = substitute.examples[index]
        if (change === "refusal" || change === "copy") {
          const denied = change === "refusal" ? row : data.examples[index]
          const valid = change === "copy" ? row : data.examples[index]
          expect(denied.decision.cause).toBe("rule")
          expect(valid.decision.status).toBe("copy")
          data.examples[index].decision = { ...row.decision, basis: plan }
          continue
        }
        if (change === "mapping") {
          expect(data.examples[index].decision.status).toBe("unknown")
          expect(row.decision.status).toBe("copy")
        } else expect(row.target_cost).not.toBe(data.examples[index].target_cost)
        row.decision.basis = plan
        data.examples[index] = row
      }
    }
    await r.fulfill({ response, json: data })
    if (injection) injection.delivered++
  })
  const reject = async () => {
    await expect.poll(() => pending?.delivered).toBe(1)
    pending = undefined
    await expect(example).toContainText("Cannot verify · Debit unknown")
    await expect(result).toHaveCount(0)
    await expect(status).toHaveAttribute("aria-atomic", "true")
    await expect(status).toContainText("Cannot verify · Debit unknown")
    await expect(status).not.toContainText(/USD debit|Retry example/)
    await expect(button(page, "Save inactive draft")).toBeDisabled()
  }
  pending = substitution("size", "minimum")
  await choose("Market minimum")
  const cap = page.getByLabel("Max per buy · USD", { exact: true })
  await cap.fill("5.01")
  await reject()
  await expect(cap).toBeFocused()
  pending = substitution("size", "fixed", [0])
  await choose("Fixed amount")
  await reject()
  pending = substitution("size", "minimum", [1])
  await choose("Market minimum")
  await revisited.promise
  try {
    await expect(status).toHaveAttribute("aria-busy", "true")
  } finally {
    release.resolve()
  }
  await reject()
  const retry = button(page, "Retry example")
  await expect(retry).toBeEnabled()
  {
    const announcement = await status.elementHandle()
    const n = requests
    await retry.press("Enter")
    await expect(result).toContainText("2.525000 USD debit")
    await expect(result).toBeFocused()
    expect(await announcement.evaluate((el) => el === document.activeElement)).toBe(true)
    expect(requests).toBe(n + 1)
    await choose("Fixed amount")
    await expect(result).toContainText("5.009600 USD debit")
    await choose("Market minimum")
    await expect(result).toContainText("2.525000 USD debit")
    expect(requests).toBe(n + 2)
  }
  pending = substitution("refusal", "5.13", [1])
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await cap.evaluate((field) => field.scrollIntoView({ block: "center" }))
  await expect(result).not.toBeInViewport()
  await cap.fill("5.13")
  await reject()
  // Measure the first failure before targeting Retry can scroll it into view.
  await expect(cap).toBeFocused()
  await expect(cap).toBeInViewport({ ratio: 1 })
  const nearby = retry.locator("..")
  await expect(nearby).toContainText("Cannot verify · Debit unknown")
  await expect(nearby).toBeInViewport({ ratio: 1 })
  const attempts = requests
  await retry.click()
  await expect(result).toContainText("2.525000 USD debit")
  await expect(result).toBeFocused()
  expect(requests).toBe(attempts + 1)
  await page.setViewportSize(viewport)
  const checked = requests
  await cap.fill("5.14")
  await expect.poll(() => requests).toBe(checked + 1)
  await expect(result).toContainText("2.525000 USD debit")
  await cap.fill("5.13")
  await expect(result).toContainText("2.525000 USD debit")
  expect(requests).toBe(checked + 1)
  await cap.fill("5.01")
  await button(page, "Advanced · Entry rules and protection").click()
  await button(page, "Customize this draft").click()
  const inspectDraft = button(page, "Inspect inactive draft")
  await page.setViewportSize({ width: 995, height: 844 })
  await inspectDraft.focus()
  await page.setViewportSize({ width: 996, height: 844 })
  await expect(inspectDraft).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(inspectDraft).toBeHidden()
  await page.setViewportSize(viewport)
  const timing = page.getByRole("combobox", { name: "Entry timing" })
  await expect(result).toContainText("2.525000 USD debit")
  pending = substitution("copy", "5.01", [1])
  await timing.click()
  await page.getByRole("option", { name: "Early · first 20%" }).click()
  await reject()
  await retry.click()
  await expect(result).toContainText("source and dispatch must fit the same entry window")
  await expect(result).toContainText("0 USD debit")
  await timing.click()
  await page.getByRole("option", { name: "Late · last 20%" }).click()
  await expect(result).toContainText("2.525000 USD debit")
  await timing.click()
  await page.getByRole("option", { name: "Anytime" }).click()
  await button(page, "Reduce exposure").click()
  const floor = page.getByLabel("Sell floor · USD/share", { exact: true })
  const loss = page.getByLabel("Stop loss · %", { exact: true })
  await loss.fill("10")
  await floor.fill("0.450001")
  await expect(result).toContainText("protective threshold cannot be reached")
  await floor.fill("0.45")
  await expect(result).toContainText("2.525000 USD debit")
  await expect(page.getByRole("group", { name: "Illustrative exit levels" })).toContainText(
    "0.4545"
  )
  await floor.fill("")
  await loss.fill("")
  await button(page, "Which buys to copy").click()
  const ceiling = page.getByLabel("Maximum · USD/share", { exact: true })
  await page.getByLabel("Against trader · ¢/share").fill("2")
  await page.getByLabel("From my quote · ¢/share").fill("2")
  for (const [price, cost] of [
    ["0.51", "2.575500"],
    ["0.54", "2.626000"],
  ]) {
    pending = substitution("limit", price)
    await ceiling.fill(price)
    await reject()
    await expect(ceiling).toHaveValue(price)
    await retry.click()
    await expect(result).toContainText(cost + " USD debit")
  }
  await page.getByLabel("Against trader · ¢/share").fill("1.75")
  await expect(result).toContainText("2.575500 USD debit")
  await page.getByLabel("From my quote · ¢/share").fill("0.5")
  await expect(result).toContainText("2.525000 USD debit")
  await button(page, "Markets and exclusions").click()
  const tags = page.getByLabel("Exclude tag IDs", { exact: true })
  await tags.fill("301")
  await expect(result).toContainText("No verified market or tag mapping")
  await expect(result).toContainText("Debit unknown")
  pending = substitution("mapping", "302")
  await tags.fill("302")
  await reject()
  await expect(tags).toHaveValue("302")
  await retry.click()
  await expect(result).toContainText("Debit unknown")
  await ceiling.fill("0.49")
  await expect(result).toContainText("Price above limit")
  await expect(result).toContainText("0 USD debit")
  await page.unroute("**/api/entry-example")
  await page.reload()
  await button(page, "Reopen").click()
}

async function compareExamples(page: Page, wallet: string) {
  const calls: unknown[] = []
  const heldSize = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const scenario = { wrong: false, contradiction: false, replay: false }
  await page.route("**/api/entry-example", async (route) => {
    const body = route.request().postDataJSON()
    calls.push(body)
    if (body.sizing.mode === "percentage") {
      started.resolve()
      await heldSize.promise
    }
    if (
      !scenario.wrong &&
      !scenario.replay &&
      !(scenario.contradiction && body.rules?.order_min_usd)
    )
      return route.continue()
    const response = await route.fetch()
    const data = await response.json()
    if (scenario.wrong) data.plan.address = "0x" + "7".repeat(40)
    else if (scenario.replay) {
      const earlier = structuredClone(body)
      delete earlier.rules.condition_usd
      const old = await route.fetch({ postData: earlier })
      const prior = (await old.json()).examples[1].decision
      expect(prior.status).toBe("copy")
      expect(data.examples[1].decision.cause).toBe("condition_usd")
      data.examples[1].decision = prior
    } else {
      const row = data.examples[1]
      expect(row.decision.status).toBe("skip")
      Object.assign(row.decision, { status: "copy", cause: null, debit: row.debit })
    }
    await route.fulfill({ response, json: data })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, "Compare two example buys").click()
  await button(page, "9 shares").click()
  const mode = page.getByRole("combobox", { name: "Copy size" })
  await mode.evaluate((el) => scrollBy(0, el.getBoundingClientRect().top - 105))
  await mode.click()
  await page.getByRole("option", { name: "Percentage of trader shares" }).click()
  await expect(mode).toBeFocused()
  const preset = button(page, "25%")
  await expect(preset).toBeInViewport({ ratio: 1 })
  await started.promise
  const point = await preset.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return [r.x + r.width / 2, r.y + r.height / 2]
  })
  heldSize.resolve()
  await expect(page.locator("#example-result")).toContainText("Below minimum")
  await expect(mode).toBeFocused()
  expect(
    await preset.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), point)
  ).toBe(true)
  const ratio = page.getByLabel("Share %")
  await expect(ratio).toHaveValue("50")
  expect(calls.at(-1)).toMatchObject({
    address: wallet,
    revision: 1,
    sizing: { mode: "percentage", percent: "50" },
  })
  const priorCalls = calls.length
  await page.mouse.click(point[0], point[1])
  await expect(page.getByRole("listbox")).toHaveCount(0)
  await expect(ratio).toHaveValue("25")
  await expect(page.locator("#example-result")).toContainText("2.25 shares")
  expect(calls.slice(priorCalls)).toEqual([
    expect.objectContaining({ sizing: { mode: "percentage", percent: "25" } }),
  ])
  await button(page, "50%").press("Enter")
  await button(page, "11 shares").click()
  await page.setViewportSize({ width: 1280, height: 720 })
  const verdict = page.getByRole("region", { name: "Strategy example" })
  const box = page.getByRole("region", { name: "Copy size example" })
  const result = page.locator("#example-result")
  const draft = page.getByLabel("Draft name")
  const save = button(page, "Save inactive draft")
  const advanced = button(page, "Advanced · Entry rules and protection")
  await expect(result).toContainText("2.777500 USD debit")
  expect(calls).toHaveLength(priorCalls + 1)
  const name = await draft.inputValue()
  await expect(ratio).toHaveAttribute("name", "copy-ratio")
  await expect(ratio).toHaveAttribute("autocomplete", "off")
  await expect(ratio).toHaveAttribute("inputmode", "decimal")
  await ratio.fill("12.")
  await expect(ratio).toHaveAttribute("aria-invalid", "true")
  const input = await ratio.elementHandle()
  const main = page.getByRole("main")
  const changes: string[] = []
  const monitor = (r: import("@playwright/test").Request) => {
    if (r.url().includes("/api/")) changes.push(r.method() + " " + new URL(r.url()).pathname)
  }
  page.on("request", monitor)
  const fits = () =>
    main.evaluate((host) => {
      const bounds = host.getBoundingClientRect()
      return (
        host.scrollWidth <= host.clientWidth + 1 &&
        [...host.querySelectorAll("button,input:not([aria-hidden=true]),[role=combobox]")].every(
          (node) => {
            const rect = node.getBoundingClientRect()
            return !rect.width || (rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1)
          }
        )
      )
    })
  await page.setViewportSize({ width: 1280, height: 720 })
  for (const width of [null, 883, 881, 390, 882, null]) {
    await main.evaluate((host, width) => {
      host.style.maxWidth = width ? width + "px" : ""
    }, width)
    await expect.poll(fits).toBe(true)
    expect(await input.evaluate((el) => el === document.activeElement && innerWidth === 1280)).toBe(
      true
    )
    await expect(ratio).toHaveValue("12.")
    await expect(ratio).toHaveCount(1)
    await expect(main).toContainText(wallet)
    await expect(main).toContainText("Max per buy · USD")
    await expect(main).toContainText("Correct the share percentage")
    await expect(save).toBeDisabled()
    if (width === 390) {
      const bad = await page.addStyleTag({ content: "#assess-budget{min-width:49rem!important}" })
      expect(await fits()).toBe(false)
      await bad.evaluate((node) => (node as Element).remove())
      expect(await fits()).toBe(true)
      const combo = page.getByRole("combobox", { name: "Copy size" })
      await combo.press("Enter")
      await expect(
        page.getByRole("option", { name: "Percentage of trader shares" })
      ).toBeInViewport({ ratio: 1 })
      await page.keyboard.press("Escape")
      await expect(combo).toBeFocused()
      await ratio.focus()
    }
  }
  page.off("request", monitor)
  expect(changes).toEqual([])
  await ratio.fill("75.50")
  const settings = page.getByRole("link", { name: "Settings", exact: true })
  for (const gesture of [
    { modifiers: ["ControlOrMeta" as const] },
    { button: "middle" as const },
  ]) {
    const target = page.context().waitForEvent("page")
    await settings.click(gesture)
    const tab = await target
    try {
      await expect(tab).toHaveURL(new URL("/?tool=settings", page.url()).href)
      await expect(tab.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible()
      expect(await tab.evaluate(() => history.state.context)).toBeUndefined()
    } finally {
      await tab.close()
    }
    await expect(page).toHaveURL(/tool=builder$/)
    await expect(ratio).toHaveValue("75.50")
  }
  await ratio.focus()
  await page.evaluate(() => window.scrollTo(0, 0))
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  await settings.press("Enter")
  const defaults = page.getByLabel("Budget · USD", { exact: true })
  await expect(defaults).toHaveAttribute("name", "default-budget")
  await expect(defaults).toHaveAttribute("autocomplete", "off")
  await page.goBack()
  await expect(ratio).toHaveValue("75.50")
  await expect(ratio).toBeFocused()
  await expect(ratio).toBeInViewport()
  await expect(draft).toHaveValue(name)
  await button(page, "50%").press("Enter")
  await button(page, "9 shares").press("Enter")
  await expect(verdict).toContainText("Skip · Below minimum")
  await expect(verdict).toContainText("0 USD debit")
  await expect(verdict).toContainText(/monitoring on/)
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
  ]) {
    // This checks the top-of-page layout. A focused preset below the fold
    // would correctly bring itself back into view as the sidebar collapses.
    await main.focus()
    await page.setViewportSize({ width, height })
    await page.evaluate(() => {
      window.scrollTo({ top: 0, behavior: "instant" })
    })
    await expect(main).toBeFocused()
    await expect(verdict).toBeInViewport({ ratio: 1 })
    await expect(box.getByRole("table")).toBeInViewport({ ratio: 1 })
    for (const text of ["۱۲٫۵۰", "١٢٫٥٠", "12.50"]) {
      await ratio.fill(text)
      await expect(ratio).toHaveValue("12.50")
    }
    await expect(result).toContainText("Below minimum")
    for (const invalid of ["12.", "1,250", "12.1234567", "−1", "1\u200b2"]) {
      await ratio.fill(invalid)
      await expect(ratio).toHaveValue(invalid)
      await expect(ratio).toHaveAttribute("aria-invalid", "true")
      await expect(ratio).toBeFocused()
      await expect(ratio).toBeInViewport({ ratio: 1 })
      await expect(page.getByText("Share %", { exact: true })).toBeInViewport({ ratio: 1 })
      await expect(verdict).toHaveCount(0)
      await expect(save).toBeDisabled()
    }
    await expect(button(page, "100%")).toBeDisabled()
    await button(page, "50%").press("Enter")
    await expect(result).toContainText("Below minimum")
  }
  await button(page, "11 shares").press("Enter")
  await expect(verdict).toContainText("2.777500 USD debit")
  const quarter = button(page, "25%")
  await quarter.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 180))
  await expect(verdict).not.toBeInViewport()
  const before = (await quarter.boundingBox())!.y
  await quarter.click()
  const effect = button(page, "Review effect").locator("..")
  await expect(effect).toContainText("Simulation · 11 shares")
  await expect(effect).toContainText("Skip · Below minimum")
  await expect(effect).toContainText("0 USD debit")
  await expect(effect).toBeInViewport({ ratio: 1 })
  expect((await quarter.boundingBox())!.y).toBeCloseTo(before, 0)
  await button(page, "50%").press("Enter")
  await expect(effect).toContainText("2.777500 USD debit")
  await expect(effect).toBeInViewport({ ratio: 1 })
  await ratio.fill("5.")
  await expect(ratio).toBeFocused()
  await expect(ratio).toHaveJSProperty("selectionStart", 2)
  await expect(effect).toHaveCount(0)
  await expect(verdict).toHaveCount(0)
  const size = page.getByRole("combobox", { name: "Copy size" })
  await ratio.fill("100")
  await expect(ratio).toHaveAttribute("aria-invalid", "true")
  await expect(verdict).toHaveCount(0)
  await expect(button(page, "100%")).toBeDisabled()
  await expect(save).toBeDisabled()
  await size.press("Enter")
  await page.getByRole("option", { name: "1:1 share target" }).click()
  await expect(result).toContainText("5.555000 USD would exceed your 5.00 USD")
  await expect(result).toContainText("0 USD debit")
  await expect(draft).toHaveValue(name)
  await size.press("Enter")
  await page.getByRole("option", { name: "Percentage of trader shares" }).click()
  await ratio.fill("60")
  const row = box
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: /^9 shares/ }) })
  const matches = () =>
    row.evaluate((el) => {
      const [trader, target] = el.querySelectorAll("th,td")
      return trader.textContent.includes("4.50 USD") && target.textContent.includes("5.40 shares")
    })
  await expect(row).toContainText("5.40 shares")
  expect(await matches()).toBe(true)
  const swap = () =>
    row.evaluate((el) => {
      const [a, b] = [el.querySelector("th span:last-child bdi")!, el.querySelector("td bdi")!]
      ;[a.textContent, b.textContent] = [b.textContent, a.textContent]
    })
  await swap()
  expect(await matches()).toBe(false)
  await swap()
  expect(await matches()).toBe(true)
  await button(page, "50%").click()
  await advanced.press("Enter")
  await page.setViewportSize({ width: 1280, height: 720 })
  await button(page, "Customize this draft").click()
  const timing = page.locator("#entry-timing")
  await expect(timing).toBeFocused()
  await settings.click()
  await expect(defaults).toBeVisible()
  await page.goBack()
  await expect(timing).toBeFocused()
  await expect(timing).toBeInViewport()
  await button(page, "Add percentage range").click()
  const lower = page.getByLabel("From %", { exact: true })
  await lower.fill("۱۷٫۲۵")
  await expect(lower).toHaveAttribute("name", "timing-0-lower")
  await settings.click()
  await expect(defaults).toBeVisible()
  await page.goBack()
  await expect(lower).toHaveValue("17.25")
  await expect(lower).toBeFocused()
  await expect(lower).toBeInViewport()
  await button(page, "Remove range 1").press("Enter")
  await expect(lower).toHaveCount(0)
  await expect(timing).toBeFocused()
  await settings.click()
  await expect(defaults).toBeVisible()
  await page.goBack()
  await expect(timing).toBeFocused()
  await expect(timing).toBeInViewport()
  await expect(advanced).toHaveAttribute("aria-expanded", "true")
  await expect(ratio).toHaveValue("50")
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, "Which buys to copy").click()
  const ceiling = page.getByLabel("Maximum · USD/share", { exact: true })
  await ceiling.fill("۰٫۴۰")
  await expect(ceiling).toHaveValue("0.40")
  await expect(verdict).toContainText("Skip · Price above limit")
  await expect(box).toContainText("Size fits only")
  await expect(verdict).toContainText("0 USD debit")
  await expect(box.getByRole("row").last()).toContainText("0.027500 USD fee if filled")
  await expect(box.getByRole("row").last()).not.toContainText("2.777500 USD")
  const count = calls.length
  await advanced.press("Enter")
  await expect(advanced).toBeFocused()
  await expect(verdict).toContainText("0.50 exceeds 0.40")
  const local = button(page, "Review effect")
  await expect(local).toBeInViewport({ ratio: 1 })
  await expect(local.locator("..")).toContainText("Skip · Price above limit")
  await expect(local.locator("..")).toContainText("0 USD debit")
  await local.press("Enter")
  await expect(advanced).toHaveAttribute("aria-expanded", "false")
  await expect(result).toBeFocused()
  await expect(result).toBeInViewport({ ratio: 1 })
  const correct = button(page, "Edit price ceiling")
  const borders = await page.addStyleTag({
    content: '[aria-label="Copy size example"] * {border-color:transparent!important}',
  })
  await correct.focus()
  await expect(correct).toHaveCSS("outline-style", "solid")
  expect(
    await correct.evaluate(
      (el) =>
        getComputedStyle(el).backgroundColor !==
        getComputedStyle(el.closest('[data-slot="card"]')!).backgroundColor
    )
  ).toBe(true)
  await correct.press("Enter")
  await expect(ceiling).toBeFocused()
  await borders.evaluate((el) => (el as Element).remove())
  expect(calls).toHaveLength(count)
  await expect(draft).toHaveValue(name)
  await expect(save).toHaveAccessibleDescription(/Price above limit.*0 USD debit/s)
  expect(
    await save.evaluate(
      (el) =>
        !!(
          document.querySelector("#example-result")!.compareDocumentPosition(el) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
    )
  ).toBe(true)
  const traderMin = page.getByLabel("Trader minimum · USD gross", { exact: true })
  const floor = page.getByLabel("My minimum · USD with fee", { exact: true })
  await traderMin.fill("5.00")
  await page.waitForResponse((r) => r.url().endsWith("/api/entry-example"))
  await expect(result).toContainText("Price above limit")
  await button(page, "9 shares").click()
  await expect(result).toContainText("Trader below minimum")
  await button(page, "11 shares").click()
  const liveResult = await result.elementHandle()
  scenario.contradiction = true
  await page.getByLabel("Maximum · USD/share", { exact: true }).fill("0.50")
  await floor.fill("3.00")
  await expect(box).toContainText("Cannot verify · Debit unknown")
  await expect(floor).toBeFocused()
  expect(await liveResult.evaluate((el) => el.isConnected && el.textContent)).toContain(
    "Cannot verify · Debit unknown"
  )
  await expect(box.getByRole("button", { name: "Retry example" })).toBeVisible()
  scenario.contradiction = false
  await button(page, "Retry example").click()
  await expect(result).toContainText("Below your order minimum")
  await floor.fill("")
  await expect(result).toContainText("2.777500 USD debit")
  const cap = page.getByLabel("Max per buy · USD", { exact: true })
  await cap.fill("2.77")
  await expect(result).toContainText("Over per-buy limit")
  await expect(result).toContainText("2.777500 USD would exceed your 2.77 USD")
  await button(page, "Edit per-buy limit").press("Enter")
  await expect(cap).toBeFocused()
  await cap.fill("5")
  await expect(result).toContainText("2.777500 USD debit")
  scenario.wrong = true
  await ceiling.fill("0.51")
  await expect(box).toContainText("Cannot verify · Debit unknown")
  await expect(verdict).toHaveCount(0)
  scenario.wrong = false
  await button(page, "Retry example").click()
  await expect(result).toContainText("2.777500 USD debit")
  await button(page, "Risk limits").click()
  const market = page.getByLabel("Per market · USD", { exact: true })
  scenario.replay = true
  await market.fill("2.5")
  await expect(box).toContainText("Cannot verify · Debit unknown")
  scenario.replay = false
  await button(page, "Retry example").click()
  await expect(result).toContainText("Skip · Over market limit")
  await advanced.press("Enter")
  await expect(result).toContainText("2.777500 USD would exceed your 2.50 USD")
  await button(page, "Edit per-market limit").press("Enter")
  await expect(market).toBeFocused()
  await expect(market).toHaveValue("2.5")
  await market.fill("2.501")
  await expect(box).toContainText("Correct the entry rules")
  await market.fill("3")
  await expect(result).toContainText("2.777500 USD debit")
  expect(calls.at(-1)).toMatchObject({ rules: { condition_usd: "3.00" } })
  await expect(market).toHaveValue("3")
  await button(page, "Return to simple rules").click()
  await page.getByRole("combobox", { name: "Copy size" }).click()
  await page.getByRole("option", { name: "Fixed amount" }).click()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.reload()
}

test("Builder pauses example work while away and resumes the current edit once", async ({
  page,
}) => {
  const { writes } = await setup(page)
  const requests: string[] = []
  page.on("request", (request) => {
    if (request.url().endsWith("/api/entry-example"))
      requests.push(request.postDataJSON().entry_usd)
  })
  await page.clock.install()
  await page.goto("/?tool=builder")
  await button(page, "Reopen").click()
  await button(page, "Compare two example buys").click()
  await expect(page.locator("#example-result")).toHaveAttribute("aria-busy", "false")
  const entry = page.getByLabel("Per entry · USD", { exact: true })
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000))
  const before = requests.length
  await entry.fill("7.5")
  await page.getByRole("link", { name: "Settings", exact: true }).press("Enter")
  await expect(entry).toBeHidden()
  await page.clock.runFor(1000)
  await page.evaluate(() => window.dispatchEvent(new Event("online")))
  await page.clock.runFor(1000)
  expect(requests).toHaveLength(before)
  await page.getByRole("link", { name: "Builder", exact: true }).press("Enter")
  await expect(entry).toHaveValue("7.5")
  await page.clock.runFor(1000)
  await expect.poll(() => requests.length).toBe(before + 1)
  await page.clock.runFor(500)
  expect(requests.slice(before)).toEqual(["7.50"])
  expect(writes).toEqual([])
})

test("a verified changed preview preserves typed inputs and requires review again", async ({
  page,
}) => {
  const { saved, writes } = await setup(page)
  const refusal = rejection("draft", "Preview changed")
  refusal.diagnostic.reason = "preview_changed"
  await page.route(
    "**/api/draft",
    (r) =>
      r.fulfill({
        status: 400,
        headers: { "X-PolySia-Reference": refusal.diagnostic.reference },
        json: refusal,
      }),
    { times: 1 }
  )
  await page.goto("/?tool=builder")
  await button(page, "Reopen").click()
  await test.step("Reject contradictory comparison pairs", () => contradictoryPairs(page))
  await test.step("Compare examples for the selected wallet", () =>
    compareExamples(page, saved.address))
  await button(page, "Reopen").click()
  const entry = page.getByLabel("Per entry · USD", { exact: true })
  await entry.fill("7.5")
  await button(page, "Preview draft").click()
  const save = button(page, "Save inactive draft")
  await save.click()
  await expect(page.getByText(/preview is no longer current/)).toBeVisible()
  await expect(entry).toHaveValue("7.5")
  await expect(save).toBeDisabled()
  expect(writes).toHaveLength(0)
  saved.preview = "Current draft at $7.50"
  await button(page, "Preview draft").click()
  await expect(page.locator("#preview-answer")).toContainText("7.50 simulated USD")
  await save.click()
  await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
  expect(writes).toMatchObject([{ entry_usd: "7.50", review: "c".repeat(64) }])
})

test("statement continues position and signer pages independently", async ({ page }) => {
  await setup(page)
  await page.clock.install()
  const { scope, account } = await accountFixture(page)
  scope.mode = "provider"
  const second = {
    ...account,
    label: "Bay",
    wallet: "0x" + "9".repeat(40),
    session: crypto.randomUUID(),
    operation: crypto.randomUUID(),
  }
  scope.accounts.push(second)
  let expired = false,
    firstReads = 0,
    revoked = false
  const delayed = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  const links = {
    history: { token: crypto.randomUUID(), feed: "trades", index: 1 },
    positions: { token: crypto.randomUUID(), feed: "OPEN", index: 1 },
  }
  const continued: string[] = []
  const opening = crypto.randomUUID(),
    run = crypto.randomUUID(),
    draft = crypto.randomUUID()
  const pending = crypto.randomUUID()
  const manualIntent = crypto.randomUUID(),
    manualInstruction = crypto.randomUUID(),
    saleIntent = crypto.randomUUID()
  let pageFault: "cash" | "access" | "trade" | "subject" | "history" | undefined
  let attribution: "partial" | "mixed" | "corrected" = "partial"
  let snapshot = crypto.randomUUID()
  let periodDays = 1
  const movement = {
    reference: "b".repeat(64),
    transaction: "1234567890123456789012345",
    occurred: "2026-12-14T00:00:02Z",
    kind: "TRANSFER",
    market: '=HYPERLINK("test","x")\t',
    condition: null,
    asset: null,
    outcome: null,
    side: null,
    amount_usdc: "-0.123456789012345678",
    shares: null,
    price: null,
  }
  let damage: "lineage" | "total" | undefined
  let interruptPeriod = false
  let cashOnly = false
  let marked: "verified" | "changed" | "conflict" | "loss" | undefined
  let roundTrip = false
  let outsidePeriod = false
  let verification = 0
  let voided = false
  let replaceGrant = false
  let signerLegs: unknown[] = []
  await page.route("**/api/activity-period", async (route) => {
    if (interruptPeriod) return route.abort("connectionreset")
    const { interval, ...subject } = route.request().postDataJSON()
    expect(interval.operation).toBe(account.operation)
    expect(interval.snapshot).toBe(snapshot)
    expect(interval.end - interval.start).toBe(periodDays * 86400)
    expect(interval.search).toBe("")
    const observed = scope.verified_at
    // The response below still belongs to the reviewed interval. Only the
    // directory can reveal a replacement during the pending request.
    if (replaceGrant) {
      account.operation = crypto.randomUUID()
      replaceGrant = false
    }
    if (roundTrip) {
      const pair = [signerLegs[1], signerLegs[3]].map((raw, i) => ({
        ...(raw as object),
        shares: "3",
        price: i ? "0.6" : "0.5",
      }))
      const at = new Date(Date.parse(observed) + ++verification).toISOString()
      const older = {
        ...pair[0],
        trade: "Earlier",
        matched: new Date((interval.start - 1) * 1000).toISOString(),
      }
      return route.fulfill({
        json: {
          ...subject,
          signer: account.signer,
          verified_at: at,
          signer_observed: at,
          signer_covered: true,
          trades: outsidePeriod ? [...pair, older] : pair,
          report: {
            interval,
            through: observed,
            observed,
            reason: "terminal",
            complete: true,
            records: 2,
            corrections: 0,
            entries: pair.map((leg, i) => ({
              version: 1,
              current: true,
              observed,
              event: {
                ...movement,
                reference: String(i + 1).repeat(64),
                market: null,
                kind: "TRADE",
                side: i ? "SELL" : "BUY",
                amount_usdc: i ? "1.8" : "1.5",
                shares: leg.shares,
                price: leg.price,
              },
            })),
            totals: ["BUY", "SELL"].map((side, i) => ({
              kind: "TRADE",
              side,
              amount_usdc: i ? "1.8" : "1.5",
              records: 1,
            })),
          },
        },
      })
    }
    if (cashOnly) {
      const loss = marked === "loss"
      const current = (marked && !loss ? ["DEPOSIT"] : ["DEPOSIT", "REWARD"]).map((kind, i) => ({
        ...movement,
        kind,
        reference: String(i + 1).repeat(64),
        market: null,
        transaction: "credit-" + i,
        amount_usdc: i === 0 ? "10" : loss ? "1" : "2",
      }))
      return route.fulfill({
        json: {
          ...subject,
          signer: account.signer,
          verified_at: observed,
          signer_observed: observed,
          signer_covered: true,
          trades: [],
          report: {
            interval,
            through: observed,
            observed,
            reason: "terminal",
            complete: true,
            records: current.length,
            corrections: 0,
            valuation:
              marked && marked !== "conflict"
                ? {
                    basis: "unchanged_open_inventory",
                    opening_records: 2,
                    opening_cash_usdc: "90",
                    closing_cash_usdc: loss ? "101" : "100",
                    opening_usdc: "100",
                    closing_usdc: loss ? "109" : "112",
                    external_usdc: "10",
                    income_usdc: loss ? "1" : "0",
                    unrealized_change_usdc: loss ? "-2" : "2",
                    net_usdc: loss ? "-1" : "2",
                    holdings: [
                      {
                        asset: "12",
                        condition: "0x" + "7".repeat(64),
                        shares: "20",
                        entry_cost_usdc: "10",
                        entry_fees_usdc: "1",
                        opening_price: "0.50",
                        closing_price: marked === "changed" ? "0.59" : loss ? "0.40" : "0.60",
                      },
                    ],
                  }
                : null,
            cash: marked
              ? null
              : {
                  basis: "reported_cash_only",
                  opening_usdc: "100",
                  closing_usdc: "112",
                  external_usdc: "10",
                  change_usdc: "12",
                  income_usdc: "2",
                  opening_records: 1,
                },
            entries: current.map((event) => ({ version: 1, current: true, observed, event })),
            totals: current.map(({ kind, amount_usdc }) => ({
              kind,
              amount_usdc,
              side: null,
              records: 1,
            })),
          },
        },
      })
    }
    return route.fulfill({
      json: {
        ...subject,
        signer: account.signer,
        signer_observed: observed,
        signer_covered: false,
        trades: voided ? signerLegs.slice(0, -1) : signerLegs,
        verified_at: observed,
        report: {
          interval,
          through: observed,
          observed,
          reason: "continuing",
          complete: false,
          records: 1,
          corrections: 0,
          entries: [
            { version: damage === "lineage" ? 2 : 1, current: true, observed, event: movement },
          ],
          totals: [
            {
              kind: movement.kind,
              side: null,
              records: 1,
              amount_usdc: damage === "total" ? "-0.123456789012345679" : movement.amount_usdc,
            },
          ],
        },
      },
    })
  })
  await page.route("**/api/account-section", async (route) => {
    const { more, page: window, ...subject } = route.request().postDataJSON()
    if (window) expect(window).toEqual({ snapshot, index: 0 })
    if (subject.section === "funds") {
      if (pageFault === "cash") return route.fulfill({ status: 409, json: {} })
      return route.fallback()
    }
    if (pageFault === "access") return route.fulfill({ status: 403, json: {} })
    if (pageFault === "subject") subject.revision++
    const history = subject.section === "history"
    if (history && pageFault === "history") return route.fulfill({ status: 429, json: {} })
    const link = history ? links.history : links.positions
    if (more) {
      expect(more).toEqual(link)
      continued.push(more.feed)
      if (expired) {
        if (continued.length === 9) {
          delayed.resolve()
          await finish.promise
        }
        return route.fulfill({ status: 409, json: {} })
      }
    } else firstReads++
    if (revoked && subject.wallet === account.wallet)
      return route.fulfill({ status: 403, json: {} })
    const observed = scope.verified_at
    const base = {
      ...subject,
      observed,
      verified_at: observed,
      coverage: "partial",
      source: null,
      balance: null,
      available: null,
      orders: null,
      sell_commitments: null,
      holdings: [],
      history_count: null,
      ...(more ? { resumed: more, reached_end: true } : { next_pages: [link] }),
    }
    const complete = attribution !== "partial" && subject.wallet === account.wallet
    const line = history
      ? {
          movements: more || complete ? [] : [movement],
          ...(!more && !complete
            ? {
                activity_window: {
                  through: observed,
                  reason: "continuing",
                  snapshot,
                  index: 0,
                  records: 1,
                  corrections: 0,
                  changes: [],
                },
              }
            : {}),
          signer_covered: complete,
          trades: [
            {
              trade:
                pageFault === "trade" ? "Changed signer" : more ? "Signer final" : "Signer first",
              order: "order",
              transaction: null,
              role: "MAKER",
              state: "MATCHED",
              asset: "2",
              side: "SELL",
              price: "0.5",
              shares: "1",
              matched: observed,
              updated: observed,
              fee_rate_bps: null,
              receipt: null,
            },
            ...(!more && subject.wallet === account.wallet
              ? ["copy", "manual", "sale", ...(complete ? ["outside", "pending"] : [])].map(
                  (channel) => {
                    const origin = channel === "sale" ? "copy" : channel
                    const unknown = channel === "pending" && attribution !== "corrected"
                    return {
                      trade: channel,
                      order: channel,
                      transaction: "transfer-" + channel,
                      role: channel === "outside" ? "MAKER" : "TAKER",
                      ...(channel === "outside"
                        ? { condition: "condition", outside: "resting_maker" }
                        : {}),
                      state: "CONFIRMED",
                      asset: "1",
                      side: channel === "sale" ? "SELL" : "BUY",
                      price: "0.5",
                      shares: channel === "copy" ? "3" : channel === "manual" ? "2" : "1",
                      matched: observed,
                      updated: observed,
                      fee_rate_bps: null,
                      receipt:
                        unknown || channel === "outside"
                          ? null
                          : channel === "pending"
                            ? {
                                origin: "manual",
                                execution: "live",
                                intent: pending,
                                instruction: pending,
                                fee: "0",
                              }
                            : {
                                origin,
                                execution: "live",
                                intent:
                                  channel === "copy"
                                    ? opening
                                    : channel === "sale"
                                      ? saleIntent
                                      : manualIntent,
                                fee: "0.01",
                                ...(origin === "copy"
                                  ? {
                                      draft,
                                      revision: 1,
                                      leader: second.wallet,
                                      occurrence: "fragment",
                                      opening,
                                      run,
                                    }
                                  : { instruction: manualInstruction }),
                              },
                    }
                  }
                )
              : []),
          ],
        }
      : {
          closed_covered: true,
          redeemable_covered: true,
          positions: [
            {
              asset: more ? "101" : "1",
              condition: "condition",
              market:
                subject.wallet === second.wallet
                  ? "Bay holding"
                  : more
                    ? "Position final"
                    : "Position first",
              outcome: "Yes",
              state: "OPEN",
              shares: complete ? "6" : "4",
              average: "0.5",
              entry_cost: "0.5",
              entry_fees: "0.00",
              current_value: "0.7",
              mark: "0.7",
              realized: "0",
              unrealized: "0.2",
              archived: false,
            },
            ...(!more && subject.wallet === account.wallet
              ? [
                  {
                    asset: "19",
                    condition: "condition",
                    market: "Redeemable holding",
                    outcome: "Yes",
                    state: "REDEEMABLE",
                    shares: "12",
                    average: "0.5",
                    entry_cost: "6",
                    entry_fees: "0",
                    current_value: "12",
                    mark: "1",
                    realized: "0",
                    unrealized: "6",
                    archived: false,
                  },
                ]
              : []),
          ],
        }
    const final = complete
      ? {
          next_pages: [],
          ...(history ? { history_count: 0 } : { holdings: [{ asset: "1", shares: "6" }] }),
          coverage: "complete",
        }
      : {}
    if (!more && "trades" in line) signerLegs = line.trades
    await route.fulfill({ json: { ...base, ...line, ...final } })
  })
  await page.goto("/?tool=wallets")
  await button(page, "Check account access").click()
  await button(page, "Harbor").click()
  const statement = page.getByRole("region", { name: "Account statement" })
  const inventory = page.getByRole("table", { name: "Shares by asset" })
  await expect(inventory).toContainText("#19")
  await expect(page.getByText(/Incomplete positions/)).toBeVisible()
  await expect(page.getByText(/^No positions/)).toHaveCount(0)
  await button(page, "Activity").click()
  await expect(statement).toContainText("Wallet activity")
  const details = button(page, "Financial reports")
  await details.click()
  await expect(button(page, "24 hours")).toHaveAttribute("aria-pressed", "true")
  await button(page, "24 hours").press("ArrowRight")
  await expect(button(page, "7 days")).toBeFocused()
  await page.keyboard.press("Space")
  await expect(button(page, "7 days")).toHaveAttribute("aria-pressed", "true")
  const firstReviewReads = firstReads
  periodDays = 7
  await button(page, "Review period").press("Enter")
  await expect(button(page, "Download reviewed period")).toBeVisible()
  await button(page, "Positions").press("Enter")
  await expect(statement).toContainText("Position first")
  const sectionMenu = statement.getByRole("combobox", { name: "Statement section" })
  const recordsFilter = statement.getByLabel("Filter these records")
  await expect(sectionMenu).toContainText("Open positions")
  await button(page, "Activity").press("Enter")
  await recordsFilter.fill("transfer")
  const returns = []
  for (const [view, query] of [
    ["Closed positions", "harbor"],
    ["Redeemable positions", "redeem"],
  ] as const) {
    await button(page, "Positions").press("Enter")
    await sectionMenu.click()
    await page.getByRole("option", { name: view, exact: true }).click()
    await recordsFilter.fill(query)
    for (const via of [details, button(page, "Activity")]) {
      await via.press("Enter")
      if (via === details)
        await expect(button(page, "7 days")).toHaveAttribute("aria-pressed", "true")
      else await expect(recordsFilter).toHaveValue("transfer")
      await button(page, "Positions").press("Enter")
      await expect(button(page, "Positions")).toHaveAttribute("aria-pressed", "true")
      returns.push([await sectionMenu.innerText(), await recordsFilter.inputValue()])
    }
  }
  expect(returns).toEqual([
    ["Closed positions", "harbor"],
    ["Closed positions", "harbor"],
    ["Redeemable positions", "redeem"],
    ["Redeemable positions", "redeem"],
  ])
  for (const view of ["Open positions", "Redeemable positions"]) {
    await button(page, "Overview").press("Enter")
    await button(page, view).press("Enter")
    await expect(sectionMenu).toContainText(view)
    await expect(recordsFilter).toHaveValue(view === "Open positions" ? "" : "redeem")
  }
  await recordsFilter.fill("")
  await details.press("Enter")
  await expect(button(page, "7 days")).toHaveAttribute("aria-pressed", "true")
  await expect(button(page, "Filter report")).toHaveAttribute("aria-expanded", "false")
  await expect(button(page, "Download reviewed period")).toBeVisible()
  await expect(statement).toContainText("Partial wallet coverage")
  periodDays = 1
  expect(firstReads).toBe(firstReviewReads)
  await button(page, "Custom dates").press("Enter")
  const start = statement.getByLabel("From · UTC inclusive")
  await start.fill("")
  await expect(button(page, "Review period")).toBeDisabled()
  await button(page, "24 hours").click()
  await expect(start).toBeHidden()
  for (const defect of ["lineage", "total"] as const) {
    damage = defect
    const reply = page.waitForResponse("**/api/activity-period")
    await button(page, "Review period").click()
    await reply
    await expect(statement).toContainText("Period unavailable.")
    await expect(button(page, "Download reviewed period")).toHaveCount(0)
  }
  damage = undefined
  await button(page, "Review period").click()
  await expect(statement.getByText("Partial wallet coverage · More history needed")).toBeVisible()
  await expect(statement.getByText(/History refreshes automatically/)).toBeVisible()
  await expect(statement).not.toContainText("Period checked.")
  await expect(statement.getByText("Reported amounts only")).toBeVisible()
  await expect(statement.getByText(/Wallet activity may be missing/)).toBeVisible()
  await button(page, "7 days").click()
  await expect(statement).toContainText("Dates or filter changed")
  await expect(button(page, "Download reviewed period")).toHaveCount(0)
  await expect(statement.getByText("Reported amounts only")).toHaveCount(0)
  // A new history snapshot invalidates evidence without discarding the user's
  // interval or leaving focus inside an export that can no longer finish.
  await button(page, "Custom dates").click()
  await start.fill("2026-12-11T00:00:04")
  await button(page, "Orders").click()
  await details.click()
  await expect(start).toHaveValue("2026-12-11T00:00:04")
  periodDays = 3
  await button(page, "Review period").click()
  const exportControl = button(page, "Download reviewed period")
  await exportControl.click()
  const heldExport = Promise.withResolvers<void>()
  const releaseExport = Promise.withResolvers<void>()
  await page.route(
    "**/api/activity-period",
    async (route) => {
      heldExport.resolve()
      await releaseExport.promise
      await route.abort()
    },
    { times: 1 }
  )
  const cancelled = page.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/activity-period")
  )
  const csv = button(page, "Download period CSV")
  await csv.press("Enter")
  await heldExport.promise
  await expect(csv).toBeDisabled()
  await expect(csv).toBeFocused()
  snapshot = crypto.randomUUID()
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(statement).toContainText("Wallet history changed.")
  await expect(button(page, "Review period")).toBeFocused()
  await expect(start).toHaveValue("2026-12-11T00:00:04")
  await expect(exportControl).toHaveCount(0)
  await expect(statement.getByText("Reported amounts only")).toHaveCount(0)
  await cancelled
  releaseExport.resolve()
  await button(page, "Review period").click()
  await expect(exportControl).toBeVisible()
  await start.focus()
  pageFault = "history"
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(statement).toContainText("Review paused until wallet history refreshes")
  await expect(button(page, "Review period")).toBeDisabled()
  await expect(exportControl).toHaveCount(0)
  await expect(start).toBeFocused()
  // The granted account stays selected even when its last history reading expires.
  const expiredHistory = page.waitForResponse(
    (response) => response.url().endsWith("/api/account-section") && response.status() === 429
  )
  await page.clock.fastForward(31000)
  await expiredHistory
  await expect(statement).not.toContainText(movement.transaction)
  await expect(statement).not.toContainText("Statement cutoff")
  await expect(start).toBeFocused()
  await expect(start).toHaveValue("2026-12-11T00:00:04")
  await expect(button(page, "Review period")).toBeDisabled()
  pageFault = undefined
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(button(page, "Review period")).toBeEnabled()
  await expect(start).toBeFocused()
  await expect(start).toHaveValue("2026-12-11T00:00:04")
  await expect(exportControl).toHaveCount(0)
  await button(page, "Review period").press("Enter")
  await expect(exportControl).toBeVisible()
  periodDays = 1
  await button(page, "24 hours").click()
  await button(page, "Review period").click()
  const signer = statement.getByRole("region", { name: "Signer fills in period" })
  await expect(signer).toContainText("Partial signer coverage")
  await expect(signer).toContainText("1 leg without verified cash excluded")
  await expect(signer.getByRole("heading", { name: "Live · 3 verified legs" })).toBeVisible()
  await expect(signer.getByText("Settled cash", { exact: true }).locator("..")).toContainText(
    "−2.03 pUSD"
  )
  await expect(signer.getByText("Fees included", { exact: true }).locator("..")).toContainText(
    "0.03 pUSD"
  )
  const records = statement.getByRole("region", { name: "Wallet activity in period" })
  await expect(records).toContainText("−0.123456789012345678 USDC")
  await records.getByRole("button", { name: /Wallet records and versions/ }).press("Enter")
  await expect(records.getByText(movement.transaction)).toBeVisible()
  await signer.getByRole("button", { name: /Matching fills and receipts/ }).press("Enter")
  await expect(signer).toContainText("Settled cash unknown")
  await button(page, "Download reviewed period").press("Enter")
  for (const format of ["JSON", "CSV"]) {
    const download = page.waitForEvent("download")
    const save = button(page, "Download period " + format)
    await save.press("Enter")
    const bytes = Buffer.concat(
      await (await (await download).createReadStream()).toArray()
    ).toString()
    await expect(save).toBeFocused()
    expect(bytes).not.toContain(account.session)
    expect(bytes).toContain(movement.transaction)
    expect(bytes).toContain(movement.amount_usdc)
    if (format === "JSON") {
      const data = JSON.parse(bytes)
      expect(data.report.entries[0].event).toEqual(movement)
      expect(data.report.totals[0].amount_usdc).toBe(movement.amount_usdc)
      expect(data.report.complete).toBe(false)
      expect(data.signer_evidence.complete).toBe(false)
      expect(data.signer_evidence.unmatched).toBe(1)
      expect(data.signer_evidence.subtotals).toEqual([
        { execution: "live", records: 3, settled_cash_pusd: "-2.03", fee_pusd: "0.03" },
      ])
      expect(
        data.signer_evidence.legs.map(
          (t: { settled_cash_pusd: string | null }) => t.settled_cash_pusd
        )
      ).toEqual([null, "-1.51", "-1.01", "0.49"])
    } else {
      expect(bytes).toContain('"\'=HYPERLINK(""test"",""x"")\\t"')
      expect(bytes).not.toContain("\t")
      expect(bytes.split("\r\n")).toHaveLength(10)
      const subtotal = bytes.split("\r\n").find((l) => l.includes("'settled_subtotal"))
      expect(subtotal).toContain("'-2.03")
      expect(subtotal).toContain("'0.03")
      expect(bytes).toContain("'-1.51")
      expect(bytes).toContain("'0.49")
      expect(bytes).toContain("'signer_leg")
    }
  }
  let files = 0
  page.on("download", () => files++)
  voided = true
  await button(page, "Download period CSV").click()
  await expect(statement).toContainText("Activity or coverage changed")
  expect(files).toBe(0)
  voided = false
  await button(page, "Review period").click()
  await expect(statement.getByText("Partial wallet coverage · More history needed")).toBeVisible()
  interruptPeriod = true
  await button(page, "Download reviewed period").click()
  await button(page, "Download period JSON").click()
  await expect(statement).toContainText("No file created")
  expect(files).toBe(0)
  interruptPeriod = false
  cashOnly = true
  await button(page, "Review period").click()
  const cashReport = statement.getByRole("region", { name: "Reported cash result" })
  await expect(statement.getByRole("heading", { name: "Reported cash only · USDC" })).toBeVisible()
  await expect(
    cashReport.getByRole("heading", { name: "Cash income after external flows" })
  ).toBeVisible()
  await expect(cashReport.getByRole("definition")).toHaveText([
    "100 USDC",
    "+10 USDC",
    "+2 USDC",
    "112 USDC",
  ])
  await expect(cashReport.getByRole("figure")).toHaveCount(0)
  await expect(cashReport).toContainText("total wallet equity is unknown")
  await button(page, "Download reviewed period").click()
  for (const format of ["JSON", "CSV"]) {
    const file = page.waitForEvent("download")
    await button(page, "Download period " + format).click()
    const saved = Buffer.concat(await (await (await file).createReadStream()).toArray()).toString()
    if (format === "JSON")
      expect(JSON.parse(saved).report.cash).toMatchObject({
        opening_usdc: "100",
        closing_usdc: "112",
        external_usdc: "10",
        income_usdc: "2",
      })
    else
      expect(saved.split("\r\n")[1]).toContain(
        `"'reported_cash_only","'1","'100","'112","'12","'10","'2"`
      )
  }
  const valued = statement.getByRole("region", { name: "Marked period result" })
  marked = "loss"
  await button(page, "Review period").click()
  await expect(valued.getByRole("definition")).toHaveText([
    "100 USDC",
    "+10 USDC",
    "−1 USDC",
    "109 USDC",
  ])
  const drivers = valued.getByRole("figure", { name: "Sources of net change in USDC" })
  await expect(drivers).toContainText("Cash income +1 USDC")
  await expect(drivers).toContainText("Unrealized change −2 USDC")
  await expect(drivers.getByText("0", { exact: true })).toBeVisible()
  await expect(valued.getByRole("paragraph").filter({ hasText: "−1 USDC" })).toBeVisible()
  marked = "verified"
  await button(page, "Review period").click()
  await expect(cashReport).toHaveCount(0)
  await expect(
    valued.getByRole("heading", { name: "Net change after external flows" })
  ).toBeVisible()
  await expect(valued.getByRole("definition")).toHaveText([
    "100 USDC",
    "+10 USDC",
    "+2 USDC",
    "112 USDC",
  ])
  await expect(drivers).toContainText("Unrealized change +2 USDC")
  await valued.getByRole("button", { name: /Open positions/ }).press("Enter")
  await expect(valued).toContainText("Price 0.50 → 0.60 USDC")
  await expect(button(page, "Download period JSON")).toBeVisible()
  for (const format of ["JSON", "CSV"]) {
    const file = page.waitForEvent("download")
    await button(page, "Download period " + format).click()
    const saved = Buffer.concat(await (await (await file).createReadStream()).toArray()).toString()
    if (format === "JSON")
      expect(JSON.parse(saved)).toMatchObject({
        version: 2,
        report: { valuation: { net_usdc: "2", holdings: [{ entry_fees_usdc: "1" }] } },
      })
    else {
      expect(saved).toContain("valuation_net_usdc")
      expect(saved).toContain("open_holding")
      expect(saved).toContain(`"'20","'10","'1","'0.50","'0.60"`)
    }
  }
  const countBefore = files
  for (const format of ["CSV", "JSON"]) {
    marked = "conflict"
    await button(page, "Download period " + format).click()
    await expect(statement).toContainText("Activity or coverage changed")
    await expect(valued).toHaveCount(0)
    await button(page, "Review period").click()
    await expect(statement).toContainText("Net performance requires complete flows")
    await expect(statement.getByText(/records do not establish net performance/)).toBeVisible()
    await records.getByRole("button", { name: /Wallet records and versions/ }).click()
    await expect(records.getByText("credit-0", { exact: true })).toBeVisible()
    await expect(valued).toHaveCount(0)
    expect(files).toBe(countBefore)
    marked = "verified"
    await button(page, "Review period").click()
    await expect(valued).toBeVisible()
    await button(page, "Download reviewed period").click()
  }
  marked = "changed"
  await button(page, "Download period JSON").click()
  await expect(statement).toContainText("No file created")
  expect(files).toBe(countBefore)
  marked = undefined
  cashOnly = false
  roundTrip = true
  await button(page, "Review period").click()
  await expect(statement).toContainText("Realized 0.28 pUSD after 0.02 fees")
  await expect(statement).not.toContainText("Cash income after external flows")
  await button(page, "Download reviewed period").click()
  for (const format of ["CSV", "JSON"]) {
    const file = page.waitForEvent("download")
    await button(page, "Download period " + format).click()
    const bytes = Buffer.concat(await (await (await file).createReadStream()).toArray()).toString()
    expect(bytes).toContain("0.28")
    for (const extra of [true, false]) {
      const before = files
      outsidePeriod = extra
      await button(page, "Download period " + format).click()
      await expect(statement).toContainText("Activity or coverage changed")
      expect(files).toBe(before)
      await button(page, "Review period").click()
      await expect(statement).toContainText("Period checked.")
      await expect(statement.getByText(/Realized 0.28 pUSD/)).toHaveCount(extra ? 0 : 1)
      await button(page, "Download reviewed period").click()
    }
  }
  const downloadPage = button(page, "Download statement page")
  const cash = page.getByRole("group", { name: "Available cash in pUSD" })
  const harbor = button(page, "Harbor")
  async function expectHidden() {
    await expect(statement).toHaveCount(0)
    await expect(cash).toHaveCount(0)
    await expect(inventory).toHaveCount(0)
    await expect(downloadPage).toHaveCount(0)
    await expect(page.getByText(movement.transaction, { exact: true })).toHaveCount(0)
  }
  async function rejectPage(fault: NonNullable<typeof pageFault>, view?: string) {
    const count = files
    const release = Promise.withResolvers<void>()
    if (fault === "access") {
      await page.route(
        "**/api/connections",
        async (r) => {
          await release.promise
          await r.fulfill({ json: scope })
        },
        { times: 1 }
      )
    }
    pageFault = fault
    await downloadPage.press("Enter")
    if (fault === "trade") {
      // Changed content, same grant. The prior page stays available for review.
      await expect(statement).toContainText("No page downloaded.")
      await expect(downloadPage).toBeEnabled()
      pageFault = undefined
    } else {
      await expect(page.getByText(/No file downloaded. Private readings hidden/)).toBeVisible()
      await expectHidden()
      if (fault === "access") await expect(harbor).toBeDisabled()
      pageFault = undefined
      release.resolve()
      await expect(harbor).toBeEnabled()
      await expectHidden()
      const before = firstReads
      await harbor.click()
      await button(page, "Activity").click()
      await expect(statement).toContainText(movement.transaction)
      await expect(cash).toHaveText("126.20 pUSD")
      expect(firstReads).toBeGreaterThan(before)
      if (view) {
        await statement.getByRole("combobox", { name: "Statement section" }).click()
        await page.getByRole("option", { name: view, exact: true }).click()
        if (fault === "subject") await statement.getByRole("button", { name: "Next page" }).click()
      }
      await expect(downloadPage).toBeEnabled()
    }
    expect(files).toBe(count)
  }
  const beforeReplacement = files
  replaceGrant = true
  await button(page, "Download period CSV").click()
  await expectHidden()
  expect(files).toBe(beforeReplacement)
  expect(replaceGrant).toBe(false)
  roundTrip = false
  await harbor.click()
  await button(page, "Activity").click()
  await expect(statement).toContainText(movement.transaction)
  await expect(downloadPage).toBeEnabled()
  await rejectPage("access")
  const activityFile = page.waitForEvent("download")
  await button(page, "Download statement page").click()
  const pageData = JSON.parse(
    Buffer.concat(await (await (await activityFile).createReadStream()).toArray()).toString()
  )
  expect(pageData).toMatchObject({
    version: 3,
    grant: account.operation,
    snapshot,
    rows: [movement],
  })
  expect(pageData.funds.cashAfterCommitments).toBeNull()
  expect(pageData.funds.nextBuyCeilingIncludingFees).toBeNull()
  expect(pageData.funds).not.toHaveProperty("availableForDebits")
  const readsAtSummary = firstReads
  await button(page, "Overview").click()
  await button(page, "Redeemable positions").click()
  await expect(statement).toContainText("REDEEMABLE · 12 shares")
  await expect(statement.getByRole("heading", { name: "Account statement" })).toBeFocused()
  expect(firstReads).toBe(readsAtSummary)
  for (const [name, kind] of [
    ["Open positions", "Position"],
    ["Signer trades", "Signer"],
  ] as const) {
    await test.step(kind + " continuation and private export", async () => {
      await statement.getByRole("combobox", { name: "Statement section" }).click()
      await page.getByRole("option", { name, exact: true }).click()
      await expect(statement).toContainText(kind + " first")
      await rejectPage(kind === "Position" ? "cash" : "trade", name)
      if (kind === "Position") {
        await expect(statement).toContainText(
          "Manual 2.00 shares · Copy 3.00 shares · Outside this writer 0.00 shares · Settled PolySia fees 0.03 pUSD · Verified sales 1.00 shares"
        )
        await expect(statement).toContainText(
          "Partial signer history. Remaining shares unresolved."
        )
        const file = page.waitForEvent("download")
        await button(page, "Download statement page").click()
        const raw = Buffer.concat(
          await (await (await file).createReadStream()).toArray()
        ).toString()
        const report = JSON.parse(raw)
        expect(report).toMatchObject({
          wallet: account.wallet,
          view: "open",
          page: 1,
          reachedEnd: false,
        })
        expect(report.rows[0].contributions).toMatchObject({
          manualBuys: "2.00",
          copyBuys: "3.00",
          feesPusd: "0.03",
          sales: "1.00",
          remaining: null,
        })
        expect(raw).not.toContain(account.session)
        expect(raw).not.toContain(links.positions.token)
        expect(raw).not.toContain(second.wallet)
      }
      await statement.getByRole("button", { name: "Next page" }).click()
      await expect(statement).toContainText(kind + " final")
      await rejectPage("subject", name)
      await expect(statement).toContainText("End of this feed")
      await expect(statement).not.toContainText(kind + " first")
      await statement.getByRole("button", { name: "First page" }).click()
      await expect(statement).toContainText(kind + " first")
    })
  }
  expect(continued).toEqual(["OPEN", "OPEN", "OPEN", "trades", "trades", "trades"])
  const before = firstReads
  expired = true
  await statement.getByRole("button", { name: "Next page" }).click()
  await expect(statement).toContainText("Page expired. Access checked again.")
  expect(firstReads).toBeGreaterThan(before)
  await expect(statement).toContainText("Signer first")
  await details.click()
  await button(page, "7 days").click()
  await button(page, "Activity").click()
  await statement.getByRole("combobox").click()
  await page.getByRole("option", { name: "Open positions", exact: true }).click()
  await statement.getByRole("button", { name: "Next page" }).click()
  await expect(statement).toContainText("Page expired. Access checked again.")
  await expect(statement).toContainText("Position first")
  await expect(button(page, "Positions")).toHaveAttribute("aria-pressed", "true")
  await expect(statement.getByRole("combobox")).toContainText("Open positions")
  await details.click()
  await expect(button(page, "7 days")).toHaveAttribute("aria-pressed", "true")
  await expect(button(page, "Download reviewed period")).toHaveCount(0)
  await button(page, "Positions").click()
  await statement.getByRole("button", { name: "Next page" }).click()
  await delayed.promise
  await button(page, "Bay").click()
  finish.resolve()
  await button(page, "Activity").click()
  await statement.getByRole("combobox").click()
  await page.getByRole("option", { name: "Open positions", exact: true }).click()
  await expect(statement).toContainText("Bay holding")
  await expect(statement).not.toContainText("Verified gross buys")
  await expect(statement).not.toContainText("Position first")
  for (const phase of ["mixed", "corrected"] as const) {
    await test.step("Statement attribution after " + phase + " receipts", async () => {
      attribution = phase
      await button(page, "Harbor").click()
      await button(page, "Activity").click()
      await statement.getByRole("combobox").click()
      await page.getByRole("option", { name: "Open positions", exact: true }).click()
      const manual = phase === "mixed" ? "2.00" : "3.00"
      const unknown = phase === "mixed" ? "1.00" : "0.00"
      await expect(statement).toContainText(
        `Manual ${manual} shares · Copy 2.00 shares remaining · Outside this writer 1.00 · Unknown ${unknown}`
      )
      const file = page.waitForEvent("download")
      await button(page, "Download statement page").click()
      const data = JSON.parse(
        Buffer.concat(await (await (await file).createReadStream()).toArray()).toString()
      )
      expect(data.rows[0]).toMatchObject({
        shares: "6",
        contributions: {
          feesPusd: "0.03",
          remaining: {
            manual,
            copy: "2.00",
            outside: "1.00",
            unknown,
          },
        },
      })
      await button(page, "Bay").click()
      await button(page, "Positions").click()
      await expect(statement).toContainText("Bay holding")
      await expect(statement).not.toContainText("Reconciled receipts")
    })
  }
  revoked = true
  await button(page, "Harbor").click()
  await expect(page.getByText(/Private readings unavailable/)).toBeVisible()
  await expect(statement).toHaveCount(0)

  // A grant can disappear between a valid page response and the final
  // directory check. No earlier balance, statement or export may survive it.
  revoked = false
  attribution = "partial"
  await button(page, "Bay").click()
  await harbor.click()
  await button(page, "Activity").click()
  await expect(statement).toContainText(movement.transaction)
  await expect(cash).toHaveText("126.20 pUSD")
  const count = files
  await page.route("**/api/connections", (r) =>
    r.fulfill({ json: { ...scope, accounts: [second] } })
  )
  await downloadPage.press("Enter")
  await expect(harbor).toHaveCount(0)
  await expectHidden()
  expect(files).toBe(count)
})

test("Live launcher request stays scoped through cancellation and a lost reply", async ({
  page,
}) => {
  await setup(page)
  const { scope, account, commands, state } = await accountFixture(page)
  state.restored = true
  state.book = "empty"
  scope.accounts = []
  Object.assign(scope, {
    mode: "provider",
    execution: "live",
    restriction: "halted",
    signing: [],
    order_reviews: [],
  })
  const requests: string[] = []
  const tickets = new Map<string, { request: string; operation: string; expires_ms: number }>()
  await page.route("**/api/live-connection", (route) => {
    const body = route.request().postDataJSON()
    expect(body).toEqual({
      lifetime: scope.lifetime,
      operation: expect.any(String),
      hours: 1,
      scope: {
        future: true,
        wallet: null,
        automatic: true,
        manual: false,
        reductions: true,
        maximum: "12",
        per_order: "6",
        fees: "1",
        minutes: 30,
        entries: 2,
      },
    })
    requests.push(body.operation)
    const ticket = {
      request: crypto.randomUUID(),
      operation: body.operation,
      expires_ms: Date.now() + 90000,
    }
    tickets.set(body.operation, ticket)
    return route.fulfill({ json: ticket })
  })
  let disrupted = false
  let prompting = true
  await page.route("**/api/cancel-live-connection", (r) => {
    if (!disrupted) {
      disrupted = true
      return r.abort("connectionreset")
    }
    const ticket = r.request().postDataJSON()
    expect(ticket).toEqual(tickets.get(requests[0]))
    tickets.delete(ticket.operation)
    return r.fulfill({ json: ticket })
  })
  await page.route("**/api/finish-live-connection", (r) => {
    const ticket = r.request().postDataJSON()
    expect(ticket).toEqual(tickets.get(requests[1]))
    if (prompting) {
      prompting = false
      return r.fulfill({ status: 409, json: {} })
    }
    tickets.delete(ticket.operation)
    account.operation = ticket.operation
    scope.accounts = [account]
    Object.assign(scope, {
      signing: [
        {
          wallet: account.wallet,
          session: account.session,
          writer: crypto.randomUUID(),
          expires_ms: Date.parse(scope.verified_at) + 1800000,
          future: true,
          manual: false,
          automatic: true,
          reductions: true,
          maximum: "12",
          fees: "1",
          per_order: "6",
          entries: 2,
        },
      ],
    })
    return r.abort("connectionreset")
  })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/?tool=wallets")
  await button(page, "Check account access").press("Enter")
  const panel = page.getByRole("region", { name: "Live connection" })
  await button(page, "Connect for Live").press("Enter")
  for (const size of [360, 1280]) {
    await page.setViewportSize({ width: size, height: 780 })
    await expect(panel).toBeVisible()
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  }
  if (process.env.POLYSIA_TEST_SCREENSHOTS === "1" && !process.env.GITHUB_ACTIONS)
    await panel.screenshot({ path: test.info().outputPath("live-connection.png") })
  async function request() {
    for (const [name, value] of [
      ["session-cap", "12"],
      ["session-fees", "1"],
      ["per-order", "6"],
      ["minutes", "30"],
      ["entries", "2"],
    ])
      await panel.locator('input[name="' + name + '"]').fill(value)
    await panel.getByRole("checkbox").check()
    await expect(panel.locator('input[type="password"]')).toHaveCount(0)
    await button(page, "Request launcher connection").press("Enter")
    await expect(panel).toContainText("Connect wallet")
  }
  await request()
  await button(page, "Cancel request").click()
  await expect(panel).toContainText("Reply unconfirmed")
  await button(page, "Cancel request").click()
  await expect(panel).toContainText("Request cancelled")
  await request()
  await button(page, "Finish connection").click()
  await expect(panel).toContainText("Connection unconfirmed")
  await expect(button(page, "Cancel request")).toBeEnabled()
  await button(page, "Finish connection").click()
  await expect(panel).toContainText("Signer prepared")
  await expect(panel).toContainText(account.wallet)
  await expect(panel).toContainText(account.signer)
  await expect(panel).toContainText("Review spending separately")
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(
    requests[1]
  )
  expect(new Set(requests).size).toBe(2)
  expect(tickets.size).toBe(0)
  expect(commands).toHaveLength(0)
})

test("trader copy carries the saved revision and wallet through a held Live confirmation", async ({
  page,
}) => {
  const { a, saved, writes } = await setup(page)
  const { scope, account, state, commands } = await accountFixture(page)
  state.book = "empty"
  const permission = {
    mandate: crypto.randomUUID(),
    run: crypto.randomUUID(),
    writer: crypto.randomUUID(),
    route: crypto.randomUUID(),
    generation: 1,
    live: true,
    future: true,
    manual: false,
    automatic: true,
    host_intervention: true,
    expires_ms: Date.parse(scope.verified_at) + 1800000,
    per_order: "6",
    entries: 2,
  }
  Object.assign(scope, {
    mode: "provider",
    execution: "live",
    restriction: "halted",
    order_reviews: [],
    signing: [
      {
        wallet: account.wallet,
        session: account.session,
        writer: permission.writer,
        expires_ms: permission.expires_ms,
        future: true,
        manual: false,
        automatic: true,
        reductions: false,
        maximum: "50",
        fees: "1",
        per_order: "6",
        entries: 2,
      },
    ],
  })
  const subject = {
    wallet: account.wallet,
    session: account.session,
    revision: account.revision,
    lifetime: scope.lifetime,
  }
  const receipts: unknown[] = []
  let latest: unknown
  await page.route("**/api/preview", (r) => {
    const base = r.request().postDataJSON()
    if (!base.revision) return r.fallback()
    expect(base.address).toBe(a.address)
    return r.fulfill({
      json: {
        base,
        preview: saved.preview,
        terms_id: saved.terms_id,
        rules: rules.reviews[initialPlan.policy],
        review: "c".repeat(64),
        save_reference: "d".repeat(64),
        activation_review: "e".repeat(64),
        live: {
          draft: base.id,
          revision: 1,
          terms_id: saved.terms_id,
          account: account.wallet,
          decision: "review_required",
          mode: "live",
          blocker: "halted",
          authorized_debit: "0",
        },
      },
    })
  })
  await page.route("**/api/allocation-result", (r) =>
    r.fulfill({
      json: {
        subject,
        accepted: receipts[0] ?? null,
        control: receipts.length ? "check_orders" : "unverified",
      },
    })
  )
  await page.route("**/api/allocation-review", (r) => {
    const plan = r.request().postDataJSON()
    expect(plan).toMatchObject({
      subject,
      live: true,
      future: true,
      automatic: true,
      members: [{ draft: writes[0].id, leader: a.address, revision: 1, terms: saved.terms_id }],
    })
    latest = {
      plan,
      permission,
      decision: "review_required",
      budgets: { [writes[0].id]: "50" },
      residue: "0",
      reference: "9".repeat(64),
    }
    return r.fulfill({ json: latest })
  })
  await page.route("**/api/allocation-confirm", (r) => {
    const body = r.request().postDataJSON()
    expect(body.mandate).toBe(permission.mandate)
    expect(latest).toMatchObject({ plan: body.plan, reference: body.reference })
    receipts.push({ request: body.request, review: latest })
    Object.assign(scope, { order_reviews: [account.wallet] })
    return r.abort("connectionreset")
  })
  await page.goto("/")
  await page
    .getByRole("button", { name: "Inspect " + a.name, exact: false })
    .first()
    .click()
  await button(page, "Copy in Builder").press("Enter")
  await button(page, "Use for draft").click()
  await page.getByLabel("Draft name").fill("Bounded copy")
  await button(page, "Preview draft").click()
  await button(page, "Save inactive draft").click()
  await button(page, "Review Live copy").press("Enter")
  const panel = page.getByRole("region", { name: "Live review", exact: true })
  await expect(panel).toContainText("0 USD authorized")
  await expect(panel).toContainText(account.wallet)
  await expect(panel).toContainText("All sends are halted")
  await panel.getByRole("checkbox", { name: /Review Live permission/ }).check()
  await panel.getByRole("checkbox", { name: /Copy new signals automatically/ }).check()
  const fees = panel.locator('[name="fee-limit"]')
  await fees.fill("1")
  await button(page, "Review combined allocation").press("Enter")
  const confirm = button(page, "Confirm Live copy")
  await expect(confirm).toBeEnabled()
  await fees.fill("0.90")
  await expect(confirm).toHaveCount(0)
  await button(page, "Review combined allocation").press("Enter")
  await expect(confirm).toBeEnabled()
  expect(receipts).toHaveLength(0)
  if (captureDiagnostics)
    await panel
      .getByRole("region", { name: "Order mandate" })
      .screenshot({ path: test.info().outputPath("copy-review.png") })
  await confirm.press("Enter")
  await expect(panel).toContainText("Order mandate accepted")
  expect(receipts).toHaveLength(1)
  expect(writes).toHaveLength(1)
  expect(commands).toHaveLength(0)
})

async function manualOrders(page: Page) {
  await setup(page)
  const { scope, account, state } = await accountFixture(page)
  state.restored = true
  state.book = "empty"
  Object.assign(scope, { order_reviews: [account.wallet] })
  const subject = {
    lifetime: scope.lifetime,
    wallet: account.wallet,
    revision: account.revision,
    session: account.session,
  }
  const book = {
    subject,
    mandate: crypto.randomUUID(),
    run: crypto.randomUUID(),
    revision: 1,
    execution: "isolated",
    host_intervention: true,
    ready: true,
    paused: false,
    stopped: false,
    manual: true,
    expires_ms: 1797206600000,
    maximum: "12",
    per_order: "6",
    fee_limit: "1",
    committed: "0",
    allocation_residue: null,
    assets: ["8090"],
    members: [],
    records: [] as unknown[],
  }
  const quote = (intent: string, action: string) => ({
    intent,
    origin: "manual",
    action,
    member: null,
    leader: null,
    source_ms: null,
    asset: "8090",
    condition: "0x" + "1".repeat(64),
    outcome: 0,
    nominal: "10",
    limit: "0.5",
    signed: "5",
    unit: "pUSD",
    fee: "0.05",
    maximum: "5.05",
    available: "9",
    quote_ms: 1797206500000,
    expires_ms: 1797206505000,
  })
  const closed = (intent: string, action: string) => ({
    ...quote(intent, action),
    run: book.run,
    mandate: book.mandate,
    per_order: book.per_order,
    status: "closed",
    reserve: "0",
    fills: [
      {
        trade: "improved",
        venue_order: "0x" + "a".repeat(64),
        side: "BUY",
        kind: "settled",
        price: "0.40",
        quantity: "12.50",
        fee: "0.05",
        cost: "5.05",
      },
    ],
  })
  return { scope, account, subject, book, quote, closed }
}

test("unchanged fills lose and regain statement attribution on dispute and recheck", async ({
  page,
}) => {
  await page.clock.install()
  const { scope, subject, book, closed } = await manualOrders(page)
  scope.mode = "provider"
  const record = closed(crypto.randomUUID(), crypto.randomUUID())
  const fill = record.fills[0]
  book.committed = fill.cost
  const dispute = {
    reference: crypto.randomUUID(),
    venue_order: fill.venue_order,
    terminal: true,
    authoritative: true,
    complete: true,
    fills: [],
  }
  let disputed = false
  const orders = () => ({
    ...book,
    records: [disputed ? { ...record, status: "disputed", disputed_report: dispute } : record],
  })
  await page.route("**/api/orders", (r) => r.fulfill({ json: orders() }))
  await page.route("**/api/order-control", (r) => {
    const body = r.request().postDataJSON()
    expect(body).toMatchObject({ action: "reconcile", subject, intent: record.intent })
    expect(body.resolves).toBe(disputed ? dispute.reference : undefined)
    disputed = !disputed
    return r.fulfill({ json: orders() })
  })
  const link = { token: crypto.randomUUID(), feed: "trades", index: 1 }
  const history: number[] = []
  await page.route("**/api/account-section", (r) => {
    const { more, ...query } = r.request().postDataJSON()
    if (query.section !== "history") return r.fallback()
    expect(query).toEqual({ ...subject, section: "history" })
    if (more) expect(more).toEqual(link)
    history.push(more ? 2 : 1)
    const observed = scope.verified_at
    return r.fulfill({
      json: {
        ...query,
        observed,
        verified_at: observed,
        coverage: "partial",
        source: null,
        balance: null,
        available: null,
        orders: null,
        sell_commitments: null,
        holdings: [],
        history_count: null,
        movements: [],
        signer_covered: false,
        ...(more ? { resumed: more, reached_end: true } : { next_pages: [link] }),
        trades: [
          {
            trade: more ? fill.trade : "recent",
            order: more ? fill.venue_order : "other",
            transaction: more ? "settlement" : "another",
            role: "TAKER",
            state: "CONFIRMED",
            asset: record.asset,
            side: fill.side,
            price: fill.price,
            shares: fill.quantity,
            matched: observed,
            updated: observed,
            fee_rate_bps: null,
            receipt:
              more && !disputed
                ? {
                    origin: "manual",
                    execution: "isolated",
                    intent: record.intent,
                    instruction: record.action,
                    fee: fill.fee,
                  }
                : null,
          },
        ],
      },
    })
  })
  await page.goto("/?tool=wallets")
  await button(page, "Check account access").click()
  await button(page, "Harbor").click()
  const statement = page.getByRole("region", { name: "Account statement" })
  const desk = page.getByRole("region", { name: "Account orders" })
  await expect(desk).toContainText("settled · 12.50 shares")
  await button(page, "Activity").click()
  await statement.getByRole("combobox", { name: "Statement section" }).click()
  await page.getByRole("option", { name: "Signer trades" }).click()
  await expect(statement).toContainText("recent")
  await statement.getByRole("button", { name: "Next page" }).click()
  async function checkOrigin() {
    await expect(statement).toContainText(fill.trade)
    await expect(statement).toContainText(disputed ? "Origin unknown" : "Manual · See receipt")
    await expect(statement).not.toContainText(disputed ? "Manual · See receipt" : "Origin unknown")
  }
  await checkOrigin()
  async function poll() {
    const read = page.waitForResponse("**/api/orders")
    await page.clock.fastForward(3100)
    await (await read).finished()
  }
  for (const manual of [false, true]) {
    for (const next of [true, false]) {
      history.length = 0
      if (manual) {
        await button(
          page,
          next ? "Check order status" : "Recheck dispute and apply verified correction"
        ).click()
      } else {
        disputed = next
        await poll()
      }
      await expect(desk).toContainText(next ? "Unresolved report" : "closed · Reserved 0")
      await checkOrigin()
      expect(history.toSorted()).toEqual([1, 2])
      history.length = 0
      await poll()
      await checkOrigin()
      expect(history).toEqual([])
    }
  }
})

test("manual order review is invalid after edits on either side of the response", async ({
  page,
}) => {
  const { scope, account, subject, book, quote, closed } = await manualOrders(page)
  const entered = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  const approvals: string[] = []
  let outcome: "refused" | "uncertain" | "normal" = "refused"
  const delayed: { intent: string; action: string }[] = []
  const other = {
    ...account,
    label: "Bay",
    wallet: "0x" + "9".repeat(40),
    session: crypto.randomUUID(),
    operation: crypto.randomUUID(),
  }
  const independent = {
    ...book,
    subject: { ...subject, wallet: other.wallet, session: other.session },
    mandate: crypto.randomUUID(),
    run: crypto.randomUUID(),
  }
  await page.route("**/api/orders", (r) =>
    r.fulfill({ json: r.request().postDataJSON().wallet === other.wallet ? independent : book })
  )
  await page.route("**/api/order-review", async (r) => {
    const { intent, instruction } = r.request().postDataJSON()
    entered.resolve()
    await finish.promise
    await r.fulfill({
      json: {
        ...quote(intent, instruction.id),
        clock: { earliest_ms: 1797206500001, latest_ms: 1797206500002, observed_ms: 1797206500000 },
        mandate: book.mandate,
        subject,
        review: "b".repeat(64),
      },
    })
  })
  await page.route("**/api/order-approve", async (r) => {
    const { intent, instruction } = r.request().postDataJSON()
    if (outcome === "refused") {
      const json = rejection("orderApprove", "Review changed")
      return r.fulfill({
        status: 409,
        headers: { "X-PolySia-Reference": json.diagnostic.reference },
        json,
      })
    }
    if (outcome === "uncertain") {
      delayed.push({ intent, action: instruction.id })
      return r.abort("timedout")
    }
    approvals.push(instruction.maximum)
    book.committed = "5.05"
    book.records = [closed(intent, instruction.id)]
    await r.fulfill({ json: book })
  })
  await page.goto("/?tool=wallets")
  await button(page, "Check account access").click()
  const cap = page.getByLabel("Maximum debit in pUSD", { exact: true })
  await page.getByText("Pause from the host if this page is unavailable").click()
  await expect(page.getByText(book.mandate, { exact: true })).toBeVisible()
  const review = button(page, "Review manual buy"),
    approve = button(page, "Approve order")
  await page.getByLabel("Nominal shares").fill("10")
  await page.getByLabel("Limit per share").fill("0.50")
  await cap.fill("6")
  await review.click()
  await entered.promise
  const checking = page.getByText("Checking current funds, fees and order limits. No order sent.")
  await expect(checking).toBeVisible()
  await expect(review).toBeDisabled()
  await expect(approve).toHaveCount(0)
  await cap.fill("2")
  finish.resolve()
  await expect(checking).toHaveCount(0)
  await expect(review).toBeEnabled()
  await expect(approve).toHaveCount(0)
  await cap.fill("6")
  await expect(approve).toHaveCount(0)
  await review.click()
  await expect(approve).toBeEnabled()
  await expect(page.getByRole("region", { name: "Final order review" })).toContainText(
    account.wallet
  )
  await expect(page.getByRole("region", { name: "Final order review" })).toContainText(
    "Wallet cash after commitments at review 9 pUSD · Per-order limit 6 pUSD"
  )
  await cap.fill("5.05")
  await expect(approve).toHaveCount(0)
  await review.click()
  await approve.click()
  await expect(page.getByText(/Command refused/)).toBeVisible()
  await expect(page.getByText(/Approval outcome unknown/)).toHaveCount(0)
  await expect(review).toBeEnabled()
  outcome = "normal"
  await review.click()
  await approve.click()
  await expect(page.getByText(/settled · 12.50 shares/)).toBeVisible()
  const file = page.waitForEvent("download")
  await button(page, "Download orders").click()
  const exportText = await (await (await file).createReadStream()).toArray()
  const report = JSON.parse(Buffer.concat(exportText).toString())
  expect(report).toMatchObject({
    currency: "pUSD",
    environment: "isolated",
    records: [
      {
        nominal: "10",
        signed: "5",
        unit: "pUSD",
        fee: "0.05",
        maximum: "5.05",
        fills: [{ quantity: "12.50", price: "0.40", fee: "0.05", cost: "5.05" }],
      },
    ],
  })
  expect(JSON.stringify(report)).not.toContain(account.session)
  expect(approvals).toEqual(["5.05"])
  outcome = "uncertain"
  await review.click()
  await approve.click()
  await expect(page.getByText(/Approval outcome unknown/)).toBeVisible()
  await expect(review).toBeDisabled()
  expect(approvals).toEqual(["5.05"])
  const original = delayed[0]
  expect(delayed).toHaveLength(1)
  book.records = []
  book.committed = "0"
  scope.accounts.push(other)
  Object.assign(scope, { order_reviews: [account.wallet, other.wallet] })
  const stored = await page.evaluate(() => JSON.stringify(localStorage))
  for (const field of [
    account.wallet,
    account.session,
    scope.lifetime,
    book.mandate,
    original.action,
    "5.05",
    "b".repeat(64),
  ])
    expect(stored).not.toContain(field)
  await page.reload()
  await button(page, "Check account access").click()
  const repeat = async () => {
    await page.getByLabel("Nominal shares").fill("10")
    await page.getByLabel("Limit per share").fill("0.50")
    await cap.fill("5.05")
  }
  const warning = page.getByText(/Approval outcome unknown/)
  await expect(warning).toContainText(original.intent)
  await expect(warning).toContainText(account.wallet)
  await expect(page.getByText("Committed amount unknown")).toBeVisible()
  await expect(page.getByText(/Committed 0/)).toHaveCount(0)
  await repeat()
  await expect(review).toBeDisabled()
  await button(page, "Bay").click()
  await expect(warning).toHaveCount(0)
  await expect(page.getByText("Committed amount unknown")).toHaveCount(0)
  await repeat()
  await expect(review).toBeEnabled()
  await button(page, "Harbor").click()
  await expect(warning).toContainText(original.intent)
  await repeat()
  await expect(review).toBeDisabled()
  await expect(approve).toHaveCount(0)
  book.committed = "5.05"
  book.records = [
    {
      ...quote(original.intent, original.action),
      run: book.run,
      mandate: book.mandate,
      per_order: book.per_order,
      status: "reserved",
      reserve: "5.05",
      fills: [],
    },
  ]
  await expect(page.getByText(/Awaiting dispatch/)).toBeVisible({ timeout: 8000 })
  await expect(warning).toHaveCount(0)
  await expect(page.getByText(/Committed 5\.05 pUSD/)).toBeVisible()
  await expect(review).toBeDisabled()
  expect(delayed).toEqual([original])
  await expect
    .poll(() => page.evaluate(() => JSON.stringify(localStorage)))
    .not.toContain(original.intent)

  // The approval survives as history. Only current authority governs the status.
  const member = {
    draft: crypto.randomUUID(),
    terms: "a".repeat(64),
    revision: 1,
    name: "Reef",
    leader: "0x" + "7".repeat(40),
    weight: "100",
    budget: "12",
    entry: "2",
    held: false,
  }
  const monitoring = {
    status: "current",
    since_ms: 1797206480000,
    through_ms: 1797206500000,
    attempted_ms: 1797206500000,
    last_signal_ms: null,
  }
  Object.assign(independent, {
    members: [member],
    automatic: true,
    monitoring,
    allocation_residue: "0",
    observed: "2026-12-13T21:21:40+00:00",
  })
  await page.route("**/api/order-control", (r) => {
    const body = r.request().postDataJSON()
    expect(body.subject).toEqual(independent.subject)
    expect(body.scope).toBe("account")
    independent.paused = true
    independent.stopped = body.action === "stop"
    independent.revision++
    return r.fulfill({ json: independent })
  })
  await button(page, "Bay").click()
  const desk = page.getByRole("region", { name: "Account orders" })
  const background = desk.getByText(/with the browser closed/)
  await expect(background).toBeVisible()
  await expect(desk.getByText(/All leaders checked/)).toBeVisible()
  await expect(desk.getByText(/Last eligible signal/)).toHaveCount(0)
  const revisit = async () => {
    await button(page, "Harbor").click()
    await expect(page.getByText(/Awaiting dispatch/)).toBeVisible()
    await button(page, "Bay").click()
  }
  monitoring.status = "interrupted"
  await revisit()
  await expect(desk.getByText(/Leader check incomplete/)).toBeVisible()
  await expect(background).toHaveCount(0)
  monitoring.status = "current"
  independent.ready = false
  await revisit()
  await expect(desk.getByText(/Automatic copy unavailable/)).toBeVisible()
  await expect(background).toHaveCount(0)
  independent.ready = true
  member.held = true
  await revisit()
  await expect(desk.getByText(/All leaders held/)).toBeVisible()
  await expect(background).toHaveCount(0)
  member.held = false
  await revisit()
  await expect(background).toBeVisible()
  await button(page, "Pause account increases").click()
  await expect(desk.getByText("Account increases paused")).toBeVisible()
  await expect(background).toHaveCount(0)
  await expect(desk.getByText(/Only eligible exits/)).toBeVisible()
  await button(page, "Stop account").click()
  await expect(desk.getByText("Account stopped")).toBeVisible()
  await expect(desk.getByText(/Automatic copy stopped/)).toBeVisible()
  await expect(background).toHaveCount(0)
  await expect(button(page, "Pause leader · Reef")).toBeDisabled()
  await expect(button(page, "Stop strategy")).toBeDisabled()
  independent.ready = false
  await revisit()
  await expect(desk.getByText(/Automatic copy stopped/)).toBeVisible()
  await expect(background).toHaveCount(0)
})

test("the signed-in overview keeps only the selected grant when an older position read finishes", async ({
  page,
}) => {
  const { scope, account, commands, reads } = await accountFixture(page)
  const installation = scope.lifetime.replaceAll("-", "")
  scope.accounts.push({
    ...account,
    label: "Bay",
    wallet: "0x" + "9".repeat(40),
    session: crypto.randomUUID(),
    operation: crypto.randomUUID(),
  })
  await page.route(
    "**/api/workspace",
    (r) =>
      r.fulfill({
        status: 403,
        headers: { "X-PolySia-Installation": installation },
      }),
    { times: 1 }
  )
  await page.route("**/api/sign-in", (r) =>
    r.fulfill({
      json: { installation, lifetime: 3600, version: "1.2.3", bearer: "b".repeat(64) },
    })
  )
  const intent = crypto.randomUUID()
  const observed = scope.verified_at
  let attentionGate: Promise<void> | undefined
  await page.route("**/api/order-attention", async (r) => {
    if (attentionGate) await attentionGate
    return r.fulfill({
      json: {
        pending: true,
        snapshot: {
          lifetime: scope.lifetime,
          observed,
          read_expires: new Date(Date.parse(observed) + 230000).toISOString(),
          connections: 2,
          blocked: 0,
          supervised: 0,
          restriction: "halted",
          priority: { wallet: account.wallet, intent, status: "uncertain", reserve: "5.050000" },
          work: [
            {
              wallet: account.wallet,
              operation: account.operation,
              revision: account.revision,
              mode: "isolated",
              status: "current",
              strategies: 2,
              leaders: 1,
              through_ms: Date.parse(observed),
              last_signal_ms: null,
              recent: {
                leader: account.signer,
                accepted_us: 32000,
                checks_us: 900,
                terminal_us: 42000,
                fill_callbacks: { first_us: 38210, last_us: 39220 },
                intent: crypto.randomUUID(),
                first: observed,
                latest: observed,
                count: 1,
                median_us: "32000",
                p95_us: null,
                observation_ms: 800,
                admission_ms: 1240,
                prior_dispatches: 0,
                side: "BUY",
                asset: "8090",
              },
            },
          ],
        },
      },
    })
  })
  const started = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  await page.route("**/api/account-section", async (r) => {
    const q = r.request().postDataJSON()
    if (q.section === "positions") {
      if (q.wallet !== account.wallet) return r.fulfill({ status: 429, json: {} })
      started.resolve()
      await finish.promise
    }
    await r.fallback()
  })
  await page.setViewportSize({ width: 640, height: 360 })
  await page.goto("/")
  await page.addStyleTag({ content: "html { font-size: 200% !important }" })
  await page.route(
    "**/api/sign-in",
    (r) => r.fulfill({ status: 403, headers: { "X-PolySia-Installation": installation } }),
    { times: 1 }
  )
  const code = page.getByLabel("One-time owner code")
  await expect(page.getByText(installation.slice(-8), { exact: true })).toBeVisible()
  await code.fill("c".repeat(16))
  await button(page, "Sign in").press("Enter")
  await expect(page.getByRole("alert")).toContainText("New sign-in")
  await expect(code).toHaveValue("")
  await code.fill("a".repeat(16))
  await button(page, "Sign in").press("Enter")
  const overview = page.getByRole("region", { name: "Owner overview" })
  await expect(page.getByText(/A read window ends in under five minutes/)).toBeVisible()
  const warning = overview.getByRole("region", { name: "Order requiring attention" })
  await expect(warning).toContainText("5.050000 pUSD")
  const inspectRisk = warning.getByRole("link", {
    name: "5.050000 pUSD reserved. May still fill. Inspect obligations",
    exact: true,
  })
  await expect(inspectRisk).toBeInViewport()
  await expect(inspectRisk).toHaveAccessibleDescription(/Order wallet .*uncertain/)
  await expect(warning).toBeInViewport({ ratio: 1 })
  await page.evaluate(() =>
    document.documentElement.style.setProperty("font-size", "100%", "important")
  )
  await page.setViewportSize({ width: 1280, height: 720 })
  const refresh = button(page, "Refresh overview")
  await expect(refresh).toBeEnabled()
  const gate = Promise.withResolvers<void>()
  attentionGate = gate.promise
  try {
    await refresh.focus()
    const requested = page.waitForRequest("**/api/order-attention")
    await refresh.press("Enter")
    await requested
    await expect(refresh).toBeDisabled()
    await expect(refresh).toBeFocused()
  } finally {
    attentionGate = undefined
    gate.resolve()
  }
  await expect(refresh).toBeEnabled()
  await expect(refresh).toBeFocused()
  expect(reads).toEqual([])
  await overview.getByText("Harbor", { exact: true }).click()
  await started.promise
  await overview.getByText(/Median 32000/).click()
  await expect(overview).toContainText("Handoff to first fill callback · 38210")
  await expect(overview).toContainText("1240 ms")
  await expect(overview).toContainText("0 prior dispatches")
  const track = overview.getByRole("meter", { name: "Handoff to acceptance in microseconds" })
  await expect(track).toHaveAttribute("value", "32000")
  await expect(track).toHaveAttribute("max", "42000")
  await expect(overview).toContainText("23.80 pUSD")
  await overview.getByText("Bay", { exact: true }).click()
  finish.resolve()
  await expect(overview).toContainText(scope.accounts[1].wallet)
  await expect(overview).toContainText("126.20 pUSD")
  await expect(overview.getByText("Cash balance", { exact: true })).toHaveCount(1)
  await expect(overview).not.toContainText(/Checking balances|Median 32000|first fill callback/)
  await expect(warning).toContainText("Another wallet")
  await warning.getByRole("button", { name: /Another wallet/ }).press("Enter")
  await expect(warning).toContainText(account.wallet)
  await expect(warning).toContainText(intent)
  await expect(inspectRisk).toHaveAccessibleDescription(/Another wallet .*uncertain/)
  await expect(overview).toContainText("Withheld")
  const inspect = overview.getByRole("button", { name: "Inspect this account" })
  await page.evaluate(() =>
    document.documentElement.style.setProperty("font-size", "200%", "important")
  )
  await inspect.press("Enter")
  await expect(page.getByRole("region", { name: "Account permission" })).toContainText("Bay")
  const available = page.getByRole("group", { name: "Available cash in pUSD" })
  await expect(available).toHaveText("126.20 pUSD")
  await expect(available).toBeInViewport({ ratio: 1 })
  await expect(button(page, "Retry history")).toBeVisible()
  await expect(button(page, "Review open orders")).toBeVisible()
  await page.goBack()
  await expect(inspect).toBeFocused()
  await expect(overview).toContainText(scope.accounts[1].wallet)
  await inspectRisk.press("Enter")
  await expect(page.getByText(/The original instruction is no longer in this list/)).toBeVisible()
  await page.goBack()
  await expect(inspectRisk).toBeFocused()
  await page.evaluate(() => document.documentElement.style.removeProperty("font-size"))
  await inspect.press("Enter")
  await expect(button(page, "Hide account details")).toBeVisible()
  await button(page, "Profile and settings").click()
  await button(page, "Hide private details").click()
  await page.keyboard.press("Escape")
  const masked = page.getByText(/An unresolved order may still fill/)
  await expect(masked).toBeVisible()
  await page.route("**/api/order-attention", (route) => route.abort("connectionreset"))
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(masked).toContainText("Current status unverified")
  await expect(page.locator("main:visible")).not.toContainText(intent)
  await expect(page.locator("main:visible")).not.toContainText(account.wallet)
  await page.getByRole("link", { name: "PolySia home", exact: true }).click()
  await page.getByRole("button", { name: /^Action center/ }).press("Enter")
  const center = page.getByRole("dialog", { name: "Action center" })
  await expect(center).toContainText("An unresolved order may still fill.")
  await center.getByRole("button", { name: "Recent" }).click()
  await expect(center).not.toContainText(intent)
  await expect(center).not.toContainText(account.wallet)
  await center.getByRole("button", { name: /Review privacy/ }).click()
  await expect(button(page, "Show private details")).toBeVisible()
  expect(commands).toEqual([])
})

test("directory-first risk survives loss of both reads while no private evidence is retained", async ({
  page,
}) => {
  await setup(page)
  const { scope, account } = await accountFixture(page)
  scope.mode = "provider"
  const intent = crypto.randomUUID()
  Object.assign(scope, {
    outstanding: [{ wallet: account.wallet, intent, status: "uncertain", reserve: "4.000000" }],
    more_outstanding: false,
  })
  let lost = false
  await page.route("**/api/order-attention", (r) =>
    lost ? r.abort("connectionreset") : r.fulfill({ json: { pending: false } })
  )
  await page.goto("/?tool=wallets")
  await expect(button(page, "Check account access")).toBeVisible()
  const notice = page.getByText(/An unresolved order may still fill/)
  await expect(notice).toHaveCount(0)
  await button(page, "Check account access").click()
  await expect(
    page.getByText("Order status unknown. It may still fill.", { exact: true })
  ).toBeVisible()
  await expect(notice).toBeVisible()
  lost = true
  const interrupted = page.waitForRequest("**/api/connections")
  await page.route("**/api/connections", (r) => r.abort("connectionreset"))
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await interrupted
  await expect(
    page
      .getByRole("region", { name: "Account permission" })
      .getByRole("button", { name: "Retry", exact: true })
  ).toBeVisible()
  await expect(notice).toContainText("Current status unverified")
  await expect(page.locator("main:visible")).not.toContainText(intent)
  await expect(page.locator("main:visible")).not.toContainText(account.wallet)
})

test("local removal preserves the original unresolved order while a second wallet stays usable", async ({
  page,
}) => {
  await setup(page)
  const { scope, account, state, commands } = await accountFixture(page)
  scope.mode = "provider"
  const other = {
    ...account,
    label: "Bay",
    wallet: "0x" + "9".repeat(40),
    session: crypto.randomUUID(),
    operation: crypto.randomUUID(),
  }
  scope.accounts.push(other)
  const intent = crypto.randomUUID()
  Object.assign(scope, {
    outstanding: [{ wallet: account.wallet, intent, status: "uncertain", reserve: "4.000000" }],
    more_outstanding: false,
  })
  let pending = true
  let lost = false
  let checks = 0
  await page.route("**/api/order-attention", (route) => {
    checks++
    if (lost) return route.abort("connectionreset")
    return route.fulfill({ json: { pending } })
  })
  state.restored = true
  state.book = "empty"
  let removals = 0
  await page.route("**/api/connection", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      lifetime: scope.lifetime,
      session: account.session,
      revision: account.revision,
      operation: account.operation,
      wallet: account.wallet,
      action: "remove",
    })
    removals++
    if (removals === 1) return route.fulfill({ status: 409, json: {} })
    scope.accounts = [other]
    await route.fulfill({ json: { ...account, revision: account.revision + 1, status: "revoked" } })
  })
  await page.goto("/?tool=wallets")
  const notice = page.getByText(/An unresolved order may still fill/)
  await expect(notice).toBeVisible()
  await expect(page.locator("body")).not.toContainText(intent)
  await page.route("**/api/connections", (route) => route.abort("connectionreset"), { times: 1 })
  await button(page, "Check account access").click()
  const retryDirectory = page
    .getByRole("region", { name: "Account permission" })
    .getByRole("button", { name: "Retry", exact: true })
  await expect(retryDirectory).toBeVisible()
  await expect(notice).toBeVisible()
  await expect(page.locator("body")).not.toContainText(intent)
  await retryDirectory.click()
  const warning = page.getByText("Order status unknown. It may still fill.", { exact: true })
  await expect(warning).toBeVisible()
  await page.getByText("Harbor", { exact: true }).click()
  await button(page, "Manage accounts").click()
  await button(page, "Remove from PolySia").click()
  await expect(page.getByText(/Financial records stay for recovery/)).toBeVisible()
  await button(page, "Confirm removal").click()
  await expect(page.getByText(/If removal was blocked/)).toBeVisible()
  await expect(warning).toBeVisible()
  expect(removals).toBe(1)
  await button(page, "Remove from PolySia").press("Enter")
  await button(page, "Confirm removal").press("Enter")
  await expect(page.getByText("Harbor", { exact: true })).toHaveCount(0)
  await page.getByText("Bay", { exact: true }).click()
  await expect(page.getByRole("heading", { name: "Bay", exact: true })).toBeVisible()
  // Finish the second wallet's independent reads before removing its grant.
  await expect(page.getByRole("group", { name: "Available cash in pUSD" })).toHaveText(
    "150.00 pUSD"
  )
  await expect(page.getByText("12 history records")).toBeVisible()
  await expect(warning).toBeVisible()
  const risk = page.getByRole("listitem").filter({ hasText: intent })
  await expect(risk).toContainText(account.wallet)
  await expect(risk).toContainText("4.000000 pUSD reserved")
  await expect(risk).not.toContainText(other.wallet)
  scope.accounts = []
  await button(page, "Hide account details").click()
  await expect(notice).toBeVisible()
  lost = true
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(notice).toContainText("Current status unverified")
  await expect(page.locator("body")).not.toContainText(intent)
  lost = false
  await expect(notice).toBeVisible()
  await page.reload()
  await expect(notice).toBeVisible()
  await expect(page.locator("body")).not.toContainText(intent)
  await expect(page.locator("body")).not.toContainText(account.wallet)
  await expect(page.locator("body")).not.toContainText("4.000000")
  await button(page, "Check account access").click()
  await expect(warning).toBeVisible()
  const before = checks
  pending = false
  await button(page, "Hide account details").click()
  await expect.poll(() => checks).toBeGreaterThan(before)
  await expect(notice).toHaveCount(0)
  expect(removals).toBe(2)
  expect(commands).toHaveLength(0)
})

test("private readings expire independently through clock changes and late recovery", async ({
  page,
}) => {
  await setup(page)
  const { state, reads, commands, scope } = await accountFixture(page)
  state.restored = true
  state.historyAge = 27000
  await page.clock.install({ time: new Date("2027-01-01T00:00:00Z") })
  await page.goto("/?tool=wallets")
  await button(page, "Check account access").click()
  const cash = page.getByRole("group", { name: "Available cash in pUSD" })
  const history = page.getByText("12 history records")
  const retry = button(page, "Retry history")
  await expect(cash).toHaveText("126.20 pUSD")
  await expect(history).toBeVisible()
  await page.clock.setSystemTime(new Date("2025-01-01T00:00:00Z"))
  await page.clock.fastForward(3100)
  await expect(history).toHaveCount(0)
  await expect(retry).toBeEnabled()
  await expect(cash).toHaveText("126.20 pUSD")

  // Charge the time in transit even when the response arrives after a clock rollback.
  const sent = Promise.withResolvers<void>()
  const deliver = Promise.withResolvers<void>()
  await page.route("**/api/account-section", async (route) => {
    if (route.request().postDataJSON().section === "history") {
      sent.resolve()
      await deliver.promise
    }
    await route.fallback()
  })
  await retry.click()
  await sent.promise
  await page.clock.fastForward(3100)
  deliver.resolve()
  await expect(retry).toBeEnabled()
  await expect(history).toHaveCount(0)
  await expect(cash).toHaveText("126.20 pUSD")
  state.historyAge = 0
  await retry.focus()
  await retry.press("Enter")
  await expect(history).toBeVisible()
  await expect(history).toBeFocused()
  expect([...reads].sort()).toEqual(["funds", "history", "history", "history", "positions"])
  expect(commands).toHaveLength(0)

  scope.accounts[0].status = "expired"
  scope.verified_at = scope.accounts[0].expires
  await page.clock.fastForward(5000)
  await expect(page.getByText("Verify a new session before reconnecting.")).toBeVisible()
  await expect(history).toHaveCount(0)
  await expect(cash).toHaveCount(0)
  for (const [status, message] of [
    ["revoked", "Access revoked"],
    ["changed", "Session changed"],
    ["rejected", "Permission denied"],
  ] as const) {
    scope.accounts[0].status = status
    await page.clock.fastForward(5000)
    await expect(page.getByText(message, { exact: true })).toBeVisible()
    await expect(cash).toHaveCount(0)
  }
  scope.mode = "provider"
  scope.accounts[0].status = "readable"
  scope.verified_at = "2026-12-14T00:00:03Z"
  let facts = 0
  await page.route("**/api/account-section", async (route) => {
    const body = route.request().postDataJSON()
    if (body.section !== "funds") return route.fallback()
    const observed = scope.verified_at
    const orders = ++facts > 1
    const complete = facts >= 4 && facts <= 7
    const balance = complete ? "12.000000" : "10.210000"
    return route.fulfill({
      json: {
        ...body,
        observed,
        verified_at: observed,
        coverage: complete ? "complete" : "partial",
        holdings: [],
        history_count: null,
        source: orders
          ? {
              wallet: body.wallet,
              session: body.session,
              currency: "pUSD",
              cash: balance,
              reserved: complete ? "3.000000" : "0",
              observed,
            }
          : null,
        balance,
        available: complete ? "9.000000" : null,
        ...(complete && facts > 4
          ? {
              order_limits: {
                execution: "isolated",
                mandate: scope.accounts[0].operation,
                revision: 1,
                available: "9.000000",
                unposted: "0",
                debit_limit: facts === 5 ? "6" : "0",
                fee_limit: "0.1",
                instructions_left: facts === 6 ? 0 : 4,
                restriction: facts === 7 ? "halted" : "open",
                uncommitted_shares: [],
              },
            }
          : {}),
        ...(complete ? { allowances: { reported: 4, covering_cash: 4 } } : {}),
        closed_only: facts === 2 ? null : false,
        orders: complete
          ? [
              {
                order_id: "outside",
                asset: "12",
                side: "BUY",
                price: "0.5",
                original: "6",
                matched: "0",
                terms: {
                  market: "Orchard",
                  outcome: "Yes",
                  kind: "GTC",
                  created: observed,
                  expires: null,
                  remaining: "6",
                  committed: "3",
                  unit: "pUSD",
                },
              },
            ]
          : orders
            ? []
            : null,
        sell_commitments: orders ? {} : null,
      },
    })
  })
  await page.clock.fastForward(5000)
  await expect(page.getByText(/Wallet-wide orders unavailable/)).toBeVisible()
  await expect(page.getByText("10.210000", { exact: true }).first()).toBeVisible()
  await button(page, "Check funds").click()
  await expect(page.getByText(/Trading restrictions unavailable/)).toBeVisible()
  await expect(page.getByText("10.210000", { exact: true }).first()).toBeVisible()
  await expect(cash).toHaveCount(0)
  await button(page, "Check funds").click()
  await expect(page.getByText(/No close-only restriction reported/)).toBeVisible()
  await expect(cash).toHaveCount(0)
  expect(facts).toBe(3)
  await button(page, "Check funds").click()
  await expect(cash).toHaveText("9.000000 pUSD")
  await expect(page.getByText(/Owner balance after open buys/)).toBeVisible()
  await expect(page.getByText(/Next buy ceiling · Unknown/)).toBeVisible()
  for (const limit of [
    "6 pUSD including fees",
    "0 pUSD · No instructions left",
    "0 pUSD · All sends halted",
  ]) {
    await button(page, "Check funds").press("Enter")
    await expect(page.getByRole("group", { name: "Cash after commitments in pUSD" })).toHaveText(
      "9.000000 pUSD"
    )
    await expect(page.getByText("Next buy ceiling · " + limit).first()).toBeVisible()
    await expect(button(page, "Check funds")).toBeFocused()
    await expect(page.getByRole("region", { name: "Mandate limits" })).toContainText(
      "Next buy ceiling · " + limit
    )
  }
  await button(page, "Check funds").press("Enter")
  await expect(cash).toHaveCount(0)
  await expect(button(page, "Check funds")).toBeFocused()
  await expect(button(page, "Check funds")).toHaveAccessibleDescription(/Available cash unknown/)
  await expect(page.getByText(/Owner balance after open buys/)).toHaveCount(0)
  await expect(page.getByText("10.210000", { exact: true }).first()).toBeVisible()
  expect(commands).toHaveLength(0)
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
  await expect(button(page, "Retry same draft")).toHaveCount(0)
  await expect(save).toBeDisabled()
  await interruptedHistory(page, "Delayed")
  const check = button(page, "Check saved draft")
  const delayed = Promise.withResolvers<void>(),
    finish = Promise.withResolvers<void>()
  const wrong = {
    ...saved,
    name: create!.name,
    address: create!.address,
    budget_usd: create!.budget_usd,
    entry_usd: create!.entry_usd,
  }
  let checks = 0
  await page.route("**/api/workspace", async (r) => {
    checks++
    delayed.resolve()
    await finish.promise
    await r.fulfill({ json: { ...data, drafts: [wrong] } })
  })
  await page.getByLabel("Draft name").fill("Later local edit")
  await check.evaluate((el) => {
    if (!(el instanceof HTMLButtonElement)) throw Error("Expected readback button")
    el.click()
    el.click()
  })
  await delayed.promise
  try {
    await expect(check).toBeDisabled()
    await expect(page.getByText("Checking saved draft…")).toHaveCount(1)
    expect(checks).toBe(1)
    expect(count).toBe(1)
  } finally {
    finish.resolve()
  }
  await expect(check).toBeEnabled()
  await expect(page.getByLabel("Draft name")).toHaveValue("Later local edit")
  await expect(page.getByText(/Readback found/)).toHaveCount(0)
  expect(checks).toBe(1)
  await page.unroute("**/api/workspace")
  await button(page, "Discard changes").click()
  await button(page, "Confirm discard").click()
  await page.getByRole("link", { name: "Research library", exact: true }).click()
  await expect(page.getByText(/Save unconfirmed/)).toBeVisible()
  const { review, ...fields } = create!
  expect(review).toBe("c".repeat(64))
  data.drafts.push({
    ...fields,
    revision: 1,
    edit_base: saved.edit_base,
    preview: saved.preview,
    terms_id: saved.terms_id,
  })
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await expect(
    page.locator("#save-" + create!.id).getByText(create!.id, { exact: true })
  ).toBeVisible()
  await button(page, "Check saved draft").click()
  await expect(page.getByText(/Readback found the exact inactive draft/)).toBeVisible()
  await expect(button(page, "Check saved draft")).toHaveCount(0)
  expect(count).toBe(1)
  const confirmation = page.getByRole("heading", { name: /Draft confirmed.*Delayed/ }).locator("..")
  await expect(confirmation).toBeFocused()
  await expect(confirmation).toBeInViewport()
  await expect(confirmation).toContainText(create!.id)
  await expect(confirmation).toContainText(a.address)
  expect(data.drafts.map((r) => r.id)).toEqual([saved.id, create?.id])
})
test("a concurrent default already saved is not a change to save again", async ({
  page,
  context,
}) => {
  const { data } = await setup(page)
  let writes = 0
  await page.route("**/api/settings", (r) => {
    writes++
    return r.abort()
  })
  await page.goto("/?tool=settings")
  await page.getByLabel("Time zone · IANA").fill("Asia/Tehran")
  await page.locator("#default-entry").fill("4.25")
  await context.setOffline(true)
  data.preferences.time_zone = "Asia/Tehran"
  data.preferences.entry_usd = "4.50"
  data.revision++
  await context.setOffline(false)
  await expect(page.getByText("Both edits changed Per entry · USD.")).toBeVisible()
  await expect(page.getByRole("region", { name: "Time zone change" })).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Per entry · USD change" })).toContainText("4.25")
  await button(page, "Use saved conflicting fields").click()
  const status = page.getByRole("status").filter({ hasText: "No changes to save" })
  await expect(status).toHaveAttribute("data-slot", "alert")
  await expect(status).toHaveText("Using saved values. No changes to save.")
  await expect(page.locator("#default-entry")).toHaveValue("4.50")
  await expect(button(page, "Save defaults")).toBeDisabled()
  expect(writes).toBe(0)
  // The original workspace has no spacing field. Only a finished edit writes it.
  const spacing = page.getByRole("group", { name: "Table spacing" })
  const choice = (name: string) => spacing.getByRole("button", { name, exact: true })
  const save = button(page, "Save defaults")
  await expect(choice("Auto")).toHaveAttribute("aria-pressed", "true")
  await page.unroute("**/api/settings")
  const changes: string[] = []
  await page.route("**/api/settings", async (route) => {
    const body = route.request().postDataJSON()
    expect(body.revision).toBe(data.revision)
    expect(Object.keys(body.preferences)).toEqual(["table_spacing"])
    changes.push(body.preferences.table_spacing)
    Object.assign(data, { command: body.command })
    data.revision++
    Object.assign(data.preferences, body.preferences)
    if (changes.length === 2) return route.abort("connectionreset")
    return route.fulfill({
      json: { period: data.period, preferences: data.preferences, revision: data.revision },
    })
  })
  const row = page.getByRole("table", { name: "Trader rankings" }).locator("tbody tr").first()
  for (const [label, height] of [
    ["Standard", "53px"],
    ["Compact", "46px"],
    ["Auto", "46px"],
  ] as const) {
    const before = changes.length
    if (label === "Auto") {
      await button(page, "Reset one default").click()
      await button(page, "Table spacing · Auto").click()
    } else await choice(label).press("Enter")
    await expect(page.getByRole("region", { name: "Table spacing change" })).toContainText(label)
    expect(changes).toHaveLength(before)
    await save.click()
    await expect(page.getByRole("heading", { name: "Saved defaults" })).toBeVisible()
    await expect(choice(label)).toHaveAttribute("aria-pressed", "true")
    expect(changes).toHaveLength(before + 1)
    if (changes.length === 2)
      await expect(page.getByText(/Your request was confirmed/)).toBeVisible()
    await page.getByRole("link", { name: "Discovery", exact: true }).click()
    await expect(row).toHaveCSS("height", height)
    if (label === "Compact") {
      await page.setViewportSize({ width: 1440, height: 980 })
      await expect(row).toHaveCSS("height", "46px")
      const small = await page.addStyleTag({ content: "main {max-width:390px}" })
      await expect(page.getByText(/Compact stays saved/)).toBeVisible()
      await expect(row).not.toHaveCSS("height", "46px")
      await small.evaluate((el) => (el as Element).remove())
      await expect(row).toHaveCSS("height", "46px")
      await page.setViewportSize({ width: 1280, height: 720 })
    }
    await page.getByRole("link", { name: "Settings", exact: true }).click()
    await expect(choice(label)).toHaveAttribute("aria-pressed", "true")
  }
  expect(changes).toEqual(["standard", "compact", "auto"])
  await page.getByLabel("Time zone · IANA").fill("UTC")
  data.preferences.table_spacing = "compact"
  await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
  await expect(page.getByText(/Current settings could not be verified/)).toBeVisible()
  await expect(save).toBeDisabled()
  await expect(page.getByLabel("Time zone · IANA")).toHaveValue("UTC")
  await page.route("**/api/workspace", (r) => r.abort("timedout"), { times: 1 })
  const failed = page.waitForEvent("requestfailed", (r) => r.url().endsWith("/api/workspace"))
  await button(page, "Check current settings").click()
  await failed
  await page.getByRole("link", { name: "Discovery", exact: true }).click()
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await expect(page.getByText(/Current settings could not be verified/)).toBeVisible()
  await expect(save).toBeDisabled()
  expect(changes).toHaveLength(3)
  data.revision++
  await button(page, "Check current settings").click()
  await button(page, "Combine independent changes").click()
  await expect(choice("Compact")).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByLabel("Time zone · IANA")).toHaveValue("UTC")
  expect(changes).toHaveLength(3)
  await page.unroute("**/api/settings")
  for (const own of [true, false]) {
    const first = data.revision
    const command = crypto.randomUUID()
    let submitted = ""
    let attempts = 0
    await page.route("**/api/settings", async (r) => {
      const body = r.request().postDataJSON()
      expect(body.revision).toBe(first)
      if (++attempts === 1) {
        submitted = body.command
        return r.abort("connectionreset")
      }
      expect(body.command).toBe(submitted)
      const prior = { ...data.preferences, time_zone: "UTC" }
      const next = crypto.randomUUID()
      Object.assign(data, {
        revision: first + 2,
        command: next,
        change: {
          command: next,
          keys: ["time_zone"],
          changed_at: new Date().toISOString(),
          previous: {
            revision: first + 1,
            period: data.period,
            preferences: prior,
            command: own ? submitted : command,
          },
        },
      })
      const json = rejection("settings", "Settings revision changed.")
      return r.fulfill({
        status: 409,
        headers: { "X-PolySia-Reference": json.diagnostic.reference },
        json,
      })
    })
    await save.click()
    await button(page, "Retry identical edit").click()
    await expect(
      page.getByText(
        own
          ? /Your request was confirmed at revision .*A later edit is saved/
          : /Revision conflict.*Review the saved record/
      )
    ).toBeVisible()
    await expect(page.getByLabel("Time zone · IANA")).toHaveValue("UTC")
    expect(attempts).toBe(2)
    if (own) await button(page, "Combine independent changes").click()
    await page.unroute("**/api/settings")
  }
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
  const record = page.locator('[data-slot="collapsible"]').filter({ hasText: a.name }).first()
  const local = page.getByRole("textbox", { name: "Filter saved research" })
  await expect(record).toBeVisible()
  await local.fill("no-saved-wallet-602")
  await expect(record).toHaveCount(0)
  await local.fill(a.address)
  await expect(record).toBeVisible()
  await local.press("Escape")
  await record.locator('[data-slot="collapsible-trigger"]').first().click()
  const note = page.getByLabel("Private note")
  const marker = "Synthetic private edit 602"
  await note.fill(marker)
  await local.fill("no-saved-wallet-602")
  await expect(note).toHaveValue(marker)
  // The next control can receive focus before the browser paints the cleared filter.
  await note.evaluate((field) => {
    window.addEventListener("keydown", () => field.focus(), { once: true })
  })
  await local.press("Escape")
  await page.evaluate(() => new Promise(requestAnimationFrame))
  await expect(local).toHaveValue("")
  await expect(note).toBeFocused()
  const summary = record.locator('[data-slot="collapsible-trigger"]').first()
  await expect(summary).toContainText("Saved · Revision " + item.revision)
  await expect(summary).toContainText("Unsaved")
  const discard = button(page, "Discard changes")
  await discard.press("Enter")
  await expect(button(page, "Keep editing")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(discard).toBeFocused()
  await expect(note).toHaveValue(marker)
  await discard.press("Enter")
  await button(page, "Confirm discard").press("Enter")
  await expect(note).toBeFocused()
  await expect(note).toBeInViewport()
  await expect(note).toHaveValue("")
  expect(changes).toBe(0)
  await note.fill(marker)
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await expect(page.locator("main")).toHaveCount(1)
  await expect(page.locator("#workspace")).toHaveCount(1)
  await page.goBack()
  await expect(page.getByRole("heading", { name: "Research library", level: 1 })).toBeFocused()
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
  await record.locator('[data-slot="collapsible-trigger"]').first().click()
  await expect(note).toHaveCount(0)
  if (captureDiagnostics) {
    await page.screenshot({ path: info.outputPath("library.png"), fullPage: true })
  }
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
})

test("public searches distinguish names and wallets and verify rules for just the selected position", async ({
  page,
}, info) => {
  const { board, a, b } = await setup(page)
  const find = button(page, "Find")
  const lookups: string[] = []
  const calls: string[] = []
  const at = "2026-12-09T14:00:00.010100Z"
  const position = { slug: "sample-market", condition_id: "0x" + "7".repeat(64), asset_id: "419" }
  const terms = "Line one.\nAll resolution clauses are visible.\nFinal exception applies."
  await page.route("**/api/explore-search?*", (r) => {
    const term = new URL(r.request().url()).searchParams.get("term")!
    lookups.push(term)
    return r.fulfill({
      json: {
        source: "Polymarket Gamma public profile search",
        observed_at: at,
        stale: false,
        next_cursor: null,
        depth_limited: true,
        profiles: [a, b].map(({ address }) => ({ address, name: "Shared" })),
      },
    })
  })
  await page.route("**/api/explore-wallet?*", (r) => {
    const { next_cursor: _, ...standing } = board
    expect(new URL(r.request().url()).searchParams.get("address")).toBe(b.address)
    return r.fulfill({
      json: {
        ...standing,
        source: "Polymarket Predictions Data API v2",
        projection: standingFacts(board, b, "7".repeat(64)),
        rows: [b],
        address: b.address,
        observation_id: "7".repeat(64),
      },
    })
  })
  await page.route("**/api/explore-detail?*", (r) => {
    const req = r.request(),
      url = new URL(req.url())
    expect(req.headers()["x-polysia-position-identity"]).toBe("1")
    const panel = url.searchParams.get("panel")
    expect(url.searchParams.get("address")).toBe(b.address)
    calls.push(String(panel))
    const row = {
      label: "Evidence",
      value: "0.00000",
      unit: "shares",
      at: null,
      market: "Yes",
      action: "OPEN",
    }
    const rows =
      panel === "history"
        ? ["5", "8", "7"].map((value, i) => ({
            ...row,
            value,
            unit: "USDC",
            label: "Cumulative realized PnL",
            at: "2026-12-0" + [2, 3, 5][i] + "T00:00:00Z",
          }))
        : panel === "positions"
          ? [{ ...row, asset_id: position.asset_id, market_identity: position }]
          : [at, at, null, "2026-12-09T14:00:00.010101Z"].map((time, i) => ({
              ...row,
              label: "Observation " + i,
              unit: "USDC",
              event_kind: "TRADE",
              action: "BUY",
              at: time,
            }))
    return r.fulfill({
      json: {
        source:
          calls.length === 1
            ? "Polymarket Perps public info v1"
            : "Polymarket Predictions Data API v2",
        family: "predictions",
        address: b.address,
        panel,
        observed_at: at,
        stale: false,
        rows,
        next_cursor: null,
        coverage: "One page",
        reason: null,
      },
    })
  })
  await page.route("**/api/market-rules?*", (r) => {
    expect(Object.fromEntries(new URL(r.request().url()).searchParams)).toEqual(position)
    calls.push("rules")
    return r.fulfill({
      json: {
        ...position,
        source:
          calls.filter((v) => v === "rules").length === 1
            ? "Polymarket Gamma public profile search"
            : "Polymarket Gamma market",
        observed_at: at,
        stale: false,
        question: "Example market?",
        rules: terms,
        closed: true,
        scheduled_end: at,
        source_url: "https://gamma-api.polymarket.com/markets/slug/" + position.slug,
        outcome: "Yes",
      },
    })
  })
  await page.goto("/")
  await button(page, "Find a trader").click()
  const text = page.getByLabel(/Name, @handle/)
  for (const bad of [
    "0xabc",
    "https://polymarket.com.evil.example/@Shared",
    "http://polymarket.com/@Shared",
  ]) {
    await text.fill(bad)
    await find.click()
    await expect(page.getByRole("alert")).toHaveCount(1)
    await expect(text).toHaveAccessibleDescription(/HTTPS/)
    await expect(text).toHaveAttribute("aria-invalid", "true")
  }
  expect(lookups).toEqual([])
  await text.fill("https://polymarket.com/@Shared")
  await expect(text).not.toHaveAttribute("aria-invalid", "true")
  await expect(page.getByRole("alert")).toHaveCount(0)
  await find.click()
  await expect(button(page, "Inspect wallet")).toHaveCount(2)
  expect(lookups).toEqual(["Shared"])
  await button(page, "Inspect wallet").last().click()
  const search = page.getByRole("dialog", { name: "Find a trader" })
  await expect(search).toContainText(b.address)
  await text.fill("https://polymarket.com/profile/" + b.address)
  await find.click()
  await search.getByRole("button", { name: "Review wallet standing" }).click()
  await expect(search).toContainText("PnL standing")
  await search.getByRole("button", { name: "Public profile & positions" }).click()
  await expect(page.getByRole("link", { name: "Polymarket profile" })).toHaveAttribute(
    "href",
    "https://polymarket.com/profile/" + b.address
  )
  await expect(page.getByRole("link", { name: "Polygon explorer" })).toHaveAttribute(
    "href",
    "https://polygonscan.com/address/" + b.address
  )
  const choices = page.getByRole("group", { name: "Profile evidence" })
  await expect(choices.getByRole("button", { pressed: true })).toHaveCount(0)
  await expect(button(page, "Statistics")).toBeVisible()
  expect(calls).toEqual([])
  await button(page, "Activity").press("Enter")
  await expect(choices.getByRole("button", { pressed: true })).toHaveText("Activity")
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(page.getByText(/Latest dated on page/)).toHaveCount(0)
  await button(page, "Retry").click()
  await expect(page.getByText(/Latest dated on page/)).toHaveCount(2)
  await expect(page.getByText(/Event time unavailable/)).toBeVisible()
  await expect(page.getByText(/Future event time/)).toBeVisible()
  await button(page, "Open positions").click()
  const inspect = button(page, "Inspect market rules")
  await inspect.click()
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(page.getByText(/Final exception applies/)).toHaveCount(0)
  await button(page, "Retry").click()
  await expect(page.getByText(/Final exception applies/)).toHaveText(terms)
  await expect(page.getByText(/Settlement and redeemability/)).toBeVisible()
  await page.setViewportSize({ width: 320, height: 780 })
  if (captureDiagnostics) {
    await page.screenshot({ path: info.outputPath("rules.png"), animations: "disabled" })
  }
  expect(
    await page
      .getByRole("dialog", { name: "Market rules" })
      .evaluate((el) => el.scrollWidth - el.clientWidth)
  ).toBeLessThanOrEqual(1)
  await page.keyboard.press("Escape")
  await expect(inspect).toBeFocused()
  expect(calls).toEqual(["activity", "activity", "positions", "rules", "rules"])
  await choices.getByRole("button", { name: "PnL history" }).click()
  await expect(page.getByText("Change 2.00 USDC", { exact: false })).toBeVisible()
  const series = page.getByRole("region", { name: "Leader PnL history" })
  await expect(series).toContainText("2026-12-05 UTC")
  await series.getByRole("button", { name: "Previous UTC day" }).click()
  await expect(series).toContainText("Missing")
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(series).toContainText("2026-12-04 UTC")
  await series.getByRole("button", { name: "Previous UTC day" }).press("Enter")
  await expect(series).toContainText("2026-12-03T00:00:00Z")
  expect(calls).toEqual(["activity", "activity", "positions", "rules", "rules", "history"])
})
test("copy result follows both wallet and attempt even when an earlier promise settles late", async ({
  page,
}) => {
  const { a, b } = await setup(page)
  await page.addInitScript(() => {
    let release = () => {}
    let calls = 0
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: () =>
          [1, 3].includes(++calls)
            ? new Promise<void>((resolve) => {
                release = resolve
              })
            : calls === 4
              ? Promise.reject(new Error("Denied"))
              : Promise.resolve(),
      },
    })
    document.addEventListener("finish-copy", () => release())
  })
  await page.goto("/")
  await page
    .getByRole("button", { name: "Inspect " + a.name })
    .first()
    .click()
  await button(page, "Copy full wallet address").click()
  await page
    .getByRole("button", { name: "Inspect " + b.name })
    .first()
    .click()
  await page.evaluate(() => document.dispatchEvent(new Event("finish-copy")))
  await expect(page.getByText(/address copied/i)).toHaveCount(0)
  await button(page, "Copy full wallet address").click()
  await expect(page.getByText(/address copied/i)).toBeVisible()
  await expect(button(page, "Copy full wallet address").locator("svg.lucide-check")).toBeVisible()
  await button(page, "Copy full wallet address").click()
  await button(page, "Copy full wallet address").click()
  await expect(page.getByText(/Copy unavailable/)).toBeVisible()
  await page.evaluate(() => document.dispatchEvent(new Event("finish-copy")))
  await expect(page.getByText(/address copied/i)).toHaveCount(0)
  await expect(page.getByText(/Select the full address/)).toBeVisible()
  await expect(button(page, "Copy full wallet address").locator("svg.lucide-check")).toHaveCount(0)
  await expect(page.locator("code").filter({ hasText: b.address }).first()).toBeVisible()
})
test("replacing the editor subtree keeps pending and invalid input bound to the exact draft", async ({
  page,
}, info) => {
  const { saved } = await setup(page)
  await page.route("**/api/preview", (route) =>
    route.fulfill({
      json: {
        preview: "Inactive draft at $7.25",
        base: route.request().postDataJSON(),
        rules: rules.reviews[route.request().postDataJSON().policy as keyof typeof rules.reviews],
        terms_id: saved.terms_id,
        review: "c".repeat(64),
        save_reference: "d".repeat(64),
        activation_review: null,
      },
    })
  )
  await exerciseWorkbench(page, info, saved, true)
})

for (const first of ["defaults", "draft"])
  test(
    "held refresh preserves both saves and an unrelated dirty note, first " + first,
    async ({ page, context }) => {
      const { data, writes, a } = await setup(page)
      const hold = Promise.withResolvers<void>(),
        ready = Promise.withResolvers<void>()
      let reads = 0,
        defaults = 0
      await page.route("**/api/workspace", async (route) => {
        const snapshot = structuredClone(data)
        if (++reads === 2) {
          ready.resolve()
          await hold.promise
        }
        return route.fulfill({ json: snapshot })
      })
      await page.route("**/api/settings", (route) => {
        const update = route.request().postDataJSON()
        defaults++
        expect(update.revision).toBe(0)
        expect(update.preferences).toEqual({ time_zone: "Europe/Helsinki" })
        Object.assign(data.preferences, update.preferences)
        data.revision++
        return route.fulfill({
          json: { period: data.period, preferences: data.preferences, revision: data.revision },
        })
      })
      await page.goto("/?tool=library")
      const marker = "Synthetic private input " + first
      await page
        .locator('[data-slot="collapsible-trigger"]')
        .filter({ hasText: a.name })
        .first()
        .click()
      const note = page.getByLabel("Private note")
      await note.fill(marker)
      if (first === "draft") {
        await context.setOffline(true)
        await context.setOffline(false)
      } else await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
      await ready.promise
      const saveDraft = async () => {
        await page.getByRole("link", { name: "Builder", exact: true }).click()
        await button(page, "Reopen").click()
        await page.getByLabel("Total budget · USD").fill("61")
        await button(page, "Preview draft").click()
        await button(page, "Save inactive draft").click()
        await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
        await page.getByRole("link", { name: "Research library", exact: true }).click()
      }
      const saveDefaults = async () => {
        await page.getByRole("link", { name: "Settings", exact: true }).click()
        await page.getByLabel("Time zone · IANA").fill("Europe/Helsinki")
        await button(page, "Save defaults").click()
        await expect(page.getByText(/Saved. Confirmed revision 1/)).toBeVisible()
      }
      try {
        if (first === "draft") {
          await saveDraft()
          await saveDefaults()
        } else {
          await saveDefaults()
          await saveDraft()
        }
      } finally {
        hold.resolve()
      }
      await page.getByRole("link", { name: "Research library", exact: true }).click()
      await expect(page.getByText(/Showing the last verified records/)).toBeVisible()
      await expect(note).toHaveValue(marker)
      await page.getByRole("link", { name: "Settings", exact: true }).click()
      await expect(page.getByLabel("Time zone · IANA")).toHaveValue("Europe/Helsinki")
      await page.getByRole("link", { name: "Builder", exact: true }).click()
      await expect(page.getByRole("heading", { name: "Plan C · revision 2" })).toBeVisible()
      await expect(page.getByLabel("Total budget · USD")).toHaveValue("61.00")
      expect([reads, defaults, writes.length]).toEqual([2, 1, 1])
    }
  )
test("retarget a pending assessment without carrying its result or changing the draft", async ({
  page,
}) => {
  const { a, b, c, assessed } = await setup(page)
  const hold = Promise.withResolvers<void>(),
    start = Promise.withResolvers<void>()
  await page.route(
    "**/api/research-shortlist",
    async (route) => {
      start.resolve()
      await hold.promise
      await route.fallback()
    },
    { times: 1 }
  )
  await page.goto("/?tool=builder")
  await button(page, "Reopen").click()
  await button(page, "Assess budget").click()
  await start.promise
  await page.getByRole("link", { name: "Discovery", exact: true }).click()
  for (const wallet of [a, b])
    await page.getByRole("checkbox", { name: "Compare " + wallet.name, exact: true }).click()
  await button(page, "Compare 2 selected traders").click()
  await button(page, "Check budget in Builder").click()
  await expect(page.getByRole("article")).toHaveCount(2)
  hold.resolve()
  await expect(button(page, "Assess budget")).toBeEnabled()
  await expect(page.getByText(/insufficient evidence/)).toHaveCount(0)
  await expect(page.getByLabel("Draft name")).toHaveValue("Plan C")
  await button(page, "Assess budget").click()
  await expect(page.getByText(/2 insufficient evidence/)).toBeVisible()
  expect(assessed).toEqual([[c.address], [a.address, b.address]])
})

for (const variant of ["equivalent", "unequal", "incompatible"]) {
  test("ordered picks across overlapping pages with " + variant + " evidence", async ({ page }) => {
    const { board, a, b, assessed } = await setup(page)
    const observed = "2026-12-01T10:00:00.001001Z"
    await page.route("**/api/explore-board?*", (r) => {
      const next = new URL(r.request().url()).searchParams.has("cursor")
      const definitions = structuredClone(board.definitions)
      if (next && variant === "incompatible") definitions.pnl.id += ".realized"
      if (next && variant === "equivalent") definitions.pnl.meaning = "Updated description"
      const observed_at = !next
        ? observed
        : variant === "unequal"
          ? "2026-12-01T10:00:00.001002Z"
          : "2026-12-01T11:00:00.001001+01:00"
      return r.fulfill({
        json: {
          ...board,
          source: next && variant === "equivalent" ? "Updated provider label" : board.source,
          definitions,
          observed_at,
          rows: next ? [a, b] : [a],
          next_cursor: next ? null : "second",
          total: null,
        },
      })
    })
    await page.goto("/")
    const check = (name: string) =>
      page.getByRole("checkbox", { name: "Compare " + name, exact: true })
    await check(a.name).click()
    await button(page, "Next page").click()
    if (variant === "incompatible") {
      await expect(page.getByText(/results do not match the requested ranking/)).toBeVisible()
      await expect(check(b.name)).toHaveCount(0)
      await page.goBack()
      await expect(check(a.name)).toBeChecked()
      expect(assessed).toEqual([])
      return
    }
    await expect(page.getByText(/Total unknown.*2 distinct wallets/)).toBeVisible()
    await expect(check(a.name)).toBeChecked()
    await check(b.name).click()
    await button(page, "Compare 2 selected traders").click()
    await expect(button(page, "Check budget in Builder")).toBeVisible()
    await expect(page.getByText(/Observed at different times/)).toHaveCount(
      variant === "unequal" ? 1 : 0
    )
    if (variant === "unequal")
      await expect(page.getByRole("dialog").getByText(/No provider timestamp/)).toHaveCount(2)
    await button(page, "Check budget in Builder").click()
    for (const address of [a.address, b.address]) {
      const item = page.getByRole("article").filter({ hasText: address })
      await expect(item).toContainText("No provider timestamp")
      await expect(item).not.toContainText("Provider unavailable")
    }
    await button(page, "Assess budget").click()
    await expect(page.getByText(/2 insufficient evidence/)).toBeVisible()
    expect(assessed).toEqual([[a.address, b.address]])
    await page.goBack()
    const comparison = page.getByRole("dialog")
    await expect(comparison.getByRole("button", { name: "Check budget in Builder" })).toBeFocused()
    await expect(comparison.locator("code")).toHaveText([a.address, b.address])
    await page.keyboard.press("Escape")
    await expect(check(b.name)).toBeChecked()
    await expect(check(a.name)).toBeChecked()
  })
}

test("a reused decision ID accepts new wording but rejects changed facts or a different wallet", async ({
  page,
}) => {
  const { data, c, a } = await setup(page)
  const observed_at = "2026-12-01T10:00:00.001001Z",
    source = sampleSource,
    observation_id = "1".repeat(64)
  const choice = {
    ...budgetFacts(c.address, observed_at, "No verified activity."),
    ...initialPlan,
    source,
    observed_at,
    observation_id,
    reason: "No verified activity.",
    market: null,
    minimum_cost: null,
    status: "insufficient_evidence" as const,
  }
  Object.assign(data.selections[2], {
    first_budget_review: choice,
    budget_review: choice,
    revision: 2,
  })
  const reason = "No matching trade was recorded."
  let decisionTime = choice.decision_ms + 1
  let address = c.address
  await page.route("**/api/research-shortlist", (r) =>
    r.fulfill({
      json: {
        ...unknownShortlist(initialPlan, 1),
        results: [
          {
            address,
            reason,
            status: choice.status,
            primary_reason: reason,
            reason_code: choice.reason_code,
            projection: {
              ...choice,
              address,
              decision_ms: decisionTime,
              sample: { ...choice.sample, source: "Original provider label", reason: "Saved note" },
            },
            observation_id,
            entry_quote: null,
            sample: { source, observed_at, sample_size: 0, more: false, stale: false, book: null },
          },
        ],
      },
    })
  )
  await page.goto("/?tool=builder")
  await button(page, "Reopen").click()
  await button(page, "Assess budget").click()
  await expect(page.getByText(/conflicts with this assessment/)).toBeVisible()
  await expect(page.getByText(reason)).toHaveCount(0)
  await expect(page.getByText(/Decision on file/)).toHaveCount(0)
  await expect(page.getByText(/conflicts with this assessment/)).toBeVisible()
  await expect(button(page, "Save budget evidence")).toHaveCount(0)
  decisionTime = choice.decision_ms
  await button(page, "Assess budget").click()
  await expect(page.getByText(/Decision on file · bookmark revision 2/)).toBeVisible()
  address = a.address
  await button(page, "Use wallet").first().click()
  await button(page, "Assess budget").click()
  await expect(page.getByText(/conflicts with this assessment/)).toBeVisible()
  await expect(button(page, "Save budget evidence")).toHaveCount(0)
})

const sampleSource = "Polymarket Predictions Data API v2 and CLOB order book"
for (const kind of ["standing", "budget"] as const) {
  test(
    "bad " + kind + " cannot reach Library before the same-revision correction",
    async ({ page, context }) => {
      const { data, board, a, c } = await setup(page)
      const standing = kind === "standing"
      const original = data.selections[2]
      const observed_at = board.observed_at,
        observation_id = "5".repeat(64)
      const status = "insufficient_evidence" as const,
        reason = "Insufficient activity"
      const reviewed = { ...a, pnl: "2.00" }
      const evidence = standingFacts(board, reviewed, observation_id)
      if (standing) data.selections.shift()
      const row = { ...original, name: a.name, address: a.address, evidence }
      const summary = {
        ...budgetFacts(c.address, observed_at, reason),
        ...initialPlan,
        status,
        reason,
        observation_id,
        observed_at,
        source: sampleSource,
        market: null,
        minimum_cost: null,
      }
      const target = standing
        ? row
        : {
            ...original,
            revision: original.revision + 1,
            first_budget_review: summary,
            budget_review: summary,
          }
      let writes = 0,
        correct = false
      const dispatch = Promise.withResolvers<void>(),
        finish = Promise.withResolvers<void>()
      await page.route("**/api/explore-wallet?*", (r) => {
        const { next_cursor: _, ...rest } = board
        return r.fulfill({
          json: {
            ...rest,
            address: a.address,
            observation_id,
            rows: [reviewed],
            projection: evidence,
          },
        })
      })
      await page.route("**/api/research-shortlist", (r) =>
        r.fulfill({
          json: {
            ...unknownShortlist(initialPlan, 1),
            results: [
              {
                address: c.address,
                reason,
                primary_reason: reason,
                reason_code: summary.reason_code,
                projection: summary,
                status,
                observation_id,
                entry_quote: null,
                sample: {
                  source: sampleSource,
                  observed_at,
                  sample_size: 0,
                  more: false,
                  stale: false,
                  book: null,
                },
              },
            ],
          },
        })
      )
      await page.route("**/api/workspace", (r) => {
        const saved = structuredClone(target)
        if (standing) {
          saved.evidence.source = "Updated provider label"
          saved.evidence.definitions.pnl.meaning = "Updated metric description"
        } else if (saved.first_budget_review && saved.budget_review) {
          for (const decision of [saved.first_budget_review, saved.budget_review]) {
            decision.reason = "Activity unavailable"
            decision.primary_reason = "Updated heading"
            Object.assign(decision.sample, { reason: "Updated note" })
            decision.source = "Updated provider label"
          }
        }
        if (!correct) {
          if (standing) saved.evidence.pnl = "100.00"
          else if (saved.first_budget_review && saved.budget_review)
            saved.first_budget_review.entry_usd = saved.budget_review.entry_usd = "4.00"
        }
        return r.fulfill({
          json: !writes
            ? data
            : {
                ...data,
                selections: [saved, ...data.selections.filter((r) => r.address !== saved.address)],
              },
        })
      })
      await page.route("**/api/" + (standing ? "selection" : "selection-budget"), async (r) => {
        writes++
        const { address, family, name, revision, visible } = target
        dispatch.resolve()
        await finish.promise
        return r.fulfill({ json: { address, family, name, revision, visible } })
      })
      await page.goto(standing ? "/" : "/?tool=builder")
      if (standing) {
        await button(page, "Show trader details").click()
        await button(page, "Standing & public profile").click()
        await button(page, "Review wallet standing").click()
        await button(page, "Save research").click()
      } else {
        await button(page, "Reopen").click()
        await button(page, "Assess budget").click()
        await button(page, "Save budget evidence").click()
      }
      await dispatch.promise
      try {
        const refresh = page.waitForResponse((r) => r.url().endsWith("/api/workspace"))
        if (standing) {
          await context.setOffline(true)
          await context.setOffline(false)
        } else await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
        await refresh
      } finally {
        finish.resolve()
      }
      const check = button(page, standing ? "Check saved research" : "Check saved decision").first()
      await expect(check).toBeEnabled()
      await expect(page.getByText(/Saved · revision|Decision on file/)).toHaveCount(0)
      await page.getByRole("link", { name: "Research library", exact: true }).click()
      if (standing) await expect(page.getByText("Saved research · 2")).toBeVisible()
      else {
        await page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: c.name }).click()
        await expect(page.getByLabel("Private note")).toBeVisible()
        await expect(page.getByText("Saved budget evidence")).toHaveCount(0)
      }
      correct = true
      await page.goBack()
      await check.click()
      await expect(check).toHaveCount(0)
      await expect(
        page.getByText(standing ? /Saved · revision 1/ : /Decision on file · bookmark revision 2/)
      ).toBeVisible()
      await page.getByRole("link", { name: "Research library", exact: true }).click()
      if (standing)
        await page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: a.name }).click()
      else await page.getByText("Recorded decision", { exact: true }).click()
      await expect(page.getByText(standing ? /100\.00/ : /4\.00 USD/)).toHaveCount(0)
      await expect(
        page
          .getByText(standing ? /First saved standing/ : /No entry quote for this decision/)
          .first()
      ).toBeVisible()
      expect(writes).toBe(1)
    }
  )
}

test("history preserves a targetless Builder, ordered picks and lost transient context", async ({
  page,
}) => {
  const { a, b, writes, assessed } = await setup(page)
  await page.goto("/?tool=builder")
  await expect(button(page, "Assess budget")).toBeDisabled()
  await page.getByLabel("Draft name").fill("Typed locally")
  await page.getByRole("link", { name: "Discovery", exact: true }).click()
  for (const name of [a.name, b.name])
    await page.getByRole("checkbox", { name: "Compare " + name, exact: true }).click()
  await button(page, "Compare 2 selected traders").click()
  await button(page, "Check budget in Builder").click()
  await expect(page.getByRole("article")).toHaveCount(2)
  await page.goBack()
  await page.goBack()
  await expect(button(page, "Assess budget")).toBeDisabled()
  await expect(page.getByRole("article")).toHaveCount(0)
  await expect(page.getByLabel("Draft name")).toHaveValue("Typed locally")
  await page.goForward()
  await page.goForward()
  await expect(page.getByRole("article").first()).toContainText(a.address)
  await expect(page.getByRole("article").nth(1)).toContainText(b.address)
  await button(page, "Assess budget").click()
  await expect(page.getByText(/2 insufficient evidence/)).toBeVisible()
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain("Typed locally")
  await page.reload()
  await expect(button(page, "Assess budget")).toBeDisabled()
  await expect(page.getByText(/selection is unavailable/i)).toBeVisible()
  expect(assessed).toEqual([[a.address, b.address]])
  expect(writes).toHaveLength(0)
})
test("return from the draft to the chosen wallet and finish by keyboard", async ({ page }) => {
  const { a, b, c, writes } = await setup(page)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto("/")
  for (const name of [a.name, b.name, c.name])
    await page.getByRole("checkbox", { name: "Compare " + name, exact: true }).click()
  await button(page, "Compare 3 selected traders").click()
  await button(page, "Check budget in Builder").click()
  await button(page, "Assess budget").click()
  await expect(page.getByText(/3 insufficient evidence/)).toBeVisible()
  const first = page.getByRole("article").first()
  await first.locator('[data-slot="collapsible-trigger"]').click()
  await first.getByRole("button", { name: "Use for draft" }).click()
  const name = page.getByLabel("Draft name")
  await expect(name).toBeFocused()
  await expect(name).toBeInViewport()
  await name.fill("Synthetic return plan")
  await button(page, "Back to selected wallet").press("Enter")
  const selected = first.getByRole("button", { name: "Selected for draft" })
  await expect(selected).toBeFocused()
  await expect(selected).toBeInViewport()
  await selected.press("Enter")
  await expect(name).toBeFocused()
  await name.press("Enter")
  await expect(page.getByText("Server preview")).toBeInViewport()
  const save = button(page, "Save inactive draft")
  await expect(save).toBeEnabled()
  await expect(page.locator("#preview-answer")).toBeFocused()
  for (const control of [
    page.getByText("Simulation limits"),
    page.getByText(/Save reference · revision/),
    save,
  ]) {
    await page.keyboard.press("Tab")
    await expect(control).toBeFocused()
    await expect(control).toBeInViewport()
  }
  await page.keyboard.press("Enter")
  await expect(page.getByText(/Inactive draft saved/)).toBeInViewport()
  expect(writes.map((r) => r.address)).toEqual([a.address])
  await page.setViewportSize({ width: 320, height: 740 })
  await page.addStyleTag({ content: "html{font-size:200%}" })
  const over = await page.evaluate(() =>
    Array.from(document.querySelectorAll("body *"))
      .filter((e) => e.getBoundingClientRect().right > innerWidth + 1)
      .map((e) => [
        e.tagName,
        e.getAttribute("aria-label") ?? e.textContent?.slice(0, 36),
        e.getBoundingClientRect().right,
      ])
      .slice(-15)
  )
  expect(over).toEqual([])
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  ).toBeLessThanOrEqual(1)
})
for (const kind of ["private visibility", "defaults", "signed-in defaults"])
  test(
    "inconclusive workspace " + kind + " follows navigation until late confirmation",
    async ({ page }) => {
      const { a, data } = await setup(page)
      const defaults = kind !== "private visibility"
      const signedIn = kind === "signed-in defaults"
      if (signedIn) {
        const installation = crypto.randomUUID().replaceAll("-", "")
        await page.route(
          "**/api/workspace",
          (r) => r.fulfill({ status: 403, headers: { "X-PolySia-Installation": installation } }),
          { times: 1 }
        )
        await page.route("**/api/sign-in", (r) =>
          r.fulfill({
            json: { installation, lifetime: 3600, version: "1.2.3", bearer: "b".repeat(64) },
          })
        )
        // Signed-in runtime indicators use the normal read-only preview.
        for (const endpoint of ["diagnostics", "supervision", "send-control", "explore-sample"]) {
          await page.route("**/api/" + endpoint, (r) => {
            expect(r.request().method()).toBe("GET")
            return r.continue()
          })
        }
      }
      const record = data.selections[0]
      const marker = "Synthetic pending edit"
      let writes = 0
      await page.route(defaults ? "**/api/settings" : "**/api/selection-edit", (r) => {
        if (signedIn && r.request().method() === "GET") {
          const { period, preferences, revision, command, change } = data
          return r.fulfill({ json: { period, preferences, revision, command, change } })
        }
        expect(r.request().method()).toBe("POST")
        writes++
        return r.abort("connectionreset")
      })
      await page.goto("/?tool=library")
      if (signedIn) {
        await page.getByLabel("One-time owner code").fill("a".repeat(16))
        await button(page, "Sign in").click()
      }
      const summary = page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: a.name })
      if (defaults) {
        await page.getByRole("link", { name: "Settings", exact: true }).click()
        if (signedIn) {
          const start = button(page, "Getting started")
          await start.press("Enter")
          const guide = page.getByRole("dialog", { name: "Getting started" })
          await expect(guide.getByRole("checkbox")).toHaveCount(4)
          await guide.getByRole("checkbox").first().press("Space")
          await expect(guide).toContainText("1 of 4 reviewed")
          await page.keyboard.press("Escape")
          await expect(start).toBeFocused()
          await button(page, "Preferences").click()
        }
        await page.getByLabel("Time zone · IANA").fill("Europe/Helsinki")
      } else {
        await summary.click()
        await page.getByLabel("Private note").fill(marker)
        await page.getByRole("checkbox", { name: "Show in saved research" }).click()
      }
      await button(page, defaults ? "Save defaults" : "Save bookmark changes").click()
      await expect(button(page, "Retry identical edit")).toBeEnabled()
      if (!defaults) await summary.click()
      await page.getByRole("link", { name: "Discovery", exact: true }).click()
      const resume = button(page, defaults ? "Review pending defaults" : "Review pending bookmark")
      await expect(resume).toBeVisible()
      await page.getByRole("link", { name: "Builder", exact: true }).click()
      await expect(resume).toBeVisible()
      await expect(page.locator("body")).not.toContainText(marker)
      expect(
        await page.evaluate(() =>
          JSON.stringify([history.state, location.href, localStorage, sessionStorage])
        )
      ).not.toContain(marker)
      if (defaults) {
        data.preferences.time_zone = "Europe/Helsinki"
        data.revision++
      } else {
        record.note = marker
        record.visible = false
        record.revision++
      }
      await resume.click()
      const check = button(page, "Check saved values")
      await expect(check).toBeInViewport()
      if (signedIn) {
        await expect(check).toBeFocused()
        await button(page, "Profile").click()
        await resume.click()
        await expect(check).toBeFocused()
        await expect(check).toBeInViewport()
      }
      await check.click()
      await expect(page.getByText(/original request cannot be identified/)).toBeVisible()
      if (!defaults) {
        await expect(page.getByLabel("Private note")).toHaveValue(marker)
        await expect(
          page.getByRole("checkbox", { name: "Show in saved research" })
        ).not.toBeChecked()
      }
      await page.getByRole("link", { name: "Builder", exact: true }).click()
      await expect(resume).toHaveCount(0)
      expect(writes).toBe(1)
    }
  )

for (const concurrent of [false, true]) {
  test(
    "draft readback before publication with " +
      (concurrent ? "concurrent inputs" : "contradictory terms"),
    async ({ page }) => {
      const { data, saved } = await setup(page)
      if (concurrent)
        await page.route("**/api/draft-receipt?*", async (route) => {
          const query = new URL(route.request().url()).searchParams
          expect(query.get("draft")).toBe(saved.id)
          expect(query.get("revision")).toBe("2")
          await route.fulfill({
            json: {
              receipt: {
                draft_id: saved.id,
                revision: 2,
                terms_id: "b".repeat(64),
                reference: "e".repeat(64),
                same_lifetime: true,
                recorded_at: "2026-12-13T23:57:00.000Z",
              },
            },
          })
        })
      const sent = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      let writes = 0
      await page.route("**/api/draft", async (r) => {
        writes++
        const input = r.request().postDataJSON()
        expect(input.id).toBe(saved.id)
        expect(input.revision).toBe(1)
        delete input.review
        data.drafts = [
          {
            ...input,
            terms_id: "b".repeat(64),
            entry_usd: concurrent ? "7.00" : "6.00",
            revision: 2,
            preview: "A different preview",
          },
        ]
        sent.resolve()
        await release.promise
        return r.abort("connectionreset")
      })
      await page.goto("/?tool=builder")
      await button(page, "Reopen").click()
      const field = page.getByLabel("Per entry · USD", { exact: true })
      await field.fill("6")
      await button(page, "Preview draft").click()
      await expect(button(page, "Save inactive draft")).toBeEnabled()
      await button(page, "Save inactive draft").press("Enter")
      await sent.promise
      try {
        await expect(page.locator("#draft-answer")).toBeFocused()
        const reading = page.waitForResponse((r) => r.url().endsWith("/api/workspace"))
        await page.evaluate(() => window.dispatchEvent(new Event("visibilitychange")))
        await reading
      } finally {
        release.resolve()
      }
      const check = button(page, "Check saved draft")
      const review = button(page, "Review saved version")
      if (concurrent) {
        await expect(review).toBeEnabled()
        await expect(check).toHaveCount(0)
        await expect(field).toHaveValue("6")
      } else {
        await expect(check).toBeEnabled()
        await expect(review).toHaveCount(0)
        await expect(field).toHaveValue("6")
        await page.getByRole("link", { name: "Research library", exact: true }).click()
        await expect(page.getByText(/Save unconfirmed/)).toBeVisible()
        data.drafts[0].terms_id = saved.terms_id
        await page.goBack()
        await check.click()
        await expect(page.getByText(/Readback found the exact inactive draft/)).toBeVisible()
        await expect(field).toHaveValue("6.00")
        await expect(check).toHaveCount(0)
        await button(page, "Preview draft").click()
        await expect(page.getByText("From saved revision 2")).toBeVisible()
        await expect(page.locator("#preview-answer")).toContainText("6.00 simulated USD")
      }
      expect(writes).toBe(1)
    }
  )
}

test("the first denied draft keeps keyboard recovery reachable in a constrained editor", async ({
  page,
}) => {
  await setup(page)
  await page.setViewportSize({ width: 375, height: 812 })
  const finish = Promise.withResolvers<void>()
  await page.route("**/api/draft", async (r) => {
    await finish.promise
    const json = rejection("draft", "Unsupported input")
    await r.fulfill({
      status: 415,
      headers: { "X-PolySia-Reference": json.diagnostic.reference },
      json,
    })
  })
  await page.goto("/?tool=builder")
  await button(page, "Reopen").click()
  await page.getByLabel("Per entry · USD", { exact: true }).fill("8")
  await button(page, "Preview draft").click()
  const save = button(page, "Save inactive draft")
  const answer = page.locator("#draft-answer")
  await expect(save).toBeEnabled()
  await save.press("Enter")
  try {
    await expect(save).toBeDisabled()
    await expect(answer).toBeFocused()
  } finally {
    finish.resolve()
  }
  await expect(answer).toContainText(/Request rejected/)
  await expect(answer).toBeFocused()
  await page.keyboard.press("Tab")
  await expect(save).toBeFocused()
})
function testedBuy(address: string, at: string) {
  const seed = budgetFacts(address, at, "Sampled fit", "Sample")
  const book = {
    ask: "0.5",
    depth: "5",
    minimum: "1",
    at,
    minimum_cost: "0.505000",
    bid: "0.49",
    bid_size: "1.25",
    ask_size: "5.00",
    tick: "0.01",
    source_ms: Date.parse(at),
    received_ms: Date.parse(at),
  }
  const sample = {
    ...seed.sample,
    sample_size: 1,
    book,
    trade_at: at,
    transaction: "0x" + "7".repeat(64),
    condition: "0x" + "a".repeat(64),
    outcome_index: 1,
    outcome: "Yes",
    side: "BUY" as const,
    price: "0.50",
    shares: "10",
    asset: "11",
  }
  const fit = {
    ...seed,
    sample,
    reason_code: "fit" as const,
    entry_quote: {
      source_at: at,
      ask_usd_per_share: "0.5",
      requested_shares: "9.90",
      gross_usd: "4.950",
      assumed_fee_usd: "0.049500",
      reserve_usd: "4.999500",
      minimum_shares: "1",
      ask_depth_shares: "5",
    },
    policy: initialPlan.policy,
    budget_usd: "41.25",
    entry_usd: initialPlan.entry_usd,
    observed_at: at,
    source: "Polymarket Predictions Data API v2 and CLOB order book",
    status: "observed_fit" as const,
    observation_id: "7".repeat(64),
    market: "Sample",
    minimum_cost: "0.505000",
    reason: "Sampled fit",
  }

  return { fit, book, sample, seed }
}

async function checkSearchLayout(
  page: Page,
  grid: Locator,
  focus: Locator,
  area: keyof typeof railColumns,
  rail: boolean
) {
  const measure = () =>
    grid.evaluate((element) => {
      let container = element.parentElement
      while (container && getComputedStyle(container).containerType === "normal")
        container = container.parentElement
      if (!container) throw new Error("Missing layout query container")
      const style = getComputedStyle(container)
      const bounds = (child: Element) => {
        const { x, y, width, height } = child.getBoundingClientRect()
        return { x, y, width, height }
      }
      return {
        container: container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
        tracks: getComputedStyle(element).gridTemplateColumns.split(" ").map(parseFloat),
        children: Array.from(element.children).slice(0, 2).map(bounds),
      }
    })
  const checkWide = (layout: Awaited<ReturnType<typeof measure>>) => {
    const split = area === "accounts" || rail
    expect(layout.container).toBeGreaterThan(56 * layout.rem)
    expect(layout.tracks, `${area} wide grid tracks`).toHaveLength(split ? 2 : 1)
    const [first, second] = layout.children
    if (split) {
      expect(second.x).toBeGreaterThan(first.x)
      expect(second.y).toBeCloseTo(first.y, 0)
      expect(first.width).toBeCloseTo(layout.tracks[0], 0)
      expect(second.width).toBeCloseTo(layout.tracks[1], 0)
      if (area === "budget") expect(layout.tracks[0]).toBeCloseTo(22 * layout.rem, 0)
      else expect(layout.tracks[1]).toBeCloseTo(layout.tracks[0] * (rail ? 1 : 1.3), 0)
    } else {
      expect(second.x).toBeCloseTo(first.x, 0)
      expect(second.y).toBeGreaterThan(first.y)
    }
  }
  const viewport = page.viewportSize()!
  await focus.focus()
  const wide = await measure()
  checkWide(wide)
  let deficient
  if (rail) {
    // Omit both generated declarations in this page only. The same geometry
    // assertion must reject each mounted layout before the declarations return.
    const omitted = await page.evaluateHandle((utilities) => {
      function* rules(list: CSSRuleList): Generator<CSSStyleRule> {
        for (const rule of list) {
          if (rule instanceof CSSStyleRule) yield rule
          if ("cssRules" in rule) yield* rules((rule as CSSGroupingRule).cssRules)
        }
      }
      const sheets = Array.from(document.styleSheets).flatMap((sheet) => [...rules(sheet.cssRules)])
      const declarations = utilities.map((utility) => {
        const selector = "." + CSS.escape(utility)
        const matches = sheets.filter((rule) => rule.selectorText === selector)
        if (matches.length !== 1) throw new Error("Expected one generated rule for " + utility)
        return matches[0].style
      })
      return declarations.map((style) => ({
        style, value: style.removeProperty("grid-template-columns"),
      }))
    }, Object.values(railColumns))
    try {
      const sample = await measure()
      expect(() => checkWide(sample)).toThrow(area + " wide grid tracks")
      deficient = sample
    } finally {
      await omitted.evaluate((rules) => {
        for (const { style, value } of rules) style.setProperty("grid-template-columns", value)
      })
      await omitted.dispose()
    }
  }
  await page.setViewportSize({ ...viewport, width: 900 })
  const narrow = await measure()
  await page.setViewportSize(viewport)
  const restored = await measure()
  expect(narrow.container).toBeLessThan(56 * narrow.rem)
  expect(narrow.tracks).toHaveLength(1)
  const [first, second] = narrow.children
  expect(second.x).toBeCloseTo(first.x, 0)
  expect(second.y).toBeGreaterThan(first.y)
  checkWide(restored)
  expect(restored.tracks).toEqual(wide.tracks)
  await expect(focus).toBeFocused()
  console.log("Search layout", JSON.stringify({ area, rail, wide, narrow, restored, deficient }))
}

for (const rail of [false, true])
  test(
    (rail ? "rail · " : "") +
      "budget search checks a later page once and carries its exact selection into Builder",
    async ({ page }, info) => {
      const { board, a, b, writes, data } = await setup(page)
      const record = data.selections.find((item) => item.address === b.address)!
      const evidence = { ...testedBuy(b.address, board.observed_at).fit, ...initialPlan }
      const bookmarks: string[] = []
      await page.route("**/api/selection-budget", (route) => {
        const request = route.request().postDataJSON()
        expect(request).toEqual({
          address: b.address,
          revision: 1,
          observation_id: evidence.observation_id,
        })
        bookmarks.push(request.observation_id)
        record.first_budget_review = record.budget_review = evidence
        record.revision++
        const { address, family, name, revision, visible } = record
        return route.fulfill({ json: { address, family, name, revision, visible } })
      })
      const first = { ...board, rows: [a], next_cursor: "next" }
      const second = { ...board, rows: [a, { ...b, name: a.name }], next_cursor: null }
      const requests: string[][] = []
      const boardRequests: (string | null)[] = []
      await page.route("**/api/explore-board?*", (route) => {
        const cursor = new URL(route.request().url()).searchParams.get("cursor")
        boardRequests.push(cursor)
        return route.fulfill({ json: cursor === "next" ? second : first })
      })
      await page.route("**/api/research-shortlist", (route) => {
        const { addresses, ...plan } = route.request().postDataJSON()
        requests.push(addresses)
        expect(plan).toEqual(initialPlan)
        const { fit, book, sample } = testedBuy(addresses[0], board.observed_at)
        const pass = addresses[0] === b.address
        const projection = {
          ...fit,
          ...plan,
          ...(pass
            ? {}
            : {
                status: "no_match",
                reason_code: "minimum",
                reason: "Entry below minimum.",
                primary_reason: "Entry below minimum.",
                entry_quote: null,
                minimum_cost: "99990.00",
                observation_id: "8".repeat(64),
                sample: {
                  ...sample,
                  book: { ...book, minimum: "198000", minimum_cost: "99990.00" },
                },
              }),
        }
        const {
          address,
          status,
          reason_code,
          reason,
          primary_reason,
          entry_quote,
          observation_id,
        } = projection
        return route.fulfill({
          json: {
            ...unknownShortlist(plan, 1),
            eligible: pass ? 1 : 0,
            excluded: pass ? 0 : 1,
            unknown: 0,
            results: [
              {
                address,
                status,
                reason,
                reason_code,
                primary_reason,
                entry_quote,
                observation_id,
                sample: projection.sample,
                projection,
              },
            ],
          },
        })
      })
      if (rail) await substitute(page, info, "rail")
      else await page.goto("/")
      await expect(
        page.getByRole("table", { name: "Trader rankings" }).locator("tbody tr").first()
      ).toBeVisible()
      await button(page, "Start with a budget").click()
      await page.getByLabel("Total budget (USD)").fill("50")
      await page.getByLabel("Maximum per entry (USD)").fill("51")
      const beforeInvalid = boardRequests.length
      await button(page, "Check this budget").click()
      await expect(page.getByText(/Budget must cover/)).toBeVisible()
      expect(boardRequests).toHaveLength(beforeInvalid)
      expect(requests).toEqual([])
      await page.getByLabel("Maximum per entry (USD)").fill("5")
      await button(page, "Check this budget").click()
      await expect(page.getByText("No match in the checked set")).toBeVisible()
      await button(page, "Check next page").click()
      await expect(page.getByText("1 observed fit", { exact: true })).toBeVisible()
      expect(boardRequests.slice(beforeInvalid)).toEqual([null, "next"])
      expect(requests).toEqual([[a.address], [b.address]])
      const review = page
        .getByRole("article")
        .filter({ hasText: "Sampled fit" })
        .getByRole("button", { name: "Review in Builder" })
      await checkSearchLayout(
        page, page.getByRole("region", { name: "Budget search" }), review, "budget", rail
      )
      await review.click()
      await button(page, "Use search terms and original assessment").click()
      await expect(page.getByText("Sampled fit").first()).toBeVisible()
      await button(page, "Save budget evidence").click()
      await expect(page.getByText(/Decision on file · bookmark revision 2/)).toBeVisible()
      expect(bookmarks).toEqual([evidence.observation_id])
      await page.getByLabel("Draft name").fill("Second page")
      await button(page, "Preview draft").click()
      const sent = Promise.withResolvers<void>(),
        finish = Promise.withResolvers<void>()
      let submissions = 0
      await page.route("**/api/draft", async (route) => {
        ++submissions
        sent.resolve()
        await finish.promise
        await route.fallback()
      })
      const save = button(page, "Save inactive draft")
      await save.click()
      await sent.promise
      await expect(save).toBeDisabled()
      finish.resolve()
      await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
      expect(writes).toMatchObject([
        { ...initialPlan, address: b.address, name: "Second page", revision: 0 },
      ])
      await page.goBack()
      await expect(page.getByLabel("Total budget (USD)")).toHaveValue("50")
      await expect(page.getByLabel("Maximum per entry (USD)")).toHaveValue("5")
      await expect(
        page.locator("#budget-review-" + b.address),
        rail ? "Rail keyboard return" : "Keyboard return"
      ).toBeFocused()
      await expect(page.getByText("1 observed fit", { exact: true })).toBeVisible()
      expect(requests).toHaveLength(2)
      await page.goto("/?tool=library")
      await page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: b.name }).click()
      await page.getByText("Recorded decision", { exact: true }).first().click()
      await expect(page.getByText(/Modeled reserve 4\.999500 USD/).first()).toBeVisible()
      await page.getByRole("link", { name: "Builder", exact: true }).click()
      await page
        .getByRole("group", { name: new RegExp(writes[0].id + "$") })
        .getByRole("button", { name: "Reopen", exact: true })
        .click()
      await expect(page.getByLabel("Draft name")).toHaveValue("Second page")
      await expect(page.getByLabel("Per entry · USD", { exact: true })).toHaveValue("5.00")
      expect(submissions).toBe(1)
      const { scope, account, state, reads } = await accountFixture(page)
      scope.accounts.push({
        ...account,
        wallet: "0x" + "9".repeat(40),
        signer: "0x" + "6".repeat(40),
        label: "Bay",
        session: crypto.randomUUID(),
        operation: crypto.randomUUID(),
      })
      const started = Promise.withResolvers<Request>(),
        reply = Promise.withResolvers<void>()
      await page.route("**/api/account-section", async (route) => {
        const body = route.request().postDataJSON()
        if (body.wallet === account.wallet && body.section === "history") {
          started.resolve(route.request())
          await reply.promise
        }
        await route.fallback()
      })
      state.restored = true
      await page.getByRole("link", { name: "Accounts", exact: true }).click()
      await button(page, "Check account access").click()
      const previousHistory = await started.promise
      const cash = page.getByRole("group", { name: "Available cash in pUSD" })
      const currentHistory = page.getByText("History · 2026-12-14 00:00:02.700 UTC", { exact: true })
      try {
        await expect(cash).toHaveText("126.20 pUSD")
        await checkSearchLayout(
          page,
          cash.locator("xpath=ancestor::div[contains(@class,'@min-[56rem]:grid-cols-')][1]"),
          button(page, "Access details"),
          "accounts",
          rail
        )
        state.book = "empty"
        await page.getByText("Bay", { exact: true }).click()
        await expect(cash).toHaveText("150.00 pUSD")
        await button(page, "Access details").click()
        await expect(currentHistory).toBeVisible()
        state.historyAge = 1000
      } finally {
        reply.resolve()
      }
      const late = await previousHistory.response()
      if (late) {
        expect(await late.json()).toMatchObject({
          wallet: account.wallet,
          observed: "2026-12-14T00:00:01.700Z",
        })
      } else {
        expect(previousHistory.failure()).not.toBeNull()
      }
      await expect.poll(() => reads.length).toBeGreaterThanOrEqual(6)
      await expect(currentHistory).toBeVisible()
      await expect(
        page.getByText("History · 2026-12-14 00:00:01.700 UTC", { exact: true })
      ).toHaveCount(0)
      await expect(page.getByText("23.80 pUSD", { exact: true })).toHaveCount(0)
      await expect(cash).toHaveText("150.00 pUSD")
      expect(reads.slice().sort()).toEqual([
        "funds",
        "funds",
        "history",
        "history",
        "positions",
        "positions",
      ])
      expect(submissions).toBe(1)
    }
  )

test("a retained minimum must support the saved fit, independently for first and latest", async ({
  page,
}) => {
  const { data, saved, c } = await setup(page)
  const record = data.selections.find((r) => r.address === saved.address)!
  const at = record.saved_at
  const { fit, sample, book, seed } = testedBuy(c.address, at)
  const different = { ...fit, observation_id: "8".repeat(64) }
  const impossible = { ...fit, minimum_cost: "5.000000000000000001" }
  const rejected = {
    ...different,
    status: "no_match" as const,
    reason_code: "minimum" as const,
    sample: { ...sample, book: { ...book, minimum: "198000", minimum_cost: "99990.00" } },
    entry_quote: null,
    minimum_cost: "99990.00",
  }
  const open = async () => {
    await page.goto("/?tool=library")
    await page.locator('[data-slot="collapsible-trigger"]').filter({ hasText: c.name }).click()
  }
  for (const [first, latest] of [
    [impossible, impossible],
    [impossible, different],
    [different, impossible],
    [fit, { ...different, sample: { ...sample, price: "0.500000001" } }],
    [
      fit,
      {
        ...different,
        minimum_cost: "0.502500",
        sample: { ...sample, book: { ...book, minimum_cost: "0.502500" } },
        entry_quote: { ...fit.entry_quote, assumed_fee_usd: "0.024750", reserve_usd: "4.974750" },
      },
    ],
    [fit, { ...rejected, sample, minimum_cost: fit.minimum_cost, reason_code: "adverse" as const }],
    [
      fit,
      {
        ...rejected,
        sample,
        minimum_cost: fit.minimum_cost,
        reason_code: "insufficient_depth" as const,
      },
    ],
    [fit, { ...rejected, sample, minimum_cost: fit.minimum_cost }],
  ]) {
    record.first_budget_review = first
    record.budget_review = latest
    await page.goto("/?tool=library")
    await expect(page.getByRole("alert")).toBeVisible()
    await expect(page.getByText(/Saved budget evidence/)).toHaveCount(0)
  }
  record.first_budget_review = fit
  record.budget_review = rejected
  await open()
  for (const detail of await page.getByText("Recorded decision", { exact: true }).all())
    await detail.click()
  await expect(page.getByText("Saved ask · 0.5 USD/share · 5 shares available")).toBeVisible()
  await expect(page.getByText(/9\.90 shares.*Modeled reserve 4\.999500 USD/)).toBeVisible()
  await expect(page.getByText("No entry quote for this decision.")).toBeVisible()
  await expect(page.getByText("Minimum cost · 0.505000 USD")).toBeVisible()
  await expect(page.getByText("Minimum cost · 99,990.00 USD")).toBeVisible()
  await expect(page.getByText("Same price", { exact: true })).toHaveCount(2)
  record.budget_review = {
    ...rejected,
    sample: { ...sample, price: "0.47" },
    minimum_cost: fit.minimum_cost,
    reason_code: "adverse",
  }
  await open()
  await page.getByText("Recorded decision", { exact: true }).last().click()
  await expect(page.getByText(/0.03 USD\/share higher/)).toBeVisible()
  await expect(page.getByText(/Bid–ask spread · 0.01 USD\/share/)).toBeVisible()
  record.budget_review = {
    ...different,
    status: "insufficient_evidence",
    reason_code: "unsupported_precision",
    sample: { ...sample, price: "0.5000000000000000001" },
    entry_quote: null,
  }
  await open()
  await page.getByText("Recorded decision", { exact: true }).last().click()
  await expect(page.getByText("No entry quote for this decision.")).toBeVisible()
  await expect(page.getByText(/Ask vs leader buy/)).toHaveCount(0)
  record.budget_review = {
    ...different,
    ...seed,
    entry_quote: null,
    status: "insufficient_evidence",
    minimum_cost: null,
  }
  await open()
  await page.getByText("Recorded decision", { exact: true }).last().click()
  await expect(page.getByText("Minimum cost unavailable")).toBeVisible()
})

test("ranking source and provider clock must belong to the requested board", async ({ page }) => {
  const { board, a } = await setup(page)
  for (const changed of [
    { source_id: "perps_leaderboard" },
    { provider_at: "2026-12-13T14:32:18.001003Z" },
  ]) {
    await page.route(
      "**/api/explore-board?*",
      (r) => r.fulfill({ json: { ...board, ...changed } }),
      { times: 1 }
    )
    if (page.url() === "about:blank") await page.goto("/")
    else await page.reload()
    await expect(page.getByRole("alert")).toContainText(
      "These results do not match the requested ranking."
    )
    await expect(page.getByRole("alert")).toBeVisible()
    await expect(page.getByText(/inspected wallet is no longer/)).toHaveCount(0)
    await expect(
      page.getByRole("checkbox", { name: "Compare " + a.name, exact: true })
    ).toHaveCount(0)
    await button(page, "Retry").click()
    await expect(
      page.getByRole("checkbox", { name: "Compare " + a.name, exact: true })
    ).toBeVisible()
  }
})

test("explicit draft changes lead to the editor or the discard choice under reflow", async ({
  page,
}) => {
  const { data, saved } = await setup(page)
  data.drafts.push({ ...saved, id: "c73016db-a050-453d-8201-930b575c4224", name: "Other draft" })
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto("/?tool=builder")
  await page.addStyleTag({ content: "html {font-size:200%}" })
  const name = page.getByLabel("Draft name")
  const reopen = button(page, "Reopen")
  await reopen.first().click()
  await expect(name).toBeFocused()
  await expect(name).toBeInViewport()
  await expect(name).toHaveValue("Plan C")
  await name.fill("Unsent")
  await reopen.last().click()
  const keep = button(page, "Keep editing")
  await expect(keep).toBeFocused()
  await expect(keep).toBeInViewport()
  await keep.press("Enter")
  await expect(name).toBeFocused()
  await expect(name).toHaveValue("Unsent")
  await reopen.last().click()
  await button(page, "Confirm discard").click()
  await expect(name).toBeFocused()
  await expect(name).toHaveValue("Other draft")
  await button(page, "New draft").click()
  await expect(name).toBeFocused()
  await expect(name).toHaveValue("")
  await button(page, "Use wallet").first().click()
  await expect(name).toBeFocused()
  await expect(name).toBeInViewport()
})

for (const first of ["standing", "budget", "pending budget", "pending standing"]) {
  test("observation ownership across live reviews starting with " + first, async ({ page }) => {
    const { board, a, b, data } = await setup(page)
    const common = "4".repeat(64),
      fresh = "8".repeat(64)
    const { next_cursor: _, ...meta } = board
    const observed_at = board.observed_at
    let standing = common,
      decision = common,
      market = "Initial market",
      more = false,
      writes = 0,
      standingRow = a
    const pending = first.startsWith("pending")
    if (first === "pending standing") data.selections.shift()
    await page.route("**/api/explore-wallet?*", (r) =>
      r.fulfill({
        json: {
          ...meta,
          address: standingRow.address,
          observation_id: standing,
          rows: [standingRow],
          projection: standingFacts(board, standingRow, standing),
        },
      })
    )
    await page.route("**/api/selection*", (r) => {
      writes++
      return r.abort("connectionreset")
    })
    await page.route("**/api/research-shortlist", (r) => {
      const { addresses, ...plan } = r.request().postDataJSON()
      return r.fulfill({
        json: {
          ...unknownShortlist(plan, addresses.length),
          results: addresses.map((address: string, i: number) => ({
            address,
            observation_id: i === addresses.length - 1 ? decision : "9".repeat(64),
            primary_reason: "No verified activity.",
            reason_code: "missing_book",
            projection: {
              ...budgetFacts(address, observed_at, "No verified activity.", market, more),
              ...plan,
              observation_id: i === addresses.length - 1 ? decision : "9".repeat(64),
              market,
              observed_at,
              source: sampleSource,
              status: "insufficient_evidence",
              minimum_cost: null,
              reason: "No verified activity.",
            },
            status: "insufficient_evidence",
            entry_quote: null,
            reason: "No verified activity.",
            sample: {
              market,
              source: sampleSource,
              observed_at,
              sample_size: 0,
              more,
              stale: false,
              book: null,
            },
          })),
        },
      })
    })
    await page.goto("/")
    await button(page, "Show trader details").click()
    const options = button(page, "Standing & public profile")
    const review = button(page, "Review wallet standing")
    const refresh = button(page, "Refresh standing")
    const assess = button(page, "Assess budget")
    const again = button(page, "Assess again")
    const retain = button(page, "Save budget evidence")
    if (first.endsWith("standing")) {
      if (first === "standing") {
        const reads: string[] = []
        const inspector = page.getByRole("complementary")
        const retry = button(page, "Retry standing")
        const alert = inspector.getByRole("alert")
        await expect(inspector).toContainText(a.address)
        await page.route("**/api/explore-wallet?*", (route) => route.fulfill({ status: 503 }), {
          times: 1,
        })
        page.on("request", (r) => {
          const url = new URL(r.url())
          if (url.pathname.startsWith("/api/"))
            reads.push(url.pathname + (url.searchParams.get("address") ?? ""))
        })
        await options.press("Enter")
        await options.press("Space")
        await expect(options).toBeFocused()
        await expect(review).toHaveCount(0)
        expect(reads).toEqual([])
        await options.press("Enter")
        await review.press("Enter")
        await expect(alert).toBeVisible()
        await options.press("Enter")
        await expect(options).toBeFocused()
        await expect(retry).toBeEnabled()
        await expect(alert).toBeVisible()
        await expect(inspector.getByRole("button", { name: "Copy in Builder" })).toBeEnabled()
        await page
          .getByRole("button", { name: "Inspect " + b.name })
          .first()
          .click()
        await expect(inspector).toContainText(b.address)
        await expect(alert).toHaveCount(0)
        await expect(retry).toHaveCount(0)
        await expect(options).toHaveAttribute("aria-expanded", "false")
        await page
          .getByRole("button", { name: "Inspect " + a.name })
          .first()
          .click()
        await expect(inspector).toContainText(a.address)
        await retry.press("Enter")
        await expect(inspector.getByText(/PnL standing/)).toBeVisible()
        await expect(alert).toHaveCount(0)
        await expect(options).toHaveAttribute("aria-expanded", "false")
        expect(reads).toEqual(Array(2).fill("/api/explore-wallet" + a.address))
      } else {
        await options.click()
        await review.click()
      }
      await expect(refresh).toBeEnabled()
      await refresh.click()
      await expect(button(page, "Assess this wallet")).toBeEnabled()
      if (pending) {
        await button(page, "Save research").click()
        await expect(button(page, "Retry identical bookmark").first()).toBeEnabled()
        standing = fresh
        await refresh.click()
        await expect(button(page, "Assess this wallet")).toBeEnabled()
        for (const row of [a, b])
          await page.getByRole("checkbox", { name: "Compare " + row.name, exact: true }).click()
        await button(page, "Compare 2 selected traders").click()
        await button(page, "Check budget in Builder").click()
      } else await button(page, "Assess this wallet").click()
      await assess.click()
      await expect(page.getByText(/conflicts with this assessment/)).toBeVisible()
      await expect(retain).toHaveCount(0)
      decision = "6".repeat(64)
      await assess.click()
      await expect(again).toBeEnabled()
      await expect(retain).toHaveCount(1)
    } else {
      await page.getByRole("link", { name: "Builder", exact: true }).click()
      await button(page, "Reopen").click()
      await assess.click()
      await expect(retain).toBeEnabled()
      if (pending) {
        await retain.click()
        await expect(button(page, "Check saved decision")).toBeEnabled()
        decision = fresh
        await again.click()
        await expect(again).toBeEnabled()
      } else {
        market = "Substituted market"
        await again.click()
        await expect(page.getByText(/conflicts with this assessment/)).toBeVisible()
        await expect(page.getByText(/Substituted market/)).toHaveCount(0)
        await expect(page.getByText(/Initial market/)).toBeVisible()
        await expect(retain).toHaveCount(0)
        market = "Initial market"
        await again.click()
        await expect(retain).toBeEnabled()
        await expect(page.getByText(/conflicts with this assessment/)).toHaveCount(0)
        // Change only live coverage. The retained decision summary is identical.
        more = true
        await again.click()
        await expect(page.getByText(/conflicts with this assessment/)).toBeVisible()
        await expect(retain).toHaveCount(0)
        more = false
        await button(page, "Use wallet").first().click()
        await assess.click()
        await expect(page.getByText(/conflicts with this assessment/)).toBeVisible()
        await expect(retain).toHaveCount(0)
      }
      await button(page, "Back to Discovery").click()
      await options.click()
      await review.click()
      await expect(page.getByText(/conflicts with this standing/)).toBeVisible()
      await expect(button(page, "Assess this wallet")).toHaveCount(0)
      standing = "6".repeat(64)
      await button(page, "Retry standing").click()
      await expect(button(page, "Assess this wallet")).toBeEnabled()
      standingRow = { ...a, pnl: "100.00" }
      await refresh.click()
      await expect(page.getByText(/conflicts with this standing/)).toBeVisible()
      await expect(button(page, "Assess this wallet")).toHaveCount(0)
    }
    expect(writes).toBe(pending ? 1 : 0)
  })
}

test("separate run visits restore their own page, filter and row across origins", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const { a } = await setup(page)
  const rows = Array.from({ length: 24 }, (_, i) => ({
    id: "946f1b41-e9fc-4ccb-a32d-" + String(i).padStart(12, "0"),
    name: (i < 12 ? "North" : "South") + " route " + i,
    source: "public",
    leader: a.address,
    paused: false,
    gap: false,
    started_ms: 1700000000000 - i,
    last_poll_ms: null,
  }))
  const cursor = "1700000000000:" + rows[11].id
  await page.route("**/api/runs*", (route) => {
    const second = new URL(route.request().url()).searchParams.get("cursor")
    if (second) expect(second).toBe(cursor)
    return route.fulfill({
      json: {
        runs: second ? rows.slice(12) : rows.slice(0, 12),
        next_cursor: second ? null : cursor,
      },
    })
  })
  const opened: string[] = []
  await page.route("**/api/run-export?*", (route) => {
    opened.push(new URL(route.request().url()).searchParams.get("run")!)
    return route.abort()
  })
  await page.goto("/?tool=independent")
  const filter = page.getByLabel("Filter this page")
  await filter.fill("absent name")
  const empty = page.locator('[data-slot="empty"]:visible')
  await expect(empty).toContainText("No match on this page")
  await expect(empty).not.toContainText("No simulations yet")
  await button(page, "Clear filter").press("Enter")
  await expect(filter).toBeFocused()
  await page.keyboard.type("North")
  await expect(filter).toHaveValue("North")
  await expect(empty).toHaveCount(0)
  await filter.fill(rows[21].id)
  const lookup = button(page, "Open by exact run ID")
  await expect(lookup).toBeVisible()
  expect(opened).toHaveLength(0)
  await lookup.click()
  await expect.poll(() => opened).toEqual([rows[21].id])
  await button(page, "Back to simulations").click()
  await expect(lookup).toBeFocused()
  await filter.fill("North")
  const one = page.locator("#row-" + rows[10].id)
  await one.click()
  await expect(button(page, "Back to simulations")).toBeVisible()
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await page.getByLabel("Draft name").fill("Kept change")
  await page.getByRole("link", { name: "Independent", exact: true }).click()
  await button(page, "Next page").click()
  await filter.fill("South")
  const two = page.locator("#row-" + rows[21].id)
  await expect(two).not.toBeInViewport()
  await two.click()
  await expect(button(page, "Back to simulations")).toBeVisible()
  await page.goBack()
  await expect(filter).toHaveValue("South")
  await expect(two).toBeFocused()
  await expect(two).toBeInViewport()
  const y = await page.evaluate(() => window.scrollY)
  expect(y).toBeGreaterThan(0)
  await page.goBack()
  await expect(page.getByLabel("Draft name")).toHaveValue("Kept change")
  await page.goBack()
  await expect(button(page, "Back to simulations")).toBeVisible()
  await page.goBack()
  await expect(filter).toHaveValue("North")
  await expect(one).toBeFocused()
  await expect(one).toBeInViewport()
  for (let n = 0; n < 3; n++) await page.goForward()
  await expect(filter).toHaveValue("South")
  await expect(two).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(y)
  await page.goForward()
  await expect.poll(() => opened.at(-1)).toBe(rows[21].id)
  expect(
    await page.evaluate(() =>
      JSON.stringify([history.state, location.href, sessionStorage, localStorage])
    )
  ).not.toMatch(/Kept change|South|946f1b41/)
})

test("Builder handoffs expire as whole visits without losing the live edit", async ({ page }) => {
  test.setTimeout(80000)
  const { a, b, writes } = await setup(page)
  await page.goto("/")
  for (let i = 0; i < 11; i++) {
    if (i > 0) {
      await page.getByRole("link", { name: "Settings", exact: true }).click()
      await page.getByRole("link", { name: "Discovery", exact: true }).click()
    }
    if (i > 0)
      await page
        .getByRole("checkbox", { name: "Compare " + (i % 2 ? a : b).name, exact: true })
        .uncheck()
    await page
      .getByRole("checkbox", { name: "Compare " + (i % 2 ? b : a).name, exact: true })
      .check()
    await button(page, "Compare 1 selected trader").click()
    await button(page, "Check budget in Builder").click()
    if (i === 0) await page.getByLabel("Draft name").fill("Never evict this edit")
    await expect(page.getByRole("article")).toContainText((i % 2 ? b : a).address)
  }
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await page.getByRole("link", { name: "Discovery", exact: true }).click()
  // The first Builder is now 32 visits back. The second is still inside the bound.
  await page.evaluate(() => history.go(-29))
  await expect(page.getByRole("article")).toContainText(b.address)
  await page.evaluate(() => history.go(-3))
  await expect(page.getByText(/selection is unavailable/i)).toBeVisible()
  await expect(page.getByRole("article")).toHaveCount(0)
  await expect(page.getByLabel("Draft name")).toHaveValue("Never evict this edit")
  await expect(button(page, "Assess budget")).toBeDisabled()
  expect(writes).toHaveLength(0)
})

for (const [count, per] of [
  [4, 2],
  [80, 16],
])
  test("Builder mounts only visible links across " + count + " drafts", async ({ page }) => {
    const { data, writes } = await setup(page)
    const draft = data.drafts[0]
    data.drafts = Array.from({ length: count }, (_, i) => ({
      ...draft,
      id: "08000000-1234-4555-8000-" + String(i).padStart(12, "0"),
      name: "Strategy " + (i + 1),
      revision: per,
    }))
    data.linked_runs = Array.from({ length: per }, (_, n) =>
      data.drafts.map((d, i) => ({
        draft_id: d.id,
        draft_revision: per - n,
        name: d.name,
        address: d.address,
        run_id: "50000000-1234-4555-9000-" + String(i * per + n).padStart(12, "0"),
        source: n % 2 ? ("replay" as const) : ("public" as const),
        start_ms: 1797206200000 - n,
      }))
    ).flat()
    const reads: string[] = []
    page.on("request", (r) => {
      if (r.url().includes("/api/")) reads.push(new URL(r.url()).pathname)
    })
    await page.goto("/?tool=builder")
    const links = page.locator("[id^='linked-']")
    await expect(links).toHaveCount(count)
    const row = page.getByRole("group", { name: new RegExp(data.drafts[1].id) })
    await row.getByText("Reopen").click()
    await page.getByLabel("Draft name").fill("Unsaved benchmark")
    await row.getByText("All linked runs (" + per + ")").click()
    const expected = data.linked_runs.filter((r) => r.draft_id === data.drafts[1].id)
    const within = row.locator("[id^='linked-']")
    expect(await within.evaluateAll((nodes) => nodes.map((el) => el.id))).toEqual(
      expected.map((r) => "linked-" + r.run_id)
    )
    await expect(within).toHaveText(
      expected.map((r) => "View Shadow · revision " + r.draft_revision + " · " + r.source)
    )
    await expect(links).toHaveCount(per + count - 1)
    await row.getByText("Show latest only").click()
    await expect(links).toHaveCount(count)
    await expect(within).toHaveAttribute("id", "linked-" + expected[0].run_id)
    await expect(page.getByLabel("Draft name")).toHaveValue("Unsaved benchmark")
    await row.getByText("All linked runs (" + per + ")").click()
    await expect(links).toHaveCount(per + count - 1)
    expect(await within.evaluateAll((nodes) => nodes.map((el) => el.id))).toEqual(
      expected.map((r) => "linked-" + r.run_id)
    )
    await expect(page.getByLabel("Draft name")).toHaveValue("Unsaved benchmark")
    await page.getByRole("link", { name: "Settings", exact: true }).click()
    await page.getByRole("link", { name: "Builder", exact: true }).click()
    await expect(links).toHaveCount(per + count - 1)
    await expect(page.getByLabel("Draft name")).toHaveValue("Unsaved benchmark")
    expect(reads).toEqual(["/api/workspace"])
    expect(writes).toEqual([])
  })

test("a missing release chunk leaves the current edit and other destinations usable", async ({
  page,
}) => {
  const { writes } = await setup(page)
  let documents = 0
  page.on("request", (r) => {
    if (r.resourceType() === "document") documents++
  })
  await page.goto("/?tool=builder")
  await button(page, "Reopen").click()
  await page.getByLabel("Draft name").fill("Unsaved in original tab")
  const missing: string[] = []
  await page.route(
    /\/assets\/[^/]+\.js$/,
    async (route) => {
      missing.push(route.request().url())
      await route.fulfill({
        status: 404,
        contentType: "text/plain",
        body: "Asset is no longer available",
      })
    },
    { times: 1 }
  )
  await page.getByRole("link", { name: "Operations", exact: true }).click()
  const failure = page.getByText(/This view could not open/)
  await expect(failure).toBeVisible()
  expect(missing).toHaveLength(1)
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible()
  await expect(failure).toHaveCount(0)
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await expect(page.getByLabel("Draft name")).toHaveValue("Unsaved in original tab")
  expect(documents).toBe(1)
  expect(writes).toEqual([])
})

for (const budget of ["50.00", "80.00"])
  test("old form keeps its original base after restore at " + budget, async ({ page }) => {
    const { saved, data, writes } = await setup(page)
    saved.revision = 2
    const name = page.getByLabel("Draft name")
    await page.goto("/?tool=builder")
    await button(page, "Reopen").click()
    await name.fill("Rename only")
    await page.getByRole("combobox", { name: "Copy size" }).click()
    await page.getByRole("option", { name: "Percentage of trader shares" }).click()
    if (budget === "50.00") {
      await button(page, "Advanced · Entry rules and protection").click()
      await button(page, "Customize this draft").click()
      await button(page, "Which buys to copy").click()
      await page.getByLabel("Maximum · USD/share", { exact: true }).fill("0.40")
      await expect(button(page, "Edit price ceiling")).toBeVisible()
    } else await expect(page.locator("#example-result")).toContainText("Would copy")
    const current = {
      ...saved,
      budget_usd: budget,
      edit_base: "0".repeat(64),
      terms_id: budget === "50.00" ? saved.terms_id : "1".repeat(64),
    }
    const bases: string[] = []
    await page.route("**/api/preview", (route) => {
      const body = route.request().postDataJSON()
      bases.push(body.edit_base)
      if (body.edit_base === current.edit_base) return route.fallback()
      data.drafts = [current]
      const json = rejection("preview", "Review the saved draft.")
      return route.fulfill({
        status: 409,
        headers: { "X-PolySia-Reference": json.diagnostic.reference },
        json,
      })
    })
    await button(page, "Preview draft").click()
    await expect(page.getByText(/Editing authority changed/)).toContainText(budget)
    await expect(page.locator("#example-result")).toHaveCount(0)
    await expect(button(page, "Edit price ceiling")).toHaveCount(0)
    await button(page, "Compare saved draft").click()
    await expect(button(page, "Review saved version")).toBeFocused()
    await expect(name).toHaveValue("Rename only")
    expect(writes).toEqual([])
    await expect(button(page, "Combine independent changes")).toHaveCount(0)
    await expect(button(page, "Save inactive draft")).toBeDisabled()
    await button(page, "Review saved version").click()
    await button(page, "Keep editing").click()
    await expect(name).toHaveValue("Rename only")
    await button(page, "Review saved version").click()
    await button(page, "Confirm discard").click()
    await expect(name).toHaveValue(current.name)
    await expect(name).toBeFocused()
    await expect(button(page, "Save inactive draft")).toBeDisabled()
    await name.fill("Rename only")
    await button(page, "Preview draft").click()
    await button(page, "Save inactive draft").click()
    await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
    expect(writes).toMatchObject([
      { name: "Rename only", budget_usd: budget, edit_base: current.edit_base, revision: 2 },
    ])
    expect(bases).toEqual([saved.edit_base, current.edit_base])
    await page.unroute("**/api/preview")
    await name.fill("Unsent after restore")
    await button(page, "Preview draft").click()
    const commit = button(page, "Save inactive draft")
    await expect(commit).toBeEnabled()
    const held = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    let returns = 0
    await page.route("**/api/workspace", async (r) => {
      returns++
      if (returns === 1) {
        started.resolve()
        await held.promise
      }
      if (returns === 2) return r.fulfill({ status: 403, body: "Denied" })
      return r.fallback()
    })
    const suspend = () =>
      page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))
      })
    const restore = () =>
      page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
        window.dispatchEvent(new Event("visibilitychange"))
        window.dispatchEvent(new Event("online"))
      })
    const reconnect = budget === "50.00"
    if (reconnect) {
      await page.getByRole("link", { name: "Research library", exact: true }).click()
      await page.context().setOffline(true)
    } else await suspend()
    data.drafts[0] = {
      ...data.drafts[0],
      revision: 4,
      name: "Another tab",
      edit_base: "4".repeat(64),
      terms_id: "4".repeat(64),
    }
    if (reconnect) await page.context().setOffline(false)
    else await restore()
    try {
      await started.promise
      if (reconnect) await page.goBack()
      await expect(page.getByText(/Checking workspace access/)).toBeVisible()
      await expect(commit).toHaveCount(0)
      await expect(name).toHaveCount(0)
      expect(returns).toBe(1)
      expect(writes).toHaveLength(1)
    } finally {
      held.resolve()
    }
    await expect(name).toHaveValue("Unsent after restore")
    await expect(commit).toBeDisabled()
    await expect(page.getByText(/Another tab/).first()).toBeVisible()
    await suspend()
    await restore()
    await expect(page.getByText(/Your review is hidden/)).toBeVisible()
    await expect(name).toHaveCount(0)
    await expect(page.getByText(/Another tab/)).toHaveCount(0)
    expect(returns).toBe(2)
    expect(writes).toHaveLength(1)
    await button(page, "Retry").click()
    await expect(name).toHaveValue("Unsent after restore")
    await expect(commit).toBeDisabled()
    expect(returns).toBe(3)
    expect(writes).toHaveLength(1)
  })

test("saved research and a watch pass the same original evidence to Builder", async ({ page }) => {
  const { data, a, board, assessed } = await setup(page)
  const record = data.selections[0]
  const { source, period, category, sort, observed_at, provider_at, stale } = record.evidence
  const expected = {
    address: a.address,
    source,
    period,
    category,
    sort,
    observed_at,
    provider_at,
    stale,
  }
  expect(savedTarget(record)).toEqual({ origin: "Saved research", picks: [expected] })
  // Boards support volume. The current saved standing producer captures PnL ranks only.
  const volume = {
    ...board,
    sort: "volume" as const,
    provider_at: "2026-12-01T01:02:03.004Z",
    stale: true,
  }
  expect(researchPick(a.address, volume)).toEqual({
    ...expected,
    source: board.source,
    sort: "volume",
    provider_at: volume.provider_at,
    stale: true,
  })
  const watch = {
    address: a.address,
    id: "0c121d82-1341-4ccd-a1af-83444592afdd",
    revision: 1,
    label: "Public scope",
  }
  await page.route("**/api/watched", (r) => r.fulfill({ json: { wallets: [watch] } }))
  const unavailable = { unavailable: true, temporary: true }
  await page.route("**/api/watch-view?*", (r) =>
    r.fulfill({ json: { ...watch, portfolio: unavailable, positions: unavailable } })
  )
  let evidence
  for (const tool of ["library", "wallets"]) {
    await page.goto("/?tool=" + tool)
    const library = tool === "library"
    if (library)
      await page
        .locator('[data-slot="collapsible-trigger"]')
        .filter({ hasText: a.name })
        .first()
        .click()
    else await page.getByText("Public scope", { exact: true }).click()
    if (library) {
      await page.getByRole("textbox", { name: "Filter saved research" }).fill(a.address)
      await button(page, "Add note").press("Enter")
      await expect(page.getByLabel("Private note")).toBeFocused()
      await page.getByLabel("Private note").fill("Recheck weekly volume")
    }
    const handoff = button(page, library ? "Assess in Builder" : "Assess saved match in Builder")
    await expect(handoff).toBeVisible()
    const baseline = await handoff.evaluate((el) => getComputedStyle(el).borderRadius)
    const heading = page.getByRole("heading", { level: 1 })
    const color = await heading.evaluate((el) => getComputedStyle(el).color)
    const style = await page.addStyleTag({ content: ":root { --part-control-curve: 19px; }" })
    expect(baseline).not.toBe("19px")
    await expect(handoff).toHaveCSS("border-radius", "19px")
    await expect(heading).toHaveCSS("color", color)
    await expect(page.getByRole("button", { name: /^Switch to (light|dark) mode$/ })).toHaveCSS(
      "border-radius",
      "19px"
    )
    await expect(page.getByRole("combobox", { name: /appearance/i })).toHaveCount(0)
    await style.evaluate((el) => el.parentNode?.removeChild(el))
    await expect(handoff).toHaveCSS("border-radius", baseline)
    await handoff.click()
    await expect(page.getByText("From saved research", { exact: true })).toBeVisible()
    const article = page.getByRole("article").filter({ hasText: a.address })
    await expect(page.getByRole("group", { name: "Assessment 1", exact: true })).toContainText(
      "No provider timestamp"
    )
    await expect(article).toContainText("No provider timestamp")
    await expect(article).not.toContainText("Provider unavailable")
    await expect(article).toContainText([source, category, period, sort].join(" · "))
    const provenance = await article.getByText(source, { exact: false }).first().innerText()
    if (library) evidence = provenance
    else expect(provenance).toEqual(evidence)
    expect(assessed).toEqual([])
    expect(page.url()).not.toContain(a.address)
    if (library) {
      await button(page, "Back to Library").press("Enter")
      await expect(handoff).toBeFocused()
      await expect(page.getByLabel("Private note")).toHaveValue("Recheck weekly volume")
      await expect(page.getByRole("textbox", { name: "Filter saved research" })).toHaveValue(
        a.address
      )
    }
  }
})
