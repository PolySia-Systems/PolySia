import { test, expect } from "@playwright/test"
import { resolve } from "node:path"

let script: string
let styles: string

// Build the isolated host once. Each case still gets a fresh page and context.
test.describe.configure({ mode: "default" })

test.beforeAll(async () => {
  const { build } = await import("vite")
  const outDir = test.info().outputPath("controls")
  await build({
    logLevel: "error",
    publicDir: false,
    define: { "process.env.NODE_ENV": '"production"' },
    build: {
      outDir,
      lib: {
        entry: resolve("tests/components.tsx"),
        name: "Controls",
        cssFileName: "controls",
        formats: ["iife"],
        fileName: () => "sample.js",
      },
    },
  })
  script = resolve(outDir, "sample.js")
  styles = resolve(outDir, "controls.css")
})

test.beforeEach(async ({ page }) => {
  await page.addStyleTag({ path: styles })
  await page.addScriptTag({ path: script })
})

test("decimal precision and keyboard review survive a change of host", async ({ page }) => {
  const large = "12,345,678,901,234,567,890.0000"
  await expect(page.locator("main > p span")).toHaveCount(5)
  expect(await page.locator("main > p span").allTextContents()).toEqual([
    "—",
    "0",
    "2.0000",
    "−0.00001",
    large,
  ])
  await expect(page.locator("main > p bdi")).toHaveText([
    "—",
    "0",
    "+2.0000",
    "−0.00001",
    "+" + large,
  ])
  const group = page.getByRole("region", { name: "Price, result and order" })
  const move = group.getByText("0.010001 USD/share higher")
  const loss = group.locator("bdi")
  const status = group.getByText("2 of 10 sold · 8 canceled", { exact: true })
  const colors = () =>
    Promise.all(
      [move, loss, status].map((item) => item.evaluate((el) => getComputedStyle(el).color))
    )
  for (const dark of [false, true]) {
    await page.evaluate((dark) => document.documentElement.classList.toggle("dark", dark), dark)
    const [normal, negative, confirmed] = await colors()
    const change = await page.addStyleTag({ content: ":root { --price-direction: #10513c; }" })
    expect(await colors()).toEqual(["rgb(16, 81, 60)", negative, confirmed])
    expect(normal).not.toBe("rgb(16, 81, 60)")
    await change.evaluate((el) => (el as Element).remove())
    expect(await colors()).toEqual([normal, negative, confirmed])
  }
  await page.emulateMedia({ forcedColors: "active" })
  await expect(move).toBeVisible()
  await expect(group).toContainText("Bid–ask spread · 0.02 USD/share")
  await expect(group).toContainText("Position PnL · −0.00000001 USD")
  await expect(status).toBeVisible()
  await expect(group).toContainText("8 shares still held")
  await page.emulateMedia({ forcedColors: "none" })
  await page.evaluate(() => document.documentElement.classList.remove("dark"))
  const trigger = page.getByRole("button", { name: "Review amount" })
  await trigger.press("Enter")
  const sheet = page.getByRole("dialog", { name: "Amount" })
  await expect(sheet.getByRole("button", { name: "Close", exact: true })).toBeVisible()
  await expect(sheet.getByRole("button", { name: "Unavailable" })).toBeDisabled()
  await expect(sheet.getByRole("status")).toHaveText("0")
  await sheet.getByRole("button", { name: "Record" }).press("Space")
  await expect(sheet.getByRole("status")).toHaveText("1")
  await page.keyboard.press("Escape")
  await expect(trigger).toBeFocused()
  await expect(sheet).toBeHidden()
  await trigger.press("Enter")
  const close = sheet.getByRole("button", { name: "Close", exact: true })
  await expect(close).toBeEnabled()
  await close.press("Enter")
  await expect(sheet).toBeHidden()
  await expect(trigger).toBeFocused()
})

test("keyboard paging moves to the result count before the next record", async ({ page }) => {
  const directory = page.getByRole("region", { name: "Accounts" })
  const results = directory.getByRole("status")
  const back = directory.getByRole("button", { name: "Previous results" })
  const next = directory.getByRole("button", { name: "More results" })
  await expect(back).toBeDisabled()
  await next.press("Enter")
  await expect(results).toHaveText("Second page")
  await expect(results).toBeFocused()
  await expect(next).toBeDisabled()
  await page.keyboard.press("Tab")
  await expect(directory.getByRole("button", { name: "Forward · Portfolio" })).toBeFocused()
  await back.press("Space")
  await expect(results).toHaveText("First page")
  await expect(results).toBeFocused()
})
