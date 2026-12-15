import { expect, type Page, type TestInfo } from "@playwright/test"
import { resolve } from "node:path"
export async function substitute(
  page: Page,
  info: TestInfo,
  mode: "isolated" | "inspection" | "edit"
) {
  const isolated = mode === "isolated"
  const { build } = await import("vite")
  const dir = info.outputPath("substitution")
  await build({
    logLevel: "error",
    build: { outDir: dir },
    resolve: {
      alias:
        mode === "edit"
          ? [
              {
                find: "@/features/builder/ui/workbench",
                replacement: resolve("tests/workbench.tsx"),
              },
            ]
          : [
              {
                find: /^@\/features\/discovery$/,
                replacement: resolve(
                  isolated ? "tests/preferences-only.tsx" : "tests/recompose.tsx"
                ),
              },
              ...(isolated
                ? [
                    {
                      find: /^@\/features\/(builder|library|independent|settings|operations|shared|wallets)$/,
                      replacement: resolve("tests/preferences-only.tsx"),
                    },
                    { find: "@/features", replacement: resolve(dir, "absent") },
                  ]
                : [
                    { find: "@/components/ui/avatar", replacement: resolve("tests/initials.tsx") },
                    {
                      find: "../../../brand/lockup-on-light.svg",
                      replacement: resolve("../brand/symbol-on-light.svg"),
                    },
                  ]),
            ],
    },
  })
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith("/api/")) return route.fallback()
    expect(url.pathname).toMatch(/^\/(?:assets\/[\w.-]+)?$/)
    return route.fulfill({ path: resolve(dir, url.pathname.slice(1) || "index.html") })
  })
  await page.goto(mode === "edit" ? "/?tool=builder" : "/")
}
export async function exerciseWorkbench(
  page: Page,
  info: TestInfo,
  existing: import("../src/generated/api/types.gen.ts").WorkspaceResponse["drafts"][number]
) {
  const { preview: prior, terms_id, ...fields } = existing
  expect(prior && terms_id).toBeTruthy()
  const expected = { ...fields, entry_usd: "7.25", review: "" }
  const control = (name: string) => page.getByRole("button", { name, exact: true })
  const sent = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>()
  const requests: string[] = []
  await page.route("**/api/draft", async (route) => {
    const value = route.request().postDataJSON()
    requests.push(value.id)
    expect(value).toEqual(expected)
    sent.resolve()
    await release.promise
    await route.fallback()
  })
  await substitute(page, info, "edit")
  await control("Reopen").click()
  const field = page.getByLabel("Per entry · USD", { exact: true })
  const change = control("Review layout")
  const save = control("Save inactive draft")
  await field.fill("7.251")
  await change.focus()
  await change.press("Enter")
  await expect(change).toBeFocused()
  await expect(page.getByRole("region", { name: "Draft review" })).toBeVisible()
  await expect(field).toHaveValue("7.251")
  await expect(field).toHaveAttribute("aria-invalid", "true")
  await expect(control("Preview draft")).toBeDisabled()
  await field.fill("7.25")
  const preview = page.waitForResponse("**/api/preview")
  await control("Preview draft").click()
  const answer = await (await preview).json()
  expected.review = answer.review
  expect(answer.preview).toContain("$7.25")
  await expect(save).toBeEnabled()
  await change.click()
  await expect(field).toHaveValue("7.25")
  await expect(page.getByRole("article")).toContainText(existing.address)
  await expect(save).toBeEnabled()
  await save.click()
  try {
    await sent.promise
    await change.click()
    await expect(change).toBeFocused()
    await expect(field).toHaveValue("7.25")
    await expect(field).toBeDisabled()
    await expect(save).toBeDisabled()
    await expect(page.getByRole("article")).toContainText(existing.address)
  } finally {
    release.resolve()
  }
  await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
  await expect(page.getByText(existing.id, { exact: true })).toBeVisible()
  expect(requests).toEqual([existing.id])
}
