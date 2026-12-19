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
  const lint = () => check("oxlint/bin/oxlint", "--deny-warnings", "tests")
  const alternate = "tests/alternate.tsx"
  put(alternate, "export const Alternate = () => <button>Review</button>")
  const raw = lint()
  assert.notEqual(raw.code, 0)
  assert.match(raw.log, /forbid-elements/)
  put(
    alternate,
    'import {Button} from "@/components/ui/button"; export const Alternate = () => <Button>Review</Button>'
  )
  for (const result of [graph(), lint()]) assert.equal(result.code, 0, result.log)
  put(
    "src/features/ledger/ui/total.tsx",
    `export const illegal = <select><option>One</option></select>
    export const copy = URL.createObjectURL(new Blob())
    export const format = new Intl.NumberFormat("en-US")`
  )
  const reinvented = lint()
  assert.notEqual(reinvented.code, 0)
  assert.match(reinvented.log, /forbid-elements/)
  assert.match(reinvented.log, /no-restricted-properties/)
  put("src/features/ledger/ui/total.tsx", 'import "@/financial/currency"')
  const views = join(dir.path, "src/features/ledger/ui")
  mkdirSync(join(views, "compact"))
  renameSync(join(views, "total.tsx"), join(views, "compact", "total.tsx"))
  put("src/features/ledger/index.tsx", 'import "./navigation/filter"; import "./ui/compact/total"')
  const moved = graph()
  assert.equal(moved.code, 0, moved.log)
  const nested = "src/features/ledger/ui/compact/total.tsx"
  put(
    "src/components/ui/action.tsx",
    'export const Action = () => <button type="button">Read</button>'
  )
  put(
    nested,
    'import "@/financial/currency";import {Action as Open} from "@/components/ui/action"; export const Body = <section><a href="/reports">Reports</a><Open/></section>'
  )
  for (const result of [graph(), lint()]) assert.equal(result.code, 0, result.log)
  owners(dir.path)
  put(nested, "const Local = () => <button>Review</button>; export const Body = <Local/>")
  const literal = lint()
  assert.notEqual(literal.code, 0)
  assert.match(literal.log, /forbid-elements/)
  put(nested, "export const Body = <fieldset><legend>Amount</legend></fieldset>")
  const bareGroup = lint()
  assert.notEqual(bareGroup.code, 0)
  assert.match(bareGroup.log, /forbid-elements/)
  put(nested, 'export const Body = createElement("select")')
  const factory = lint()
  assert.notEqual(factory.code, 0)
  assert.match(factory.log, /forbid-elements/)
  for (const code of [
    "export const Body = <fieldset><legend>Order</legend></fieldset>",
    'import {createElement as group} from "react";export const Body=group("fieldset")',
    'const Kind="legend";export const Body=<Kind/>',
    'export const Body = <div role="button">Open</div>',
    'export const Amounts = <div role="table">Balance</div>',
    "export const Picker = accounts.map(account => <Action aria-pressed={account.wallet === current}/>)",
    "export const Switch = options.map(v => {const here = v.key === active; return <Pick aria-pressed={here} />})",
    "export const Choices = rows.map(r => <Action aria-pressed={selected === r.id} onClick={()=>choose(r.id)} />)",
    'import {createElement as make} from "react";export const Body=make("div",{role:"button",tabIndex:0,onClick:()=>undefined},"Open")',
    'const controls={Action:"button"} as const;export const Body=<controls.Action type="button">Open</controls.Action>',
    'const Local="div"; export const Body=<Local role="button" onClick={()=>{}} tabIndex={0}>Open</Local>',
    'const props={role:"button"};export const Body=<div {...props}/>',
    'const Local = "button";export const Body = <Local/>',
    'const Local = ("button" as const);export const Body = <Local/>',
    'import React from "react";const {createElement: make}=React;export const Body=make("button")',
    'import {createElement} from "react";const make=(kind:"button")=>createElement(kind);export const Body=make("button")',
    "/* oxlint-disable */ export const Body=<button/>",
    "/* eslint-disable-next-line react/forbid-elements */\nexport const Body=<select/>",
    'import {createElement as make} from "react";export const Body = make("select")',
    'import R from "react";const make=R.createElement;export const Body = make("button")',
  ]) {
    put(nested, code)
    assert.throws(() => owners(dir.path), /shared control/, code)
  }
  put(
    nested,
    'export const Body=<article><a href="/">Home</a><Choice value={[current]}>{options.map(x=><Item value={x}/>)}</Choice><Action aria-pressed={flag === true}/><Action aria-pressed={pinned}/><Action onClick={save}/></article>'
  )
  owners(dir.path)
  put("node_modules/@base-ui/react/button/index.js", "export const Button = 1")
  put(
    nested,
    'import {Button as Primitive} from "@base-ui/react/button";export const Body=<Primitive/>'
  )
  const bypass = graph()
  assert.notEqual(bypass.code, 0)
  assert.match(bypass.log, /not-in-allowed: .*features.*base-ui/)
  put(nested, 'import "@/financial/currency";import "@/components/ui/action"')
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
    if (/^src\/features\/[^/]+\/.*\.tsx$/.test(file)) {
      assert.doesNotMatch(
        code,
        /\brounded-panel\b|\bnew Date\(|\.toISOString\(|\borigin:\s*["']Saved research["']/,
        file
      )
      assert.doesNotMatch(
        code,
        /\b(?:pnl|volume|amount|cash|reserved|available|matched|original|shares)\??\.(?:toFixed|toLocaleString)\(|(?<!=)\{\s*[\w.]+\.(?:pnl|volume|budget_usd|entry_usd|minimum_cost|spendable_usd|fees_usd|gross_usd|subtotal_usdc)\s*\}/i,
        file
      )
    }
  }
  assert.doesNotMatch(source("index.html"), /<style\b|<script(?![^>]*\bsrc=)/i)
})

// Oxlint owns native elements and literal createElement calls. Cover indirect
// construction and interactive roles that would also prohibit ordinary status text
// under the broader prefer-tag-over-role rule.
const covered = new Set(
  JSON.parse(source(".oxlintrc.json"))
    .overrides.map((item) => item.rules["react/forbid-elements"])
    .find(Array.isArray)[1].forbid
)
const roles = new Set([
  "button",
  "checkbox",
  "radio",
  "switch",
  "combobox",
  "textbox",
  "listbox",
  "option",
  "dialog",
  "alertdialog",
  "table",
  "tab",
  "slider",
  "menuitem",
])
function checkControls(tree, file) {
  const aliases = new Map()
  const factories = new Set(["createElement", "jsx", "jsxs", "jsxDEV"])
  const unwrap = (node) => {
    while (
      [
        "TsAsExpression",
        "TsConstAssertion",
        "TsSatisfiesExpression",
        "ParenthesisExpression",
        "TsNonNullExpression",
      ].includes(node?.type)
    )
      node = node.expression
    return node
  }
  const name = (node) => {
    node = unwrap(node)
    if (node?.type === "MemberExpression" || node?.type === "JSXMemberExpression") {
      const key = node.property.expression ?? node.property
      return factories.has(key.value) ? key.value : aliases.get(node.object.value + "." + key.value)
    }
    return node?.type === "Identifier" ? (aliases.get(node.value) ?? node.value) : node?.value
  }
  const tests = new Map()
  function visit(node, repeated = false) {
    if (!node || typeof node !== "object") return
    if (
      node.type === "CallExpression" &&
      ["map", "flatMap", "from"].includes(node.callee?.property?.value)
    )
      repeated = true
    if (node.type === "ImportSpecifier" && node.imported)
      aliases.set(node.local.value, node.imported.value)
    if (node.type === "VariableDeclarator") {
      if (node.id.type === "Identifier") {
        const value = unwrap(node.init)
        aliases.set(node.id.value, name(value))
        tests.set(node.id.value, value)
        if (value?.type === "ObjectExpression")
          for (const prop of value.properties)
            if (prop.key) aliases.set(node.id.value + "." + prop.key.value, name(prop.value))
      }
      if (node.id.type === "ObjectPattern") {
        for (const prop of node.id.properties)
          if (factories.has(prop.key?.value))
            aliases.set(prop.value?.value ?? prop.key.value, prop.key.value)
      }
    }
    if (repeated && (node.name?.value === "aria-pressed" || node.key?.value === "aria-pressed")) {
      const raw = unwrap(node.value?.expression ?? node.value)
      const expression = raw?.type === "Identifier" ? tests.get(raw.value) : raw
      assert.ok(
        !(
          expression?.type === "BinaryExpression" &&
          ["==", "===", "!=", "!=="].includes(expression.operator)
        ),
        "shared control for exclusive selection " + file
      )
    }
    if (node.type === "JSXOpeningElement") {
      const tag = node.name.value
      if (node.name.type === "Identifier" && /^[a-z]/.test(tag))
        assert.ok(!covered.has(tag), "shared control " + file)
      if (node.name.type === "JSXMemberExpression" || (/^[A-Z_$]/.test(tag) && aliases.has(tag)))
        assert.ok(!covered.has(name(node.name)), "shared control " + file)
    }
    // Interactive semantics belong to the primitive regardless of which element,
    // component alias, factory or props spread eventually receives the role.
    if (
      (node.type === "JSXAttribute" && node.name?.value === "role") ||
      (node.type === "KeyValueProperty" && node.key?.value === "role")
    ) {
      const value = node.value
      assert.ok(!roles.has(name(value?.expression ?? value)), "shared control " + file)
    }
    if (node.type === "CallExpression" && factories.has(name(node.callee))) {
      const tag = node.arguments[0]?.expression
      // Literal createElement is already checked by Oxlint. Dynamic tag factories
      // cannot prove that the caller supplied a structural element. Use JSX or a component.
      if (node.callee.value !== "createElement" || tag?.type !== "StringLiteral") {
        const target = name(tag)
        assert.ok(
          !covered.has(target) && (unwrap(tag)?.type === "StringLiteral" || /^[A-Z]/.test(target)),
          "shared control " + file
        )
      }
    }
    for (const child of Object.values(node)) visit(child, repeated)
  }
  visit(tree)
}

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
      "shared control " + file
    )
    const tree = parseSync(code, {
      syntax: "typescript",
      tsx: file.endsWith("x"),
    })
    if (!file.replaceAll("\\", "/").startsWith("src/components/ui/")) checkControls(tree, file)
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
  assert.deepEqual(keys, ResearchBoard.properties.sort.enum)
  assert.deepEqual(new Set(keys), new Set(Object.keys(Definitions.properties)))
  for (const key of keys) assert.ok(Ranking.required.includes(key), key)
})
