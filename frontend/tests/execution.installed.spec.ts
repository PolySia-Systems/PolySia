import { test, expect } from "@playwright/test"
import { execFileSync } from "node:child_process"

test("one reviewed revision survives a lost reply, pause, independent readback and partial fill", async ({
  page,
}) => {
  test.setTimeout(120000)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const desk = page.getByRole("region", { name: "Account orders" })
  const requests: string[] = []
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/")
  const code = page.getByLabel("One-time owner code")
  await code.waitFor()
  const [, token] = execFileSync(
    "docker",
    ["exec", process.env.POLYSIA_TEST_FIXTURE!, "python", "-m", "polysia.api.owner", "issue"],
    { encoding: "utf8", timeout: 20000 }
  )
    .trim()
    .split(" ")
  await code.fill(token)
  await button("Sign in").click()
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  await button("Check account access").click()
  await expect(desk).toBeVisible()
  await expect(desk.getByRole("article")).toHaveCount(0)
  const approve = button("Approve order")
  const review = button("Review manual buy")
  await page.getByLabel("Nominal shares").fill("4")
  await page.getByLabel("Limit per share").fill("0.50")
  const cap = page.getByLabel("Maximum debit in pUSD", { exact: true })
  await cap.fill("2.02")
  await review.click()
  await expect(approve).toBeEnabled()
  await cap.fill("2.00")
  await expect(approve).toHaveCount(0)
  await review.click()
  await expect(page.getByText(/Review refused/)).toBeVisible()
  await cap.fill("2.02")
  await review.click()
  await expect(desk).toContainText("Signed spend 2.")
  const lost = Promise.withResolvers<void>()
  await page.route("**/api/order-approve", async (route) => {
    const intent = route.request().postDataJSON().intent
    requests.push(intent)
    const result = await route.fetch({ maxRetries: 0 })
    expect(result.status()).toBe(200)
    expect((await result.json()).records[0].intent).toBe(intent)
    await route.abort("connectionreset")
    lost.resolve()
  })
  await approve.click()
  await lost.promise
  await expect(desk.getByRole("article")).toContainText(requests[0], { timeout: 15000 })
  await expect(desk).toContainText("Order status unknown", { timeout: 15000 })
  await button("Pause account increases").click()
  await expect(desk).toContainText("Account increases paused")
  await button("Check order status").click()
  await expect(desk).toContainText("settled · 2 shares")
  await expect(desk).toContainText("Cost 1.005")
  await expect(desk).toContainText(/closed · Reserved 0/)
  await desk.getByText("Decision timing and price", { exact: true }).click()
  await expect(desk).toContainText("The exact outbound time is unknown")
  await expect(desk).toContainText(/Posted 2(?:\.0+)? shares · Weighted price 0\.5/)
  await expect(desk).toContainText(/Fees 0\.005/)
  await expect(review).toBeDisabled()
  await button("Stop account").click()
  await expect(desk).toContainText("Account stopped")
  await expect(desk.getByRole("article")).toHaveCount(1)
  expect(requests).toHaveLength(1)
})
