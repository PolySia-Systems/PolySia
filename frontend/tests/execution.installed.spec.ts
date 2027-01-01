import { test, expect, type Page } from "@playwright/test"
import { execFileSync } from "node:child_process"

test("one reviewed revision survives a lost reply, pause, independent readback and partial fill", async ({
  page,
}) => {
  test.setTimeout(480000)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const desk = page.getByRole("region", { name: "Account orders" })
  const requests: string[] = []
  await page.setViewportSize({ width: 1280, height: 720 })
  async function enter(first = false) {
    await page.context().clearCookies()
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
    await page.getByRole("button", { name: /^Action center/ }).click()
    await page
      .getByRole("dialog", { name: "Action center" })
      .getByRole("button", { name: "Account overview", exact: true })
      .click()
    const overview = page.getByRole("region", { name: "Owner overview" })
    await expect(overview).toContainText("No installation hold")
    if (first)
      await expect(overview).toContainText("Account access and outstanding orders unverified")
    await page.getByRole("link", { name: "Accounts", exact: true }).click()
    await button("Check account access").click()
    if (!first) await button("Harbor 1").click()
    await expect(desk).toBeVisible()
  }
  const fixture = process.env.POLYSIA_TEST_FIXTURE!
  const project = process.env.POLYSIA_TEST_PROJECT!
  const image = execFileSync("docker", ["inspect", "-f", "{{.Image}}", fixture], {
    encoding: "utf8",
  }).trim()
  expect(image).toMatch(/^sha256:[0-9a-f]{64}$/)
  const statement = page.getByRole("region", { name: "Account statement" })
  const capture = process.env.POLYSIA_TEST_SCREENSHOTS === "1" && !process.env.GITHUB_ACTIONS
  const mark = (name: string) => execFileSync("docker", ["exec", fixture, "touch", "/tmp/" + name])
  function deliver(variant: string, identity?: string) {
    // Reuse only the installed image, read-only socket and fixtures. The
    // process creating the synthetic signature has no network interface.
    const receipt = execFileSync(
      "docker",
      [
        "run",
        "--rm",
        "--pull",
        "never",
        "--network",
        "none",
        "--volumes-from",
        fixture + ":ro",
        "-e",
        "PGHOST=/var/run/postgresql",
        "-e",
        "PGDATABASE=polysia",
        "-e",
        "PGUSER=nobody",
        "-e",
        "POLYSIA_ENVIRONMENT_NAME=" + project,
        "-e",
        "POLYSIA_TEST_PROJECT",
        "-e",
        "POLYSIA_TEST_REVISION",
        "-e",
        "POLYSIA_TEST_DATABASE=1",
        "-e",
        "POLYSIA_EXECUTION_MODE=shadow",
        "-e",
        "POLYSIA_LIVE_ENABLED=false",
        image,
        "python",
        "-m",
        "tests.installed_orders",
        variant,
        ...(identity ? [identity] : []),
      ],
      { encoding: "utf8", timeout: 45000 }
    )
    const result = JSON.parse(receipt)
    expect(result.posts).toBe(1)
    execFileSync(
      "docker",
      [
        "exec",
        "-i",
        fixture,
        "python",
        "-c",
        `import json, sys, time
from pathlib import Path
p = Path("/tmp/" + sys.argv[1])
ready = p.with_suffix(".ready")
assert not ready.exists() and not p.with_suffix(".json").exists()
body = sys.stdin.read()
intent = json.loads(body)["intent"]
p.write_text(body)
p.rename(p.with_suffix(".json"))
deadline = time.monotonic() + 10
while not ready.is_file():
    if time.monotonic() >= deadline:
        raise TimeoutError("The installed receipt reader did not acknowledge the fixture")
    time.sleep(.05)
assert ready.read_text() == intent`,
        variant,
      ],
      { input: receipt, timeout: 15000 }
    )
    return result as { intent: string; wallet: string }
  }
  await enter(true)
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
  const bought = deliver("manual", requests[0])
  expect(bought.intent).toBe(requests[0])
  await expect(desk.getByRole("article")).toContainText(requests[0], { timeout: 15000 })
  await expect(desk).toContainText("Order status unknown", { timeout: 15000 })
  await expect(desk.getByRole("article")).toContainText(bought.wallet)
  await expect(desk).toContainText(/Reserved 2\.020* pUSD/)
  await button("Pause account increases").click()
  await expect(desk).toContainText("Account increases paused")
  await button("Check order status").click()
  await expect(desk).toContainText("settled · 2 shares")
  await expect(desk).toContainText("Cost 1.005000 pUSD")
  await expect(desk).not.toContainText("Do not resend")
  if (capture) {
    const article = desk.getByRole("article")
    await article.screenshot({
      path: test.info().outputPath("manual.png"),
      mask: [article.locator("code"), article.locator("p").filter({ hasText: /Wallet 0x/ })],
      maskColor: "#d5dde5",
    })
  }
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

  await button("Activity").click()
  await page.getByRole("combobox", { name: "Statement section" }).click()
  await page.getByRole("option", { name: "Signer trades" }).click()
  await statement.getByText(/Manual · See receipt/).click()
  await expect(statement).toContainText("Settled fee 0.00500 pUSD")
  await expect(statement).toContainText(bought.intent)
  await expect(statement.getByRole("listitem").filter({ hasText: "external" })).toContainText(
    "Origin unknown"
  )

  let partialSale = ""
  for (const variant of ["S3", "S5"]) {
    const sale = deliver(variant)
    if (variant === "S5") partialSale = sale.intent
    await expect(page.getByText("Choose an account to see its private readings.")).toBeVisible({
      timeout: 15000,
    })
    await button("Harbor 1").click()
    const article = desk.getByRole("article").filter({ hasText: sale.intent })
    await expect(article).toContainText("Order status unknown")
    await expect(article).toContainText(/Keep 10(?:\.0+)? shares set aside/)
    await expect(article).toContainText("Estimated taker fee 0.084000 pUSD")
    await expect(article).toContainText("0.020000 simulated USD")
    await expect(article).not.toContainText("Reserved 0 pUSD")
    await expect(page.getByText(/10(?:\.0+)? shares in sale/)).toBeVisible()
    const check = article.getByRole("button", { name: "Check order status" })
    if (variant === "S5") {
      await button("Activity").click()
      await expect(statement).toContainText("4 matching records")
      await expect(statement).toContainText("Totals unavailable")
      await button("Orders").click()
    }
    await page
      .getByRole("listitem")
      .filter({ hasText: sale.intent })
      .getByRole("button", {
        name: "View order receipt",
      })
      .press("Enter")
    await expect(article).toBeFocused()
    await expect(article.getByRole("heading")).toBeInViewport()
    await expect(article).toContainText("No real funds · Wallet")
    await expect(check).toBeInViewport()
    if (variant === "S5") {
      if (capture)
        await article.screenshot({
          path: test.info().outputPath("interrupted.png"),
          mask: [article.locator("code")],
          maskColor: "#d5dde5",
        })
    }
    await page.keyboard.press("Tab")
    await expect(article.getByRole("button", { name: "Decision timing and price" })).toBeFocused()
    await page.keyboard.press("Tab")
    await expect(check).toBeFocused()
    await page.keyboard.press("Enter")
    await expect(article).toContainText(
      variant === "S5" ? "Net proceeds 3.124850" : "Net proceeds 3.930740"
    )
    await expect(article).not.toContainText("Do not resend")
    await expect(check).toBeFocused()
    await check.click()
    await expect(article.getByText(/settled ·/)).toHaveCount(1)
    if (variant === "S3") {
      mark("correct-sale")
      await check.click()
      await expect(article).toContainText("Unresolved report", { timeout: 10000 })
      await expect(article).toContainText("Net proceeds 3.930740")
      await article
        .getByRole("button", { name: "Recheck dispute and apply verified correction" })
        .click()
      await expect(article).toContainText("Net proceeds 3.930670")
      await expect(article).not.toContainText("Unresolved report")
      await check.click()
      await expect(article.getByText(/settled ·/)).toHaveCount(1)
      continue
    }
    await expect(article).toContainText(/Matched 8 of 10(?:\.0+)? shares · Cancelled 2 · Sold 8/)
    await expect(article).toContainText("2 shares remained in inventory at closure.")
    await expect(check).toBeEnabled()
    if (capture)
      await article.screenshot({
        path: test.info().outputPath("recovered.png"),
        mask: [article.locator("code")],
        maskColor: "#d5dde5",
      })
    for (const width of [1024, 600, 320, 600, 1280]) {
      await page.setViewportSize({ width, height: 720 })
      await expect(article).toBeVisible()
      if (width === 320) {
        await expect(check).toBeInViewport()
        for (const size of ["200%", ""]) {
          await page.evaluate((value) => (document.documentElement.style.fontSize = value), size)
          await expect(check).toBeFocused()
          await expect(check).toBeInViewport()
          await expect(article).toContainText("Net proceeds 3.124850")
        }
      }
      expect(await article.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    }
    mark("complete-history")
    await button("Activity").click()
    await expect(statement).toContainText("Reached the end of the wallet feed.", {
      timeout: 100000,
    })
    await expect(statement).toContainText("5 matching records")
    await expect(statement).not.toContainText("Totals unavailable")
    await page.getByRole("combobox", { name: "Statement section" }).click()
    await page.getByRole("option", { name: "Signer trades" }).click()
    await statement.getByText(/Manual · See receipt/).click()
    await expect(statement).toContainText("Settled fee 0.13515 pUSD")
    await expect(statement).toContainText(sale.intent)
    await expect(statement.getByRole("listitem").filter({ hasText: "external" })).toContainText(
      "Origin unknown"
    )
  }
  mark("offer-copy")
  const readMember = () =>
    execFileSync(
      "docker",
      [
        "exec",
        fixture,
        "python",
        "-c",
        'from pathlib import Path; p=Path("/tmp/member"); print(p.read_text() if p.exists() else "")',
      ],
      { encoding: "utf8" }
    ).trim()
  await expect.poll(readMember, { timeout: 15000 }).toMatch(/^[a-f0-9-]{36}$/)
  const member = readMember()
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  // The Builder shares the funding review entry point. Only an isolated offer exists.
  await page
    .getByRole("group", { name: new RegExp(member) })
    .getByText("Review for Live")
    .click()
  await button("Check funding accounts").click()
  await page.getByRole("combobox", { name: "Funding account" }).click()
  await page.getByRole("option", { name: /Harbor 1/ }).click()
  await page.getByLabel("Total fee limit · pUSD").fill("0.50")
  await page.getByRole("checkbox", { name: /Copy new signals automatically.*Isolated/ }).check()
  await button("Review combined allocation").click()
  const mandate = page.getByRole("region", { name: "Order mandate" })
  await expect(mandate).toContainText("Isolated execution · No real funds")
  await expect(mandate).toContainText("Allow copy buys of asset 8090")
  await button("Confirm automatic copy").press("Enter")
  await expect(page.getByRole("region", { name: "Accepted mandate" })).toContainText(
    "Automatic copy · Copy only"
  )
  const copied = deliver("copy", member)
  const firstCopyBook = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/orders") &&
      response.request().postDataJSON().wallet === copied.wallet,
    { timeout: 18000 }
  )
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  await expect(button("Hide account details")).toHaveAttribute("aria-expanded", "true")
  await button("Harbor 1").click()
  const response = await firstCopyBook
  expect(response.status()).toBe(200)
  const snapshot = await response.json()
  expect(snapshot.subject.wallet).toBe(copied.wallet)
  expect(
    snapshot.records.filter((row: { intent: string }) => row.intent === copied.intent)
  ).toHaveLength(1)
  const copy = desk.getByRole("article").filter({ hasText: copied.intent })
  await expect(copy).toContainText("Copy · Buy outcome 1 · Asset 8090")
  await expect(copy).toContainText(copied.wallet)
  await expect(copy).toContainText("Signed spend 5.00 pUSD")
  await expect(copy).toContainText("Order status unknown")
  await expect(copy).toContainText(/Reserved 5\.050* pUSD/)
  const checkCopy = copy.getByRole("button", { name: "Check order status" })
  const updated = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/account-section") &&
      response.request().postDataJSON().wallet === copied.wallet &&
      response.request().postDataJSON().section === "history" &&
      response.ok(),
    { timeout: 10000 }
  )
  await checkCopy.press("Enter")
  await updated
  await expect(checkCopy).toBeFocused()
  await expect(copy).toContainText("Cost 5.025000 pUSD")
  await expect(copy).toContainText(/closed · Reserved 0/)
  await expect(copy).not.toContainText("Do not resend")
  if (capture) {
    await copy.screenshot({
      path: test.info().outputPath("copy.png"),
      mask: [copy.locator("code"), copy.locator("p").filter({ hasText: /Leader 0x|Wallet 0x/ })],
      maskColor: "#d5dde5",
    })
  }
  await button("Activity").click()
  await page.getByRole("combobox", { name: "Statement section" }).click()
  await page.getByRole("option", { name: "Signer trades" }).click()
  await statement.getByText(/Copy · See receipt/).click()
  await expect(statement).toContainText("Settled fee 0.02500 pUSD")
  await expect(statement).toContainText(copied.intent)
  await expect(statement).toContainText("Strategy " + member + " · revision 1")
  await expect(statement.getByRole("listitem").filter({ hasText: "external" })).toContainText(
    "Origin unknown"
  )
  for (const [variant, intent, posted] of [
    ["copy", copied.intent, "Cost 5.025000 pUSD"],
    ["manual", bought.intent, "Cost 1.005000 pUSD"],
    ["S5", partialSale, "Net proceeds 3.124850"],
  ]) {
    execFileSync("docker", [
      "exec",
      fixture,
      "python",
      "-c",
      'import sys; from pathlib import Path; Path("/tmp/reopen").write_text(sys.argv[1])',
      variant,
    ])
    execFileSync("docker", ["restart", fixture], { timeout: 30000 })
    await expect
      .poll(
        async () => {
          const health = await page.request.get("/health").catch(() => undefined)
          return health?.ok()
        },
        { timeout: 25000 }
      )
      .toBe(true)
    await enter()
    const article = desk.getByRole("article").filter({ hasText: intent })
    await expect(article).toContainText(posted)
    await expect(article).not.toContainText("Order status unknown")
    await expect(article.getByText(/settled ·/)).toHaveCount(1)
  }
  const restored = execFileSync(
    "docker",
    [
      "exec",
      fixture,
      "python",
      "-c",
      "from tests.installed_orders import verify_receipts; verify_receipts()",
    ],
    { encoding: "utf8", timeout: 30000 }
  )
  expect(restored).toContain("manual one restored posting 2 .005 1.005000 " + bought.intent)
  expect(restored).toContain("S3 one restored posting 10 .16933 3.930670")
  expect(restored).toContain("S5 one restored posting 8 .13515 3.124850 " + partialSale)
  expect(restored).toContain("copy one restored posting 10 .025 5.025000 " + copied.intent)
  await expect(statement).toHaveCount(0, { timeout: 15000 })
  await expect(desk).toHaveCount(0)
  await expect(page.getByText(/Settled fee 0.13515/)).toHaveCount(0)
  expect(requests).toHaveLength(1)
  await ownerLifecycle(page, fixture, image, project)
})

async function ownerLifecycle(initial: Page, fixture: string, image: string, project: string) {
  const docker = (...args: string[]) =>
    execFileSync("docker", args, { encoding: "utf8", timeout: 30000 }).trim()
  const root = "/run/polysia-orders/writer"
  const mounts = JSON.parse(docker("inspect", "-f", "{{json .Mounts}}", fixture)) as {
    Destination: string
    Name: string
    RW: boolean
  }[]
  const runtime = mounts.find((m) => m.Destination === root)
  expect(runtime?.Name).toBe(project + "_order-runtime")
  expect(runtime?.RW).toBe(false)
  const control = (name: string, mode: string) =>
    docker(
      "exec",
      fixture,
      "python",
      "-c",
      "import sys; from pathlib import Path; Path('/tmp/'+sys.argv[1]).write_text(sys.argv[2])",
      name,
      mode
    )
  function read(name: string, suffix = ".json") {
    const raw = docker(
      "exec",
      fixture,
      "python",
      "-c",
      "import sys; from pathlib import Path; r=Path(sys.argv[1]); p=r/sys.argv[2]; assert not (r/'failure.json').exists(); print(p.read_text() if p.exists() else 'null')",
      root,
      name + suffix
    )
    return JSON.parse(raw)
  }
  const context = initial.context()
  await initial.close()
  control("reopen", "lifecycle")
  docker("restart", fixture)
  await expect
    .poll(async () => (await context.request.get("/health").catch(() => undefined))?.ok(), {
      timeout: 25000,
    })
    .toBe(true)
  const worker = docker(
    "run",
    "--rm",
    "--detach",
    "--pull",
    "never",
    "--network",
    "none",
    "--volumes-from",
    fixture + ":ro",
    "--volume",
    runtime!.Name + ":/venue:rw",
    "-e",
    "PGHOST=/var/run/postgresql",
    "-e",
    "PGDATABASE=polysia",
    "-e",
    "PGUSER=nobody",
    "-e",
    "POLYSIA_ENVIRONMENT_NAME=" + project,
    "-e",
    "POLYSIA_TEST_PROJECT",
    "-e",
    "POLYSIA_TEST_REVISION",
    "-e",
    "POLYSIA_TEST_DATABASE=1",
    "-e",
    "POLYSIA_EXECUTION_MODE=shadow",
    "-e",
    "POLYSIA_LIVE_ENABLED=false",
    image,
    "python",
    "-m",
    "tests.owner_lifecycle"
  )
  try {
    expect(docker("inspect", "-f", "{{.HostConfig.NetworkMode}} {{.Image}}", worker)).toBe(
      "none " + image
    )
    await expect.poll(() => read("members"), { timeout: 30000 }).toHaveLength(3)
    const members: string[] = read("members")
    let page = initial
    let installation = ""
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    const desk = () => page.getByRole("region", { name: "Account orders" })
    const link = (name: string) => page.getByRole("link", { name, exact: true }).click()
    const account = read("custody").wallet as string
    async function open() {
      await context.clearCookies()
      page = await context.newPage()
      await page.goto("/")
      const code = page.getByLabel("One-time owner code")
      await code.waitFor()
      const [target, token] = docker(
        "exec",
        fixture,
        "python",
        "-m",
        "polysia.api.owner",
        "issue"
      ).split(" ")
      installation = target
      await code.fill(token)
      await button("Sign in").click()
      await link("Accounts")
      await button("Check account access").click()
    }
    async function review(version: number) {
      await expect.poll(() => read("generation")).toBe(version)
      await link("Builder")
      if (version === 1) await button("Review manual orders without a leader").click()
      else {
        await page
          .getByRole("group", { name: new RegExp(members[version - 2]) })
          .getByText("Review for Live")
          .click()
        await button("Check funding accounts").click()
      }
      await page.getByRole("combobox", { name: "Funding account" }).click()
      await page.getByRole("option", { name: new RegExp(account) }).click()
      await page.getByLabel("Joint cap including fees · pUSD").fill("80.00")
      await page.getByLabel("Total fee limit · pUSD").fill("2.00")
      if (version === 3) {
        await page.getByRole("combobox", { name: "Add saved leader" }).click()
        await page.getByRole("option", { name: /Bay monitor/ }).click()
        await page.getByLabel("Leader 1 weight · %").fill("60")
        await page.getByLabel("Leader 2 weight · %").fill("40")
      }
      await page
        .getByRole("checkbox", {
          name:
            version === 1
              ? /Allow separately reviewed sales/
              : /Copy new signals automatically.*Isolated/,
        })
        .check()
      await button(version === 1 ? "Review manual limit" : "Review combined allocation").click()
      const proposal = page.getByRole("region", { name: "Order mandate" })
      await expect(proposal).toContainText("Isolated execution · No real funds")
      await expect(proposal).toContainText(account)
      await expect(proposal).toContainText("12 entries")
      if (version === 3) {
        await expect(page.getByText(/Ridge monitor · r1 · 60% · 48/)).toBeVisible()
        await expect(page.getByText(/Bay monitor · r1 · 40% · 32/)).toBeVisible()
      }
      await button(version === 1 ? "Confirm order mandate" : "Confirm automatic copy").click()
      await expect(page.getByRole("region", { name: "Accepted mandate" })).toContainText(
        "Version " + version + " ·"
      )
    }
    const settled = async (version: number, count: number) => {
      await expect
        .poll(() => read("observed"), { timeout: 100000, intervals: [300, 750, 1500] })
        .toEqual({ version, receipts: count })
      expect(new Set(read("attempts")).size).toBe(count)
    }
    await open()
    await expect(page.getByText(/Isolated profile/)).toBeVisible()
    await button("Add Polymarket account").click()
    await expect(page.getByLabel("Read access in hours")).toHaveValue("1")
    await expect(page.locator('input[type="password"]')).toHaveCount(0)
    const request = page.waitForRequest((r) => r.url().endsWith("/api/connect-account"))
    const connected = page.waitForResponse((r) => r.url().endsWith("/api/connect-account"), {
      timeout: 30000,
    })
    await button("Connect account").click()
    const plan = (await request).postDataJSON()
    expect(Object.keys(plan).sort()).toEqual(["delegated", "lifetime", "operation"])
    const code = page.locator("[data-read-request]")
    await expect(code).toHaveText(plan.operation.slice(0, 8))
    await button("Hide account details").click()
    await expect(code).toHaveCount(0)
    await button("Check account access").click()
    await expect(code).toHaveText(plan.operation.slice(0, 8))
    const reply = execFileSync(
      "docker",
      [
        "exec",
        "-i",
        process.env.POLYSIA_TEST_FIXTURE!,
        "python",
        "-m",
        "polysia.api.owner",
        "read-access",
        installation,
        plan.operation.slice(0, 8),
      ],
      { encoding: "utf8", input: "2".repeat(64) + "\n", timeout: 20000 }
    )
    expect(reply.trim()).toBe("ready\nreview")
    const receipt = await (await connected).json()
    expect(receipt.account.wallet).toBe(account)
    expect(Number(receipt.cash)).toBe(24)
    const balance = page.getByRole("group", { name: "Available cash in pUSD" })
    await expect(balance).toHaveText(/24(\.0+)? pUSD/)
    for (const [mode, amount] of [
      ["zero", "0"],
      ["unavailable", null],
      ["current", "26.25"],
    ] as const) {
      control("owner-reading", mode)
      const result = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/account-section") && r.request().postDataJSON().section === "funds"
      )
      await button("Check funds").click()
      const evidence = await (await result).json()
      expect(evidence.wallet).toBe(account)
      if (amount === null) expect(evidence.available).toBeNull()
      else {
        expect(evidence.available).not.toBeNull()
        expect(Number(evidence.available)).toBe(Number(amount))
      }
      if (amount === null) {
        await expect(balance).toHaveCount(0)
        await expect(button("Check funds")).toHaveAccessibleDescription(/Available cash unknown/)
      } else
        await expect(balance).toHaveText(mode === "zero" ? /^0(\.0+)? pUSD$/ : /^26\.250000 pUSD$/)
    }
    expect(read("custody").cash).toBe("26.25")
    await test.step("Privacy removes private views and downloads without withdrawing the grant", async () => {
      await button("Profile and settings").click()
      await button("Hide private details").click()
      await page.keyboard.press("Escape")
      await expect(page.getByText(/Linked accounts and downloads hidden/)).toBeVisible()
      await expect(balance).toHaveCount(0)
      await expect(button("Check funds")).toHaveCount(0)
      await expect(button("Download orders")).toHaveCount(0)
      await expect(page.getByText(account, { exact: true })).toHaveCount(0)
      await button("Profile and settings").click()
      await button("Show private details").click()
      await page.keyboard.press("Escape")
      await expect(button("Check funds")).toBeVisible()
      expect(read("custody").cash).toBe("26.25")
    })
    await review(1)
    await expect.poll(() => read("observed")).toEqual({ version: 1, receipts: 0 })
    await button("Inspect orders").click()
    await expect(desk()).toContainText(account)
    await page.getByLabel("Nominal shares").fill("10")
    await page.getByLabel("Limit per share").fill("0.50")
    const decisions: { nominal: string; limit: string; maximum: string; status: number }[] = []
    let reviews = 0
    let approvals = 0
    page.on("request", (request) => {
      if (request.url().endsWith("/api/order-approve")) approvals++
      if (request.url().endsWith("/api/order-review")) reviews++
    })
    async function reviewBuy(maximum: string) {
      await page.getByLabel("Maximum debit in pUSD").fill(maximum)
      // One click, one decision. Measure rendering from the actual private response.
      const started = Date.now()
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url().endsWith("/api/order-review"), { timeout: 18000 }),
        button("Review manual buy").click(),
      ])
      const input = response.request().postDataJSON().instruction
      decisions.push({
        nominal: input.nominal,
        limit: input.limit,
        maximum: input.maximum,
        status: response.status(),
      })
      expect(reviews).toBe(decisions.length)
      return Date.now() - started
    }
    let responseMs: number | undefined
    try {
      responseMs = await reviewBuy("5.00")
      await expect(desk()).toContainText("Review refused")
      await expect(desk().getByText(/Review refused/)).toBeVisible()
    } finally {
      const visible = await desk()
        .getByText(/Review refused/)
        .isVisible()
      const attempts = read("attempts")
      console.log(
        "Manual debit boundary",
        JSON.stringify({
          decisions,
          reviews,
          responseMs,
          approvals,
          attempts: attempts?.length ?? 0,
          visible,
        })
      )
      expect(attempts).toBeNull()
    }
    expect(decisions).toEqual([{ nominal: "10", limit: "0.50", maximum: "5.00", status: 409 }])
    expect(approvals).toBe(0)
    const acceptedMs = await reviewBuy("5.05")
    await expect(button("Approve order")).toBeEnabled()
    expect(decisions[1]).toEqual({ nominal: "10", limit: "0.50", maximum: "5.05", status: 200 })
    expect(read("attempts")).toBeNull()
    await button("Approve order").click()
    await settled(1, 1)
    expect(approvals).toBe(1)
    expect(read("attempts")).toHaveLength(1)
    expect(decisions).toHaveLength(2)
    expect(reviews).toBe(2)
    await expect(desk()).toContainText("Cost 5.025000 pUSD", { timeout: 12000 })
    const custody = read("custody")
    expect(custody.cash).toBe("21.225000")
    expect(custody.holdings).toEqual([{ asset: "8090", shares: "10" }])
    console.log(
      "Manual approved debit",
      JSON.stringify({
        decision: decisions[1],
        responseMs: acceptedMs,
        approvals,
        attempts: read("attempts").length,
        remainingCash: custody.cash,
      })
    )
    await page.getByRole("combobox", { name: "Manual instruction" }).click()
    await page.getByRole("option", { name: /Sell from purchase/ }).click()
    await page.getByLabel("Nominal shares").fill("10")
    await page.getByLabel("Limit per share").fill("0.40")
    await page.getByLabel("Maximum sale fee in pUSD").fill("0.18")
    await button("Review manual sale").click()
    await button("Approve order").click()
    await settled(1, 2)
    await expect(desk()).toContainText("Net proceeds 3.930740", { timeout: 12000 })
    expect(read("custody").holdings).toEqual([])
    for (const version of [2, 3]) {
      await button("Pause account increases").click()
      await expect(desk()).toContainText("Account increases paused")
      await review(version)
      await page.close()
      expect(context.pages()).toHaveLength(0)
      const total = version === 2 ? 4 : 8
      await settled(version, total)
      await open()
      await page
        .getByRole("button", { name: new RegExp("Deposit Wallet.*" + account.slice(-6)) })
        .click()
      await expect(desk()).toContainText(account)
      await expect(desk().getByRole("article")).toHaveCount(total)
      await expect(desk()).toContainText("stop loss")
      await expect(desk()).not.toContainText("Order status unknown")
      expect(read("custody").holdings).toEqual([])
    }
    await button("Activity").click()
    await page.getByRole("combobox", { name: "Statement section" }).click()
    await page.getByRole("option", { name: "Signer trades" }).click()
    const statement = page.getByRole("region", { name: "Account statement" })
    await expect(statement.getByText(/Copy · See receipt/)).toHaveCount(6, { timeout: 15000 })
    await expect(statement.getByText(/Manual · See receipt/)).toHaveCount(2)
    // History and cash arrive independently. A change to either cancels an in-flight export.
    await expect(page.getByRole("group", { name: "Cash after commitments in pUSD" })).toHaveText(
      "21.872960 pUSD"
    )
    const download = page.waitForEvent("download", { timeout: 15000 })
    await button("Download statement page").click()
    const file = Buffer.concat(
      await (await (await download).createReadStream()).toArray()
    ).toString()
    const report = JSON.parse(file)
    expect(report).toMatchObject({ wallet: account, view: "trades", reachedEnd: true })
    expect(report.funds.balance).toBe("21.872960")
    expect(report.funds.cashAfterCommitments).toBe("21.872960")
    expect(report.funds.reserved).toBe("0.000000")
    expect(report.rows).toHaveLength(8)
    for (const key of read("attempts")) {
      const receipt = read(key, ".receipt")
      const row = report.rows.find(
        (entry: { receipt?: { intent: string } }) => entry.receipt?.intent === key
      )
      expect(row).toMatchObject({
        trade: receipt.trade,
        order: receipt.venue,
        side: receipt.attempt.side,
        state: "CONFIRMED",
      })
      expect(Number(row.shares)).toBe(10)
      expect(Number(row.receipt.fee)).toBe(row.side === "BUY" ? 0.025 : 0.16926)
    }
    await button("Stop account").click()
    await expect(desk()).toContainText("Account stopped")
    await button("Disconnect").click()
    await expect(desk()).toHaveCount(0)
    expect(
      docker("exec", fixture, "python", "-c", "from tests.owner_lifecycle import verify; verify()")
    ).toContain(
      "Eight unique native orders, four closed lots, 0.777040 fees, 21.872960 pUSD, zero reserve"
    )
    await link("Operations")
    await button("Halt Live").click()
    await expect(page.getByRole("region", { name: "Installation controls" })).toContainText(
      "Live halted"
    )
    await button("Profile and settings").click()
    await button("Lock now").click()
    await expect(page.getByLabel("One-time owner code")).toBeVisible()
    await expect(page.getByRole("region", { name: "Installation controls" })).toHaveCount(0)
  } finally {
    docker("stop", worker)
  }
}
