import rules from "../src/generated/entry.json" with { type: "json" }
import { standingFacts, rejection } from "./observations.ts"
import { test, expect } from "@playwright/test"
import { AxeBuilder } from "@axe-core/playwright"
import type { WorkspaceResponse as Workspace } from "../src/generated/api/types.gen.ts"
import type { ExploreBoardResponse as Board } from "../src/generated/api/types.gen.ts"
import type { DraftData as Draft } from "../src/generated/api/types.gen.ts"

const sample = "http://127.0.0.1:18791"
// Deliberately isolated browser controls. Intercept every internal route, never claim storage effects here.
test("ordered cross-page picks, explicit standing, denied save and lost reply UI", async ({
  page,
  context,
}, info) => {
  const snapshot: Workspace = await (await page.request.get(sample + "/api/workspace")).json()
  const pages: Board[] = []
  let writes = 0,
    assessments = 0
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
        const wallet = pages[0].rows[0]
        expect(url.searchParams.get("address")).toBe(wallet.address)
        return route.fulfill({
          json: {
            ...standing,
            source: "Polymarket Predictions Data API v2",
            rows: [wallet],
            projection: standingFacts(pages[0], wallet, digest),
            address: wallet.address,
            observation_id: digest,
          },
        })
      }
      case "/api/selection": {
        const { address, name, ...row } = pages[0].rows[0]
        expect(req.postDataJSON()).toEqual({
          address,
          family: "predictions",
          period: "week",
          category: "overall",
          observation_id: digest,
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
          evidence: {
            ...standingFacts(pages[0], pages[0].rows[0], digest),
            address,
            name,
            ...row,
            period: "week",
            source: "Polymarket Predictions Data API v2",
            definitions: pages[0].definitions,
            sort: "pnl",
            standing_scope: { family: "predictions", category: "overall", metric: "pnl_rank" },
            standing_available: true,
            standing_stale: false,
            standing_observed_at: pages[0].observed_at,
            category: pages[0].category,
            provider_at: pages[0].provider_at,
            stale: false,
            observed_at: pages[0].observed_at,
            observation_id: digest,
          },
        })
        return route.fulfill({ json: receipt })
      }
      case "/api/research-shortlist": {
        assessments++
        expect(req.headers()["x-polysia-entry-illustrations"]).toBe("1")
        const addresses = [pages[0].rows[0].address, pages[1].rows.at(-1)!.address]
        const plan = { budget_usd: "50.00", entry_usd: "5.00", policy: "hold_to_resolution" }
        expect(req.postDataJSON()).toEqual({ addresses, ...plan })
        return route.fulfill({
          json: {
            ...plan,
            considered: 2,
            eligible: 0,
            excluded: 0,
            unknown: 2,
            universe: "Only your selected Predictions wallets were assessed.",
            entry_capacity: {
              basis: "initial_budget",
              spendable_usd: "50.00",
              entry_usd: "5.00",
              cash_allowances: 10,
              remaining_approvals: 64,
              hold: null,
              full_allowance_entries: 10,
            },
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
  await page.getByRole("checkbox", { name: "Compare Northstar" }).click()
  await button("Next page").click()
  await page.getByRole("checkbox", { name: "Compare Nadir" }).click()
  await page.getByRole("button", { name: /Rank by Volume/ }).click()
  await expect(page.getByRole("table").getByRole("row").nth(1)).toContainText("meridian.eth")
  await page.goBack()
  await button("Compare 2 selected traders").click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText("Observed at different times")
  const first = dialog.locator("section").filter({ hasText: "Northstar" })
  await first.getByRole("button", { name: "Review wallet standing" }).click()
  await first.getByRole("button", { name: "Save research" }).click()
  await expect(first).toContainText("Saved research verified")
  await dialog.getByRole("button", { name: "Check budget in Builder" }).click()
  await expect(page.getByRole("heading", { name: "Strategy Builder" })).toBeVisible()
  await context.setOffline(true)
  await button("Assess budget").click()
  await expect(page.getByRole("alert")).toContainText("Offline")
  await context.setOffline(false)
  await expect(button("Assess budget")).toBeEnabled()
  expect(assessments).toBe(0)
  await button("Assess budget").click()
  await expect(
    page.getByRole("status").filter({ hasText: "2 insufficient evidence" })
  ).toBeVisible()
  expect(assessments).toBe(1)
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
