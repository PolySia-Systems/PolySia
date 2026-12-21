import rules from "../src/generated/entry.json" with { type: "json" }
import { sample, unknownShortlist, standingFacts, rejection } from "./observations.ts"
import { test, expect } from "@playwright/test"
import { AxeBuilder } from "@axe-core/playwright"
import type { WorkspaceResponse as Workspace } from "../src/generated/api/types.gen.ts"
import type { ExploreBoardResponse as Board } from "../src/generated/api/types.gen.ts"
import type { DraftData as Draft } from "../src/generated/api/types.gen.ts"

// Deliberately isolated browser controls. Intercept every internal route, never claim storage effects here.
test("ordered cross-page picks, explicit standing, denied save and lost reply UI", async ({
  page,
  context,
}, info) => {
  const snapshot: Workspace = await (await page.request.get(sample + "/api/workspace")).json()
  const pages: Board[] = []
  let writes = 0,
    assessments = 0
  let standingReads = 0,
    bookmarks = 0
  const assessmentHeld = Promise.withResolvers<void>()
  const digest = "0".repeat(64)
  const preview = "Synthetic preview. Inactive Predictions draft only."
  await page.route("**/api/**", async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    switch (url.pathname) {
      case "/api/explore-board": {
        const page: Board = await (
          await route.fetch({ url: sample + url.pathname + url.search })
        ).json()
        if (url.searchParams.has("cursor")) page.observed_at = "2026-12-13T14:33:19.001002+00:00"
        pages.push(page)
        return route.fulfill({ json: page })
      }
      case "/api/entry-example":
        return route.continue()
      case "/api/workspace":
        return route.fulfill({ json: snapshot })
      case "/api/explore-wallet": {
        const { next_cursor: _, ...standing } = pages[0]
        const wallet = pages[0].rows[standingReads++ === 0 ? 2 : 0]
        const id = wallet === pages[0].rows[2] ? "1".repeat(64) : digest
        expect(url.searchParams.get("address")).toBe(wallet.address)
        return route.fulfill({
          json: {
            ...standing,
            rows: [wallet],
            projection: standingFacts(pages[0], wallet, id),
            address: wallet.address,
            observation_id: id,
          },
        })
      }
      case "/api/selection": {
        const index = bookmarks++ === 0 ? 2 : 0
        const { address, name } = pages[0].rows[index]
        const id = index ? "1".repeat(64) : digest
        expect(req.postDataJSON()).toEqual({
          address,
          family: "predictions",
          period: "week",
          category: "overall",
          observation_id: id,
        })
        const receipt = {
          address,
          name,
          revision: 1,
          visible: true,
          family: "predictions" as const,
        }
        snapshot.selections.push({
          ...receipt,
          note: "",
          label: "",
          saved_at: pages[0].observed_at,
          evidence: standingFacts(pages[0], pages[0].rows[index], id),
        })
        return route.fulfill({ json: receipt })
      }
      case "/api/research-shortlist": {
        assessments++
        await assessmentHeld.promise
        expect(req.headers()["x-polysia-entry-illustrations"]).toBe("1")
        const addresses = [pages[0].rows[0].address, pages[1].rows.at(-1)!.address]
        const plan = { budget_usd: "50.00", entry_usd: "5.00", policy: "hold_to_resolution" }
        expect(req.postDataJSON()).toEqual({ addresses, ...plan })
        return route.fulfill({
          json: {
            ...unknownShortlist(
              plan,
              addresses.length,
              "Only your selected Predictions wallets were assessed."
            ),
            results: addresses.map((address) => ({
              address,
              observation_id: null,
              projection: null,
              primary_reason: "No verified activity in this sample.",
              reason_code: "unavailable",
              status: "insufficient_evidence",
              entry_quote: null,
              sample: null,
              reason: "No verified activity in this sample.",
            })),
          },
        })
      }
      case "/api/preview":
        return route.fulfill({
          json: {
            preview,
            base: req.postDataJSON(),
            rules: rules.reviews[req.postDataJSON().policy as keyof typeof rules.reviews],
            terms_id: "a".repeat(64),
            review: "c".repeat(64),
            save_reference: "d".repeat(64),
            activation_review: null,
          },
        })
      case "/api/draft": {
        writes++
        if (writes === 1) {
          const json = rejection("draft", "Secret provider text must not appear")
          return route.fulfill({
            status: 403,
            headers: { "X-PolySia-Reference": json.diagnostic.reference },
            json,
          })
        }
        const input: Draft["body"] = req.postDataJSON()
        expect(input.address).toBe(pages[0].rows[0].address)
        expect(input.revision).toBe(0)
        const { review, ...fields } = input
        expect(review).toBe("c".repeat(64))
        snapshot.drafts.push({
          ...fields,
          revision: 1,
          edit_base: "e".repeat(64),
          preview,
          terms_id: "a".repeat(64),
        })
        return route.abort("connectionreset")
      }
      default:
        throw Error("Unexpected API dispatch")
    }
  })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await page.goto("/")
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole("button", { name: /Inspect Quasar/ }).click()
  const tryBuy = button("Try in Builder")
  await tryBuy.press("Enter")
  await expect(button("Review ranking to save")).toBeVisible()
  await page.goBack()
  await expect(tryBuy).toBeFocused()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole("button", { name: /Inspect Quasar/ }).click()
  await tryBuy.press("Enter")
  await button("Review ranking to save").press("Enter")
  const standing = button("Review wallet standing")
  await expect(standing).toBeFocused()
  await expect(standing).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole("dialog")).toContainText(pages[0].rows[2].address)
  expect([standingReads, bookmarks, assessments]).toEqual([0, 0, 0])
  await standing.press("Enter")
  const bookmark = button("Save research")
  await expect(bookmark).toBeFocused()
  await expect(bookmark).toBeInViewport({ ratio: 1 })
  expect([standingReads, bookmarks]).toEqual([1, 0])
  await bookmark.press("Enter")
  await expect(page.getByRole("dialog")).toContainText("Saved research verified")
  expect([standingReads, bookmarks, assessments, writes]).toEqual([1, 1, 0, 0])
  await button("Back to rankings").click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.getByRole("checkbox", { name: "Compare Northstar" }).click()
  await button("Next page").click()
  await page.getByRole("checkbox", { name: "Compare Nadir" }).click()
  await page.getByRole("button", { name: /Rank by Volume/ }).click()
  await expect(page.getByRole("table").getByRole("row").nth(1)).toContainText("meridian.eth")
  await page.goBack()
  await button("Compare 2 selected traders").click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Observed at different times")
  const first = dialog.getByRole("listitem", { name: "Northstar" })
  await first.getByRole("button", { name: "Review wallet standing" }).click()
  await first.getByRole("button", { name: "Save research" }).click()
  await expect(first).toContainText("Saved research verified")
  await dialog.getByRole("button", { name: "Check budget in Builder" }).click()
  await expect(page.getByRole("heading", { name: "Strategy Builder" })).toBeVisible()
  const action = button("Assess budget")
  const effect = page.locator("#assessment-effect")
  await expect(page.getByText("From comparison")).toBeVisible()
  await expect(page.getByText(/Assessing/)).toHaveCount(0)
  expect(assessments).toBe(0)
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => document.fonts.ready)
    await expect(effect).toHaveText("Records a sample. No cash is reserved.")
    for (const node of [action, effect]) {
      await expect(node).toBeInViewport({ ratio: 1 })
      expect(
        await node.evaluate((element) => {
          const { left, top, width, height } = element.getBoundingClientRect()
          return (
            scrollY === 0 &&
            element.contains(document.elementFromPoint(left + width / 2, top + height / 2))
          )
        })
      ).toBe(true)
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 })
  await context.setOffline(true)
  await button("Assess budget").click()
  await expect(page.getByRole("alert")).toContainText("Offline")
  await expect(page.getByText(/Assessing/)).toHaveCount(0)
  await context.setOffline(false)
  await expect(button("Assess budget")).toBeEnabled()
  expect(assessments).toBe(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await button("Assess budget").press("Enter")
  const answer = page.locator("#assessment-answer")
  try {
    await expect(answer).toBeFocused()
    await expect(answer).toBeInViewport({ ratio: 1 })
    await expect(button("Assessing…")).toBeDisabled()
    await expect.poll(() => assessments).toBe(1)
  } finally {
    assessmentHeld.resolve()
  }
  await expect(
    page.getByRole("status").filter({ hasText: "2 insufficient evidence" })
  ).toBeVisible()
  await expect(answer).toBeFocused()
  await expect(answer).toBeInViewport({ ratio: 1 })
  const counts = answer.getByText(/0 observed fit.*2 insufficient evidence/)
  expect(
    await counts.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    })
  ).toBe(true)
  expect(assessments).toBe(1)
  await page.setViewportSize({ width: 1280, height: 720 })
  await button("Use for draft").first().click()
  await page.getByLabel("Draft name").fill("Synthetic plan")
  await button("Preview draft").click()
  await expect(page.locator("#preview-answer")).toContainText("Fee 1%")
  await button("Save inactive draft").click()
  await expect(page.getByRole("alert")).toContainText("Access denied")
  await expect(page.getByText(/Secret provider/)).toHaveCount(0)
  expect(snapshot.drafts).toHaveLength(0)
  await button("Save inactive draft").click()
  await expect(
    page.getByRole("status").filter({ hasText: "Readback found the exact inactive draft" })
  ).toBeVisible()
  expect(writes).toBe(2)
  await page.screenshot({
    path: info.outputPath("readback.png"),
    fullPage: true,
    animations: "disabled",
  })
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()
  expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ colorScheme: "dark" })
  await expect(page.locator("html")).toHaveCSS("color-scheme", "dark")
  await page.screenshot({
    path: info.outputPath("mobile.png"),
    fullPage: true,
    animations: "disabled",
  })
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  ).toBeLessThanOrEqual(1)
  await page.reload()
  await button("Reopen").click()
  await expect(page.getByLabel("Draft name")).toHaveValue("Synthetic plan")
  expect(writes).toBe(2)
})
