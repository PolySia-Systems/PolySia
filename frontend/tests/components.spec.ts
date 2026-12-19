import { test, expect } from "@playwright/test"
import { resolve } from "node:path"

test("decimal precision and keyboard review survive a change of host", async ({ page }, info) => {
  const { build } = await import("vite")
  const outDir = info.outputPath("controls")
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
  await page.addScriptTag({ path: resolve(outDir, "sample.js") })
  const large = "12,345,678,901,234,567,890.0000"
  await expect(page.locator("main p span")).toHaveCount(5)
  expect(await page.locator("main p span").allTextContents()).toEqual([
    "—", "0", "2.0000", "−0.00001", large,
  ])
  await expect(page.locator("bdi")).toHaveText(["—", "0", "+2.0000", "−0.00001", "+" + large])
  const trigger = page.getByRole("button", { name: "Review amount" })
  await trigger.press("Enter")
  const sheet = page.getByRole("dialog", { name: "Amount" })
  await expect(sheet.getByRole("button", { name: "Unavailable" })).toBeDisabled()
  await expect(sheet.getByRole("status")).toHaveText("0")
  await sheet.getByRole("button", { name: "Record" }).press("Space")
  await expect(sheet.getByRole("status")).toHaveText("1")
  await page.keyboard.press("Escape")
  await expect(trigger).toBeFocused()
})
