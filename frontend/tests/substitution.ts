import { expect, type Page, type Route, type TestInfo } from "@playwright/test"
import { resolve } from "node:path"
export async function substitute(
  page: Page,
  info: TestInfo,
  mode: "isolated" | "inspection" | "edit" | "planner" | "statement" | "follower",
  probe = false
) {
  const isolated = mode === "isolated"
  const alternate = mode === "planner" || mode === "statement"
  const { build, normalizePath } = await import("vite")
  const dir = info.outputPath(probe ? "perturbed" : "substitution")
  const targets = new Map<string, string>()
  if (mode === "follower") {
    // Controlled receipt boundary only. Keep the actual comparison, exact money
    // projection, request paths, disclosure and selection owners in the build.
    targets.set(
      "features/discovery/state/use-closed.ts",
      `
      import {useSyncExternalStore} from "react"
      import {closedResult} from "@/domain/follower"
      export {matchingTerms} from "@/platform/workspace/independent"
      function subscribe(listener) {
        window.addEventListener("coverage", listener)
        return () => window.removeEventListener("coverage", listener)
      }
      export function useClosed(address, dates) {
        const missing = useSyncExternalStore(subscribe,()=>window.withdrawn)
        const a = address[12] === "a"
        const day=86400000, start=Date.parse(dates.from), stop=start+14*day
        const config={leader:address,source:"public",start_ms:start-1,budget:"10",latency_limit_ms:30000}
        const point=(at_ms,equity_usd)=>({at_ms,equity_usd,allocation_usd:"10",status:"verified flat"})
        const journal=[]
        for(let t=start;t<=stop;t+=30000)
          journal.push({kind:"public_poll",occurred_ms:t,evidence:{floor_ms:t-30000,clipped:false},seq:journal.length+1})
        const period={start_ms:start,end_exclusive_ms:stop,journal_through_seq:journal.length,
          equity:{boundaries:[point(start,"10"),point(stop,a?"9.80":"10.10")]},
          activity:{allocated_usd:"0",fees_usd:a?"0.50":"0.10"},cash_receipts:{missing:0},
          decision_summary:{filled_orders:1,follower_result_usd:a?"-0.20":"0.10"}}
        const report={period,config,run:address}
        if(missing && !a) journal.pop()
        const facts=closedResult(report,{config,run:address,journal})
        return facts ? {facts,report} : {gap:"Closing receipt unavailable",retry:()=>{window.withdrawn=false; window.dispatchEvent(new Event("coverage"))}}
      }
    `
    )
  }
  if (mode === "inspection") {
    targets.set(
      "app/destinations.ts",
      `
      import { destinations as items } from "./destinations.ts?qualified"
      export * from "./destinations.ts?qualified"
      const index = id => {
        const matches = items.filter(item => item.id === id)
        if(matches.length !== 1) throw Error("Expected one destination " + id)
        return items.indexOf(matches[0])
      }
      const first = index("discovery"), second = index("library")
      if (first >= second) throw Error("Expected a change to the original destination order")
      export const destinations = [...items]
      destinations[first] = items[second]
      destinations[second] = items[first]
    `
    )
  }
  if (probe) {
    // Delegate through the real owners, including refs, disabled state and portal props.
    targets.set(
      "components/ui/button.tsx",
      `
      import { Button as Owner } from "./button.tsx?qualified"
      export * from "./button.tsx?qualified"
      export function Button(props) {
        return <Owner {...props} style={props.variant === "outline"
          ? {...props.style, textDecorationLine:"underline"} : props.style}/>
      }
    `
    )
    targets.set(
      "components/ui/toggle-group.tsx",
      `
      import { ToggleGroupItem as Owner } from "./toggle-group.tsx?qualified"
      export * from "./toggle-group.tsx?qualified"
      export function ToggleGroupItem(props) {
        return <Owner {...props} className={[props.className,"data-pressed:bg-picked"].join(" ")}/>
      }
    `
    )
  }
  const resolved = new Set<string>()
  await build({
    logLevel: "error",
    build: { outDir: dir },
    plugins: [
      {
        name: "qualified-consumers",
        enforce: "pre",
        transform(_, id) {
          for (const [file, variation] of targets) {
            if (normalizePath(id) !== normalizePath(resolve("src", file))) continue
            expect(resolved.has(file), "Ambiguous substitution " + file).toBe(false)
            resolved.add(file)
            return variation
          }
        },
        generateBundle(_, bundle) {
          expect([...resolved].sort()).toEqual([...targets.keys()].sort())
          if (!alternate) return
          const ids = Object.values(bundle)
            .flatMap((item) => (item.type === "chunk" ? Object.keys(item.modules) : []))
            .map(normalizePath)
          expect(ids.some((id) => id.endsWith("/tests/alternate.tsx"))).toBe(true)
          expect(
            ids.filter((id) => /\/src\/(app\/App\.tsx|features\/[^/]+\/(state|ui)\/)/.test(id))
          ).toEqual([])
        },
      },
    ],
    resolve: {
      alias:
        mode === "follower"
          ? []
          : alternate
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
                        {
                          find: "@/components/ui/avatar",
                          replacement: resolve("tests/initials.tsx"),
                        },
                        {
                          find: "../../../brand/signal.svg",
                          replacement: resolve("tests/initials.tsx"),
                        },
                      ]),
                ],
    },
  })
  const serve = (route: Route) => {
    const url = new URL(route.request().url())
    if (url.pathname.startsWith("/api/")) return route.fallback()
    expect(url.pathname).toMatch(/^\/(?:assets\/[\w.-]+)?$/)
    return route.fulfill({ path: resolve(dir, url.pathname.slice(1) || "index.html") })
  }
  await page.route("**/*", serve)
  await page.goto(
    mode === "edit"
      ? "/?tool=builder"
      : mode === "statement"
        ? "/?account=9a0a9c11-30ba-426f-8fd9-2424b6c50003"
        : "/"
  )
  return () => page.unroute("**/*", serve)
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
