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
import postcss from "postcss"

const source = (path) => readFileSync(path, "utf8")
const css = postcss.parse(source(JSON.parse(source("components.json")).tailwind.css))
const refs = (value) => Array.from(value.matchAll(/var\((--[\w-]+)/g), (match) => match[1])
const rawColor = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i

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
  const lint = () => check("oxlint/bin/oxlint", "--deny-warnings")
  for (const result of [graph(), lint()]) assert.equal(result.code, 0, result.log)
  const views = join(dir.path, "src/features/ledger/ui")
  mkdirSync(join(views, "compact"))
  renameSync(join(views, "total.tsx"), join(views, "compact", "total.tsx"))
  put("src/features/ledger/index.tsx", 'import "./navigation/filter"; import "./ui/compact/total"')
  const moved = graph()
  assert.equal(moved.code, 0, moved.log)
  put("src/generated/receipt.cjs", 'exports.method="POST"')
  put("src/features/report/index.tsx", 'import "./state/save";import "@/domain/count"')
  put("src/features/report/state/save.ts", 'import "../data/save"')
  put("src/features/report/data/save.ts", 'import "@/generated/receipt.cjs"')
  put("src/features/report/state/check.ts", 'import "../data/save"')
  put(
    "src/features/report/index.tsx",
    'import "./state/save";import "./state/check";import "@/domain/count"'
  )
  const owned = graph()
  assert.equal(owned.code, 0, owned.log)
  put("src/features/report/state/save.ts", 'import "../data/save";import "../data/second"')
  put("src/features/report/data/second.ts", 'import "@/generated/receipt.cjs"')
  const duplicate = graph()
  assert.notEqual(duplicate.code, 0)
  assert.match(duplicate.log, /one-operation-owner/)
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

test("tokens flow from primitives through roles to component decisions", () => {
  const tokens = new Map()
  css.walkDecls(/^--/, (d) => {
    if (d.parent.name === "theme") return
    const name = d.prop
    const level = name.startsWith("--base-") ? 0 : name.startsWith("--part-") ? 2 : 1
    const parents = refs(d.value)
    if (level === 0) assert.deepEqual(parents, [], name)
    else {
      assert.ok(parents.length > 0, name)
      assert.doesNotMatch(d.value, rawColor, name)
      for (const parent of parents)
        assert.equal(tokens.get(parent), level - 1, name + " uses " + parent)
    }
    const group = d.parent.selector
    if (group === ".dark") assert.ok(tokens.has(name), name)
    else assert.ok(!tokens.has(name), "Duplicate " + name)
    tokens.set(name, level)
  })
  assert.deepEqual(new Set(tokens.values()), new Set([0, 1, 2]))
  css.walkAtRules("theme", (theme) =>
    theme.walkDecls((d) => {
      for (const name of refs(d.value))
        if (name !== "--hue") assert.ok(tokens.get(name) > 0, d.prop + " uses " + name)
    })
  )
})

test("shared CSS and product code keep control styling and financial presentation local", () => {
  const manifest = JSON.parse(source("package.json"))
  const packages = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
  css.walkAtRules("import", (rule) => {
    const target = rule.params.match(/^["']([^"']+)["']/)?.[1]
    assert.ok(
      packages.some((pkg) => target === pkg || target?.startsWith(pkg + "/")),
      rule.params
    )
  })
  css.walkRules((rule) => {
    if ([":root", ".dark", ":root, .dark"].includes(rule.selector.replace(/\s+/g, " "))) {
      rule.walkDecls((d) => assert.match(d.prop, /^(?:--|color-scheme$)/))
      return
    }
    assert.doesNotMatch(
      rule.selector,
      /data-slot|data-state|\.|#|^button\b|^\[role[=^]/,
      rule.selector
    )
    rule.walkDecls((d) => assert.doesNotMatch(d.value, rawColor, d.prop))
  })
  for (const path of globSync("src/**/*.{ts,tsx,js,jsx,mjs,cjs}", {
    exclude: ["src/generated/**"],
  })) {
    const file = path.replaceAll("\\", "/")
    const code = source(path)
    assert.doesNotMatch(code, rawColor, file)
    assert.doesNotMatch(
      code,
      /--base-|\[data-slot=|\.innerHTML\b|dangerouslySetInnerHTML|import\(\s*[^"'\x60\s]/,
      file
    )
    if (!file.startsWith("src/financial/"))
      assert.doesNotMatch(code, /\btext-(gain|loss)\b|data-metric\s*=/, file)
    if (!file.startsWith("src/platform/preferences/"))
      assert.doesNotMatch(code, /prefers-color-scheme|polysia\.appearance/, file)
    if (!file.startsWith("src/platform/workspace/"))
      assert.doesNotMatch(code, /\/api\/workspace\b|\bqueryKey:\s*\[\s*["']workspace["']/, file)
    if (!/^(?:src\/platform\/workspace|src\/features\/[^/]+\/data)\//.test(file))
      assert.doesNotMatch(code, /["'` ]\/api\//, file)
    if (!file.startsWith("src/platform/transport/"))
      assert.doesNotMatch(
        code,
        /\bfetch\s*\(|\bnew (?:XMLHttpRequest|EventSource|WebSocket)\b/,
        file
      )
    if (/^src\/features\/[^/]+\/.*\.tsx$/.test(file))
      assert.doesNotMatch(
        code,
        /\b(?:pnl|volume|amount)\??\.(?:toFixed|toLocaleString)\(|\{\s*[\w.]+\.(?:pnl|volume)\s*\}/i,
        file
      )
  }
  assert.doesNotMatch(source("index.html"), /<style\b|<script(?![^>]*\bsrc=)/i)
})

test("generated dimensions match both contract definitions and returned values", async () => {
  const api = JSON.parse(source("../contracts/research.openapi.json"))
  const { sort, definitions, rows } = api.components.schemas.ResearchBoard.properties
  const { metricKeys } = await import("../src/generated/metrics.ts")
  assert.deepEqual(metricKeys, sort.enum)
  assert.deepEqual(new Set(metricKeys), new Set(Object.keys(definitions.properties)))
  for (const metric of metricKeys) assert.ok(rows.items.required.includes(metric), metric)
})
