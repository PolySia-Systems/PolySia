import assert from "node:assert/strict"
import {
  globSync,
  readFileSync,
  mkdirSync,
  mkdtempDisposableSync,
  writeFileSync,
  copyFileSync,
  renameSync,
} from "node:fs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { parseSync } from "@swc/core"

const source = (path) => readFileSync(path, "utf8")
test("features can move views and share navigation while peer, history and hook violations fail", () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "polysia-modules-"))
  function put(path, body) {
    const target = join(dir.path, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, body)
  }
  for (const name of ["tsconfig.app.json", ".oxlintrc.json", ".dependency-cruiser.mjs"])
    copyFileSync(name, join(dir.path, name))
  put("index.html", '<script type="module" src="/src/app/start.ts"></script>')
  put("src/app/start.ts", 'import "@/features/ledger"; import "@/features/report"')
  put("src/features/ledger/index.tsx", 'import "./navigation/filter"; import "./ui/total"')
  put("src/features/ledger/navigation/filter.ts", 'import "@/platform/navigation/routing"')
  put("src/platform/navigation/routing.ts", "history.pushState(null,'','?week')")
  put("src/features/ledger/ui/total.tsx", 'import "@/financial/currency"')
  put(
    "src/financial/currency.tsx",
    'import "./precision";export const value = <bdi data-metric="amount"/>'
  )
  put("src/financial/precision.ts", "export const decimal = 1n")
  put("src/domain/count.ts", "export const count = BigInt(2)")
  put("src/features/report/index.tsx", 'import "@/financial/currency";import "@/domain/count"')
  function check(tool, ...args) {
    const result = spawnSync(process.execPath, [resolve("node_modules", tool), ...args, "src"], {
      cwd: dir.path,
      encoding: "utf8",
    })
    assert.ifError(result.error)
    return { code: result.status, log: result.stdout + result.stderr }
  }
  const graph = () =>
    check("dependency-cruiser/bin/dependency-cruiser.mjs", "--config", ".dependency-cruiser.mjs")
  const lint = () => check("oxlint/bin/oxlint", "--format", "json", "--deny-warnings")
  for (const result of [graph(), lint()]) assert.equal(result.code, 0, result.log)
  put("src/domain/amounts.ts", 'export { count } from "./count"')
  put("src/domain/strategy.ts", 'import "./amounts"')
  put("src/features/report/index.tsx", 'import "@/financial/currency";import "@/domain/strategy"')
  const neutral = graph()
  assert.equal(neutral.code, 0, neutral.log)
  put("src/domain/strategy.ts", "export type Plan = string")
  put("src/features/report/index.tsx", 'import "@/financial/currency";import "@/domain/amounts"')
  put("src/domain/amounts.ts", 'import type { Plan } from "./strategy";import "./count"')
  assert.match(graph().log, /neutral-amounts/)
  put("src/domain/amounts.ts", 'import "./count"')
  put("src/domain/count.ts", 'import("./strategy")')
  assert.match(graph().log, /neutral-amounts/)
  put("src/domain/count.ts", "export const count = 2n")
  put("src/domain/strategy.ts", 'import "./amounts"')
  put("src/features/report/index.tsx", 'import "@/financial/currency";import "@/domain/strategy"')
  put("src/other/leaf.ts", "export const anything = true")
  assert.match(graph().log, /unclassified-orphan/)
  put("src/domain/count.ts", 'import "@/other/leaf"')
  assert.match(graph().log, /unclassified-module/)
  renameSync(join(dir.path, "src/other/leaf.ts"), join(dir.path, "src/domain/leaf.ts"))
  put("src/domain/count.ts", 'import "./leaf";import "./strategy"')
  put("src/domain/amounts.ts", "export const total = 2n")
  put("src/features/report/index.tsx", 'import "@/financial/currency";import "@/domain/count"')
  const classified = graph()
  assert.equal(classified.code, 0, classified.log)
  put(
    "src/features/ledger/ui/total.tsx",
    `export const copy = URL.createObjectURL(new Blob())
    export const format = new Intl.NumberFormat("en-US")`
  )
  const reinvented = lint()
  assert.notEqual(reinvented.code, 0)
  assert.match(reinvented.log, /no-restricted-properties/)
  put("src/features/ledger/ui/total.tsx", 'import "@/financial/currency"')
  const views = join(dir.path, "src/features/ledger/ui")
  mkdirSync(join(views, "compact"))
  renameSync(join(views, "total.tsx"), join(views, "compact", "total.tsx"))
  put("src/features/ledger/index.tsx", 'import "./navigation/filter"; import "./ui/compact/total"')
  const moved = graph()
  assert.equal(moved.code, 0, moved.log)
  put("src/generated/api/sdk.gen.ts", "export const save = 1, check = 2")
  put("src/features/report/index.tsx", 'import "./state/save";import "@/domain/count"')
  put("src/features/report/state/save.ts", 'import "../data/save"')
  put("src/features/report/data/save.ts", 'import { save } from "@/generated/api/sdk.gen"')
  put("src/features/report/state/check.ts", 'import "../data/save"')
  put(
    "src/features/report/index.tsx",
    'import "./state/save";import "./state/check";import "@/domain/count"'
  )
  const owned = graph()
  assert.equal(owned.code, 0, owned.log)
  put("src/features/report/state/save.ts", 'import "../data/save";import "../data/second"')
  put("src/features/report/data/second.ts", 'import { check } from "@/generated/api/sdk.gen"')
  assert.deepEqual([...owners(dir.path)].sort(), ["check", "save"])
  put(
    "src/features/report/data/second.ts",
    'import { save as retry } from "@/generated/api/sdk.gen"'
  )
  assert.throws(() => owners(dir.path), /one-operation-owner/)
  put("src/features/report/data/second.ts", 'import * as sdk from "@/generated/api/sdk.gen"')
  assert.throws(() => owners(dir.path), /named/)
  put("src/features/report/data/second.ts", 'import "@/generated/api/obsolete"')
  const duplicate = graph()
  assert.notEqual(duplicate.code, 0)
  assert.match(duplicate.log, /resolve-every-import/)
  put(
    "src/features/report/index.tsx",
    'import("@/features/ledger/ui/compact/total"); history.back()'
  )
  put(
    "src/financial/currency.tsx",
    'import type { Leak } from "../features/ledger/navigation/filter"'
  )
  const invalid = graph()
  assert.notEqual(invalid.code, 0)
  assert.match(invalid.log, /feature-isolation/)
  assert.match(invalid.log, /not-in-allowed: .*src\/financial\//)
  const misplaced = lint()
  assert.notEqual(misplaced.code, 0)
  assert.match(misplaced.log, /no-restricted-globals/)

  put("src/features/report/index.tsx", 'import "@/financial/currency"')
  put("src/app/navigation/links.ts", "window.history.back()")
  put(
    "src/features/report/ui/summary.tsx",
    `import { useEffect, useState } from "react"
     export function Summary({ active, value }) {
       if (active) useState(0)
       useEffect(() => console.log(value), [])
       return null
     }`
  )
  const unsafe = lint()
  assert.notEqual(unsafe.code, 0)
  assert.match(unsafe.log, /no-restricted-globals/)
  assert.match(unsafe.log, /rules-of-hooks/)
  assert.match(unsafe.log, /exhaustive-deps/)
})

function owners(cwd) {
  const claimed = new Set()
  for (const file of globSync(["src/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}", "tests/**/*.tsx"], {
    cwd,
    exclude: ["src/generated/**"],
  })) {
    const code = source(join(cwd, file))
    assert.doesNotMatch(
      code,
      /(?:\/\/|\/\*)\s*(?:oxlint|eslint)-disable\b/,
      "Source " + file + " · remove the lint suppression"
    )
    const tree = parseSync(code, {
      syntax: "typescript",
      tsx: file.endsWith("x"),
    })
    for (const statement of tree.body) {
      if (!statement.source?.value.match(/\/sdk\.gen(?:\.ts)?$/) || statement.typeOnly) continue
      assert.equal(statement.type, "ImportDeclaration", file)
      assert.ok(statement.specifiers.length, file)
      for (const specifier of statement.specifiers) {
        if (specifier.isTypeOnly) continue
        assert.equal(specifier.type, "ImportSpecifier", "Use named SDK imports")
        const id = (specifier.imported ?? specifier.local).value
        assert.ok(!claimed.has(id), "one-operation-owner " + id + " in " + file)
        claimed.add(id)
      }
    }
  }
  return claimed
}

test("each shipped operation has one binding and every guard has a consumer", () => {
  // Run the real numeric roots in a fresh Vite process without strategy code.
  const isolated = spawnSync(process.execPath, ["--input-type=module"], {
    encoding: "utf8",
    input: `
      import { createServer } from "vite"
      import { resolve } from "node:path"
      const server = await createServer({
        configFile: false,
        resolve: { alias: { "@": resolve("src") } },
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        optimizeDeps: { noDiscovery: true },
        plugins: [{ name: "unavailable-strategy", load(id) {
          if (id.endsWith("/domain/strategy.ts")) throw new Error("Unexpected strategy import")
        } }],
      })
      try {
        const { formatDecimal } = await server.ssrLoadModule("/src/financial/decimal.ts")
        if (formatDecimal("1234.00") !== "1,234.00") throw Error("Numeric root did not load")
        await server.ssrLoadModule("/src/domain/study.ts")
      } finally { await server.close() }
    `,
  })
  assert.ifError(isolated.error)
  assert.equal(isolated.status, 0, isolated.stderr)
  const operations = JSON.parse(source("src/generated/operations.json"))
  assert.deepEqual(owners("."), new Set(Object.keys(operations)))
  const guards = new Set(Object.entries(operations).map(([id, op]) => op.guard ?? id))
  assert.deepEqual(
    globSync("*.validator.js", { cwd: "src/generated/checks" }).sort(),
    [...guards, "failures"].map((id) => id + ".validator.js").sort()
  )
})

test("generated dimensions match both contract definitions and returned values", () => {
  const api = JSON.parse(source("../contracts/polysia.openapi.json"))
  const { ResearchBoard, Definitions, Ranking } = api.components.schemas
  const keys = JSON.parse(source("src/generated/metrics.json"))
  const sortable = ResearchBoard.properties.sort.enum
  const defined = Object.keys(Definitions.properties)
  for (const key of new Set([...keys, ...sortable, ...defined])) {
    const missing = Object.entries({
      generated: keys,
      sortable,
      defined,
      returned: Ranking.required,
    })
      .filter(([, fields]) => !fields.includes(key))
      .map(([source]) => source)
    assert.deepEqual(missing, [], key + " missing from " + missing.join(", "))
  }
  assert.deepEqual(keys, sortable, "Generated sort order")
})
