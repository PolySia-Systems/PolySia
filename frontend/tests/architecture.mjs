import assert from "node:assert/strict"
import { globSync, readFileSync } from "node:fs"
import { test } from "node:test"
import postcss from "postcss"

const source = (path) => readFileSync(path, "utf8")
const css = postcss.parse(source("src/index.css"))
const refs = (value) => Array.from(value.matchAll(/var\((--[\w-]+)/g), (match) => match[1])
const rawColor = /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch)\(/i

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
  css.walkAtRules("import", (rule) =>
    assert.match(
      rule.params,
      /^"(tailwindcss|tw-animate-css|shadcn\/tailwind.css|@fontsource-variable\/inter)"(?: source\("\.\/"\))?$/
    )
  )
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
  for (const file of globSync("src/**/*.{ts,tsx,js,jsx,mjs,cjs}", {
    exclude: ["src/generated/**"],
  })) {
    const code = source(file)
    assert.doesNotMatch(code, rawColor, file)
    assert.doesNotMatch(
      code,
      /--base-|\[data-slot=|\.innerHTML\b|dangerouslySetInnerHTML|import\(\s*[^"'\x60\s]/,
      file
    )
    if (!file.endsWith("metrics.tsx"))
      assert.doesNotMatch(
        code,
        /\btext-(gain|loss)\b|data-metric=|\.toFixed\(|\.toLocaleString\(/,
        file
      )
    if (!file.endsWith("preferences.ts"))
      assert.doesNotMatch(
        code,
        /\b(?:sessionStorage|localStorage)\b|prefers-color-scheme|polysia\.appearance/,
        file
      )
    if (!file.endsWith("use-rankings.ts"))
      assert.doesNotMatch(code, /\bhistory\.(?:state|pushState|replaceState|back|forward)\b/, file)
    if (!file.endsWith("api.ts"))
      assert.doesNotMatch(
        code,
        /\bfetch\s*\(|\bnew (?:XMLHttpRequest|EventSource|WebSocket)\b/,
        file
      )
    if (file.endsWith("tsx"))
      assert.doesNotMatch(
        code,
        /["'](?:PnL|Volume|USDC|USD notional|shares)["']|\/api\/|\.rows\[[^\]]+\]\.(?:pnl|volume)/,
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
