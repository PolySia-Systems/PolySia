import { expect, type Page, type TestInfo } from "@playwright/test"
import { resolve } from "node:path"
export async function substitute(
  page: Page,
  info: TestInfo,
  mode: "isolated" | "inspection" | "edit" | "planner" | "statement",
  probe = false
) {
  const isolated = mode === "isolated"
  const alternate = mode === "planner" || mode === "statement"
  const { build, normalizePath } = await import("vite")
  const dir = info.outputPath(probe ? "perturbed" : "substitution")
  await build({
    logLevel: "error",
    build: { outDir: dir },
    plugins: alternate
      ? [
          {
            name: "independent-consumer",
            enforce: "pre",
            transform(source, id) {
              if (probe && normalizePath(id).endsWith("/src/components/ui/toggle-group.tsx"))
                return source.replace("data-pressed:bg-surface", "data-pressed:bg-picked")
              if (probe && normalizePath(id).endsWith("/src/components/ui/button.tsx")) {
                // A single variant change at the control owner, discarded with this build.
                return source.replace(
                  "shadow-panel hover:bg-muted",
                  "shadow-panel underline hover:bg-muted"
                )
              }
            },
            generateBundle(_, bundle) {
              const ids = Object.values(bundle)
                .flatMap((item) => (item.type === "chunk" ? Object.keys(item.modules) : []))
                .map(normalizePath)
              expect(ids.some((id) => id.endsWith("/tests/alternate.tsx"))).toBe(true)
              expect(
                ids.filter((id) => /\/src\/(app\/App\.tsx|features\/[^/]+\/(state|ui)\/)/.test(id))
              ).toEqual([])
            },
          },
        ]
      : mode === "inspection"
        ? [
            {
              name: "reorder-destinations",
              enforce: "pre",
              transform(source, id) {
                if (!normalizePath(id).endsWith("/src/app/destinations.ts")) return
                const lines = source.split("\n")
                const i = lines.findIndex((l) => l.includes('id: "discovery"'))
                const j = lines.findIndex((l) => l.includes('id: "library"'))
                expect(i).toBeGreaterThan(0)
                expect(j).toBeGreaterThan(i)
                const item = lines[i]
                lines[i] = lines[j]
                lines[j] = item
                return lines.join("\n")
              },
            },
          ]
        : [],
    resolve: {
      alias: alternate
        ? [{ find: /^\.\/App$/, replacement: resolve("tests/alternate.tsx") }]
        : mode === "edit"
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
  await page.goto(
    mode === "edit"
      ? "/?tool=builder"
      : mode === "statement"
        ? "/?account=9a0a9c11-30ba-426f-8fd9-2424b6c50003"
        : "/"
  )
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
