import { expect, type Page, type Route, type TestInfo } from "@playwright/test"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"

export const railColumns = {
  budget: "@min-[56rem]:grid-cols-[22rem_minmax(0,1fr)]",
  accounts: "@min-[56rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]",
}

export async function substitute(
  page: Page,
  info: TestInfo,
  mode: "isolated" | "inspection" | "edit" | "planner" | "statement" | "follower" | "rail",
  probe = false
) {
  const isolated = mode === "isolated"
  const alternate = mode === "planner" || mode === "statement"
  const { build, normalizePath } = await import("vite")
  const dir = info.outputPath(probe ? "perturbed" : "substitution")
  const targets = new Map<string, string>()
  if (mode === "rail") {
    targets.set(
      "features/discovery/ui/search-layout.tsx",
      `
      export function SearchLayout({criteria,results}){
        return <section aria-label="Budget search" className="grid gap-4 p-4 border ${railColumns.budget}">
          <aside className="grid gap-2 content-start">{criteria}</aside>
          <div className="grid gap-3 content-start">{results}</div>
        </section>
      }
    `
    )
    targets.set(
      "features/wallets/ui/permission-layout.tsx",
      `
      export function PermissionLayout({cash,exposure,decisions}){
        return <div className="grid ${railColumns.accounts}">
          <div>{cash}{exposure}</div>
          <div className="min-w-0 bg-background">{decisions}</div>
        </div>
      }
    `
    )
  }
  if (mode === "follower") {
    // Controlled receipt boundary only. Keep the actual comparison, exact money
    // projection, request paths, disclosure and selection owners in the build.
    targets.set(
      "platform/workspace/independent.ts",
      `
      export * from "./independent.ts?qualified"
      import { entryHistory, closedResult } from "@/domain/follower"
      export function reportQuery(id, dates) {
        const queryKey=["runExport",id,dates]
        return {queryKey,retry:false,queryFn:({client})=>{
        const link=client.getQueryData(["workspace"]).linked_runs.find(r=>r.run_id===id)
        const address=link.address
        const a = address[12] === "a"
        const day=86400000, start=Date.parse(dates.from), stop=start+14*day
        const config={leader:address,source:"public",start_ms:link.start_ms,draft:{id:link.draft_id,revision:link.draft_revision},budget:"10",latency_limit_ms:30000}
        const point=(at_ms,equity_usd)=>({at_ms,equity_usd,allocation_usd:"10",status:"verified flat"})
        const journal=[]
        for(let t=start;t<stop;t+=30000)
          journal.push({kind:"public_poll",occurred_ms:t,evidence:{floor_ms:t-30000,clipped:false},seq:journal.length+1})
        const observations=[]
        const add=(kind,evidence)=>journal.push({seq:journal.length+1,kind,evidence,occurred_ms:stop-100})
        // Four independent conditions. Two wins, a loss and a flat at a half payout.
        const outcomes=a?[["1.08","0.54","1.08"],["0.04","0.02","0.04"],["0.52","0.26","0"],["2","1","1"]]:
                         [["0.36","0.18","0.36"],["0.08","0.04","0.08"],["0.04","0.02","0"],["2","1","1"]]
        for(const [i,[size,gross,amount]] of outcomes.entries()){
          const asset=String(i+1),condition="0x"+asset.repeat(64)
          const event={asset,condition,id:"buy-"+asset,side:"BUY",leader:address,source_ms:stop-5000+i,received_ms:stop-100}
          observations.push({event})
          add("observed",{source_id:event.id,asset,action:"BUY"})
          add("approved",{id:event.id,source_id:event.id,asset,condition,side:"BUY"})
          const fee=i===0?(a?"0.50":"0.10"):"0.00"
          add("matched",{intent_id:event.id,fee_usd:fee,gross_usd:gross,result:{fills:[{size,price:"0.50"}]}})
        }
        // Seventeen additional distinct markets missed, then another buy of
        // the oldest winner. Its original purchase must stay outside the 20.
        for(let i=5;i<=22;i++){
          const asset=String(i===22?1:i)
          const event={asset,condition:i===22?"0x"+"1".repeat(64):"0x"+i.toString(16).padStart(64,"0"),id:"skip-"+i,side:"BUY",leader:address,source_ms:stop-5000+i,received_ms:stop-100}
          observations.push({event})
          add("observed",{source_id:event.id,asset,action:"BUY"})
          add("skipped",{source_id:event.id,reason:"No qualifying quote"})
        }
        for(const [i,[,,amount]] of outcomes.entries()){
          const asset=String(i+1)
          add("modeled_resolution",{asset,payout:i===3?"0.5":i===2?"0":"1",value:amount})
          add("modeled_capital_return",{asset,amount})
        }
        journal.push({kind:"public_poll",occurred_ms:stop,evidence:{floor_ms:stop-30000,clipped:false},seq:journal.length+1})
        const period={start_ms:start,end_exclusive_ms:stop,journal_through_seq:journal.length,
          equity:{boundaries:[point(start,"10"),point(stop,a?"9.80":"10.10")]},
          activity:{allocated_usd:"0",fees_usd:a?"0.50":"0.10"},cash_receipts:{missing:0},
          decision_summary:{filled_orders:4,unfilled_orders:0,skipped:[{reason:"No qualifying quote",count:18}],follower_result_usd:a?"-0.20":"0.10"}}
        const report={period,config,run:id}
        // The lifetime query is deliberately absent. Updates must carry their own dated evidence.
        function verified(raw) {
          const entries = entryHistory(raw)
          for (const row of journal) entries.record(row)
          const days=entries.finish()
          return {raw,days,facts:days && closedResult(raw,{config,run:id,journal,observations},days)}
        }
        const publish=raw=>client.setQueryData(queryKey,verified(raw))
        if(!a) window.addEventListener("different-terms",()=>{
          publish({...report,config:{...config,entry:"5.00"}})
          window.addEventListener("same-terms",()=>publish(report),{once:true})
        },{once:true})
        if(!a) window.addEventListener("coverage",()=>{
          publish({...report,period:{...period,equity:{boundaries:period.equity.boundaries.slice(0,1)}}})
        },{once:true})
        if(!a) window.addEventListener("allocation-example",()=>{
          const known=d=>({...point(start+d*day,"115"),allocation_usd:"110"})
          const opening={...point(start,"100"),allocation_usd:"100"}
          const change=boundaries=>publish({...report,period:{...period,
            activity:{...period.activity,allocated_usd:"10"},equity:{boundaries}}})
          change([opening,known(5),known(14)])
          window.addEventListener("unmarked",()=>{
            change([opening,known(5),{...known(8),status:"unmarked",equity_usd:null},known(9),known(14)])
          },{once:true})
          window.addEventListener("original",()=>publish(report),{once:true})
        },{once:true})
        return verified(report)
        }}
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
  const railTheme = normalizePath(resolve("src/components/theme.css"))
  await build({
    logLevel: "error",
    build: { outDir: dir },
    plugins: [
      {
        name: "qualified-consumers",
        enforce: "pre",
        async load(id) {
          if (mode !== "rail" || normalizePath(id) !== railTheme) return
          const theme = await readFile(railTheme, "utf8")
          return theme + `\n@source inline("${Object.values(railColumns).join(" ")}");\n`
        },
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
        mode === "follower" || mode === "rail"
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
                          find: /^@\/features\/(discovery\/watchlist|builder|library|independent|settings(?:\/density)?|operations(?:\/host)?|shared|wallets)$/,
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
  existing: import("../src/generated/api/types.gen.ts").WorkspaceResponse["drafts"][number],
  lost = false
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
    if (lost) return route.abort("failed")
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
  if (lost) {
    const pending = page.locator("#save-" + existing.id)
    await expect(pending).toContainText("Save unconfirmed")
    await expect(pending).toContainText(existing.name)
    await expect(pending).toContainText("7.25")
    await expect(pending).toContainText("No matching change yet")
    await expect(save).toBeDisabled()
    await expect(control("Check saved draft")).toBeEnabled()
    await expect(field).toHaveValue("7.25")
    await expect(change).toBeFocused()
    await expect(page.getByText(/Inactive draft saved/)).toHaveCount(0)
    expect(requests).toEqual([existing.id])
    return
  }
  await expect(page.getByText(/Inactive draft saved/)).toBeVisible()
  await expect(page.getByText(existing.id, { exact: true })).toBeVisible()
  expect(requests).toEqual([existing.id])
}
