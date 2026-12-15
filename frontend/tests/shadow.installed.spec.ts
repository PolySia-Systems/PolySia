import { test, expect } from "@playwright/test"
import { AxeBuilder } from "@axe-core/playwright"

test("saved work, frozen cash decision and both interrupted activations", async ({ page }) => {
  expect(process.env.POLYSIA_TEST_EFFECTS).toBe("1")
  const primary = "550abb4a-116e-49b6-9f8b-b47e7987e921"
  const other = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
  const row = (id: string) => page.locator("#saved-drafts > div").filter({ hasText: id })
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
  await button("Builder").click()
  await row(primary).getByText("Reopen").click()
  await page.getByLabel("Draft name").fill("PRIVATE-TEST-MARKER")
  const link = row(primary).getByRole("button", { name: /View Shadow/ })
  for (const width of [1440, 390, 375, 320, 1024]) {
    await page.setViewportSize({ width, height: width === 1024 ? 768 : 900 })
    await link.press("Enter")
    await expect(page.getByRole("heading", { name: /Harbor.*Frozen revision 1/ })).toBeVisible()
    await expect(page.getByText("2.000400", { exact: true })).toBeVisible()
    await expect(
      page.getByText("4.00 USD", { exact: true }).filter({ visible: true })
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
    if (width === 1440 || width === 375) {
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze()
        ).violations
      ).toEqual([])
    }
    await button("Back to Builder").click()
    await expect(link).toBeFocused()
    await expect(page.getByLabel("Draft name")).toHaveValue("PRIVATE-TEST-MARKER")
  }
  expect(writes).toEqual([])
  for (const [id, label, monitor] of [
    [other, "Create Shadow simulation", "Monitoring off"],
    [primary, "Find existing simulation", "Monitoring enabled"],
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

test("retain verified cash and focus when evidence, dates or the connection fail", async ({
  page,
}) => {
  const workspace = await (await page.request.get("/api/workspace")).json()
  const run = workspace.linked_runs.find(
    (link: { draft_id: string }) => link.draft_id === "550abb4a-116e-49b6-9f8b-b47e7987e921"
  ).run_id
  await page.goto("/")
  await page.getByRole("button", { name: "Independent", exact: true }).click()
  const filter = page.getByLabel("Filter this page")
  await filter.fill(run)
  const open = page.locator("#row-" + run)
  await open.click()
  await expect(page).toHaveTitle("Independent · PolySia")
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const cash = page.getByText("2.000400", { exact: true })
  await expect(cash).toBeVisible()
  for (const field of ["draft", "amount"]) {
    await page.route(
      "**/api/run-export?*",
      async (route) => {
        const json = await (await route.fetch()).json()
        if (field === "draft") json.config.draft.id = "1688a5f4-665b-44b5-bcdf-1e4fd5de40aa"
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
    await button("Retry").click()
    await expect(page.getByText(/Showing the last verified page/)).toHaveCount(0)
  }
  await page.setViewportSize({ width: 375, height: 812 })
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
  await button("Show period").click()
  await expect(page.getByText(/No journal entries/)).toBeVisible()
  await expect(from).toHaveValue("2026-12-14")
  await button("Lifetime").click()
  await button("Back to simulations").click()
  await expect(filter).toHaveValue(run)
  await expect(open).toBeFocused()
  await expect(open).toBeInViewport()
})
