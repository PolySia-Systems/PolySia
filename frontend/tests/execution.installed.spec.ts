import { test, expect } from "@playwright/test"
import { execFileSync } from "node:child_process"

test("one reviewed revision survives a lost reply, pause, independent readback and partial fill", async ({
  page,
}) => {
  const id = process.env.POLYSIA_TEST_FIXTURE!
  const inspect = (target: string, operation: string) =>
    JSON.parse(
      execFileSync(
        "docker",
        [
          "exec",
          id,
          "python",
          "-m",
          "polysia.execution_operator",
          "inspect",
          "--target",
          target,
          "--operation",
          operation,
          "--json",
        ],
        { encoding: "utf8", timeout: 15000 }
      )
    )
  const actions: string[] = []
  const attempts: string[] = []
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const activity = page.getByRole("region", { name: "Strategy activity" })
  const start = activity.getByRole("button", { name: /^Review isolated buy/ })
  const review = activity.getByRole("region", { name: "Isolated order review" })
  page.on("request", (r) => {
    if (r.url().endsWith("/api/account-command")) {
      const body = r.postDataJSON()
      actions.push(body.action)
      if (body.action === "reconcile") attempts.push(body.operation)
    }
  })
  const before = await (await page.request.get("/api/workspace")).json()
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/")
  await button("Wallets").click()
  await button("Connect account").click()
  await expect(activity).toContainText("2.777500 pUSD still reserved")
  await button("Cancel queued entry").press("Enter")
  await expect(activity).toContainText("Cancelled before dispatch")
  await expect(activity).toContainText("Verified by account readback · cancel")
  await expect(button("Cancel queued entry")).toHaveCount(0)
  await expect(activity).toContainText("0 pUSD committed")
  await expect(start).toContainText("Interval · Percentage of trader shares r1")
  await start.click()
  await expect(review).toContainText("Maximum 2.777500 pUSD")
  await page.setViewportSize({ width: 390, height: 844 })
  await button("Cancel review").click()
  await expect(review).toHaveCount(0)
  expect(actions).toEqual(["cancel"])
  await start.click()
  await expect(review).toContainText("Buy 5.50 shares")
  const lost = page.waitForResponse((r) => r.url().endsWith("/api/account-command"))
  await button("Confirm one isolated buy").click()
  expect((await lost).status()).toBe(503)
  await expect(activity).toContainText("Delivery unknown")
  await expect(activity).toContainText("Engine cancelled the immediate order")
  await expect(button("Cancel queued entry")).toHaveCount(0)
  await expect(button("Review isolated reduction")).toHaveCount(0)
  await expect(activity).toContainText("2.777500 pUSD still reserved")
  for (const name of ["Shadow", "Live", "All"]) {
    await activity.getByText(name, { exact: true }).click()
    await expect(activity.getByText(/Delivery unknown/)).toHaveCount(name === "Shadow" ? 0 : 1)
  }
  expect(actions).toEqual(["cancel", "dispatch"])
  await page.route(
    "**/api/account-command",
    async (route) => {
      const response = await route.fetch({ maxRetries: 0 })
      expect(response.status()).toBe(200)
      await route.abort("connectionreset")
    },
    { times: 1 }
  )
  const pause = page.waitForRequest((r) => r.url().endsWith("/api/account-command"))
  await button("Pause new entries").press("Enter")
  await expect(activity).toContainText("Verified by account readback · pause")
  await expect(start).toHaveCount(0)
  await button("Operator recovery").click()
  const operation = (await pause).postDataJSON().operation
  const recovery = activity.getByText(/^Exercise [0-9a-f-]{36} · Control 2/)
  const target = (await recovery.innerText()).split(" ")[1]
  await page.context().setOffline(true)
  try {
    const readback = inspect(target, operation)
    expect(readback).toMatchObject({
      operation,
      target,
      control: 2,
      paused: true,
      stopped: false,
      outstanding: 1,
      receipt: { action: "pause", revision: 2, source: "account", withheld: 0 },
    })
    expect(readback.oldest).toBeTruthy()
    expect(readback).not.toHaveProperty("wallet")
  } finally {
    await page.context().setOffline(false)
  }
  await page.reload()
  await button("Connect account").click()
  await expect(activity).toContainText("Live exercise · Paused")
  await button("Reconcile original order").click()
  await expect(activity).toContainText("Partially matched")
  await expect(activity).toContainText("1.767500 pUSD still reserved")
  await expect(activity).toContainText("0.010000 fee")
  const verified = activity.getByText("Verified by account readback · reconcile")
  const recheck = button("Reconcile original order")
  await expect(verified).toBeVisible()
  const refusal = page.waitForResponse((r) => r.url().endsWith("/api/account-command"))
  await recheck.click()
  expect((await refusal).status()).toBe(409)
  await expect(activity).toContainText("Reconciliation refused")
  await expect(verified).toHaveCount(0)
  await expect(activity).toContainText("1.767500 pUSD still reserved")
  await expect(activity).toContainText("increases blocked")
  await page.route(
    "**/api/account-command",
    async (route) => {
      const response = await route.fetch({ maxRetries: 0 })
      expect(response.status()).toBe(200)
      await route.abort("connectionreset")
    },
    { times: 1 }
  )
  await recheck.click()
  await expect(verified).toBeVisible()
  await expect(activity).toContainText("Partially matched")
  expect(new Set(attempts).size).toBe(3)
  const completed = page.waitForResponse((r) => r.url().endsWith("/api/account-command"))
  await recheck.click()
  const result = await (await completed).json()
  expect(new Set(attempts).size).toBe(4)
  expect(result.orders[0].last_recheck).toBe((await completed).request().postDataJSON().operation)
  await expect(verified).toBeVisible()
  await expect(activity).toContainText("1.767500 pUSD still reserved")
  await recheck.click()
  await expect(activity).toContainText("2.00 shares still held")
  await expect(start).toHaveCount(0)
  await button("Review isolated reduction").click()
  await expect(review).toContainText("later leader sale")
  await expect(review).toContainText("Sell 2.00 shares")
  await expect(review).toContainText("Available 3.59 pUSD")
  const sale = page.waitForResponse((r) => r.url().endsWith("/api/account-command"))
  await button("Confirm one isolated reduction").click()
  expect((await sale).status()).toBe(503)
  const exit = activity.getByRole("article").filter({ hasText: "Sell 2.00 shares" })
  await expect(exit).toContainText("Delivery unknown")
  const trace = exit.getByRole("button", { name: "Reconcile original order" })
  await trace.click()
  await expect(exit).toContainText("Net proceeds 0.485010 pUSD after 0.004990 fee")
  await expect(exit).toContainText("Partially matched")
  await expect(button("Review isolated reduction")).toHaveCount(0)
  await button("Stop this exercise").click()
  await expect(activity).toContainText("Live exercise · Stopped")
  await expect(exit).toContainText("Partially matched")
  await page.reload()
  await button("Connect account").click()
  await expect(activity).toContainText("Live exercise · Stopped")
  await trace.click()
  await expect(activity).toContainText("1.00 shares still held")
  await expect(activity).toContainText("1.010000 pUSD committed")
  await expect(button("Review isolated reduction")).toHaveCount(0)
  await expect(start).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 720 })
  expect(actions).toEqual([
    "cancel",
    "dispatch",
    "pause",
    "reconcile",
    "reconcile",
    "reconcile",
    "reconcile",
    "reconcile",
    "reduce",
    "reconcile",
    "stop",
    "reconcile",
  ])
  expect(await (await page.request.get("/api/workspace")).json()).toEqual(before)
})
