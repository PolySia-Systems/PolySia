import { test, expect } from "@playwright/test"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import type { Activity, FillComparison } from "../src/generated/api/types.gen.ts"

function checkDelivery(
  valid: FillComparison,
  expected: FillComparison | null,
  observed: FillComparison | null
) {
  expect(observed).not.toEqual(valid)
  expect(observed).toEqual(expected)
}

function checkCompleted(completed: string[]) {
  expect(completed).toHaveLength(8)
  expect(new Set(completed).size).toBe(8)
  expect(completed).toEqual([
    "depth",
    "quantity",
    "timing",
    "identity",
    "unknown",
    "time",
    "link",
    "unverified_result",
  ])
}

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
  const choices = activity.getByRole("button", { name: /^Review isolated buy/ })
  const leader = "0x" + "e03a".repeat(10)
  const start = choices.filter({ hasText: leader })
  const sibling = choices.filter({ hasNotText: leader })
  const review = activity.getByRole("region", { name: "Isolated order review" })
  const checkFrame = async () => {
    for (const target of [review, button("Pause new entries"), button("Stop this exercise")]) {
      await expect(target).toBeInViewport({ ratio: 1 })
      await expect(target).toBeEnabled()
    }
  }
  const checkReview = async (choice = chosen) => {
    await expect(review).toBeFocused()
    await checkFrame()
    await expect(review).toContainText("Live exercise · Interval · Percentage of trader shares r1")
    await expect(review).toContainText(choice.id)
    await expect(review).toContainText(choice.address)
    await expect(review).toContainText(recipient)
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
  const sameName = before.drafts.filter(
    (d: { name: string }) => d.name === "Interval · Percentage of trader shares"
  )
  const chosen = sameName.find((d: { address: string }) => d.address === leader)
  const other = sameName.find((d: { address: string }) => d.address !== leader)
  const replay = JSON.parse(readFileSync(process.env.POLYSIA_REPLAY_FILE!, "utf8"))
  expect(chosen).toMatchObject({ id: replay.draft, revision: replay.revision })
  expect(other.id).not.toBe(replay.draft)
  const recipient = (await (await page.request.get("/api/connections")).json()).accounts[0].wallet
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto("/")
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  await button("Check account access").click()
  await expect(activity).toContainText("2.777500 pUSD still reserved")
  // Each phase owns all page routes. Drain its reads before restoring real responses.
  const finishInterception = () => page.unrouteAll({ behavior: "wait" })
  await page.route("**/api/account-activity", async (route) => {
    const response = await route.fetch({ maxRetries: 0 })
    const data = await response.json()
    for (const order of data.orders)
      if (order.cancelled_by) order.cancelled_by = crypto.randomUUID()
    await route.fulfill({ response, json: data })
  })
  await button("Cancel queued entry").press("Enter")
  // The pending notice alone can precede the read with the wrong operation ID.
  await expect(activity).toContainText("Cancelled before dispatch")
  await expect(activity).toContainText("Reply unconfirmed")
  await expect(activity).not.toContainText("Verified by account readback · cancel")
  await finishInterception()
  await button("Check activity").click()
  await expect(activity).toContainText("Cancelled before dispatch")
  await expect(activity).toContainText("Verified by account readback · cancel")
  await expect(button("Cancel queued entry")).toHaveCount(0)
  await expect(activity).toContainText("0 pUSD committed")
  await expect(choices).toHaveCount(2)
  for (const [button, draft] of [
    [start, chosen],
    [sibling, other],
  ] as const) {
    await expect(button).toContainText("Interval · Percentage of trader shares r1")
    for (const text of [draft.id, draft.address, recipient, "Asset 8090", "Live exercise"])
      await expect(button).toContainText(text)
  }
  await sibling.press("Enter")
  await checkReview(other)
  await button("Cancel review").press("Escape")
  await expect(review).toHaveCount(0)
  await expect(activity.getByRole("heading", { name: "Strategy activity" })).toBeFocused()
  // A proposal may arrive after the operator has moved to an urgent control.
  const proposal = Promise.withResolvers<void>()
  await page.route(
    "**/api/account-proposal",
    async (route) => {
      await proposal.promise
      await route.continue()
    },
    { times: 1 }
  )
  const requested = page.waitForRequest("**/api/account-proposal")
  await start.press("Enter")
  await requested
  const safety = button("Stop this exercise")
  await safety.focus()
  proposal.resolve()
  await expect(review).toContainText(chosen.id)
  await expect(safety).toBeFocused()
  await expect(safety).toBeInViewport({ ratio: 1 })
  await button("Cancel review").press("Escape")
  await expect(review).toHaveCount(0)
  expect(actions).toEqual(["cancel"])
  const cash = page.getByRole("group", { name: "Available cash in pUSD" })
  await expect(cash).toBeVisible()
  // The account owner must withdraw every private section even if a previous
  // successful read arrives while the new authorization check is stalled.
  let release!: () => void, publish!: () => void
  const stalled = new Promise<void>((done) => {
    release = done
  })
  const late = new Promise<void>((done) => {
    publish = done
  })
  await page.route("**/api/connections", async (route) => {
    await stalled
    await route.continue()
  })
  await page.route("**/api/account-section", async (route) => {
    await stalled
    await route.continue()
  })
  await page.route("**/api/account-activity", async (route) => {
    const response = await route.fetch()
    await late
    await route.fulfill({ response })
  })
  const read = page.waitForRequest("**/api/account-activity")
  await button("Check activity").click()
  await read
  await page.route(
    "**/api/account-proposal",
    (route) => route.fulfill({ status: 403, body: "Denied" }),
    { times: 1 }
  )
  await start.press("Enter")
  await expect(
    page.getByRole("alert").filter({ hasText: "Private readings unavailable" })
  ).toBeVisible()
  publish()
  for (const hidden of [
    cash,
    activity,
    review,
    button("Stop this exercise"),
    button("Pause reading"),
  ])
    await expect(hidden).toHaveCount(0)
  expect(actions).toEqual(["cancel"])
  release()
  await finishInterception()
  await expect(cash).toBeVisible()
  await expect(start).toBeEnabled()
  await start.press("Enter")
  await checkReview()
  await button("Price and fee basis").click()
  await expect(review).toContainText("Executable ask 0.50 pUSD/share")
  await expect(review).toContainText("Taker rate 0.02")
  await button("Price and fee basis").click()
  // Keep the entire review and both safety actions together as the controls stack.
  await page.setViewportSize({ width: 620, height: 844 })
  await checkFrame()
  await expect(button("Price and fee basis")).toBeFocused()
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
  // An otherwise valid proposal with an obsolete review must be refused
  // before reservation. Recovery requires a fresh deliberate confirmation.
  async function stale(buttonName: string, open: typeof start) {
    await page.route(
      "**/api/account-proposal",
      async (route) => {
        const response = await route.fetch()
        await route.fulfill({
          response,
          json: { ...(await response.json()), review: "0".repeat(64) },
        })
      },
      { times: 1 }
    )
    await open.click()
    const rejected = page.waitForResponse("**/api/account-command")
    await button(buttonName).click()
    const result = await rejected
    expect(result.status()).toBe(409)
    expect(await result.json()).toMatchObject({ outcome: "refused" })
    await expect(activity.getByRole("alert").filter({ hasText: "Request refused" })).toBeVisible()
    await expect(open).toBeEnabled()
    await expect(review).toHaveCount(0)
    await expect(cash).toBeVisible()
    return result.request().postDataJSON().operation
  }
  const refusedBuy = await stale("Confirm one isolated buy", start)
  await expect(activity).toContainText("0 pUSD committed")
  await start.click()
  await expect(review).toContainText("Buy 5.50 shares")
  await checkReview()
  const comparison = activity.getByRole("region", { name: "Same observed action" })
  const unavailable = activity.getByText(/Shadow reference unavailable/)
  const risk = activity.getByRole("region", { name: "Live account risk" })
  let fault = "wrong_review"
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
      } else if (fault === "unknown") codes.push("future_reason_2")
      else {
        if (fault === "wrong_review") order.review = "0".repeat(64)
        else if (fault === "unmatched") data.last_control = crypto.randomUUID()
        else if (fault === "no_effect") data.paused = false
        else if (fault === "session") data.session = crypto.randomUUID()
        else if (fault === "wallet") data.wallet = "0x" + "2".repeat(40)
        else if (fault === "revision") data.revision++
        else if (fault === "committed") data.committed = "2.777499"
        else if (fault === "permission") data.can_control = false
        else throw Error("Unexpected activity fault: " + fault)
        // The separate receipt and scope failures also carry an unknown comparison code.
        codes.push("future_reason_2")
      }
    }
    await route.fulfill({ response, json: data })
  })
  async function checkProtection() {
    await expect(unavailable).toHaveCount(1)
    await expect(comparison).toHaveCount(0)
    await expect(activity).not.toContainText(
      /future_reason_2|depth_differs|unverified_result|reference_identity/
    )
    await expect(choices).toHaveCount(0)
    await expect(button("Review isolated reduction")).toHaveCount(0)
    await expect(activity).toContainText("Delivery unknown")
    await expect(risk).toContainText("2.777500 pUSD committed")
    await expect(risk).toContainText("1 unresolved")
    await expect(button("Pause new entries")).toBeEnabled()
    await expect(button("Stop this exercise")).toBeEnabled()
    await expect(review).toHaveCount(0)
    expect(actions).toEqual(["cancel", "dispatch", "dispatch"])
  }
  async function refresh(next: string) {
    fault = next
    await button("Check activity").click()
  }
  const lost = page.waitForResponse((r) => r.url().endsWith("/api/account-command"))
  await button("Confirm one isolated buy").click()
  expect((await lost).status()).toBe(503)
  async function reopen() {
    await button("Hide account details").click()
    await expect(activity).toHaveCount(0)
    await button("Check account access").click()
    await expect(review).toHaveCount(0)
  }
  const lostOrder = activity.getByRole("alert").filter({ hasText: "Reply unconfirmed" })
  await expect(lostOrder).toContainText((await lost).request().postDataJSON().operation)
  await reopen()
  await expect(lostOrder).toContainText((await lost).request().postDataJSON().operation)
  await expect(button("Stop this exercise")).toBeEnabled()
  await refresh("unknown")
  await expect(lostOrder).toHaveCount(0)
  await expect(activity).toContainText("Delivery unknown")
  await expect(activity).toContainText("Engine cancelled the immediate order")
  await expect(button("Cancel queued entry")).toHaveCount(0)
  await expect(button("Review isolated reduction")).toHaveCount(0)
  await expect(activity).toContainText("2.777500 pUSD still reserved")
  await checkProtection()
  const submitted = (await lost).request().postDataJSON()
  expect(submitted.draft).toBe(chosen.id)
  const liveIntent = submitted.operation
  expect(liveIntent).not.toBe(refusedBuy)
  async function readOriginal(reason: string) {
    const reply = page.waitForResponse("**/api/account-activity")
    await refresh(reason)
    const data: Activity = await (await reply).json()
    expect(data.wallet).toBe(recipient)
    const order = data.orders.find((order) => order.operation === liveIntent)!
    expect(order.status).toBe("uncertain")
    return order
  }
  const baseline = await readOriginal("")
  const valid = baseline.trace.comparison!
  expect(valid).toMatchObject({ matched: "5.50", quantity: "5.50", depth: "11" })
  await expect(comparison).toContainText("Executable depth differs")
  await expect(comparison).toContainText("5.50 of 5.50 shares · Depth 11")
  await expect(comparison).toContainText("5.50 requested · Depth 2 · 1 sent")
  await expect(comparison).toContainText("No profit comparison")
  await refresh("book")
  await expect(comparison).toContainText("Order book records differ")
  await expect(comparison).not.toContainText("Executable depth differs")
  const original = activity.getByRole("article").filter({ hasText: "Delivery unknown" })
  const jump = risk.getByRole("button", { name: "Go to original order" })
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
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(original).toHaveCount(0)
  await jump.press("Enter")
  await expect(original).toBeFocused()
  await expect(original).toHaveAttribute("id", "order-" + liveIntent)
  await expect(activity.getByRole("button", { name: "Live", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
  await expect(activity.locator("code bdi").filter({ hasText: recipient })).toHaveText(recipient)
  await expect(review).toHaveCount(0)

  // Compare the actual browser response with the valid order, independently of the route.
  const without = (name: string) => valid.difference_codes.filter((code) => code !== name)
  const faults = {
    depth: { ...valid, depth: baseline.trace.depth },
    quantity: { ...valid, matched: "5.500001" },
    timing: { ...valid, difference_codes: without("timing") },
    identity: { ...valid, intent: liveIntent },
    unknown: { ...valid, difference_codes: [...valid.difference_codes, "future_reason_2"] },
    time: { ...valid, at_ms: baseline.source_ms - 1 },
    link: null,
    unverified_result: { ...valid, difference_codes: without("unverified_result") },
  }
  const completedFaults: string[] = []
  for (const [reason, expected] of Object.entries(faults)) {
    await test.step(reason, async () => {
      const { trace } = await readOriginal(reason)
      checkDelivery(valid, expected, trace.comparison)
      expect(trace.reference_missing).toBe(reason === "link")
      await checkProtection()
      await expect(original.getByText(/Shadow reference unavailable/)).toBeVisible()
      const restored = await readOriginal("")
      expect(restored.trace.comparison).toEqual(valid)
      await expect(original.getByRole("region", { name: "Same observed action" })).toContainText(
        "Executable depth differs"
      )
      await expect(unavailable).toHaveCount(0)
      completedFaults.push(reason)
    })
  }
  checkCompleted(completedFaults)
  await activity.getByRole("button", { name: "Shadow", exact: true }).click()
  expect(actions).toEqual(["cancel", "dispatch", "dispatch"])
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
  await expect(activity).toContainText("Pause unconfirmed")
  await expect(activity).not.toContainText("Verified by account readback · pause")
  const pauseId = (await pause).postDataJSON().operation
  await expect(activity).toContainText("Live exercise · Paused")
  await page.getByRole("link", { name: "Settings", exact: true }).click()
  await page.goBack()
  await expect(activity.getByRole("alert").filter({ hasText: "Pause unconfirmed" })).toContainText(
    pauseId
  )
  await expect(button("Pause new entries")).toHaveCount(0)
  await expect(button("Stop this exercise")).toBeEnabled()
  await reopen()
  await expect(activity).toContainText(pauseId)
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }))
  )
  await expect(activity).toHaveCount(0)
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))
  )
  await expect(activity).toContainText(pauseId)
  await expect(activity).not.toContainText("Verified by account readback · pause")
  await activity.getByRole("button", { name: "Shadow", exact: true }).click()
  await refresh("no_effect")
  await expect(button("Pause new entries")).toBeEnabled()
  await expect(activity).toContainText("Pause unconfirmed")
  await expect(activity).not.toContainText("Verified by account readback · pause")
  await refresh("unknown")
  await expect(activity).toContainText("Verified by account readback · pause")
  await expect(risk).toContainText("1 unresolved")
  await expect(start).toHaveCount(0)
  await expect(original).toHaveCount(0)
  expect(actions).toEqual(["cancel", "dispatch", "dispatch", "pause"])
  expect((await pause).postDataJSON().subject).toEqual(
    (await lost).request().postDataJSON().subject
  )
  await button("Operator recovery").click()
  const operation = pauseId
  const recovery = activity.getByText(/^Exercise [0-9a-f-]{36} · Control 2/)
  const target = (await recovery.innerText()).split(" ")[1]
  for (const reason of ["session", "wallet", "revision", "committed", "permission"]) {
    if (reason !== "session") {
      fault = ""
      await page.reload()
      await button("Check account access").click()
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
    expect(actions).toEqual(["cancel", "dispatch", "dispatch", "pause"])
  }
  await finishInterception()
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
  await page.setViewportSize({ width: 620, height: 720 })
  await page.reload()
  await button("Check account access").click()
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
  await page.route("**/api/account-activity", async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    data.orders[0].last_recheck = crypto.randomUUID()
    await route.fulfill({ response, json: data })
  })
  const refreshed = page.waitForResponse("**/api/account-activity")
  await button("Check activity").click()
  await refreshed
  await expect(verified).toBeVisible()
  await finishInterception()
  await button("Pause reading").click()
  await expect(activity).toHaveCount(0)
  await button("Resume reading").click()
  await expect(activity).toContainText("1.767500 pUSD still reserved")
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
  const refusedSale = await stale(
    "Confirm one isolated reduction",
    button("Review isolated reduction")
  )
  await button("Review isolated reduction").click()
  await expect(review).toContainText("later leader sale")
  await expect(review).toContainText("Sell 2.00 shares")
  await expect(review).toContainText("Available 3.59 pUSD")
  await expect(review).toContainText("2.00 shares held before this sale")
  await expect(review).toContainText("Remaining cost basis 1.010000 pUSD")
  await page.route("**/api/account-activity", async (route) => {
    const response = await route.fetch({ maxRetries: 0 })
    const data = await response.json()
    for (const order of data.orders) if (order.opening) order.review = "0".repeat(64)
    await route.fulfill({ response, json: data })
  })
  const sale = page.waitForResponse((r) => r.url().endsWith("/api/account-command"))
  await button("Confirm one isolated reduction").click()
  expect((await sale).status()).toBe(503)
  const reduction = (await sale).request().postDataJSON()
  expect(reduction).toMatchObject({
    draft: chosen.id,
    opening: liveIntent,
    subject: { revision: 4 },
  })
  expect(reduction.operation).not.toBe(refusedSale)
  await expect(lostOrder).toContainText(reduction.operation)
  await reopen()
  await expect(lostOrder).toContainText(reduction.operation)
  await finishInterception()
  await button("Check activity").click()
  await expect(lostOrder).toHaveCount(0)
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
  await expect(activity).toContainText("Stop unconfirmed")
  await expect(activity).not.toContainText("Verified by account readback · stop")
  contradictStop = false
  await button("Check activity").click()
  await expect(activity).toContainText("Live exercise · Stopped")
  await expect(activity).toContainText("Verified by account readback · stop")
  await expect(exit).toContainText("Partially matched")
  await page.reload()
  await button("Check account access").click()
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
    "dispatch",
    "pause",
    "reconcile",
    "reconcile",
    "reconcile",
    "reconcile",
    "reconcile",
    "reduce",
    "reduce",
    "reconcile",
    "stop",
    "reconcile",
  ])
  expect(await (await page.request.get("/api/workspace")).json()).toEqual(before)
})
