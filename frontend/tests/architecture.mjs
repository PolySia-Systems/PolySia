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
  // Verify the diagnostic independently of terminal width, color and CI output wrapping.
  const lint = () => check("oxlint/bin/oxlint", "--format", "json", "--deny-warnings", "tests")
  const alternate = "tests/alternate.tsx"
  put(alternate, "export const Alternate = () => <button>Review</button>")
  const raw = lint()
  assert.notEqual(raw.code, 0)
  assert.match(raw.log, /forbid-elements/)
  assert.match(raw.log, /Button from @\/components\/ui\/button/)
  put(
    alternate,
    'import {Button} from "@/components/ui/button"; export const Alternate = () => <Button>Review</Button>'
  )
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
    `export const illegal = <select><option>One</option></select>
    export const copy = URL.createObjectURL(new Blob())
    export const format = new Intl.NumberFormat("en-US")`
  )
  const reinvented = lint()
  assert.notEqual(reinvented.code, 0)
  assert.match(reinvented.log, /forbid-elements/)
  assert.match(reinvented.log, /no-restricted-properties/)
  assert.match(reinvented.log, /MetricValue from @\/financial\/values/)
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
  assert.throws(() => owners(dir.path), /shared control.*action.*Button/)
  put(
    "src/components/ui/action.tsx",
    'import {Button} from "./button"; export const Action = () => <Button>Read</Button>'
  )
  const button = "src/components/ui/button.tsx"
  const vendor = 'import {Button as Base} from "@base-ui/react/button";'
  const valid = vendor + "export function Button(props) { return <Base {...props}/> }"
  put(button, valid)
  owners(dir.path)
  for (const extra of [
    "export { Base as CompareButton }",
    "const Raw = Base; export { Raw as CompareButton }",
    "export const CompareButton = Base",
    "export default Base",
    "export const { Trigger: CompareTrigger } = Base",
    "function Wrapped(){ const Base = 1; return Base }; export { Base as Raw }",
    'const Extra=()=> <Other/>;import {Button as Other} from "@base-ui/react/button"',
    "export const raw = { control: Base }",
    "function Extra(){return <button/>}",
    "const Duplicate = () => <Base/>",
    'import {Button as Other} from "@base-ui/react/button";const Alias=Other;const Extra=()=> <Alias/>',
    'import {createElement as make} from "react";const Extra=()=>make(Base)',
    'const Extra=()=>React.createElement("button")',
    'import {createElement as element} from "react";const render=element.bind(null,"button");const Extra=()=>render(null,"Read")',
    'import R from "react";const Extra=()=>Reflect.apply(R.createElement,null,["button"])',
    'const Extra=()=> <div role="button"/>',
  ]) {
    put(button, valid + ";" + extra)
    assert.throws(() => owners(dir.path), /shared control.*button.*Button/, extra)
  }
  put(button, vendor + "function Button({busy}) {return busy ? <Base disabled/> : <Base/>}")
  assert.throws(() => owners(dir.path), /shared control.*button.*Button/)
  put(
    button,
    valid +
      ';export { Button as CompareButton };export const Message=()=> <section role="status">Saved</section>'
  )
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
    'import * as React from "react";const {createElement: element}=React;const render=element.bind(null,"button");export const Body=()=>render(null,"Review")',
    'import * as React from "react";const ns=React;export const Body=ns.createElement.bind(null,"button")',
    'import * as React from "react";const key="createElement";export const Body=React[key]("button")',
    'import {jsx as render} from "react/jsx-runtime";export const Body=render.call(null,"button",{})',
    'import {createElement as element} from "react";const render=element.bind(null,"button");export const Body=()=>render(null,"Review")',
  ]) {
    put(nested, code)
    assert.throws(() => owners(dir.path), /shared control/, code)
  }
  put(
    nested,
    'import R, {createElement as make} from "react";export const Good=make(Action);export const Other=R.createElement(Action); export const Body=<article><a href="/">Home</a><Choice value={[current]}>{options.map(x=><Item value={x}/>)}</Choice><Action aria-pressed={flag === true}/><Action aria-pressed={pinned}/><Action onClick={save}/></article>'
  )
  owners(dir.path)
  for (const [code, reason] of [
    ["export const View=()=> <button/>", /Button/],
    [
      'function View({compact}:{compact:boolean}){const opts:{Action?:"span"}=compact?{Action:"span"}:{};const {Action="button"}=opts;return <Action/>}',
      /Button/,
    ],
    [
      'const opts=compact?{}:{label:"span"};const {label:Tag="input"}=opts;const View=()=> <Tag/>',
      /Input/,
    ],
    [
      'const parts=["button"] as const;const copy=[...parts] as const;const T=copy[0];export function View(){return <T/>}',
      /Button/,
    ],
    ['const [,...rest]=["span","button"] as const;const T=rest[0];const Body=()=> <T/>', /Button/],
    ['function View({Action="button"}:{Action?:"button"|"span"}){return <Action/>}', /Button/],
    ['const View=({input:Field="input"})=> <Field/>', /Input/],
    ['const [,Tag]=["span","button"] as const;const View=()=> <Tag/>', /Button/],
    ['const base="but";const Tag=`${base}ton` as const;function View(){return <Tag/>}', /Button/],
    [
      'const parts={0:"button"} as const;const Tag=parts["0"];function View(){return <Tag/>}',
      /Button/,
    ],
    ['const parts=["span","button"] as const;const Tag=parts[1];const View=()=> <Tag/>', /Button/],
    [
      'const labels={name:"in"};const Kind=`${labels.name}put` as const;const View=()=> <Kind/>',
      /Input/,
    ],
    ["const Kind=`${dynamic}ton`;const Body=()=> <Kind/>", /Button/],
    [
      'const controls={Action:"button"} as const;const {Action}=controls;const View=()=> <Action/>',
      /Button/,
    ],
    ['const controls={A:"button"};const {A:Action}=controls;const View=()=> <Action/>', /Button/],
    [
      'const Action="button";function Helper(){const Action="span";return <Action/>}function View(){return <Action/>}',
      /Button/,
    ],
    [
      'function View(){return <Action/>}function Helper(){const Action="span";return <Action/>}const Action="button"',
      /Button/,
    ],
    ['function View(){return <controls.Action/>}const controls={Action:"button"}', /Button/],
    [
      'const key="A";const parts={A:"button"};const copy=parts;const Tag=copy[key];const View=()=> <Tag/>',
      /Button/,
    ],
    ['const {Action="button"}={};const View=()=> <Action/>', /Button/],
    ['const Tag=busy?"button":"span";const View=()=> <Tag/>', /Button/],
    [
      'const controls={Action:"button"} as const;const Tag=controls?.Action;const View=()=> <Tag/>',
      /Button/,
    ],
    ["const Tag=`button` as const;const View=()=> <Tag/>", /Button/],
    [
      'const parts={A:"span",B:"button"};const k=busy?"A":"B";const Tag=parts[k];const View=()=> <Tag/>',
      /Button/,
    ],
    [
      'const parts={["Act"+"ion"]:"button"};const Tag=parts.Action;const View=()=> <Tag/>',
      /Button/,
    ],
    [
      'const parts={A:{X:"span"},B:{X:"button"}};const Tag=parts[busy?"A":"B"]?.X;const View=()=> <Tag/>',
      /Button/,
    ],
    ['const parts={A:"span",B:"button"};const Tag=parts[choice];const View=()=> <Tag/>', /Button/],
    [
      'const Kind="input";const controls={Kind};const {Kind:Amount}=controls;const View=()=> <Amount/>',
      /Input/,
    ],
  ]) {
    put(nested, code)
    assert.throws(
      () => owners(dir.path),
      (error) => /shared control/.test(error.message) && reason.test(error.message),
      code
    )
  }
  for (const code of [
    'const Action="span";function Helper(){const Action="button";return Action}function View(){return <Action/>}',
    'function Helper(){const Action="button";return Action}function View(){return <Action/>}const Action="span"',
    'const controls={A:"span",B:"button"};const {A:Label}=controls;const View=()=> <article><Label/></article>',
    'const parts={A:"span",B:"article",C:"button"};const k=busy?"A":"B";const Tag=parts?.[k];const View=()=> <Tag/>',
    'const names={0:"sp", 1:"button"};const Tag=`${names["0"]}an`;function View(){return <Tag/>}',
    'const parts=["button","span"] as const;const [,...rest]=[...parts];const T=rest[0];const Body=()=> <T/>',
    'function View({Action="span"}){return <Action/>}',
    'const {Action:T="button"}={Action:"span"} as const;const View=()=> <T/>',
    'function View({compact}:{compact:boolean}){const opts:{Action?:"span"}=compact?{Action:"span"}:{};const {Action="article"}=opts;return <Action/>}',
    'const View=()=> <Open/>;import {Button as Open} from "@/components/ui/button"',
    'import {Button} from "@/components/ui/button";const View=()=> <Button/>',
  ]) {
    put(nested, code)
    owners(dir.path)
  }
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
  const dark = new Set()
  const declarations = []
  css.walkDecls(/^--/, (d) => {
    if (d.parent.name === "theme") return
    const name = d.prop
    if (d.parent.selector === ".dark") {
      assert.ok(!dark.has(name), "Duplicate dark override " + name)
      dark.add(name)
    } else {
      assert.ok(!tokens.has(name), "Duplicate " + name)
      tokens.set(name, name.startsWith("--base-") ? 0 : name.startsWith("--part-") ? 2 : 1)
    }
    declarations.push(d)
  })
  for (const { prop: name, value } of declarations) {
    const level = tokens.get(name)
    assert.ok(level !== undefined, "Missing default " + name)
    const parents = refs(value)
    if (level === 0) assert.deepEqual(parents, [], name)
    else {
      assert.ok(parents.length > 0, name)
      assert.doesNotMatch(value, rawColor, name)
      for (const parent of parents)
        assert.equal(tokens.get(parent), level - 1, name + " uses " + parent)
    }
  }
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
  // Shipped component styles are local to the workspace. An unreviewed
  // second palette or an additional stylesheet must fail this same gate.
  const workspacePath = "src/workspace/premier.css"
  const globalPath = JSON.parse(source("components.json")).tailwind.css
  assert.deepEqual(
    [...globSync("src/**/*.css")].map((path) => path.replaceAll("\\", "/")).sort(),
    [globalPath, workspacePath].sort()
  )
  const local = (body) => {
    const sheet = postcss.parse(body)
    sheet.walkAtRules((rule) =>
      assert.ok(["media", "container", "supports"].includes(rule.name), rule.name)
    )
    sheet.walkRules((rule) => {
      for (const selector of rule.selectors) {
        assert.match(
          selector,
          /^(?:#(?:shell|rail|masthead|searchBox|utils|operator|switcher|panel|workspace)|\.(?:railDrawer|systemSummary))\b/
        )
        assert.doesNotMatch(selector, /data-slot|data-state|data-metric/)
      }
    })
    sheet.walkDecls((d) => {
      if (d.prop.startsWith("--")) assert.match(d.prop, /^--p-[a-z-]+$/)
      assert.doesNotMatch(d.value, rawColor)
      assert.doesNotMatch(d.value, /--base-|url\(/)
    })
  }
  local(source(workspacePath))
  for (const sample of [
    "#shell{color:#fff}",
    "body{display:none}",
    "#rail{--primary:green}",
    "#panel{color:var(--base-frost)}",
    "@import 'override.css'",
  ])
    assert.throws(() => local(sample))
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
      assert.doesNotMatch(code, /\btext-(gain|loss|price-direction)\b|data-metric\s*=/, file)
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
        file + " · use MetricValue from @/financial/values"
      )
    }
  }
  assert.doesNotMatch(source("index.html"), /<style\b|<script(?![^>]*\bsrc=)/i)
})

// Oxlint owns native elements and literal createElement calls. Cover indirect
// construction and interactive roles that would also prohibit ordinary status text
// under the broader prefer-tag-over-role rule.
// Exactly one construction per listed part. Composing a public component is unrestricted.
const sites = {
  button: { Button: "Button" },
  checkbox: { Checkbox: "Checkbox.Root Checkbox.Indicator" },
  input: { Input: "Input", Textarea: "textarea" },
  label: { Label: "label" },
  field: {
    FieldSet: "fieldset",
    FieldLegend: "legend",
    InputField: "Field.Root Field.Label Field.Description Field.Error",
  },
  table: {
    Table: "table",
    TableHeader: "thead",
    TableBody: "tbody",
    TableRow: "tr",
    TableHead: "th",
    TableCell: "td",
  },
  avatar: { Avatar: "Avatar.Root", AvatarFallback: "Avatar.Fallback" },
  collapsible: {
    Collapsible: "Collapsible.Root",
    CollapsibleTrigger: "Collapsible.Trigger",
    CollapsibleContent: "Collapsible.Panel",
  },
  "toggle-group": { ToggleGroup: "ToggleGroup", ToggleGroupItem: "Toggle" },
  sheet: {
    Sheet: "Dialog.Root",
    SheetTrigger: "Dialog.Trigger",
    SheetClose: "Dialog.Close",
    SheetPortal: "Dialog.Portal",
    SheetOverlay: "Dialog.Backdrop",
    SheetContent: "Dialog.Popup",
    SheetTitle: "Dialog.Title",
    SheetDescription: "Dialog.Description",
  },
  slider: {
    RangeSlider:
      "Slider.Root Slider.Label Slider.Control Slider.Track Slider.Indicator Slider.Thumb",
  },
  tooltip: {
    TooltipProvider: "Tooltip.Provider",
    Tooltip: "Tooltip.Root",
    TooltipTrigger: "Tooltip.Trigger",
    TooltipContent: "Tooltip.Portal Tooltip.Positioner Tooltip.Popup",
  },
  select: {
    Select: "Select.Root",
    SelectGroup: "Select.Group",
    SelectValue: "Select.Value",
    SelectTrigger: "Select.Trigger Select.Icon",
    SelectContent: "Select.Portal Select.Positioner Select.Popup Select.List",
    SelectItem: "Select.Item Select.ItemText Select.ItemIndicator",
    SelectScrollUpButton: "Select.ScrollUpArrow",
    SelectScrollDownButton: "Select.ScrollDownArrow",
  },
}
const covered = new Map(
  JSON.parse(source(".oxlintrc.json"))
    .overrides.map((item) => item.rules["react/forbid-elements"])
    .find(Array.isArray)[1]
    .forbid.map(({ element, message }) => [element, message])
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
  const module = /^src\/components\/ui\/([\w-]+)\.tsx$/.exec(file)?.[1]
  const allowed = new Set(
    Object.entries(sites[module] ?? {}).flatMap(([owner, tags]) =>
      tags.split(" ").map((tag) => owner + " " + tag)
    )
  )
  const aliases = new Map()
  const vendor = "base:"
  // SWC resolves lexical contexts even for imports written after their consumers.
  // Permit runtime references only at the counted sites. This covers escaping
  // raw controls through aliases, destructuring or object exports without a
  // second, incomplete model of every possible export expression.
  const binding = (node) => node.ctxt + ":" + node.value
  const factories = new Set(["createElement", "jsx", "jsxs", "jsxDEV"])
  const imports = new Map()
  const namespaces = new Set()
  const factoryHint =
    "shared control " +
    file +
    " · compose Button or the qualified control from @/components/ui in JSX"
  const primitives = new Map()
  const consumed = new WeakSet()
  for (const statement of tree.body) {
    if (["react", "react/jsx-runtime", "react/jsx-dev-runtime"].includes(statement.source?.value)) {
      for (const spec of statement.specifiers ?? []) {
        const part = spec.imported?.value ?? spec.orig?.value ?? spec.local?.value
        if (factories.has(part)) {
          assert.equal(spec.type, "ImportSpecifier", factoryHint)
          imports.set(binding(spec.local), part)
        } else if (
          spec.type === "ImportDefaultSpecifier" ||
          spec.type === "ImportNamespaceSpecifier"
        )
          namespaces.add(binding(spec.local))
      }
    }
    if (!statement.source?.value?.startsWith("@base-ui/react")) continue
    const hint = "shared control " + file
    assert.equal(statement.type, "ImportDeclaration", hint + " · do not re-export Base UI")
    for (const spec of statement.specifiers) {
      assert.equal(spec.type, "ImportSpecifier", hint + " · use named imports")
      const part = spec.imported?.value ?? spec.local.value
      if (["mergeProps", "useRender"].includes(part)) {
        assert.ok(["badge", "item"].includes(module), hint + " · compose Badge or Item")
      } else primitives.set(binding(spec.local), vendor + part)
    }
  }
  function construction(target, owner, expression) {
    if (covered.has(target)) {
      assert.ok(
        allowed.delete(owner + " " + target),
        "shared control " + file + " · " + covered.get(target)
      )
    } else if (target?.startsWith?.(vendor)) {
      let ref = unwrap(expression)
      while (ref.object) ref = unwrap(ref.object)
      consumed.add(ref)
      const tag = target.slice(vendor.length)
      const canonical = Object.entries(sites).find(([, declarations]) =>
        Object.values(declarations).some((parts) => parts.split(" ").includes(tag))
      )?.[0]
      assert.ok(
        allowed.delete(owner + " " + tag),
        "shared control " +
          file +
          " · compose " +
          tag +
          " through @/components/ui/" +
          (canonical ?? " (unqualified part)")
      )
    }
  }
  const unwrap = (node) => {
    while (
      [
        "OptionalChainingExpression",
        "TsAsExpression",
        "TsConstAssertion",
        "TsSatisfiesExpression",
        "ParenthesisExpression",
        "TsNonNullExpression",
      ].includes(node?.type)
    )
      node = node.base ?? node.expression
    return node
  }
  // Resolve the original declaration, including forward references inside functions.
  // Member names are properties, not lexical identifiers.
  function declare(pattern, value) {
    if (pattern.type === "Identifier") aliases.set(binding(pattern), unwrap(value))
    if (pattern.type === "AssignmentPattern")
      declare(pattern.left, {
        type: "DefaultValue",
        value,
        fallback: pattern.right,
      })
    if (pattern.type === "ArrayPattern")
      pattern.elements.forEach((element, index) => {
        if (element?.type === "RestElement")
          declare(element.argument, { type: "TupleTail", value, index })
        else if (element)
          declare(element, { type: "MemberExpression", object: value, property: { value: index } })
      })
    if (pattern.type === "ObjectPattern")
      for (const prop of pattern.properties) {
        if (prop.type === "RestElement") declare(prop.argument, value)
        else
          declare(
            prop.type === "AssignmentPatternProperty"
              ? prop.value
                ? { type: "AssignmentPattern", left: prop.key, right: prop.value }
                : prop.key
              : prop.value,
            { type: "MemberExpression", object: value, property: prop.key }
          )
      }
  }
  function index(node) {
    if (!node || typeof node !== "object") return
    if (node.type === "VariableDeclarator" && node.init) declare(node.id, node.init)
    if (node.type === "Parameter") declare(node.pat, { type: "Argument" })
    if (node.type === "ArrowFunctionExpression")
      for (const param of node.params) declare(param, { type: "Argument" })
    for (const child of Object.values(node)) index(child)
  }
  index(tree)
  // Prove the possible values at the construction boundary. Each constant
  // record holds its own properties. No code from the consumer is executed.
  const missing = Symbol("absent property")
  const component = Symbol("component")
  const unknown = Symbol("ambiguous intrinsic")
  const cache = new WeakMap()
  const keyOf = (value) =>
    typeof value === "string" || typeof value === "number" ? String(value) : unknown
  function keys(field) {
    return field.expression ? values(field.expression).map(keyOf) : [keyOf(field.value)]
  }
  function values(node) {
    node = unwrap(node)
    if (!node) return [unknown]
    if (cache.has(node)) return cache.get(node)
    cache.set(node, [unknown])
    const candidates = [...new Set(evaluate(node))]
    cache.set(node, candidates)
    return candidates
  }
  function joinText(left, right) {
    return left.flatMap((a) =>
      right.map((b) =>
        keyOf(a) === unknown || keyOf(b) === unknown ? unknown : String(a) + String(b)
      )
    )
  }
  function evaluate(node) {
    switch (node.type) {
      case "Identifier": {
        const id = binding(node)
        if (primitives.has(id)) return [primitives.get(id)]
        if (imports.has(id)) return [imports.get(id)]
        if (aliases.has(id)) {
          const candidates = values(aliases.get(id))
          // A counted direct export is checked once at its declaration.
          return Object.hasOwn(sites[module] ?? {}, node.value)
            ? candidates.map((value) => (value?.startsWith?.(vendor) ? component : value))
            : candidates
        }
        return [factories.has(node.value) ? node.value : component]
      }
      case "DefaultValue": {
        const supplied = values(node.value)
        // A missing property is a real alternative until its default is applied.
        const fallback = supplied.some(
          (item) => item === missing || item === component || item === unknown
        )
        return fallback
          ? [...supplied.filter((item) => item !== missing), ...values(node.fallback)]
          : supplied
      }
      case "TupleTail":
        return values(node.value).map((tuple) => {
          if (!(tuple instanceof Map)) return tuple
          const tail = new Map()
          tuple.forEach((items, key) => {
            if (key === unknown) tail.set(key, items)
            else if (Number(key) >= node.index) tail.set(String(Number(key) - node.index), items)
          })
          return tail
        })
      case "StringLiteral":
      case "NumericLiteral":
        return [node.value]
      case "TemplateLiteral":
        return node.expressions.reduce(
          (prefix, expression, index) =>
            joinText(joinText(prefix, values(expression)), [node.quasis[index + 1].cooked]),
          [node.quasis[0].cooked]
        )
      case "BinaryExpression":
        if (node.operator === "+") return joinText(values(node.left), values(node.right))
        if (["||", "&&", "??"].includes(node.operator))
          return [...values(node.left), ...values(node.right)]
        return [unknown]
      case "ConditionalExpression":
        return [...values(node.consequent), ...values(node.alternate)]
      case "ObjectExpression":
      case "ArrayExpression": {
        const fields = new Map()
        function add(label, candidates) {
          fields.set(label, [...(fields.get(label) ?? []), ...candidates])
        }
        if (node.elements) {
          let offset = 0
          let variable = false
          for (const field of node.elements) {
            const parts = values(field?.expression)
            if (!field?.spread) add(variable ? unknown : String(offset++), parts)
            else {
              if (parts.length !== 1) variable = true
              for (const part of parts) {
                if (part instanceof Map)
                  part.forEach((items, key) => {
                    if (key === unknown) variable = true
                    add(variable ? unknown : String(offset++), items)
                  })
                else {
                  variable = true
                  add(unknown, [part])
                }
              }
            }
          }
        } else
          for (const prop of node.properties) {
            if (prop.type === "SpreadElement") {
              for (const other of values(prop.arguments))
                if (other instanceof Map) other.forEach((candidates, key) => add(key, candidates))
                else add(unknown, [other])
            } else {
              const candidates = values(prop.type === "Identifier" ? prop : prop.value)
              for (const key of keys(prop.key ?? prop)) add(key, candidates)
            }
          }
        return [fields]
      }
      case "MemberExpression":
      case "JSXMemberExpression": {
        const fields = keys(node.property)
        return values(node.object).flatMap((object) =>
          fields.flatMap((key) => {
            if (object instanceof Map) {
              if (key === unknown) return [...object.values(), [missing]].flat()
              return [...(object.get(key) ?? [missing]), ...(object.get(unknown) ?? [])]
            }
            if (object?.startsWith?.(vendor)) return [object + "." + String(key)]
            return [factories.has(key) ? key : object === component ? component : unknown]
          })
        )
      }
      default:
        return [component]
    }
  }
  function targetOf(expression) {
    const candidates = values(expression)
    const control = candidates.find((value) => covered.has(value) || value?.startsWith?.(vendor))
    if (control) return control
    assert.ok(
      candidates.length &&
        !candidates.some((v) => v === missing || v === unknown || v instanceof Map),
      factoryHint
    )
    return candidates[0]
  }
  function visit(node, repeated = false, owner) {
    if (!node || typeof node !== "object") return
    if (
      node.type === "CallExpression" &&
      ["map", "flatMap", "from"].includes(node.callee?.property?.value)
    )
      repeated = true
    if (node.type === "FunctionDeclaration") owner = node.identifier.value
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier") owner = node.id.value
    if (node.type === "ImportDeclaration") return
    // Validate the reference itself. Following only the final call loses the
    // element type through bind, apply, higher-order calls and re-exports.
    // A React namespace can carry every factory. Only statically named
    // members can cross this boundary, so an alias cannot hide the factory.
    if (node.type === "MemberExpression" && namespaces.has(binding(node.object))) {
      const key = node.property
      assert.equal(key.type, "Identifier", factoryHint)
      assert.ok(!factories.has(key.value) || consumed.has(node), factoryHint)
      consumed.add(node.object)
    }
    if (node.type === "Identifier" && !consumed.has(node)) {
      assert.ok(!imports.has(binding(node)) && !namespaces.has(binding(node)), factoryHint)
    }
    if (
      node.type === "JSXClosingElement" ||
      node.type === "TsTypeAnnotation" ||
      node.type === "TsTypeReference" ||
      node.type === "TsTypeQuery"
    )
      return
    if (node.type === "Identifier" && !consumed.has(node)) {
      const raw = primitives.get(binding(node))
      assert.ok(
        !raw,
        "shared control " + file + " · use the qualified " + raw?.slice(vendor.length) + " wrapper"
      )
    }
    if (node.type === "VariableDeclarator") {
      if (node.id.type === "Identifier") {
        const value = unwrap(node.init)
        const target = values(value).find((v) => v?.startsWith?.(vendor))
        if (target?.startsWith?.(vendor) && owner in (sites[module] ?? {})) {
          // A named direct export (SheetClose or Select) can itself be composed.
          construction(target, owner, value)
        }
      }
    }
    if (repeated && (node.name?.value === "aria-pressed" || node.key?.value === "aria-pressed")) {
      const raw = unwrap(node.value?.expression ?? node.value)
      const expression = raw?.type === "Identifier" ? aliases.get(binding(raw)) : raw
      assert.ok(
        !(
          expression?.type === "BinaryExpression" &&
          ["==", "===", "!=", "!=="].includes(expression.operator)
        ),
        "shared control for exclusive selection " +
          file +
          " · use Segments or ChoiceMenu from @/components/controls"
      )
    }
    if (node.type === "JSXOpeningElement") {
      const tag = node.name.value
      construction(tag && /^[a-z]/.test(tag) ? tag : targetOf(node.name), owner, node.name)
    }
    // Interactive semantics belong to the primitive regardless of which element,
    // component alias, factory or props spread eventually receives the role.
    if (
      (node.type === "JSXAttribute" && node.name?.value === "role") ||
      (node.type === "KeyValueProperty" && node.key?.value === "role")
    ) {
      const value = node.value
      const role = values(value?.expression ?? value).find((v) => roles.has(v))
      assert.ok(
        !roles.has(role),
        "shared control " +
          file +
          " · " +
          (covered.get(role) ?? "Use Segments or ChoiceMenu from @/components/controls.")
      )
    }
    if (node.type === "CallExpression" && values(node.callee).some((v) => factories.has(v))) {
      consumed.add(unwrap(node.callee))
      const tag = node.arguments[0]?.expression
      const target = targetOf(tag)
      construction(target, owner, tag)
      assert.ok(
        unwrap(tag)?.type === "StringLiteral" ||
          (target === component && /^[A-Z]/.test(unwrap(tag)?.value)),
        "shared control " + file + " · use a named component from @/components/ui"
      )
    }
    for (const child of Object.values(node)) visit(child, repeated, owner)
  }
  visit(tree)
  assert.deepEqual([...allowed], [], "Missing shared control in " + file + " " + [...allowed])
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
      "shared control " + file + " · remove the lint suppression"
    )
    const tree = parseSync(code, {
      syntax: "typescript",
      tsx: file.endsWith("x"),
    })
    checkControls(tree, file.replaceAll("\\", "/"))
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
