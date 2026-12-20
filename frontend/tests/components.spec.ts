import { test, expect } from "@playwright/test"
import { resolve } from "node:path"

let script: string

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
        formats: ["iife"],
        fileName: () => "sample.js",
      },
    },
  })
  script = resolve(outDir, "sample.js")
})

test.beforeEach(async ({ page }) => {
  await page.addScriptTag({ path: script })
})

test("decimal precision and keyboard review survive a change of host", async ({ page }) => {
  const large = "12,345,678,901,234,567,890.0000"
  await expect(page.locator("main p span")).toHaveCount(5)
  expect(await page.locator("main p span").allTextContents()).toEqual([
    "—", "0", "2.0000", "−0.00001", large,
  ])
  await expect(page.locator("bdi")).toHaveText(["—", "0", "+2.0000", "−0.00001", "+" + large])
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
