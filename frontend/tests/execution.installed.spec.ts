import { test, expect } from "./owner.ts"
import type { Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { execFileSync } from "node:child_process"

async function enter(page: Page, fixture: string) {
  await page.goto("/")
  const field = page.getByLabel("Two-minute owner code")
  await field.waitFor()
  const [installation, token] = execFileSync(
    "docker",
    ["exec", fixture, "python", "-m", "polysia.api.owner", "issue"],
    { encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"] }
  )
    .trim()
    .split(" ")
  if (
    !/^[a-f0-9]{16}$/.test(token) ||
    !installation ||
    (await page.locator("#curtain p b").textContent()) !== installation.slice(-8)
  )
    throw Error("QA console and dialog do not match")
  await field.fill(token)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  return installation
}

test("isolated approvals preserve one dispatch, corrected sales, stopped recovery and closed-browser copy across three mandates", async ({
  page,
}) => {
  test.setTimeout(720000)
  const fixture = process.env.POLYSIA_TEST_FIXTURE!
  const project = process.env.POLYSIA_TEST_PROJECT!
  const revision = process.env.POLYSIA_TEST_REVISION!
  expect(fixture).toMatch(/^[a-f0-9]{64}$/)
  expect(project).toBe("polysia-recovery-qa-" + revision.slice(0, 12))
  const inspect = (name: string) =>
    execFileSync(
      "docker",
      ["inspect", "-f", '{{.Image}} {{index .Config.Labels "com.docker.compose.project"}}', name],
      { encoding: "utf8" }
    ).trim()
  const [image, owner] = inspect(fixture).split(" ")
  expect(owner).toBe(project)
  expect(image).toMatch(/^sha256:[a-f0-9]{64}$/)
  expect(inspect(project + "-app-1")).toBe(image + " " + owner)
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  const confirm = async (action: string) => {
    const dialog = page.getByRole("dialog")
    await expect(dialog).toContainText("Mandate")
    await button("Confirm " + action).click()
    await expect(dialog).toHaveCount(0)
  }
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

  const requests: string[] = []
  await page.setViewportSize({ width: 1280, height: 720 })
  // The synthetic receiver uses the fixed market interval in tests.test_strategy_policy.
  // Keep browser time ticking inside that interval. Server approval checks stay intact.
  await page.clock.install({ time: new Date(1797336000000 + 240000) })
  await enter(page, fixture)
  await expect(page.getByText("Orders and commitments", { exact: true })).toBeVisible()
  const desk = page
    .locator("section.wpanel")
    .filter({ has: page.getByRole("heading", { name: "Orders and commitments", exact: true }) })
  await expect(desk).toContainText("isolated")
  await expect(desk.getByRole("article")).toHaveCount(0)
  await page.getByLabel("Nominal shares").fill("4")
  await page.getByLabel("Limit price").fill("0.50")
  const limit = page.getByLabel("Maximum debit")
  await limit.fill("2.00")
  const review = button("Review purchase")
  const approve = button("Approve purchase · isolated")
  const rejected = page.waitForResponse((r) => r.url().endsWith("/api/order-review"))
  await review.click()
  expect((await rejected).status()).toBeGreaterThanOrEqual(400)
  await expect(desk.getByRole("alert").first()).toBeVisible()
  await expect(approve).toHaveCount(0)
  await limit.fill("2.02")
  await review.click()
  const dialog = page.getByRole("dialog")
  await expect(dialog).toContainText(/Nominal size4(?:\.0+)? shares/)
  await expect(dialog).toContainText(/Signed spend2(?:\.0+)? pUSD/)
  await expect(dialog).toContainText(/Limit0\.50* pUSD\/share/)
  await expect(approve).toBeEnabled()
  await button("Discard review").click()
  await expect(approve).toHaveCount(0)
  await review.click()
  const lost = Promise.withResolvers<string>()
  await page.route("**/api/order-approve", async (route) => {
    const intent = route.request().postDataJSON().intent
    requests.push(intent)
    if (requests.length > 1) return route.abort()
    const response = await route.fetch({ maxRetries: 0 })
    expect(response.status()).toBe(200)
    expect((await response.json()).records[0].intent).toBe(intent)
    await route.abort("connectionreset")
    lost.resolve(intent)
  })
  await approve.click()
  const id = await lost.promise
  const bought = deliver("manual", id)
  expect(bought.intent).toBe(id)
  const article = desk.getByRole("article").filter({ hasText: id })
  await expect(article).toContainText(bought.wallet, { timeout: 15000 })
  await expect(article).toContainText("Do not resend", { timeout: 15000 })
  await expect(article).toContainText(/Reserved2\.020* pUSD/)
  await expect(review).toBeDisabled()
  await button("Pause entries").click()
  await confirm("pause")
  await expect(desk).toContainText("Paused")
  await button("Reconcile receipt").click()
  await confirm("reconcile")
  await expect(article).toContainText(/Settled · 2(?:\.0+)? shares/)
  await expect(article).toContainText(/Cost1\.0050* pUSD/)
  await expect(article).toContainText(/Fee0\.0050* pUSD/)
  await expect(article).toContainText(/Reserved0(?:\.0+)? pUSD/)
  await expect(article).toContainText("closed")
  await expect(article).not.toContainText("Do not resend")
  await button("Stop mandate").click()
  await confirm("stop")
  await expect(desk).toContainText("Stopped")
  await expect(desk.getByRole("article")).toHaveCount(1)
  expect(requests).toEqual([id])
  const invoke = (...args: string[]) =>
    execFileSync("docker", ["exec", fixture, "python", "-c", ...args], {
      encoding: "utf8",
      timeout: 30000,
    }).trim()
  const mark = (name: string) =>
    invoke(
      'import sys;from pathlib import Path;Path("/tmp/"+sys.argv[1]).touch(exist_ok=False)',
      name
    )
  const statement = page
    .locator("section.wpanel")
    .filter({ has: page.getByRole("heading", { name: "Wallet statement", exact: true }) })
  const chooseAccount = async () => {
    await button("Check account access").click()
    await expect(button("Select account")).toHaveCount(1)
    await button("Select account").click()
    await expect(statement).toBeVisible()
  }
  async function inspectTrade(intent: string, fee: RegExp, origin: string) {
    await page.getByLabel("Statement section").selectOption("trades")
    const row = statement.getByRole("listitem").filter({ hasText: intent })
    await expect(row).toContainText(origin + " · settled fee")
    await expect(row).toContainText(fee)
    await expect(statement.getByRole("listitem").filter({ hasText: "external" })).toContainText(
      "Origin unknown"
    )
    await row.getByRole("button", { name: "View order receipt" }).press("Enter")
    await expect(desk.getByRole("article").filter({ hasText: intent })).toBeFocused()
  }
  if (!(await statement.isVisible())) await chooseAccount()
  await inspectTrade(bought.intent, /0\.0050* pUSD/, "Manual")
  let partial = ""
  for (const variant of ["S3", "S5"]) {
    const sale = deliver(variant)
    if (variant === "S5") partial = sale.intent
    await chooseAccount()
    const receipt = desk.getByRole("article").filter({ hasText: sale.intent })
    await expect(receipt).toContainText("Do not resend")
    await expect(receipt).toContainText(/Keep up to 10(?:\.0+)? shares/)
    await expect(receipt).not.toContainText("Reserved0")
    await expect(receipt).toContainText("Estimated taker fee0.084000 pUSD")
    await expect(receipt).toContainText("0.020000 simulated USD")
    if (variant === "S5") {
      await expect(statement).toContainText("4 matching records")
      await expect(statement).toContainText("Totals unavailable")
    }
    const reconcile = async (action = "Reconcile receipt", conflict = false) => {
      const control = receipt.getByRole("button", { name: action, exact: true })
      await expect(control).toBeEnabled()
      const response = page.waitForResponse((r) => r.url().endsWith("/api/order-control"))
      await control.press("Enter")
      await confirm("reconcile")
      const status = (await response).status()
      if (conflict) expect([409, 503]).toContain(status)
      else expect(status).toBe(200)
    }
    await reconcile()
    const net = variant === "S5" ? "3.124850" : "3.930740"
    await expect(receipt).toContainText("Net proceeds" + net + " pUSD")
    await expect(receipt).not.toContainText("Do not resend")
    await reconcile()
    await expect(receipt.getByText(/^Settled ·/)).toHaveCount(1)
    if (variant === "S3") {
      mark("correct-sale")
      await reconcile("Reconcile receipt", true)
      await expect(receipt).toContainText("Unresolved report")
      await expect(receipt).toContainText("Net proceeds3.930740")
      await reconcile("Recheck and apply verified correction")
      await expect(receipt).toContainText("Net proceeds3.930670")
      await expect(receipt).not.toContainText("Unresolved report")
      await reconcile()
      await expect(receipt.getByText(/^Settled ·/)).toHaveCount(1)
    } else {
      await expect(receipt).toContainText(/8 of 10(?:\.0+)? shares settled · 2 shares unsold/)
      mark("complete-history")
      await button("Refresh activity").click()
      await expect(statement).toContainText("5 matching records", { timeout: 30000 })
      await expect(statement).toContainText("End of feed.", { timeout: 100000 })
      await expect(statement).not.toContainText("Totals unavailable")
      await inspectTrade(sale.intent, /0\.135150* pUSD/, "Manual")
    }
  }
  mark("offer-copy")
  const readMember = () =>
    invoke(
      'from pathlib import Path; p=Path("/tmp/member"); print(p.read_text() if p.exists() else "")'
    )
  await expect.poll(readMember).toMatch(/^[a-f0-9-]{36}$/)
  const member = readMember()
  await page.getByRole("link", { name: "Builder", exact: true }).click()
  await page
    .locator("div.wrow")
    .filter({ hasText: member })
    .getByRole("button", { name: "Edit", exact: true })
    .click()
  await button("Copy budget").click()
  const wallet = page.getByLabel("Trading wallet", { exact: false }).filter({ visible: true })
  await expect(wallet.locator("option")).toHaveCount(2)
  await wallet.selectOption({ index: 1 })
  await page.getByLabel("Fee limit").fill("0.50")
  await page.getByLabel("Automatic copy within reviewed limits").check()
  await button("Review exact terms").click()
  const approved = button("Confirm disconnected mandate")
  await expect(approved).toBeDisabled()
  await expect(page.getByText("Isolated · No real funds", { exact: true })).toBeVisible()
  await expect(page.locator(".wpair").filter({ hasText: "Asset8090" })).toBeVisible()
  await page.getByLabel(/I reviewed this wallet/).check()
  await approved.press("Enter")
  await expect(page.locator(".wpair").filter({ hasText: "Recorded scope" })).toContainText(
    /Automatic copy · 12(?:\.0+)? pUSD/
  )
  const copied = deliver("copy", member)
  await page.getByRole("link", { name: "Accounts", exact: true }).click()
  await chooseAccount()
  const copy = desk.getByRole("article").filter({ hasText: copied.intent })
  await expect(copy).toContainText(copied.wallet)
  await expect(copy).toContainText("copy · " + member)
  await expect(copy).toContainText(/Signed spend5(?:\.0+)? pUSD/)
  await expect(copy).toContainText(/Reserved5\.050* pUSD/)
  await expect(copy).toContainText("Do not resend")
  await copy.getByRole("button", { name: "Reconcile receipt" }).click()
  await confirm("reconcile")
  await expect(copy).toContainText("Cost5.025000 pUSD")
  await expect(copy).toContainText(/Reserved0(?:\.0+)? pUSD/)
  await expect(copy).not.toContainText("Do not resend")
  await inspectTrade(copied.intent, /0\.0250* pUSD/, "Copy")
  for (const [variant, intent, posted] of [
    ["copy", copied.intent, "Cost5.025000 pUSD"],
    ["manual", bought.intent, "Cost1.005000 pUSD"],
    ["S5", partial, "Net proceeds3.124850 pUSD"],
  ]) {
    invoke(
      "import sys;from pathlib import Path;Path('/tmp/reopen').write_text(sys.argv[1])",
      variant
    )
    execFileSync("docker", ["restart", fixture], { timeout: 30000 })
    await expect
      .poll(async () => (await page.request.get("/health").catch(() => undefined))?.ok(), {
        timeout: 25000,
      })
      .toBe(true)
    await enter(page, fixture)
    await chooseAccount()
    const original = desk.getByRole("article").filter({ hasText: intent })
    await expect(original).toContainText(posted)
    await expect(original).not.toContainText("Do not resend")
    await expect(original.getByText(/^Settled ·/)).toHaveCount(1)
  }
  const restored = invoke("from tests.installed_orders import verify_receipts; verify_receipts()")
  expect(restored).toContain("manual one restored posting 2 .005 1.005000 " + bought.intent)
  expect(restored).toContain("S3 one restored posting 10 .16933 3.930670")
  expect(restored).toContain("S5 one restored posting 8 .13515 3.124850 " + partial)
  expect(restored).toContain("copy one restored posting 10 .025 5.025000 " + copied.intent)
  await expect(statement).toHaveCount(0, { timeout: 15000 })
  await expect(desk).toHaveCount(0)

  expect(requests).toEqual([id])
  await page.clock.setSystemTime(new Date())
  await ownerLifecycle(page, fixture, image, project)
})
async function ownerLifecycle(initial: Page, fixture: string, image: string, project: string) {
  const docker = (...args: string[]) =>
    execFileSync("docker", args, { encoding: "utf8", timeout: 35000 }).trim()
  const run = (source: string, ...args: string[]) =>
    docker("exec", fixture, "python", "-c", source, ...args)
  const root = "/run/polysia-orders/writer"
  const runtime = JSON.parse(docker("inspect", "-f", "{{json .Mounts}}", fixture)).find(
    (m: { Destination: string }) => m.Destination === root
  )
  expect(runtime.Name).toBe(project + "_order-runtime")
  expect(runtime.RW).toBe(false)
  const control = (name: string, value: string) =>
    run(
      "import sys;from pathlib import Path;Path('/tmp/'+sys.argv[1]).write_text(sys.argv[2])",
      name,
      value
    )
  // Return only the observations required by each assertion. Keep SDK payloads in the fixture.
  const read = (name: string) =>
    JSON.parse(
      run(
        "import sys;from pathlib import Path;r=Path(sys.argv[1]);assert not (r/'failure.json').exists();p=r/(sys.argv[2]+'.json');print(p.read_text() if p.exists() else 'null')",
        root,
        name
      )
    )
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
    runtime.Name + ":/venue:rw",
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
    const account = read("custody").wallet as string
    let page = initial
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    const link = (name: string) => page.getByRole("link", { name, exact: true }).click()
    const panel = (name: string) =>
      page
        .locator("section.wpanel")
        .filter({ has: page.getByRole("heading", { name, exact: true }) })
    const desk = () => panel("Orders and commitments")
    const cash = () =>
      panel("Wallet statement")
        .locator(".wpair")
        .filter({ hasText: /^Balance/ })
    async function open() {
      await context.clearCookies()
      page = await context.newPage()
      return enter(page, fixture)
    }
    const select = async () => {
      await button("Check account access").click()
      await page
        .locator("div.wrow")
        .filter({ hasText: account })
        .getByRole("button", { name: "Select account" })
        .click()
      await expect(cash()).toContainText("pUSD", { timeout: 15000 })
    }
    const settled = async (version: number, receipts: number) => {
      await expect
        .poll(() => read("observed"), { timeout: 100000, intervals: [300, 750, 1500] })
        .toEqual({ version, receipts })
      expect(new Set(read("attempts")).size).toBe(receipts)
    }
    async function mandate(version: number) {
      await expect.poll(() => read("generation"), { timeout: 14000 }).toBe(version)
      if (version === 1) await button("Review manual orders without a leader").click()
      else {
        await link("Builder")
        await page
          .locator("div.wrow")
          .filter({ hasText: members[version - 2] })
          .getByRole("button", { name: "Edit", exact: true })
          .click()
        await button("Copy budget").click()
      }
      const approval = panel(version === 1 ? "Account mandate" : "Copy budget")
      await approval.getByLabel("Trading wallet").selectOption(account)
      await approval.getByLabel("Joint debit limit").fill("80.00")
      await approval.getByLabel("Fee limit").fill("2.00")
      if (version === 3) {
        await approval.getByLabel(/Bay monitor/).check()
        await approval
          .locator(".wrow")
          .filter({ hasText: members[1] })
          .getByLabel("Weight")
          .fill("60")
        await approval
          .locator(".wrow")
          .filter({ hasText: members[2] })
          .getByLabel("Weight")
          .fill("40")
      }
      await approval
        .getByLabel(version === 1 ? "Allow manual sales" : "Automatic copy within reviewed limits")
        .check()
      await button("Review exact terms").click()
      await expect(approval).toContainText("Isolated · No real funds")
      await expect(approval).toContainText(account)
      await expect(approval).toContainText("Order count12")
      await expect(approval).toContainText("SalesAllowed within reviewed limits")
      if (version === 3) {
        await expect(approval).toContainText(/60% · 48(?:\.0+)? pUSD/)
        await expect(approval).toContainText(/40% · 32(?:\.0+)? pUSD/)
      }
      await approval.getByLabel(/I reviewed this wallet/).check()
      await button("Confirm disconnected mandate").click()
      await expect(approval).toContainText("Recorded generation" + version, { timeout: 15000 })
    }

    const installation = await open()
    await button("Connect read access").click()
    await expect(page.getByLabel("Access for")).toHaveValue("1")
    await expect(page.locator("input[type=password]")).toHaveCount(0)
    const request = page.waitForRequest((r) => r.url().endsWith("/api/connect-account"))
    const connected = page.waitForResponse((r) => r.url().endsWith("/api/connect-account"), {
      timeout: 35000,
    })
    await button("Request read access").click()
    const plan = (await request).postDataJSON()
    expect(Object.keys(plan).sort()).toEqual(["delegated", "lifetime", "operation"])
    const code = plan.operation.slice(0, 8)
    await expect(page.getByText(code, { exact: true })).toBeVisible()
    await page.keyboard.press("Escape")
    await expect(page.getByText(code, { exact: true })).toBeVisible()
    const output = execFileSync(
      "docker",
      [
        "exec",
        "-i",
        fixture,
        "python",
        "-m",
        "polysia.api.owner",
        "read-access",
        installation,
        code,
      ],
      {
        encoding: "utf8",
        timeout: 20000,
        input: "2".repeat(64) + "\n",
        stdio: ["pipe", "pipe", "pipe"],
      }
    )
    expect(output.trim()).toBe("ready\nreview")
    const grant = await (await connected).json()
    expect(grant.account.wallet).toBe(account)
    await expect(cash()).toContainText(/24(?:\.0+)? pUSD/)
    for (const mode of ["zero", "unavailable", "current"]) {
      control("owner-reading", mode)
      const readback = page.waitForResponse(
        (r) =>
          r.url().endsWith("/api/account-section") && r.request().postDataJSON().section === "funds"
      )
      await button("Refresh funds").click()
      await readback
      if (mode === "unavailable") {
        await expect(panel("Wallet statement")).toContainText("Cash after commitmentsUnverified")
        await expect(panel("Wallet statement")).toContainText(/Next buy ceiling(Unknown|Withheld)/)
      } else
        await expect(cash()).toContainText(
          mode === "zero" ? /^Balance0(?:\.0+)? pUSD/ : /26\.250* pUSD/
        )
    }
    const profile = page.getByRole("button", { name: /^Profile and settings ·/ })
    await profile.click()
    await button("Hide private details").click()
    await page.keyboard.press("Escape")
    await expect(page.getByText(/Linked accounts and downloads hidden/)).toBeVisible()
    await expect(page.getByText(account, { exact: true })).toHaveCount(0)
    await expect(cash()).toHaveCount(0)
    await profile.click()
    await button("Show private details").click()
    await page.keyboard.press("Escape")
    await expect(cash()).toContainText(/26\.250* pUSD/)
    await mandate(1)
    await settled(1, 0)
    const approvals: string[] = []
    page.on("request", (r) => {
      if (r.url().endsWith("/api/order-approve")) approvals.push(r.postDataJSON().intent)
    })
    await page.getByLabel("Nominal shares").fill("10")
    await page.getByLabel("Limit price").fill("0.50")
    for (const maximum of ["5.00", "5.05"]) {
      await page.getByLabel("Maximum debit").fill(maximum)
      const response = page.waitForResponse((r) => r.url().endsWith("/api/order-review"), {
        timeout: 18000,
      })
      await button("Review purchase").click()
      const reply = await response
      expect(reply.request().postDataJSON().instruction).toMatchObject({
        nominal: "10",
        limit: "0.50",
        maximum,
      })
      expect(reply.status()).toBe(maximum === "5.00" ? 409 : 200)
      if (maximum === "5.00") await expect(button("Approve purchase · isolated")).toHaveCount(0)
    }
    expect(approvals).toHaveLength(0)
    expect(read("attempts")).toBeNull()
    await button("Approve purchase · isolated").click()
    await settled(1, 1)
    expect(approvals).toEqual(read("attempts"))
    await expect(desk()).toContainText("Cost5.025000 pUSD", { timeout: 15000 })
    expect(read("custody")).toMatchObject({
      cash: "21.225000",
      holdings: [{ asset: "8090", shares: "10" }],
    })
    await desk().getByRole("combobox", { name: "Action" }).selectOption(approvals[0])
    await page.getByLabel("Nominal shares").fill("10")
    await page.getByLabel("Limit price").fill("0.40")
    await page.getByLabel("Maximum fee").fill("0.18")
    await button("Review sale").click()
    const reviewSale = page.getByRole("dialog")
    await expect(reviewSale).toContainText(/Signed sale10(?:\.0+)? shares/)
    await expect(reviewSale).toContainText("Opening intent" + approvals[0])
    await expect(reviewSale).toContainText("Remaining settled shares10 shares")
    await expect(reviewSale).toContainText("Your fee ceiling0.18 pUSD")
    await expect(reviewSale).toContainText("Maximum fee0.175000 pUSD")
    await expect(reviewSale).toContainText("Estimated taker fee0.084000 pUSD")
    await button("Approve sale · isolated").click()
    await settled(1, 2)
    expect(approvals).toEqual(read("attempts"))
    await expect(desk()).toContainText("Net proceeds3.930740", { timeout: 15000 })
    await expect(desk()).toContainText("Remaining settled shares0 shares")
    await expect(desk()).toContainText("Fee0.169260 pUSD")
    expect(read("custody").holdings).toEqual([])
    for (const version of [2, 3]) {
      await button("Pause entries").click()
      await button("Confirm pause").click()
      await expect(desk()).toContainText("ControlPaused")
      await mandate(version)
      await page.close()
      expect(context.pages()).toHaveLength(0)
      const total = version === 2 ? 4 : 8
      await settled(version, total)
      await open()
      await select()
      await expect(desk().getByRole("article")).toHaveCount(total)
      await expect(desk()).toContainText("stop loss")
      await expect(desk()).not.toContainText("Do not resend")
      expect(read("custody").holdings).toEqual([])
    }
    const statement = panel("Wallet statement")
    await page.getByLabel("Statement section").selectOption("trades")
    await expect(statement.getByText("Copy · settled fee")).toHaveCount(6, { timeout: 15000 })
    await expect(statement.getByText("Manual · settled fee")).toHaveCount(2)
    const download = page.waitForEvent("download", { timeout: 18000 })
    await button("Download page JSON").click()
    const file = await download
    const text = readFileSync(await file.path(), "utf8")
    const report = JSON.parse(text)
    expect(report.wallet).toBe(account)
    expect(report.rows).toHaveLength(8)
    expect(report.funds.balance).toBe("21.872960")
    expect(report.funds.reserved).toBe("0.000000")
    expect(text).not.toMatch(/"(session|lifetime|bearer|token|secret|signature)":/)
    for (const key of read("attempts")) {
      const receipt = JSON.parse(
        run(
          "import sys,json;from pathlib import Path;r=json.loads((Path(sys.argv[1])/(sys.argv[2]+'.receipt')).read_text());print(json.dumps(dict(trade=r['trade'],order=r['venue'],side=r['attempt']['side'])))",
          root,
          key
        )
      )
      const row = report.rows.find(
        (entry: { receipt?: { intent: string } }) => entry.receipt?.intent === key
      )
      expect(row).toMatchObject({ ...receipt, state: "CONFIRMED" })
      expect(row.shares).toMatch(/^10(?:\.0+)?$/)
      expect(row.receipt.fee).toMatch(row.side === "BUY" ? /^0\.0250*$/ : /^0\.169260*$/)
    }
    await button("Stop mandate").click()
    await button("Confirm stop").click()
    await expect(desk()).toContainText("ControlStopped")
    await button("Disconnect").click()
    await button("Confirm disconnect").click()
    await expect(desk()).toHaveCount(0)
    await expect(statement).toHaveCount(0)
    const proof = run("from tests.owner_lifecycle import verify;verify()")
    expect(proof).toContain(
      "Eight unique native orders, four closed lots, 0.777040 fees, 21.872960 pUSD, zero reserve"
    )
    console.log(proof)
    await link("Command Center")
    await button("Halt sends").click()
    await button("Confirm halted").click()
    await expect(panel("Installation")).toContainText("Send controlhalted")
    await page.getByRole("button", { name: /^Profile and settings ·/ }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Lock this tab" }).click()
    await expect(page.getByLabel("Two-minute owner code")).toBeVisible()
    await expect(panel("Installation")).toHaveCount(0)
  } finally {
    docker("stop", worker)
  }
}
