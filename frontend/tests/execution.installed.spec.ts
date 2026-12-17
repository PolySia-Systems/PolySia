import { test, expect } from "@playwright/test"
import { execFileSync } from "node:child_process"

test.use({ hasTouch: true })

test("one reviewed revision survives a lost reply, pause, independent readback and partial fill", async ({
  page,
}) => {
  test.setTimeout(120000)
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
  const checkReview = async () => {
    await expect(review).toBeFocused()
    for (const target of [review, button("Pause new entries"), button("Stop this exercise")]) {
      await expect(target).toBeInViewport({ ratio: 1 })
      await expect(target).toBeEnabled()
    }
    await expect(review).toContainText("Asset 8090")
    await expect(review).toContainText("Maximum 2.777500 pUSD")
    await expect(review.getByRole("button", { name: "Confirm one isolated buy" })).toBeInViewport({
      ratio: 1,
    })
    await expect(button("Cancel review")).toBeInViewport({ ratio: 1 })
  }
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
  await checkReview()
  await button("Price and fee basis").click()
  await expect(review).toContainText("Executable ask 0.50 pUSD/share")
  await expect(review).toContainText("Taker rate 0.02")
  await button("Price and fee basis").click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button("Cancel review").click()
  await expect(review).toHaveCount(0)
  expect(actions).toEqual(["cancel"])
  await start.click()
  await checkReview()
  // An unverifiable read cancels this quote. Recovery must not reopen it or send a command.
  await page.route("**/api/account-activity", (route) => route.abort("connectionreset"), {
    times: 1,
  })
  await button("Check activity").click()
  await expect(page.getByText(/Isolated activity unverified/)).toBeVisible()
  await expect(activity).toContainText("Review expired", { timeout: 10000 })
  await expect(review).toHaveCount(0)
  expect(actions).toEqual(["cancel"])
  await start.click()
  await expect(review).toContainText("Buy 5.50 shares")
  await checkReview()
  const comparison = activity.getByRole("region", { name: "Same observed action" })
  const unavailable = activity.getByText(/Shadow reference unavailable/)
  const risk = activity.getByRole("region", { name: "Live account risk" })
  let fault = "unknown"
  await page.route("**/api/account-activity", async (route) => {
    const response = await route.fetch({ maxRetries: 0 })
    const data = await response.json()
    const order = data.orders.find((o: { status: string }) => o.status === "uncertain")
    if (order && fault) {
      const { trace } = order
      const pair = trace.comparison
      expect([
        order.quantity,
        trace.depth,
        pair.depth,
        data.committed,
        data.progress.outstanding,
      ]).toEqual(["5.50", "2", "11", "2.777500", 1])
      const codes = pair.difference_codes
      expect(codes).toContain("depth_differs")
      if (fault === "book") {
        pair.depth = "2.000000"
        codes[codes.indexOf("depth_differs")] = "book_differs"
      } else if (fault === "depth") pair.depth = trace.depth
      else if (fault === "identity") pair.intent = order.operation
      else if (fault === "timing" || fault === "unverified_result") {
        expect(codes).toContain(fault)
        codes.splice(codes.indexOf(fault), 1)
      } else if (fault === "quantity") pair.matched = "5.500001"
      else if (fault === "time") pair.at_ms = order.source_ms - 1
      else if (fault === "link") {
        trace.comparison = null
        trace.reference_missing = true
      } else {
        codes.push("future_reason_2")
        if (fault === "unmatched") data.last_control = crypto.randomUUID()
        if (fault === "no_effect") data.paused = false
        if (fault === "session") data.session = crypto.randomUUID()
        if (fault === "wallet") data.wallet = "0x" + "2".repeat(40)
        if (fault === "revision") data.revision++
        if (fault === "committed") data.committed = "2.777499"
        if (fault === "permission") data.can_control = false
      }
    }
    await route.fulfill({ response, json: data })
  })
  async function checkProtection() {
    await expect(unavailable).toHaveCount(1)
    await expect(comparison).toHaveCount(0)
    await expect(activity).not.toContainText("future_reason_2")
    await expect(activity).toContainText("Delivery unknown")
    await expect(risk).toContainText("2.777500 pUSD committed")
    await expect(risk).toContainText("1 unresolved")
    await expect(button("Pause new entries")).toBeEnabled()
    await expect(button("Stop this exercise")).toBeEnabled()
    await expect(review).toHaveCount(0)
    expect(actions).toEqual(["cancel", "dispatch"])
  }
  async function refresh(next: string) {
    fault = next
    await button("Check activity").click()
  }
  const lost = page.waitForResponse((r) => r.url().endsWith("/api/account-command"))
  await button("Confirm one isolated buy").click()
  expect((await lost).status()).toBe(503)
  await expect(activity).toContainText("Delivery unknown")
  await expect(activity).toContainText("Engine cancelled the immediate order")
  await expect(button("Cancel queued entry")).toHaveCount(0)
  await expect(button("Review isolated reduction")).toHaveCount(0)
  await expect(activity).toContainText("2.777500 pUSD still reserved")
  await checkProtection()
  await refresh("")
  await expect(comparison).toContainText("Executable depth differs")
  await expect(comparison).toContainText("5.50 of 5.50 shares · Depth 11")
  await expect(comparison).toContainText("5.50 requested · Depth 2 · 1 sent")
  await expect(comparison).toContainText("No profit comparison")
  await refresh("book")
  await expect(comparison).toContainText("Other order book terms differ")
  await expect(comparison).not.toContainText("Executable depth differs")
  const original = activity.getByRole("article").filter({ hasText: "Delivery unknown" })
  const jump = risk.getByRole("button", { name: "Go to original order" })
  const liveIntent = (await lost).request().postDataJSON().operation
  for (const name of ["Live", "All", "Shadow"]) {
    await activity.getByRole("button", { name, exact: true }).click()
    await expect(button("Pause new entries")).toBeEnabled()
    await expect(button("Stop this exercise")).toBeEnabled()
    await expect(activity.getByText(/Delivery unknown/)).toHaveCount(name === "Shadow" ? 0 : 1)
  }
  await expect(risk).toContainText("Live")
  await expect(risk).toContainText("2.777500 pUSD committed")
  await expect(risk).toContainText("1 unresolved")
  await expect(risk).toContainText("Cumulative limit 4.60 pUSD")
  await expect(risk).toContainText("Open exposure limit 4.00 pUSD")
  await expect(risk).toContainText("Isolated engine loaded")
  await expect(risk).toContainText("Writer verified")
  await expect(risk).toContainText("Oldest unresolved request")
  for (const phone of [true, false]) {
    if (!phone) await page.setViewportSize({ width: 1280, height: 720 })
    await expect(original).toHaveCount(0)
    if (phone) await jump.tap()
    else await jump.press("Enter")
    await expect(original).toBeFocused()
    await expect(original).toHaveAttribute("id", "order-" + liveIntent)
    await expect(review).toHaveCount(0)
    for (const reason of phone
      ? ["depth", "quantity", "timing", "identity"]
      : ["unknown", "time", "link", "unverified_result"]) {
      await refresh(reason)
      await checkProtection()
      await refresh("")
      await expect(comparison).toContainText("Executable depth differs")
      await expect(unavailable).toHaveCount(0)
    }
    await activity.getByRole("button", { name: "Shadow", exact: true }).click()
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
  fault = "unmatched"
  await button("Pause new entries").press("Enter")
  await expect(activity).toContainText("Control unconfirmed")
  await expect(activity).not.toContainText("Verified by account readback · pause")
  await expect(activity).toContainText("Live exercise · Paused")
  await refresh("no_effect")
  await expect(button("Pause new entries")).toBeEnabled()
  await expect(activity).toContainText("Control unconfirmed")
  await expect(activity).not.toContainText("Verified by account readback · pause")
  await refresh("unknown")
  await expect(activity).toContainText("Verified by account readback · pause")
  await expect(risk).toContainText("1 unresolved")
  await expect(start).toHaveCount(0)
  await expect(original).toHaveCount(0)
  expect(actions).toEqual(["cancel", "dispatch", "pause"])
  expect((await pause).postDataJSON().subject).toEqual(
    (await lost).request().postDataJSON().subject
  )
  await button("Operator recovery").click()
  const operation = (await pause).postDataJSON().operation
  const recovery = activity.getByText(/^Exercise [0-9a-f-]{36} · Control 2/)
  const target = (await recovery.innerText()).split(" ")[1]
  for (const reason of ["session", "wallet", "revision", "committed", "permission"]) {
    if (reason !== "session") {
      fault = ""
      await page.reload()
      await button("Connect account").click()
      await expect(comparison).toContainText("Executable depth differs")
    }
    await refresh(reason)
    const message = ["committed", "permission"].includes(reason)
      ? /Isolated activity unverified/
      : /Private readings unavailable/
    await expect(page.getByText(message)).toBeVisible()
    await expect(risk).toHaveCount(0)
    await expect(activity.getByText(/Verified by account readback/)).toHaveCount(0)
    await expect(button("Stop this exercise")).toHaveCount(0)
    await expect(button("Reconcile original order")).toHaveCount(0)
    expect(actions).toEqual(["cancel", "dispatch", "pause"])
  }
  await page.unroute("**/api/account-activity")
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
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await button("Connect account").click()
  await expect(activity).toContainText("Live exercise · Paused")
  await page.route(
    "**/api/account-command",
    async (route) => {
      const response = await route.fetch({ maxRetries: 0 })
      const data = await response.json()
      data.orders[0].trace.comparison.difference_codes.push("future_reason_2")
      await route.fulfill({ response, json: data })
    },
    { times: 1 }
  )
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
  await expect(review).toContainText("2.00 shares held before this sale")
  await expect(review).toContainText("Remaining cost basis 1.010000 pUSD")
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
  let contradictStop = true
  await page.route("**/api/account-activity", async (route) => {
    if (!contradictStop) return route.continue()
    const response = await route.fetch({ maxRetries: 0 })
    const data = await response.json()
    data.stopped = false
    await route.fulfill({ response, json: data })
  })
  await button("Stop this exercise").click()
  await button("Operator recovery").click()
  await expect(activity.getByText(/^Exercise [0-9a-f-]{36} · Control 3/)).toBeVisible()
  await expect(activity).toContainText("Control unconfirmed")
  await expect(activity).not.toContainText("Verified by account readback · stop")
  contradictStop = false
  await button("Check activity").click()
  await expect(activity).toContainText("Live exercise · Stopped")
  await expect(activity).toContainText("Verified by account readback · stop")
  await expect(exit).toContainText("Partially matched")
  await page.reload()
  await button("Connect account").click()
  await expect(activity).toContainText("Live exercise · Stopped")
  await trace.click()
  await expect(activity).toContainText("1.00 shares still held")
  await expect(activity).toContainText("1.010000 pUSD committed")
  await expect(activity).toContainText("Remaining cost basis 0.505000 pUSD")
  const download = page.waitForEvent("download")
  await button("Download isolated decisions").click()
  const { readFile } = await import("node:fs/promises")
  const summary = JSON.parse(await readFile(await (await download).path(), "utf8"))
  expect(summary).toMatchObject({
    version: 1,
    environment: "isolated",
    maximum: "4.60",
    account_usd: "4.00",
    paused: true,
    stopped: true,
    committed: "1.010000",
  })
  expect(summary.orders.map((o: { trace: { attempts: number } }) => o.trace.attempts)).toEqual([
    1, 1, 0,
  ])
  expect(summary.orders[1].trace.corrections).toHaveLength(1)
  expect(summary.orders[1].trace.comparison.matched).toBe("5.50")
  expect(summary.orders[1].holding.remaining).toBe("1.00")
  expect(JSON.stringify(summary)).not.toMatch(
    /"(session|wallet|review|signer|lifetime|host_target)"/
  )
  await expect(button("Review isolated reduction")).toHaveCount(0)
  await expect(start).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 720 })
  // Corrupt just the post-sale position. Preserve grant, control state and all receipts.
  await page.route(
    "**/api/account-activity",
    async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      const opening = json.orders.find(
        (o: { operation: string }) => o.operation === summary.orders[1].operation
      )
      expect(opening.holding.remaining).toBe("1.00")
      opening.holding.remaining = "2.00"
      await route.fulfill({ response, json })
    },
    { times: 1 }
  )
  await expect(page.getByText(/Isolated activity unverified/)).toBeVisible({ timeout: 10000 })
  await expect(button("Download isolated decisions")).toHaveCount(0)
  await expect(activity).toHaveCount(0)
  await expect(activity).toContainText("1.00 shares still held", { timeout: 10000 })
  await expect(activity).toContainText("1.010000 pUSD committed")
  await expect(activity).toContainText("Live exercise · Stopped")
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
