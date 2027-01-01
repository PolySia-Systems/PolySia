import assert from "node:assert/strict"
import { coverage, inScope } from "../src/features/wallets/data/coverage.ts"
import { operationIndex } from "../src/platform/transport/operations.ts"
import { createHash } from "node:crypto"
import { execFile, execFileSync } from "node:child_process"
import { promisify } from "node:util"
import { tmpdir } from "node:os"
import {
  copyFileSync,
  cpSync,
  globSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { createRequire } from "node:module"
import {
  api as entry,
  guardGroups,
  inputLimits,
  readSettings,
  reviewedSettings,
  entryPath,
  registry,
  resolveResponses,
  uri,
  base,
} from "../generator/registry.mjs"

test("methods on a common path preserve their own validators and permissions", () => {
  const existing = JSON.parse(readFileSync("src/generated/operations.json", "utf8"))
  const first = Object.entries(existing).find(
    ([, op]) =>
      op.method === "GET" &&
      !Object.values(existing).some((other) => other.path === op.path && other.method === "POST")
  )
  const [id, read] = first
  const alternate = { ...read, method: "POST", effect: "save" }
  const resolve = operationIndex({ ...existing, alternate })
  assert.deepEqual(resolve("GET", read.path), { ...read, id })
  assert.deepEqual(resolve("POST", read.path), { ...alternate, id: "alternate" })
  assert.equal(resolve("UNKNOWN", read.path), undefined)
  assert.throws(() => operationIndex({ ...existing, duplicate: read }), /Duplicate operation/)
})

test("operator settings have complete metadata across consumers", () => {
  const valid = structuredClone(entry)
  valid.components.schemas.Moved = valid.components.schemas.ReadPatch
  valid.components.schemas.ReadChange.properties.change.$ref = "#/components/schemas/Moved"
  assert.deepEqual(
    readSettings(valid),
    JSON.parse(readFileSync("src/generated/limits.json", "utf8"))
  )
  for (const key of ["owner", "unit", "scope", "category"]) {
    const changed = structuredClone(valid)
    delete changed.components.schemas.Moved.properties.concurrency.anyOf[0]["x-setting"][key]
    assert.throws(() => readSettings(changed))
  }
  valid.components.schemas.Moved.properties.signer = { type: "string" }
  assert.throws(() => readSettings(valid))
})

test("reviewed fields retain their owner across module moves and reject unclassified writes", () => {
  const valid = structuredClone(entry)
  const schemas = valid.components.schemas
  schemas.MovedRules = schemas.CopyRules
  for (const schema of Object.values(schemas)) {
    if (schema.properties?.rules?.$ref === "#/components/schemas/CopyRules")
      schema.properties.rules.$ref = "#/components/schemas/MovedRules"
  }
  delete schemas.CopyRules
  const extra = structuredClone(valid)
  extra.components.schemas.PreferenceChanges.properties.unconsumed =
    extra.components.schemas.PreferenceChanges.properties.time_zone
  assert.throws(() => reviewedSettings(extra), /Unconsumed writable preference/)
  const actual = reviewedSettings(valid)
  const limits = inputLimits(valid, actual)
  for (const [name, facts] of Object.entries(limits))
    assert.deepEqual(facts, JSON.parse(readFileSync("src/generated/" + name + ".json", "utf8")))
  for (const field of ["money", "tape_bytes", "search"]) {
    const changed = structuredClone(valid)
    delete changed["x-input-limits"][field]
    assert.throws(() => inputLimits(changed, actual))
  }
  const changed = structuredClone(valid)
  changed.components.schemas.StartSearch.properties.cycles.maximum--
  assert.equal(inputLimits(changed, actual).search.cycles.maximum, limits.search.cycles.maximum - 1)
  changed.components.schemas.ResearchTrial.properties.entry_usd.pattern = "^.*$"
  assert.throws(() => inputLimits(changed, actual), /Inconsistent money inputs/)
  assert.deepEqual(
    JSON.parse(JSON.stringify(actual)),
    JSON.parse(readFileSync("src/generated/choices.json", "utf8"))
  )
  for (const name of ["scope", "unit", "owner", "timing", "operation", "default"]) {
    const changed = structuredClone(valid)
    delete changed.components.schemas.MovedRules.properties.age_seconds["x-setting"][name]
    assert.throws(() => reviewedSettings(changed))
  }
  for (const [type, field] of [
    ["MovedRules", "unknown"],
    ["ReviewedReplay", "new_cap"],
    ["PreferenceChanges", "unowned"],
  ]) {
    const changed = structuredClone(valid)
    changed.components.schemas[type].properties[field] = { type: "integer" }
    assert.throws(() => reviewedSettings(changed))
  }
  schemas.MovedRules.properties.signer = schemas.MovedRules.properties.max_entries
  assert.throws(() => reviewedSettings(valid))
})

const require = createRequire(import.meta.url)
const ajv = await registry()
const operations = require("../src/generated/operations.json")
const errorMaps = require("../src/generated/errors.json")
const validator = (id) =>
  require("../src/generated/checks/" + (operations[id]?.guard ?? id) + ".validator.js")

test("shared checks preserve each wire operation and separate a one-sided change", () => {
  const lookup = operationIndex(operations)
  const inputs = new Map()
  const outputs = new Map()
  const failures = validator("failures")
  for (const [path, methods] of Object.entries(entry.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      if (!op.tags?.includes("Browser")) continue
      const id = op.operationId
      const spec = lookup(method.toUpperCase(), path)
      assert.equal(spec.id, id)
      assert.equal(spec.effect, op["x-effect"])
      assert.equal(spec.limit, op["x-body-limit"] ?? 4096)
      const check = validator(id)
      const request = check[spec.request ?? "request"]
      assert.equal(typeof request, "function", id)
      const body = [op.parameters, op.requestBody]
      if (inputs.has(request)) assert.deepEqual(inputs.get(request), body, id)
      inputs.set(request, body)
      if (outputs.has(check)) assert.deepEqual(outputs.get(check), op.responses, id)
      outputs.set(check, op.responses)
      const errors = errorMaps[spec.errors]
      for (const [status, response] of Object.entries(op.responses)) {
        if (!response.content["application/json"]) continue
        const validate = Object.hasOwn(errors, status)
          ? failures[errors[status]]
          : check["status" + status]
        assert.equal(typeof validate, "function", id + " " + status)
        assert.equal(validate({ unexpected: true }), false, id + " " + status)
      }
    }
  }
  for (const [first, ...others] of [
    ["pause", "resume", "supervise", "unsupervise"],
    ["jointPause", "jointResume", "jointRelease"],
    ["jointSupervise", "jointUnsupervise"],
    ["previewLimits", "applyLimits"],
  ])
    for (const other of others) assert.equal(validator(first), validator(other))
  const request = (id, body) => validator(id)[operations[id].request ?? "request"]({ body })
  const observed = {
    shared_account_id: "045ab837-3232-43d3-9551-e51af03b541a",
    version: "f".repeat(64),
  }
  const member = { ...observed, member: observed.shared_account_id }
  for (const id of ["jointPause", "jointResume", "jointRelease"]) {
    assert.equal(request(id, observed), id === "jointRelease")
    assert.equal(request(id, member), id !== "jointRelease")
  }
  const apply = entry.paths[operations.applyLimits.path].post
  const preview = entry.paths[operations.previewLimits.path].post
  assert.deepEqual(
    [operations.applyLimits.effect, operations.previewLimits.effect],
    ["save", "preview"]
  )
  for (const change of [
    (op) => {
      op.parameters[0].required = true
    },
    (op) => {
      op.requestBody.content["application/json"].schema.$ref = "#/components/schemas/Observed"
    },
    (op) => {
      op.responses[200].headers = {}
    },
    (op) => {
      delete op.responses[409]
    },
    (op) => {
      op.responses[200].content["application/json"].schema.$ref = "#/components/schemas/Subject"
    },
  ]) {
    const classify = guardGroups()
    const original = classify(apply)
    assert.deepEqual(classify(preview), original)
    const altered = structuredClone(preview)
    change(altered)
    assert.notEqual(classify(altered).guard, original.guard)
    assert.deepEqual(classify(preview), original)
  }
})

test("wire identities, status variants and independently owned representations stay reviewed", () => {
  // Review the contract diff before accepting a new fingerprint, even when generation matches.
  const files = globSync("../contracts/*.json").sort()
  const documents = Object.fromEntries(
    files.map((file) => [file.split(/[\\/]/).at(-1), JSON.parse(readFileSync(file, "utf8"))])
  )
  const digest = (value) =>
    createHash("sha256")
      .update(
        JSON.stringify(value, (_, item) =>
          item && typeof item === "object" && !Array.isArray(item)
            ? Object.fromEntries(
                Object.keys(item)
                  .sort()
                  .map((key) => [key, item[key]])
              )
            : item
        )
      )
      .digest("hex")
  const actual = digest(documents)
  const edited = structuredClone(documents)
  const schema = edited["polysia.openapi.json"].components.schemas.PersistedDraft
  schema.properties = Object.fromEntries(Object.entries(schema.properties).reverse())
  assert.equal(digest(edited), actual)
  delete schema.properties.address.pattern
  assert.notEqual(digest(edited), actual)
  assert.equal(
    actual,
    "447f95e287cbaa68b99f529ef11578d687fb187f7afa41f0ec126c580231338b",
    "Review changed fields with git diff <reviewed-revision> -- contracts/ before accepting a new fingerprint"
  )
  // Wallet coverage is independent of the display window.
  const { AccountSection, OrderLimits } = entry.components.schemas
  for (const field of [
    AccountSection.properties.orders.anyOf[0],
    AccountSection.properties.holdings,
    OrderLimits.properties.uncommitted_shares,
  ]) {
    assert.equal(field.type, "array")
    assert.ok(field.items.$ref)
    assert.equal(field.maxItems, undefined)
  }
})

test("manual order eligibility follows the current mandate, settled lots and unresolved effects", async () => {
  const server = await controlledServer()
  try {
    const { orderEligibility } = await server.ssrLoadModule(
      "/src/features/wallets/state/order-eligibility.ts"
    )
    const purchase = {
      status: "closed",
      intent: "buy",
      origin: "manual",
      mandate: "current",
      asset: "outcome",
      unit: "pUSD",
      fills: [
        { kind: "settled", quantity: "1.000001" },
        { kind: "void", quantity: "23" },
      ],
    }
    const sale = {
      status: "closed",
      opening: "buy",
      intent: "sell",
      fills: [{ kind: "settled", quantity: "1" }],
    }
    const book = {
      ready: true,
      manual_sales: true,
      mandate: "current",
      assets: ["outcome"],
      records: [purchase, sale],
    }
    const read = (changes = {}, unknown = "") =>
      orderEligibility({ ...book, ...changes }, unknown, "", "buy")
    assert.equal(read().canIncrease, true)
    assert.equal(read().canSell, true)
    assert.equal(read({ restriction: "entries_paused" }).canIncrease, false)
    assert.equal(read({ restriction: "entries_paused" }).canSell, true)
    for (const decision of [
      read({}, null),
      read({}, "missing"),
      read({ ready: false }),
      read({ stopped: true }),
      read({ restriction: "halted" }),
      read({ receipt_only: true }),
      read({ records: [purchase, { ...sale, status: "reserved" }] }),
    ]) {
      assert.equal(decision.canSell, false)
      assert.equal(decision.canIncrease, false)
    }
    assert.equal(read({ mandate: "other" }).canSell, false)
    assert.equal(read({ manual_sales: false }).canSell, false)
    const exhausted = { ...sale, fills: [{ kind: "settled", quantity: "1.000001" }] }
    assert.equal(read({ records: [purchase, exhausted] }).canSell, false)
  } finally {
    await server.close()
  }
})

test("manual sale requires the original opening and a fee bound distinct from buy spend", () => {
  const common = {
    id: "509e002b-9801-4834-88fc-1b58b3b560be",
    wallet: "0x" + "1".repeat(40),
    asset: "8090",
    limit: "0.49",
    nominal: "3",
  }
  const buy = { ...common, maximum: "1.5" }
  const sale = { ...common, opening: "951ca544-1858-4209-af3c-d0d15ad5906a", maximum_fee: "0.01" }
  for (const request of ["OrderRequest", "OrderApproval"]) {
    const valid = ajv.getSchema(uri + "#/components/schemas/" + request + "/properties/instruction")
    assert.ok(valid(sale))
    assert.ok(valid(buy))
    for (const bad of [
      { ...common, maximum_fee: "0.01" },
      { ...common, opening: sale.opening },
      { ...sale, maximum: "1.5" },
      { ...buy, opening: sale.opening },
      { ...sale, nominal: 3 },
    ])
      assert.equal(valid(bad), false)
  }
})

test("common responses preserve exceptional statuses and reject broken references", async () => {
  const body = (response) => response.content["application/json"].schema.$ref
  const health = entry.paths["/health"].get.responses
  assert.equal(body(health[503]), "#/components/schemas/Unready")
  assert.equal(
    body(entry.paths["/api/workspace"].get.responses[503]),
    "#/components/schemas/Problem"
  )
  assert.equal(entry.components.headers.Reference.required, true)
  for (const methods of Object.values(entry.paths))
    for (const { responses } of Object.values(methods))
      for (const response of Object.values(responses))
        assert.deepEqual(response.headers["X-PolySia-Reference"], {
          $ref: "#/components/headers/Reference",
        })

  const ref = "#/components/responses/Problem400"
  const fixture = (response) => ({
    components: { responses: { Problem400: { ...health[400], description: "Test change" } } },
    paths: { "/test": { get: { responses: { 400: response } } } },
  })
  const resolved = await resolveResponses(fixture({ $ref: ref }))
  assert.equal(resolved.paths["/test"].get.responses[400].description, "Test change")
  for (const invalid of [
    { $ref: ref + "Missing" },
    { $ref: "other.json" + ref },
    { $ref: ref, description: "Ambiguous" },
    { $ref: null },
  ])
    await assert.rejects(resolveResponses(fixture(invalid)))
})

test("shared responses must be direct objects before resolving operation references", async () => {
  const raw = readFileSync(entryPath, "utf8")
  const indirect = {
    $ref: "#/components/responses/Problem409",
    content: { "application/json": { schema: { $ref: "#/components/schemas/Unready" } } },
  }
  for (const invalid of [indirect, { ...indirect, description: "Conflict" }, null, 1, [], {}]) {
    const copy = JSON.parse(raw)
    copy.components.responses.Problem400 = invalid
    await assert.rejects(resolveResponses(copy), /Expected a direct response object: Problem400/)
  }
})

test("a previously populated output must equal clean generation byte for byte", async () => {
  // Keep concurrent directory replacement outside the watched checkout.
  using sandbox = mkdtempDisposableSync(join(tmpdir(), "polysia-contract-"))
  const cwd = join(sandbox.path, "frontend")
  mkdirSync(cwd)
  cpSync("../contracts", join(sandbox.path, "contracts"), { recursive: true })
  const output = join(cwd, "src/generated")
  function compare() {
    const files = (cwd) =>
      globSync("**/*", { cwd: resolve(cwd), withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => join(e.parentPath, e.name).slice(resolve(cwd).length + 1))
        .sort()
    const expected = files("src/generated")
    assert.ok(expected.length > 0)
    assert.deepEqual(files(output), expected)
    for (const name of expected)
      assert.ok(
        readFileSync(join(output, name)).equals(readFileSync(join("src/generated", name))),
        name
      )
  }
  const generate = (...args) =>
    promisify(execFile)(process.execPath, [resolve("generator/generate.mjs"), ...args], {
      cwd,
      timeout: 60000,
    })
  await generate("--clean")
  compare()
  writeFileSync(join(cwd, "src/view.ts"), "export const title = 'Updated'")
  const published = join(output, "operations.json")
  utimesSync(published, 1000000000, 1000000000)
  assert.match((await generate()).stdout, /Reusing generated files/)
  assert.equal(statSync(published).mtimeMs, 1000000000000)
  mkdirSync(join(output, "obsolete"))
  writeFileSync(join(output, "obsolete/stale.ts"), "export const stale = true")
  assert.throws(compare)
  const runs = await Promise.all([generate(), generate()])
  assert.equal(runs.filter(({ stdout }) => stdout.includes("Contracts generated.")).length, 1)
  compare()
})

test("generation rejects damaged output, changed inputs and interrupted publication", () => {
  // Exercise the real publisher with a small emitter that can exit between file writes.
  using sandbox = mkdtempDisposableSync(join(tmpdir(), "polysia-contract-"))
  const cwd = join(sandbox.path, "frontend")
  function put(name, value = "{}") {
    const path = join(cwd, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, value)
  }
  for (const dir of ["", "generator/"])
    for (const name of ["package.json", "package-lock.json", "node_modules/.package-lock.json"])
      put(dir + name)
  put("../contracts/child.schema.json")
  copyFileSync("generator/generate.mjs", join(cwd, "generator/generate.mjs"))
  put(
    "generator/emit.mjs",
    `
    import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs"
    mkdirSync(".contracts/stage")
    writeFileSync(".contracts/stage/data", readFileSync("../contracts/child.schema.json"))
    if (existsSync("interrupt")) process.exit(17)
    writeFileSync(".contracts/stage/index", "ready")
  `
  )
  const run = () =>
    execFileSync(process.execPath, ["generator/generate.mjs"], { cwd, encoding: "utf8" })
  const repair = () => assert.match(run(), /Contracts generated/)
  const remove = (name) => rmSync(join(cwd, name))
  const data = () => readFileSync(join(cwd, "src/generated/data"), "utf8")
  repair()
  assert.match(run(), /Reusing generated files/)
  put("src/generated/data", "damaged")
  repair()
  assert.equal(data(), "{}")
  remove("src/generated/index")
  repair()
  put("src/generated/.extra")
  repair()
  put("../contracts/added.schema.json")
  repair()
  remove("../contracts/added.schema.json")
  repair()
  put("generator/registry.mjs", "// changed")
  repair()
  put("package-lock.json", "{}\n")
  repair()
  put("interrupt")
  put("../contracts/child.schema.json", "true")
  assert.throws(run, { status: 17 })
  assert.equal(data(), "{}")
  remove("interrupt")
  repair()
  assert.equal(data(), "true")
  assert.match(run(), /Reusing generated files/)
})

test("all JSON representations and local references compile in strict mode", () => {
  for (const file of globSync("../contracts/*.schema.json"))
    assert.ok(ajv.getSchema(new URL(file, base).href), file)
  const failures = []
  for (const [path, methods] of Object.entries(entry.paths)) {
    for (const [method, op] of Object.entries(methods)) {
      const prefix = uri + "#/paths/" + path.replaceAll("/", "~1") + "/" + method
      for (const [status, response] of Object.entries(op.responses)) {
        if (!response.content["application/json"]) continue
        try {
          assert.ok(
            ajv.getSchema(prefix + "/responses/" + status + "/content/application~1json/schema")
          )
        } catch (e) {
          failures.push(op.operationId + " " + e.message)
          break
        }
      }
      if (op.requestBody)
        assert.ok(ajv.getSchema(prefix + "/requestBody/content/application~1json/schema"))
    }
  }
  assert.deepEqual(failures, [])
})

test("skipped decisions distinguish insufficient capacity from a missing quote", () => {
  const decision = ajv.getSchema(new URL("independent-run.schema.json#/$defs/Decision", base).href)
  const fixed = "fixed entry exceeds remaining spendable cash"
  const target = "target exceeds remaining spendable cash"
  function skipped(reason, spendable_usd, required_entry_usd) {
    return decision({
      kind: "skipped",
      occurred_ms: 1798000000000,
      evidence: { reason, source_id: "buy", spendable_usd, required_entry_usd },
    })
  }
  assert.ok(skipped(target))
  assert.ok(skipped(fixed, "2.524999", "5.00"))
  assert.ok(skipped(target, "2.524999", "2.525000"))
  for (const [reason, available, cost] of [
    [fixed, "2.524999", "2.525000"],
    [target, "2.52"],
    [target, undefined, "2.525000"],
    [target, "2.52", "2.5250001"],
    [target, "0", "0"],
    ["missing quote", "0", "2.525000"],
  ])
    assert.equal(skipped(reason, available, cost), false)
})

test("wallet coverage uses one index and bounded lookups regardless of order", () => {
  for (const n of [1, 5, 1000]) {
    const rows = Array.from({ length: n }, (_, i) => ({
      id: "b0000000-1212-4c34-8dcb-" + String(i).padStart(12, "0"),
      address: "0x" + (i + 1).toString(16).padStart(40, "0"),
      revision: 1,
      label: "Watch " + (i + 1),
    }))
    let reads = 0
    const wallets = rows.toReversed().map((w) => ({
      ...w,
      get id() {
        reads++
        return w.id
      },
      status: "deferred",
    }))
    const result = coverage({ wallets })
    assert.equal(inScope(rows, result), true)
    assert.deepEqual(
      rows.map((w) => result.values.get(w.id)?.address),
      rows.map((w) => w.address)
    )
    assert.equal(reads, n)
    for (const change of [{ address: "0x" + "f".repeat(40) }, { revision: 2 }, { label: "Other" }])
      assert.equal(inScope([{ ...rows[0], ...change }, ...rows.slice(1)], result), false)
  }
})

test("directory and nullable wallet identity", () => {
  const directory = ajv.getSchema(new URL("run-directory-v1.schema.json", base).href)
  assert.ok(directory({ runs: [], next_cursor: null }))
  assert.equal(directory({ runs: [] }), false)
  const lookup = ajv.getSchema(new URL("wallet-lookup-v1.schema.json", base).href)
  const address = "0x" + "1".repeat(40)
  const observed_at = "2026-12-01T10:00:00Z"
  const identity = {
    requested_address: address,
    trading_wallet: address,
    access: "view_only",
    observed_at,
    stale: false,
    source: "Polymarket Gamma public profile",
  }
  assert.ok(lookup({ ...identity, wallet_type: null }))
  assert.equal(lookup(identity), false)
})

async function controlledServer() {
  const { createServer } = await import("vite")
  return createServer({
    configFile: false,
    plugins: [
      {
        name: "controlled-test-transport",
        load(id) {
          if (id.endsWith("/platform/transport/session.ts"))
            return 'export const snapshot=()=>({active:true,target:"a".repeat(32)})'
          if (id.endsWith("/platform/transport/client.ts"))
            return "export class ReadError extends Error {} export class UnverifiedScope extends ReadError {} export const replies=[]; export const policy=()=>({client:{get:()=>replies.shift(),post:()=>replies.shift()}})"
        },
      },
    ],
    resolve: { alias: { "@": resolve("src") } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
}

test("generated shortlist responses preserve exact quotes, timing, budgets and capacity", async () => {
  const { singleWalletCases } = await import("./shortlist.ts")
  const { status200 } = await import("../src/generated/checks/researchShortlist.validator.js")
  const server = await controlledServer()
  try {
    const { assess } = await server.ssrLoadModule("/src/platform/workspace/assessment.ts")
    const { ReadError, replies } = await server.ssrLoadModule("/src/platform/transport/client.ts")
    const address = "0x" + "b".repeat(40)
    const plan = { budget_usd: "50.00", entry_usd: "5.00", policy: "hold_to_resolution" }
    const cases = singleWalletCases(address, plan)
    assert.equal(cases.length, 74)
    for (const [index, { response, expected }] of cases.entries()) {
      // Match the exact representation received over JSON, including omitted fields.
      const wire = JSON.parse(JSON.stringify(response))
      let accepted = status200(wire)
      if (accepted) {
        try {
          replies.push({ data: wire })
          await assess({ addresses: [address], plan: { ...plan, policy: wire.policy } })
        } catch (error) {
          if (!(error instanceof ReadError)) throw error
          accepted = false
        }
      }
      assert.equal(accepted, expected, "Shortlist example " + index)
    }
  } finally {
    await server.close()
  }
})

test("exact initial capacity", () => {
  const initial = ajv.getSchema(uri + "#/components/schemas/InitialCapacity")
  const capacity = {
    basis: "initial_budget",
    remaining_approvals: 64,
    hold: null,
    spendable_usd: "50.00",
    entry_usd: "5.00",
    cash_allowances: 10,
    full_allowance_entries: 10,
  }
  assert.ok(initial(capacity))
  for (const edit of [
    { hold: undefined },
    { basis: "running" },
    { remaining_approvals: 63 },
    { funded: true },
  ])
    assert.equal(initial({ ...capacity, ...edit }), false)
})

test("command errors and incomplete settings", () => {
  const diagnostic = {
    scope: "draft",
    reason: "rejected",
    reference: "a".repeat(32),
    observed_at: "2026-12-01T10:00:00Z",
    next_action: "Check inputs.",
  }
  const refusal = { error: "Check inputs.", diagnostic, outcome: "refused" }
  const draft = validator("draft")
  const errors = errorMaps[operations.draft.errors]
  const conflict = validator("failures")[errors[409]]
  assert.ok(conflict(refusal))
  assert.equal(draft.status200(refusal), false)
  assert.equal(conflict({ ...refusal, diagnostic: 5 }), false)
  assert.equal(conflict({ ...refusal, diagnostic: { ...diagnostic, reference: "bad" } }), false)
  assert.equal(draft.status201, undefined)
  const settings = validator("settings")
  assert.equal(settings.request({ body: { revision: 1 } }), false)
  assert.ok(settings.request({ body: { revision: 1, period: "week" } }))
})

test("verified cutoffs, paired ordering and elapsed display bounds keep independent facts", async () => {
  const completed = []
  let phase = "contract stages"
  async function check(stage, verify) {
    try {
      await verify()
      completed.push(stage)
    } catch (cause) {
      throw new Error(stage, { cause })
    }
  }
  const server = await controlledServer()
  try {
    await check("account evidence must belong to the signed-in installation", async () => {
      const { offers, outstanding, period, section } = await server.ssrLoadModule(
        "/src/platform/workspace/connections.ts"
      )
      const { replies, UnverifiedScope } = await server.ssrLoadModule(
        "/src/platform/transport/client.ts"
      )
      const signal = new AbortController().signal
      const lifetime = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
      const other = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
      const directory = { lifetime, accounts: [], verified_at: "2026-12-01T00:00:00Z" }
      const attention = { pending: false, snapshot: { lifetime, priority: null } }
      replies.push(
        { data: directory },
        { data: attention },
        { data: { ...directory, lifetime: other } },
        { data: { pending: false, snapshot: { lifetime: other } } },
        { data: { pending: true } }
      )
      assert.equal((await offers(signal)).lifetime, lifetime)
      assert.equal((await outstanding(signal)).pending, false)
      await assert.rejects(offers(signal), UnverifiedScope)
      await assert.rejects(outstanding(signal), UnverifiedScope)
      await assert.rejects(outstanding(signal), UnverifiedScope)
      await assert.rejects(period({ lifetime: other }, signal, {}), UnverifiedScope)
      await assert.rejects(section({ lifetime: other }, signal, ""), UnverifiedScope)
      assert.equal(replies.length, 0)
    })
    await check("readback covers only the acknowledged selection", async () => {
      const { coversSelection } = await server.ssrLoadModule("/src/platform/workspace/evidence.ts")
      const { decisionState } = await server.ssrLoadModule("/src/features/builder/data/budget.ts")
      const { compareEdit } = await server.ssrLoadModule("/src/domain/edits.ts")
      const receipt = { family: "predictions", address: "a", name: "A", revision: 2, visible: true }
      assert.equal(coversSelection(undefined, receipt), false)
      assert.equal(coversSelection({ ...receipt }, receipt), true)
      assert.equal(coversSelection({ ...receipt, revision: 3, visible: false }, receipt), true)
      for (const change of [
        { revision: 1 },
        { visible: false },
        { family: "combos" },
        { address: "b" },
        { name: "B" },
        { revision: 3, name: "B" },
      ])
        assert.equal(coversSelection({ ...receipt, ...change }, receipt), false)
      const first = { observation_id: "first" },
        latest = { observation_id: "latest" }
      const saved = { ...receipt, first_budget_review: first, budget_review: latest }
      const assess = (item) => ({ results: [{ address: "a", ...item }] })
      assert.equal(decisionState(assess(first), "a", saved), "first")
      assert.equal(decisionState(assess(latest), "a", saved), "latest")
      assert.equal(decisionState(assess(latest), "a", { ...saved, family: "perps" }), undefined)
      assert.equal(decisionState(assess(latest), "a", { ...saved, address: "b" }), undefined)
      assert.equal(decisionState(assess(first), "a", { ...saved, budget_review: first }), "latest")
      const base = { revision: 1, budget_usd: "5.00" },
        typed = { ...base, budget_usd: "6" }
      const compare = (saved) => compareEdit(base, typed, saved, ["budget_usd"])
      const concurrent = compare({ revision: 2, budget_usd: "6.00" })
      assert.ok(concurrent.edited)
      assert.deepEqual(concurrent.changed, [])
      assert.deepEqual(compare({ revision: 2, budget_usd: "7" }).overlapping, ["budget_usd"])
      assert.deepEqual(compare(base).changed, ["budget_usd"])
      assert.equal(
        compareEdit(base, { ...base, budget_usd: "5" }, typed, ["budget_usd"]).edited,
        false
      )
    })
    await check("grant limits, optional fields and prerequisites", async () => {
      const { grantIssue, isScheduled } = await server.ssrLoadModule(
        "/src/features/discovery/model/scope.ts"
      )
      const valid = { units: 3, minutes: 1, cycles: 1 }
      const request = validator("exploreSample")[operations.exploreSample.request ?? "request"]
      const accepted = (scope) =>
        request({
          body: {
            ...scope,
            action: "start",
            lifetime: "a612ca35-085c-493e-a0ff-e0138e491550",
            reference: "f93016db-a050-453d-8201-930b575c4224",
          },
        })
      const maximum = { cycles: 2160, minutes: 129600, units: 12960 }
      const scheduled = { cycles: 3, minutes: 5, units: 10, enrich: true, settlements: true }
      const trial = { policy: "hold_to_resolution", budget_usd: "10", entry_usd: "5", max_runs: 3 }
      assert.equal(isScheduled(2), false)
      assert.equal(isScheduled(3), true)
      for (const scope of [
        valid,
        maximum,
        { ...valid, units: 4, settlements: true },
        scheduled,
        { ...scheduled, trial },
        { ...scheduled, trial: { ...trial, max_runs: 24 } },
      ]) {
        assert.equal(accepted(scope), true)
        assert.equal(grantIssue(scope), undefined)
      }
      for (const key of ["cycles", "minutes", "units"]) {
        for (const value of [valid[key] - 1, maximum[key] + 1, null, undefined]) {
          const scope = { ...maximum, [key]: value }
          assert.equal(accepted(scope), false)
          assert.ok(grantIssue(scope))
        }
      }
      for (const key of ["trial", "settlements", "enrich"])
        assert.equal(accepted({ ...scheduled, [key]: null }), false)
      for (const max_runs of [2, 25, null, undefined]) {
        const scope = { ...scheduled, trial: { ...trial, max_runs } }
        assert.equal(accepted(scope), false)
        assert.ok(grantIssue(scope))
      }
      for (const scope of [
        { ...valid, settlements: true },
        { ...valid, units: 4, enrich: true },
        { ...scheduled, units: 9 },
        { ...scheduled, minutes: 4 },
        { ...scheduled, units: 8 },
        { ...scheduled, trial, enrich: false },
        { ...scheduled, trial, settlements: false },
      ])
        assert.ok(grantIssue(scope))
    })
    await check("exact units, entry-window presence and saved draft identity", async () => {
      const {
        decimal,
        exact,
        unit,
        sourceUnit,
        scaled,
        signedScale,
        trySignedScale,
        dollars,
        sameAmount,
      } = await server.ssrLoadModule("/src/domain/amounts.ts")
      const { edit, hasEntryWindow, rangeIssue, ruleIssues, sameDraftInput } =
        await server.ssrLoadModule("/src/domain/strategy.ts")
      assert.equal(exact("0"), 0n)
      assert.equal(exact("9".repeat(20) + "." + "9".repeat(18)), 10n ** 38n - 1n)
      assert.equal(decimal(10n * unit + 1n), "10.000000000000000001")
      assert.equal(decimal(unit, 6), "1.000000")
      assert.equal(scaled("9".repeat(512) + "." + "9".repeat(256)), 10n ** 768n - 1n)
      assert.equal(signedScale("-1." + "0".repeat(255) + "1"), -sourceUnit - 1n)
      assert.equal(trySignedScale("-0"), 0n)
      for (const raw of ["", " ", "1.", ".5", "1e2", "+2", "1..2", "--1", "2x", "2\n"]) {
        assert.throws(() => exact(raw))
        assert.throws(() => scaled(raw))
        assert.throws(() => signedScale(raw))
        assert.equal(trySignedScale(raw), undefined)
        assert.equal(dollars(raw), undefined)
      }
      for (const raw of ["-1", "9".repeat(21), "0." + "1".repeat(19)])
        assert.throws(() => exact(raw))
      assert.throws(() => scaled("-1"))
      for (const raw of ["1".repeat(513), "0." + "1".repeat(257)]) {
        assert.throws(() => scaled(raw))
        assert.equal(trySignedScale(raw), undefined)
      }
      assert.equal(dollars("0"), undefined)
      assert.equal(dollars("0.001"), undefined)
      assert.equal(dollars("0.01").cents, 1n)
      assert.equal(dollars("1000000.00").cents, 100000000n)
      assert.equal(dollars("1000000.01"), undefined)
      assert.equal(sameAmount("0001.2", "1.20"), true)
      assert.equal(sameAmount("1.2", "1.21"), false)
      for (const r of [undefined, {}, { windows: undefined }])
        assert.equal(hasEntryWindow(r), false)
      for (const r of [{ windows: [] }, { first_seconds: 0 }, { last_seconds: -1 }]) {
        assert.equal(hasEntryWindow(r), true)
        assert.ok(Object.keys(ruleIssues(r)).length)
      }
      assert.equal(hasEntryWindow({ first_seconds: 1 }), true)
      assert.deepEqual(ruleIssues({ last_seconds: 1 }), {})
      assert.equal(rangeIssue({ lower: "0", upper: "100" }).lower, undefined)
      assert.ok(rangeIssue({ lower: "0", upper: "0" }).upper)
      assert.ok(rangeIssue({ lower: "0", upper: "100.000001" }).upper)
      const { matchedAmounts } = await server.ssrLoadModule("/src/domain/run.ts")
      const { postedFlows } = await server.ssrLoadModule("/src/domain/interval.ts")
      const order = { side: "BUY", size: "2", limit: "0.5" }
      const result = { status: "FILLED", fills: [{ trade_id: "a", price: "0.50", size: "2" }] }
      const row = { result, fee_usd: "0.01", gross_usd: "1" }
      const match = matchedAmounts(order, row)
      assert.equal(match.filled, 2n * unit)
      const posted = postedFlows()
      posted.match("BUY", match)
      assert.equal(posted.cash(2n * unit), (99n * unit) / 100n)
      for (const patch of [
        { fee_usd: "0.009999" },
        { gross_usd: "0.99" },
        { result: { ...result, status: "CANCELED" } },
        { result: { ...result, fills: [...result.fills, ...result.fills] } },
      ])
        assert.equal(matchedAmounts(order, { ...row, ...patch }), undefined)
      const draft = {
        id: "d",
        name: "A",
        revision: 2,
        edit_base: "base",
        address: "a",
        policy: "hold_to_resolution",
        budget_usd: "5.00",
        entry_usd: "1.00",
        rules: { first_seconds: 1 },
      }
      assert.deepEqual(edit({ ...draft, terms_id: "digest" }), draft)
      assert.equal(sameDraftInput(draft, edit(draft)), true)
      assert.equal(sameDraftInput(draft, edit({ ...draft, edit_base: "different" })), false)
    })
    const { entryHistory, completedDays, ratio } =
      await server.ssrLoadModule("/src/domain/follower.ts")
    const {
      copyDuration,
      dailyWindow,
      replayWindows,
      simulationBasis,
      periodReadings,
      observed,
      observeRows,
      priorityPlaces,
      readingOrder,
      missingReplays,
      overview,
      preset,
      visible,
    } = await server.ssrLoadModule("/src/features/discovery/model/columns.ts")
    await check("prefixes, stable ties, missing values and exact fractions", async () => {
      const rows = ["+0.02", "-1", "<0.000001", "0.02", undefined, "0"].map((pnl, i) => ({
        address: String(i),
        pnl,
      }))
      const board = { rows, definitions: { pnl: { meaning: "test" } } }
      const sort = (descending, results) =>
        readingOrder({ sort: "realized", descending }, board, results).map((row) =>
          Number(row.address)
        )
      assert.deepEqual(sort(false), [1, 5, 2, 0, 3, 4])
      assert.deepEqual(sort(true), [0, 3, 2, 5, 1, 4])
      const fractions = new Map(
        rows.map(({ address }, i) => [
          address,
          {
            realized: {
              value: "0.33",
              fraction: [10n ** 25n + BigInt(i), 3n * 10n ** 25n],
            },
          },
        ])
      )
      assert.deepEqual(sort(true, fractions), [5, 4, 3, 2, 1, 0])
      const priorityRows = Array.from({ length: 5 }, (_, i) => ({ address: String(i) }))
      const ranked = { rows: priorityRows }
      const exact = new Map(
        [
          [200n, 3n, "66.67"],
          [400n, 6n, "66.67"],
          [100n, 3n, "33.33"],
          [33333n, 1000n, "33.33"],
        ].map(([n, d, value], i) => [String(i), { priority: { value, fraction: [n, d] } }])
      )
      const places = priorityPlaces(priorityRows, observeRows(ranked, exact))
      assert.deepEqual(
        priorityRows.map((row) => places.get(row.address)),
        [1, 1, 3, 4, undefined]
      )
    })
    // An enriched summary must explain priority without opening Advanced.
    const allFields = { ...preset("all"), sort: "priority", descending: true }
    const summary = overview(allFields, true)
    assert.deepEqual(visible(summary).slice(0, 2), ["wallet", "priority"])
    assert.equal(summary.sort, allFields.sort)
    assert.equal(visible(overview(allFields, false)).includes("priority"), false)
    assert.equal(visible(allFields).length, 17)
    const daily = Array.from({ length: 14 }, (_, i) => [
      "2026-03-" + (i + 10),
      i === 2 ? "1.05001" : i === 12 ? "-0.09" : "0.00",
    ])
    assert.equal(dailyWindow(daily).total, "0.96001")
    assert.equal(dailyWindow(daily).without, "-0.09")
    assert.equal(dailyWindow(daily).index, 2)
    assert.equal(dailyWindow(daily.slice(1)), undefined)
    assert.equal(dailyWindow(daily.with(1, daily[0])), undefined)
    assert.equal(dailyWindow(daily.with(7, [daily[7][0], "Missing"])), undefined)
    const { displayDeadline } = await server.ssrLoadModule("/src/domain/instant.ts")
    const { independentStatus, memberSummary } = await server.ssrLoadModule("/src/domain/run.ts")
    const day = 86400000,
      start = Date.UTC(2026, 11, 1)
    await check("completed UTC days", async () => {
      assert.equal(completedDays(start - 1).through, "2026-11-29")
      assert.equal(completedDays(start).through, "2026-11-30")
    })
    await check("dated report reconciliation", async () => {
      // Exercise the real dated query with only the transport substituted. Losing
      // the lifetime cache cannot authorize a different configuration or rewind.
      const { QueryClient } = await import("@tanstack/react-query")
      const { reportQuery, runExportPrefix, runsPrefix, runsKey } = await server.ssrLoadModule(
        "/src/platform/workspace/independent.ts"
      )
      const { jointReportKey } = await server.ssrLoadModule("/src/features/shared/data/accounts.ts")
      const { replies } = await server.ssrLoadModule("/src/platform/transport/client.ts")
      const client = new QueryClient()
      const query = reportQuery("run", completedDays(start))
      {
        const cache = new QueryClient()
        const full = reportQuery("run").queryKey
        const other = reportQuery("elsewhere", completedDays(start)).queryKey
        const shared = jointReportKey("run")
        assert.deepEqual(full, ["runExport", "run", undefined])
        assert.deepEqual(query.queryKey, ["runExport", "run", completedDays(start)])
        assert.deepEqual(shared, ["jointReport", "run"])
        assert.deepEqual(runsKey("next"), ["runs", "next"])
        const keys = [
          full,
          query.queryKey,
          other,
          shared,
          jointReportKey("elsewhere"),
          runsKey(),
          runsKey("next"),
        ]
        for (const key of keys) cache.setQueryData(key, "verified")
        const invalid = () => keys.map((key) => cache.getQueryState(key).isInvalidated)
        await cache.invalidateQueries({ queryKey: runExportPrefix("run") })
        assert.deepEqual(invalid(), [true, true, false, false, false, false, false])
        await cache.invalidateQueries({ queryKey: shared })
        await cache.invalidateQueries({ queryKey: runsPrefix })
        assert.deepEqual(invalid(), [true, true, false, true, false, true, true])
      }
      const frozen = {
        run: "run",
        config: { entry: "5" },
        journal: [{ seq: 10, occurred_ms: start + 20 }],
        period: { journal_through_seq: 12 },
      }
      client.setQueryData(query.queryKey, { raw: frozen })
      const lifetime = reportQuery("run").queryKey
      for (const repopulated of [false, true]) {
        for (const changed of [
          { config: { entry: "6" } },
          { period: { journal_through_seq: 11 }, journal: [] },
          { journal: [{ seq: 10, occurred_ms: start + 30 }] },
          { journal: [...frozen.journal, { seq: 11 }] },
        ]) {
          const replacement = { ...frozen, ...changed }
          client.removeQueries({ queryKey: lifetime, exact: true })
          if (repopulated)
            client.setQueryData(lifetime, {
              raw: { run: frozen.run, config: replacement.config, journal: replacement.journal },
            })
          replies.push({ data: replacement })
          await assert.rejects(client.fetchQuery(query), /export snapshot conflicts/)
          assert.equal(client.getQueryData(query.queryKey).raw, frozen)
        }
      }
      const late = Promise.withResolvers()
      replies.push(late.promise)
      const earlier = client.fetchQuery(query)
      await client.cancelQueries({ queryKey: query.queryKey })
      const latest = { ...frozen, period: { journal_through_seq: 13 } }
      client.setQueryData(query.queryKey, { raw: latest })
      late.resolve({ data: frozen })
      await earlier
      assert.deepEqual(client.getQueryData(query.queryKey).raw, latest)
      client.clear()
    })
    assert.equal(ratio(1n, 0n, 2), undefined)
    const point = (at_ms) => ({
      at_ms,
      status: "verified flat",
      equity_usd: "5",
      allocation_usd: "5",
    })
    function coverage(kind, offset = 1, recovery = false) {
      const stop = start + 14 * day,
        config = { source: "public", start_ms: start, latency_limit_ms: 30000 }
      const period = {
        start_ms: start,
        end_exclusive_ms: stop,
        journal_through_seq: 0,
        equity: { boundaries: [point(start), point(stop)] },
      }
      const rows = []
      const emit = (kind, occurred_ms, evidence = {}) =>
        rows.push({ kind, occurred_ms, evidence, seq: rows.length + 1 })
      const when = start + day + offset
      for (let t = start; t <= stop; t += 30000) {
        if (t <= when && t + 30000 > when && kind === "clipped")
          emit("public_poll", t, { floor_ms: t - 30000, clipped: true })
        else if (!(kind === "missing" && t === start + day + 30000))
          emit("public_poll", t, { floor_ms: t - 30000 })
        if (t <= when && t + 30000 > when && kind && !["clipped", "missing"].includes(kind)) {
          if (kind === "interrupted" || kind === "overlap") {
            if (kind === "overlap") emit("pause", t + 1)
            emit("public_continuity", t + 10000, { previous_ms: t, status: "interrupted" })
            emit("public_continuity", t + 20000, { previous_ms: t, status: "recovered" })
          } else
            emit(kind, when, { intent_limit: kind === "skipped", reason: "funding", status: "gap" })
        }
        if (recovery && t === start + 2 * day) emit("resume", t, { floor_ms: t })
        if (recovery && t === start + 4 * day) emit("pause", t + 1)
      }
      period.journal_through_seq = rows.length
      emit("conflicting_identity", start + 1)
      const entries = entryHistory({ config, period })
      for (const row of rows) entries.record(row)
      return entries.finish().map((d) => !d.gap)
    }
    const count = (rows) => rows.filter(Boolean).length
    assert.equal(count(coverage()), 14)
    for (const kind of [
      "gap",
      "pause",
      "restored_paused",
      "subscription_stopped",
      "public_continuity",
      "conflicting_identity",
      "observation_capacity",
      "settlement_disputed",
      "skipped",
      "missing",
      "clipped",
    ]) {
      assert.equal(count(coverage(kind)), kind === "clipped" ? 0 : 1, kind)
    }
    assert.deepEqual(coverage("interrupted").slice(0, 3), [true, false, true])
    assert.equal(count(coverage("interrupted")), 13)
    assert.equal(count(coverage("overlap")), 1)
    assert.equal(count(coverage("gap", -1)), 0)
    assert.equal(count(coverage("gap", 0)), 1)
    assert.equal(count(coverage("gap", 1)), 1)
    assert.deepEqual(coverage("gap", 1, true).slice(0, 5), [true, false, true, true, false])
    const alice = "0x" + "a".repeat(40)
    const bob = "0x" + "b".repeat(40)
    const controlWallet = "0x" + "c".repeat(40)
    const outsider = "0x" + "d".repeat(40)
    const board = { rows: [{ address: alice }, { address: bob }] }
    await check("paired sorting with missing results", async () => {
      const results = new Map([
        [alice, { copy_net: { value: "1" } }],
        [bob, { copy_net: { value: "2" } }],
      ])
      const sort = { sort: "copy_net", descending: true }
      assert.deepEqual(readingOrder(sort, board, results, true), [board.rows[1], board.rows[0]])
      assert.equal(readingOrder(sort, board, results, false), board.rows)
      results.delete(alice)
      assert.equal(readingOrder(sort, board, results, true), board.rows)
    })
    // Two distinct fractions render alike. Sorting must use the frozen operands.
    const supplied = JSON.parse(readFileSync("../tests/study.json", "utf8"))
    const revision = "b".repeat(64)
    const basis = { observed_at: new Date(supplied.known_ms).toISOString() }
    const buyers = board.rows.map(({ address }) => ({
      address,
      study: { ...structuredClone(supplied), revision, address },
    }))
    const simulated = { ...board, family: "predictions", discovery: { revision, basis, buyers } }
    const gap = { sort: "profit_gap", descending: true }
    const measure = (key = gap.sort) => observed(simulated, board.rows[0], key)
    // A scheduled receipt is usable only for its own wallet and publication.
    const dated = {
      address: alice,
      revision,
      copy_status: "capacity",
      public: {
        address: alice,
        realized: "0",
        standing_at: basis.observed_at,
        captured_at: new Date(supplied.known_ms + 2).toISOString(),
        series_at: new Date(supplied.known_ms + 1).toISOString(),
        change: "2",
        series: [
          { at: basis.observed_at, value: "5.000000000000000001" },
          { at: new Date(supplied.known_ms + 1).toISOString(), value: "7.000000000000000001" },
        ],
      },
      window: {
        days: 4,
        markets: 3,
        purchases: 2,
        purchased_markets: 2,
        bought_usdc: "11",
        ambiguous: 0,
      },
    }
    await check("missing copy explanations use only current, applicable evidence", async () => {
      const capacity = { address: alice, automatic: { ...dated } }
      const absent = {
        address: bob,
        automatic: { ...dated, address: bob, copy_status: "no_replay" },
      }
      const current = {
        ...board,
        family: "predictions",
        discovery: { revision, buyers: [capacity, absent] },
      }
      const reasons = { capacity: 1, unrecorded: 1 }
      assert.deepEqual(missingReplays(current), reasons)
      const publicRead = { detail: "Public only", value: "0" }
      const net = { detail: "Verified Shadow", value: "0.00" }
      for (const result of [
        new Map([[alice, { leader_curve: publicRead }]]),
        new Map([[bob, { realized: { ...publicRead, revision } }]]),
        new Map([[outsider, { copy_net: net }]]),
        new Map([[alice, { copy_net: { ...net, revision: "d".repeat(64) } }]]),
        new Map([[alice, { copy_net: { detail: "Unknown" } }]]),
        new Map([
          [alice, { daily_copy: { detail: "Missing", series: [["2026-01-01", "Missing"]] } }],
        ]),
      ]) {
        assert.deepEqual(missingReplays(current, result), reasons)
        assert.equal(
          visible(overview(preset("all"), true, !!missingReplays(current, result))).includes(
            "copy_net"
          ),
          false
        )
      }
      for (const result of [
        new Map([[alice, { copy_net: net }]]),
        new Map([[bob, { copy_net: { ...net, revision } }]]),
        new Map([[alice, { daily_copy: { detail: "Partial", series: [["2026-01-01", "0"]] } }]]),
      ]) {
        assert.equal(missingReplays(current, result), undefined)
        assert.ok(
          visible(overview(preset("all"), true, !!missingReplays(current, result))).includes(
            "copy_net"
          )
        )
      }
      for (const change of [
        { address: outsider },
        { revision: "d".repeat(64) },
        { copy_status: "incomplete_replay" },
        { copy_status: "recorded_replay" },
      ]) {
        assert.equal(
          missingReplays({
            ...current,
            discovery: {
              revision,
              buyers: [{ ...capacity, automatic: { ...dated, ...change } }, absent],
            },
          }),
          undefined
        )
      }
      assert.equal(
        missingReplays({
          ...current,
          discovery: { revision, buyers: [{ ...capacity, study: buyers[0].study }, absent] },
        }),
        undefined
      )
      assert.equal(visible(preset("all")).length, 17)
    })
    assert.deepEqual(completed, [
      "account evidence must belong to the signed-in installation",
      "readback covers only the acknowledged selection",
      "grant limits, optional fields and prerequisites",
      "exact units, entry-window presence and saved draft identity",
      "prefixes, stable ties, missing values and exact fractions",
      "completed UTC days",
      "dated report reconciliation",
      "paired sorting with missing results",
      "missing copy explanations use only current, applicable evidence",
    ])
    phase = "capture freshness and precision"
    const captured = (change = {}, key = "realized", panels) =>
      observed(
        {
          ...simulated,
          discovery: {
            revision,
            basis: { ...basis, panels },
            issuedMs: supplied.known_ms + 2,
            buyers: [{ address: alice, automatic: { ...dated, ...change } }],
          },
        },
        { address: alice, pnl: null },
        key,
        new Map()
      )
    assert.equal(captured().value, "0")
    assert.equal(captured({ address: bob }).value, undefined)
    assert.equal(captured({ revision: "d".repeat(64) }).value, undefined)
    assert.equal(captured({}, "average_buy").value, "5.50")
    const curve = dated.public
    assert.equal(captured({}, "leader_curve").value, "2")
    const publicValue = (change) => captured({ public: { ...curve, ...change } }).value
    assert.equal(publicValue({ standing_at: "2024-02-29T23:59:59Z" }), "0")
    assert.equal(publicValue({ standing_at: "2026-02-30T00:00:00Z" }), undefined)
    const future = new Date(supplied.known_ms + 3).toISOString()
    assert.equal(publicValue({ standing_at: future, captured_at: future }), undefined)
    const sameMillisecond = curve.captured_at.replace("Z", "999999Z")
    assert.equal(publicValue({ standing_at: sameMillisecond, captured_at: sameMillisecond }), "0")
    for (const patch of [
      { change: "-298" },
      { series: [{ ...curve.series[0], at: "2026-02-30T00:00:00Z" }, curve.series[1]] },
      { series: [{ ...curve.series[0], value: null }, curve.series[1]] },
      { series: [...curve.series].reverse() },
      { series: [curve.series[0], curve.series[0]] },
      { series_at: basis.observed_at },
      { series_at: new Date(supplied.known_ms + 3).toISOString() },
    ]) {
      const bad = { public: { ...curve, ...patch } }
      assert.equal(captured(bad, "leader_curve").value, undefined)
      assert.equal(captured(bad).value, "0")
    }
    const invalidStanding = { public: { ...curve, standing_at: "malformed" } }
    assert.equal(captured(invalidStanding).value, undefined)
    assert.equal(captured(invalidStanding, "leader_curve").value, "2")
    for (const key of ["realized", "leader_curve"])
      assert.equal(captured({ public: { ...curve, address: bob } }, key).value, undefined)
    for (const patch of [
      { purchases: 0 },
      { purchased_markets: 4 },
      { turnover_usdc: "10" },
      { purchases: 0, purchased_markets: 0, ambiguous: 1, bought_usdc: null, turnover_usdc: null },
    ]) {
      const bad = { window: { ...dated.window, ...patch } }
      assert.equal(captured(bad, "average_buy").value, undefined)
      assert.equal(captured(bad, "active_days").value, "4")
      assert.equal(captured(bad, "markets").value, "3")
    }
    const ranked = {
      ...simulated,
      discovery: {
        revision,
        basis,
        buyers: [
          { address: alice, automatic: { ...dated, window: { ...dated.window, purchases: 0 } } },
          { address: bob, automatic: { ...dated, address: bob } },
        ],
      },
    }
    assert.deepEqual(readingOrder({ sort: "average_buy", descending: true }, ranked, new Map()), [
      board.rows[1],
      board.rows[0],
    ])
    assert.match(captured({}, "copy_net").detail, /batch full/)
    const a = buyers[0].study
    const outcome = {
      markets: 2,
      wins: 1,
      losses: 1,
      skipped: 0,
      flats: 0,
      unresolved: 0,
      net: a.full.follower,
      subtotal: a.full.follower,
      gross_wins: "10000000",
      gross_losses: "1000000",
      win_rate: { numerator: "100", denominator: "2" },
      profit_factor: { numerator: "10000000", denominator: "1000000" },
      average_payoff: { numerator: "10000000", denominator: "1000000" },
    }
    const replay = {
      leader: alice,
      run: a.full.follower_id,
      reference_run: a.full.reference_id,
      sequence: 10,
      terms: a.terms,
      return_percent: { numerator: "900000000", denominator: a.capital },
      capital: a.capital,
      fees: "0",
      start_ms: a.start_ms,
      through_ms: a.known_ms,
      daily: Array(14).fill(null),
      full: { outcomes: outcome, gap: a.full },
      recent: "full",
      reference_status: "paired",
      interrupted: false,
    }
    const closed = {
      ...replay,
      start_ms: replay.through_ms - 15 * day,
      daily: Array(14).fill("250000"),
    }
    phase = "window boundaries"
    const { comparisonPlot, differenceText, simulationDetail } = await server.ssrLoadModule(
      "/src/features/discovery/state/series.ts"
    )
    const showWindows = (patch = {}, duration = false, period = 14, common = {}) => {
      const copies = [
        { ...closed, ...common },
        { ...closed, ...common, leader: bob, run: "second", terms: "b".repeat(64), ...patch },
      ]
      const group = copies.map((copy) => ({
        address: copy.leader,
        automatic: {
          ...dated,
          address: copy.leader,
          copy_status: "recorded_replay",
          copy_result: copy,
        },
      }))
      const report = {
        ...simulated,
        discovery: { revision, basis, issuedMs: supplied.known_ms + 2, buyers: group },
      }
      if (duration === "plot" || duration === "omit") {
        return comparisonPlot(
          group.map((row, i) => ({ row: { ...row, name: ["North", "South"][i] }, board: report })),
          { results: new Map() },
          { plot: "copy", omit: duration === "omit" },
          false
        )
      }
      if (duration === "basis") {
        assert.equal(simulationBasis(report, [], false).label, "Unavailable")
        assert.equal(simulationBasis(report, group, true).label, "Unavailable")
        assert.equal(simulationBasis({ ...report, stale: true }, group, false).label, "Unavailable")
        const current = { ...report, rows: group }
        const shadow = new Map([[group[0].address, { copy_net: { value: "7.00", unit: "USD" } }]])
        assert.equal(observeRows(current, shadow)(group[0], "copy_net").value, "7.00")
        const detached = simulationBasis(current, group, false, shadow)
        assert.equal(detached.label, "Unavailable")
        assert.match(detached.detail, /Shadow/)
        const other = group[1]
        assert.equal(observeRows(current, shadow)(other, "copy_net").value, undefined)
        const filtered = simulationBasis(current, [other], false, shadow)
        assert.deepEqual(filtered, detached)
        assert.match(simulationBasis(current, group, false, undefined).detail, /study/)
        const results = period ? periodReadings(current, period, false) : new Map()
        if (period && patch.capital === "1") {
          assert.match(results.get(bob).copy_net.detail, /Starting capital 0\.000001 USD/)
          assert.doesNotMatch(results.get(alice).copy_net.detail, /Starting capital 0\.000001 USD/)
        }
        return simulationBasis(current, group, false, results).label
      }
      if (duration === "pages") {
        // Original selections retain page-specific receipts of the same publication.
        const [first, second] = group.map((row, i) => ({
          ...report,
          rows: [row],
          discovery: { ...report.discovery, window: { page: i + 1 }, buyers: [row] },
        }))
        const projection = periodReadings(second, period, false)
        const net = (b, index) => observeRows(b, projection)(group[index], "copy_net")
        assert.equal(net({ ...first, stale: true }, 0).value, undefined)
        assert.equal(
          net({ ...first, discovery: { ...first.discovery, revision: "e".repeat(64) } }, 0).value,
          undefined
        )
        assert.equal(
          net({ ...first, discovery: { ...first.discovery, buyers: [] } }, 0).value,
          undefined
        )
        return [net(first, 0).value, net(second, 1).value]
      }
      if (duration === "table") {
        const sample = { ...report, rows: group }
        const projection = periodReadings(sample, period, false)
        const read = observeRows(sample, projection)
        const missing = periodReadings(sample, period, true)
        assert.equal(observeRows(sample, missing)(group[0], "copy_net").value, undefined)
        assert.deepEqual(
          read(group[0], "daily_copy").series,
          observeRows(sample, new Map())(group[0], "daily_copy").series
        )
        return group.map((row) => read(row, "copy_net").value)
      }
      if (duration) return copyDuration({ ...report, rows: group }, new Map())
      return replayWindows(
        group.map((row) => ({ row, board: report })),
        period
      )
    }
    assert.equal(showWindows({}, "basis", 0, { capital: "100000001" }), "100.000001 USD")
    assert.equal(showWindows({}, "basis", 14, { capital: "1" }), "0.000001 USD")
    assert.equal(showWindows({}, "basis", 30), "Unavailable")
    assert.equal(showWindows({ capital: "1" }, "basis"), "Mixed")
    assert.equal(showWindows({ start_ms: closed.start_ms + 1 }, "basis"), "Mixed")
    for (const patch of [
      { capital: "0" },
      { capital: "-1" },
      { interrupted: true },
      { run: closed.run },
      { through_ms: closed.through_ms + 86400000 },
      { daily: closed.daily.with(7, null) },
      { full: { ...closed.full, outcomes: { ...outcome, net: "77" } } },
    ])
      assert.equal(showWindows(patch, "basis"), "Unavailable")
    assert.equal(showWindows({}, true), "15D")
    assert.equal(showWindows({ start_ms: closed.start_ms + 1 }, true), undefined)
    assert.equal(showWindows({ interrupted: true }, true), undefined)
    assert.equal(showWindows()?.[0].total, "3.50")
    assert.equal(showWindows()?.[1].without, "3.25")
    const pair = { daily: closed.daily.with(7, "500000") }
    const display = simulationDetail({
      net: 10n ** 18n,
      days: [{ gap: "Observation gap" }, { net: -1n, postings: [{ fee: "0.001" }] }],
      markets: { recent: { entries: [{ net: 0n }] } },
    })
    assert.equal(display.net, "1.00 simulated USD")
    assert.equal(display.days[0].gap, "Observation gap")
    assert.equal(display.days[1].net, "-0.000000000000000001 simulated USD")
    assert.equal(display.days[1].postings[0].fee, "0.001 simulated USD")
    assert.equal(display.markets.recent.entries[0].net, "0.00 simulated USD")
    const original = showWindows(pair, "plot")
    const omitted = showWindows(pair, "omit")
    assert.equal(original.dates.length, 15)
    const linkedPicks = board.rows.map((row, i) => ({
      row: { ...row, name: ["North", "South"][i] },
      board: simulated,
    }))
    const { comparisonGroup } = await server.ssrLoadModule(
      "/src/features/discovery/state/collection.ts"
    )
    const pageScope = { family: "predictions", category: "overall", sort: "pnl", period: "week" }
    const groupDetail = (buyers, period, plot = "copy") =>
      comparisonGroup(
        linkedPicks.map((p) => ({
          ...p,
          board: {
            ...p.board,
            ...pageScope,
            source: "Public observations",
            discovery: buyers ? simulated.discovery : undefined,
          },
        })),
        pageScope,
        period,
        { plot, omit: true }
      )
    for (const period of [14, 30, 90, "full"]) {
      const buyerView = groupDetail(true, period)
      assert.ok(
        buyerView.detail.includes("Table · " + (period === "full" ? "Full replay" : period + "D"))
      )
      assert.match(
        buyerView.detail,
        /Requested chart · 14 completed UTC days · Exclude each best day/
      )
      assert.match(buyerView.detail, /Picks only/)
      assert.doesNotMatch(buyerView.detail, /Copy results/)
      const rankingView = groupDetail(false, period)
      assert.equal(rankingView.period, undefined)
      assert.doesNotMatch(rankingView.detail, /Table ·|Full replay|30D|90D/)
    }
    assert.doesNotMatch(groupDetail(true, 30, "leader").detail, /best day|14 completed/)
    const dates = { from: original.dates[1], through: original.dates[14] }
    const { LinkedDays } = await server.ssrLoadModule("/src/features/discovery/ui/compare.tsx")
    const { createElement } = await import("react")
    const { renderToStaticMarkup } = await import("react-dom/server")
    const partial = renderToStaticMarkup(
      createElement(LinkedDays, {
        pair: {
          dates,
          left: { gap: "Interrupted", days: [{ date: dates.from, net: -1n }] },
          right: { days: [{ date: dates.through, net: 10n ** 18n }] },
        },
        picks: linkedPicks,
        blocked: false,
      })
    )
    for (const part of [
      dates.from,
      dates.through,
      "Interrupted",
      "No verified total",
      "-0.000000000000000001 simulated USD",
      "1.00 simulated USD",
    ])
      assert.ok(partial.includes(part))
    assert.ok(!partial.includes("1000000000000000000"))
    const linkedPair = {
      dates,
      compatible: true,
      results: new Map(
        original.lines.map((l, i) => [board.rows[i].address, { daily_copy: { series: l.daily } }])
      ),
    }
    const plot = (picks, source = linkedPair) =>
      comparisonPlot(picks, source, { plot: "copy", omit: false }, false)
    assert.equal(plot(linkedPicks).dates[1], dates.from)
    for (const family of ["perps", "combos"])
      assert.equal(
        plot(linkedPicks.map((p) => ({ ...p, board: { ...p.board, family } }))),
        undefined
      )
    assert.equal(plot(linkedPicks, { ...linkedPair, compatible: false }), undefined)
    assert.equal(
      plot(linkedPicks, { ...linkedPair, dates: { ...dates, through: dates.from } }),
      undefined
    )
    assert.deepEqual(
      original.lines.map((line) => differenceText(line.values.at(-1))),
      ["3.50", "3.75"]
    )
    assert.deepEqual(
      omitted.lines.map((line) => line.omitted),
      [0, 7]
    )
    assert.deepEqual(
      omitted.lines.map((line) => differenceText(line.values.at(-1))),
      ["3.25", "3.25"]
    )
    assert.equal(showWindows({ capital: "1" }, "plot"), undefined)
    assert.equal(showWindows({ run: closed.run }, "omit"), undefined)
    assert.equal(showWindows({ daily: closed.daily.with(7, null) }, "omit"), undefined)
    for (const patch of [
      { capital: "1" },
      { run: closed.run },
      { interrupted: true },
      { daily: closed.daily.with(7, null) },
      { start_ms: closed.start_ms + 1 },
    ])
      assert.equal(showWindows(patch), undefined)
    const long = { start_ms: closed.through_ms - 91 * day, prior_daily: Array(76).fill("500000") }
    assert.equal(showWindows({}, false, 14, long)?.[0].total, "3.50")
    assert.equal(showWindows({}, false, 30, long)?.[0].total, "11.50")
    assert.equal(showWindows({}, false, 90, long)?.[0].total, "41.50")
    assert.equal(showWindows({}, false, 90, long)?.[1].without, "41.00")
    assert.equal(showWindows({}, false, 30, closed), undefined)
    assert.deepEqual(showWindows({}, "table", 30, long), ["11.50", "11.50"])
    assert.deepEqual(showWindows({ interrupted: true }, "table", 90, long), ["41.50", undefined])
    assert.deepEqual(showWindows({}, "table", 90, closed), [undefined, undefined])
    for (const patch of [
      { prior_daily: long.prior_daily.slice(1) },
      { prior_daily: long.prior_daily.slice(-16) },
      { daily: closed.daily.with(9, null) },
      { interrupted: true },
      { prior_daily: long.prior_daily.with(0, null) },
    ])
      assert.equal(showWindows(patch, false, 90, long), undefined)
    assert.deepEqual(showWindows({ prior_daily: Array(16).fill("250000") }, "pages", 30, long), [
      "11.50",
      "7.50",
    ])
    assert.deepEqual(
      showWindows(long, "pages", 90, { ...long, prior_daily: Array(16).fill("250000") }),
      [undefined, "41.50"]
    )
    phase = "priority panels"
    const first = { event: "1", wallet: bob, control: "3" }
    const second = { event: "2", wallet: controlWallet, control: "4" }
    const priority = {
      score: { numerator: "200", denominator: "2" },
      below: 1,
      tied: 1,
      peers: 2,
      events: 2,
      survives: false,
      lower: "-3341292",
      without_best: "0",
    }
    const aMember = { address: alice, priority, pairs: [first, second] }
    const bMember = {
      address: bob,
      pairs: [
        { event: "3", wallet: alice, control: "1" },
        { event: "4", wallet: alice, control: "2" },
      ],
      priority: {
        ...priority,
        below: 0,
        lower: "-4000000",
        score: { numerator: "0", denominator: "2" },
      },
    }
    const unranked = { address: controlWallet, priority: null, pairs: [] }
    const panel = {
      method: "matched-events.v1",
      start_ms: replay.start_ms,
      end_ms: replay.through_ms + 1,
      members: [aMember, bMember, unranked],
    }
    const compared = { copy_status: "recorded_replay", copy_result: replay, panel: revision }
    const panels = { [revision]: panel }
    // The transport admits the receipt. The presenter rejects a bad comparison only.
    const validScope = ajv.getSchema(uri + "#/components/schemas/SampleScope")
    const scope = {
      ...basis,
      method: "overall-buyers.v1",
      participants: 3,
      buyers: 2,
      additional: 2,
      overlap: 0,
      more: false,
      rejected: 0,
      boards: [],
      panels,
    }
    assert.ok(validScope(scope))
    assert.equal(validScope({ ...scope, buyers: "two" }), false)
    for (const key of ["event", "control"]) {
      const altered = structuredClone(scope)
      altered.panels[revision].members[1].pairs[1][key] = "0111"
      assert.ok(validScope(altered))
      assert.equal(captured(compared, "priority", altered.panels).value, undefined)
      assert.equal(captured(compared, "copy_net", altered.panels).value, "9.00")
    }
    const withheld = { [revision]: null }
    assert.ok(validScope({ ...scope, panels: withheld }))
    assert.equal(captured(compared, "priority", withheld).value, undefined)
    assert.equal(captured(compared, "copy_net", withheld).value, "9.00")
    // Only the subject needs to be on this page. Its matched control can be unranked.
    assert.equal(captured(compared, "priority", panels).value, "100.00")
    assert.equal(captured(compared, "priority").value, undefined)
    const longest = "9".repeat(31)
    const boundaryPanel = JSON.parse(
      JSON.stringify(panel, (key, value) =>
        (key === "event" || key === "control") && value === "1" ? longest : value
      )
    )
    assert.equal(captured(compared, "priority", { [revision]: boundaryPanel }).value, "100.00")
    assert.equal(
      captured({ ...compared, panel: "bad" }, "priority", { bad: panel }).value,
      undefined
    )
    const tied = { ...priority, below: 0, tied: 2, score: { numerator: "100", denominator: "2" } }
    const draw = {
      ...panel,
      members: [{ ...aMember, priority: tied }, { ...bMember, priority: tied }, unranked],
    }
    assert.equal(captured(compared, "priority", { [revision]: draw }).value, "50.00")
    const corruptions = [
      { events: 1 },
      { events: 3 },
      { events: 2.5 },
      { peers: 3 },
      { tied: 2 },
      { survives: true },
      { without_best: "1" },
      { lower: "invalid" },
      { lower: priority.lower },
      { lower: "-1000000" },
      { score: priority.score },
      priority,
    ]
    const badGroups = [
      [aMember, bMember, unranked, { ...unranked, address: "invalid" }],
      [aMember, aMember, unranked],
      [aMember, bMember],
      [aMember, bMember, { ...unranked, address: outsider }],
      [aMember, bMember, unranked, { ...unranked, address: "0x" + "A".repeat(40) }],
      [aMember, bMember, { ...unranked, pairs: [first] }],
      ...corruptions.map((patch) => [
        aMember,
        { ...bMember, priority: { ...bMember.priority, ...patch } },
        unranked,
      ]),
    ]
    // The broken pairs can belong to the visible buyer or to someone on another page.
    for (const member of [aMember, bMember]) {
      const [one, two] = member.pairs
      for (const item of [
        one,
        { ...two, wallet: member.address },
        { ...two, wallet: outsider },
        { ...two, control: one.control },
        { ...two, control: one.event },
        ...[
          "0",
          "0" + one.event,
          "0111",
          "1.0",
          "1e2",
          " 5",
          "5\n",
          "9".repeat(32),
          5,
          null,
        ].flatMap((id) => [
          { ...two, event: id },
          { ...two, control: id },
        ]),
      ]) {
        badGroups.push(panel.members.map((m) => (m === member ? { ...m, pairs: [one, item] } : m)))
      }
    }
    for (const members of badGroups) {
      const bad = { [revision]: { ...panel, members } }
      assert.equal(captured(compared, "priority", bad).value, undefined)
      assert.equal(captured(compared, "copy_net", bad).value, "9.00")
      assert.equal(
        captured(compared, "priority", { ...panels, other: bad[revision] }).value,
        "100.00"
      )
    }
    phase = "replay comparisons"
    const fromReplay = (change = {}, key = "profit_gap") =>
      captured({ copy_status: "recorded_replay", copy_result: { ...replay, ...change } }, key)
    assert.equal(fromReplay().value, "10.00")
    assert.equal(fromReplay({}, "copy_wins").value, "50.00")
    assert.equal(fromReplay({}, "profit_factor").value, "10.00")
    for (const reference_status of [
      "interrupted",
      "different_basis",
      "unmatched_reference",
      "missing_reference",
      "unknown",
    ]) {
      assert.equal(fromReplay({ reference_status }).value, undefined)
      assert.equal(fromReplay({ reference_status }, "recent_gap").value, undefined)
      assert.equal(fromReplay({ reference_status }, "copy_net").value, "9.00")
    }
    assert.equal(fromReplay({}, "recent_gap").value, "10.00")
    const duplicate = {
      outcomes: outcome,
      gap: {
        ...a.full,
        reference: "15000000",
        difference: "6000000",
        rate: { numerator: "600000000", denominator: "15000000" },
      },
    }
    assert.equal(fromReplay({ recent: duplicate }, "recent_gap").value, undefined)
    assert.equal(fromReplay({ recent: duplicate }).value, "10.00")
    const window = (markets) => ({
      outcomes: { ...outcome, markets, flats: markets - 2 },
      gap: { ...a.full, total: markets, paired: markets },
    })
    const separate = { full: window(21), recent: window(20) }
    const boundary = { full: window(20) }
    assert.equal(fromReplay(boundary, "recent_gap").value, "10.00")
    assert.equal(fromReplay({ full: separate.full }, "recent_gap").value, undefined)
    for (const patch of [
      { subtotal: "0" },
      { unresolved: 1, losses: 0 },
      { gross_wins: "11111111" },
    ]) {
      const bad = { full: { ...replay.full, outcomes: { ...outcome, ...patch } } }
      for (const key of ["copy_net", "recent_net", "profit_gap", "recent_gap"])
        assert.equal(fromReplay(bad, key).value, undefined)
      for (const [name, net, gap, other] of [
        ["full", "copy_net", "profit_gap", "recent_gap"],
        ["recent", "recent_net", "recent_gap", "profit_gap"],
      ]) {
        const part = separate[name]
        const change = {
          ...separate,
          [name]: { ...part, outcomes: { ...part.outcomes, ...patch } },
        }
        assert.equal(fromReplay(change, net).value, undefined)
        assert.equal(fromReplay(change, gap).value, undefined)
        assert.equal(fromReplay(change, other).value, "10.00")
      }
    }
    const short = { ...separate, recent: window(19) }
    assert.equal(fromReplay(short, "recent_gap").value, undefined)
    assert.equal(fromReplay(short).value, "10.00")
    const oldGap = {
      ...separate,
      full: {
        outcomes: { ...outcome, markets: 21, flats: 18, unresolved: 1, net: null },
        gap: {
          ...a.full,
          total: 21,
          paired: 20,
          status: "coverage",
          difference: null,
          rate: null,
          follower: null,
        },
      },
    }
    assert.equal(fromReplay(oldGap).value, undefined)
    assert.equal(fromReplay(oldGap, "recent_gap").value, "10.00")
    for (const patch of [
      { follower_id: "other" },
      { reference_id: "other" },
      { total: 1, paired: 1 },
    ]) {
      const broken = {
        ...separate,
        full: { ...separate.full, gap: { ...separate.full.gap, ...patch } },
      }
      assert.equal(fromReplay(broken).value, undefined)
      assert.equal(fromReplay(broken, "recent_gap").value, "10.00")
    }
    for (const broken of [{ leader: bob }, { through_ms: a.known_ms + 1 }]) {
      assert.equal(fromReplay(broken, "copy_net").value, undefined)
      assert.equal(fromReplay(broken, "realized").value, "0")
    }
    for (const broken of [
      { status: "basis", paired: 0, difference: null },
      { follower_capital: "100000001" },
      { reference_id: a.full.follower_id },
      { floor: a.full.reference },
      { difference: "999999" },
      { rate: { ...a.full.rate, numerator: "99999999" } },
    ]) {
      buyers[0].study = { ...a, full: { ...a.full, ...broken } }
      assert.equal(measure().value, undefined)
      assert.equal(measure().fraction, undefined)
      assert.match(measure().detail, /9.00 USD/)
      assert.equal(measure("recent_gap").value, "10.00")
      assert.equal(readingOrder(gap, simulated), board.rows)
    }
    buyers[0].study = structuredClone(a)
    buyers[0].study.priority.tied += 1
    buyers[0].study.inventory.overlapping = 0
    assert.equal(measure("priority").value, undefined)
    assert.equal(measure("opposite_inventory").value, undefined)
    assert.equal(measure("turnover_return").value, "7.69")
    buyers[0].study = structuredClone(a)
    buyers[0].study.inventory.net = "10000001"
    assert.equal(measure("turnover_return").value, undefined)
    assert.equal(measure("opposite_inventory").value, "100.00")
    buyers[0].study = a
    a.full.follower = "9000001"
    a.full.difference = "999999"
    a.full.rate.numerator = "99999900"
    assert.equal(measure().value, "10.00")
    assert.match(measure().detail, /0.999999 USD/)
    assert.equal(measure("priority").value, "62.50")
    assert.deepEqual(readingOrder(gap, simulated), [...board.rows].reverse())
    buyers[1].study.source = "e".repeat(64)
    assert.equal(readingOrder(gap, simulated), board.rows)
    const shadow = new Map([
      [alice, { copy_net: { value: "1.00" }, recent_net: { value: "0.20" } }],
    ])
    for (const k of ["profit_gap", "recent_gap"])
      assert.equal(observed(simulated, board.rows[0], k, shadow).value, undefined)
    for (const [diff, expected] of [
      [1, "0.00001"],
      [-1, "-0.00001"],
      [0, "0.00"],
    ]) {
      a.full.follower = String(10000000 - diff)
      a.full.difference = String(diff)
      a.full.rate.numerator = String(100 * diff)
      assert.equal(measure().value, expected)
    }
    a.full.rate = null
    a.full.status = "floor"
    a.full.floor = a.full.reference
    assert.equal(measure().value, undefined)
    assert.match(measure().detail, /must exceed/)
    assert.equal(measure("recent_gap").value, "10.00")
    for (const change of [
      { address: bob },
      { revision: "c".repeat(64) },
      { known_ms: supplied.known_ms + 1 },
    ]) {
      buyers[0].study = { ...a, ...change }
      assert.equal(measure("priority").value, undefined)
      assert.equal(measure("turnover_return").value, undefined)
    }
    phase = "display deadlines"
    const base = 1_800_000_000_000_000_000n,
      end = base + 60_000_000_000n
    assert.equal(displayDeadline(100, base, end, base - 29_999_000_000n), 101)
    assert.equal(displayDeadline(100, base, end, base - 30_000_000_000n), 100)
    assert.equal(displayDeadline(100, base, end, base + 1n), 100)
    assert.equal(displayDeadline(100, base, base + 999_999n, base), 100)
    assert.equal(displayDeadline(100, base, end), 60100)
    phase = "member and run status"
    const run = {
      state: { paused: false },
      entry_capacity: { remaining_approvals: 1 },
      resume_blocker: null,
    }
    const shared = { paused: { a: false, b: false }, restore_hold: false, interrupted: { a: 1 } }
    assert.equal(memberSummary(shared, "a"), "Entries held · Read interrupted")
    assert.equal(memberSummary(shared, "b"), "Not paused at last check")
    assert.equal(memberSummary({ ...shared, restore_hold: true }, "b"), "Entries held")
    assert.equal(
      memberSummary({ ...shared, paused: { a: true } }, "a"),
      "Entries paused · Read interrupted"
    )
    assert.equal(independentStatus(run), "Entries enabled")
    for (const hold of ["gap", "interrupted", "disputes", "pending"])
      assert.equal(
        independentStatus({ ...run, entry_capacity: { hold, remaining_approvals: 1 } }),
        "Entries held"
      )
    assert.equal(independentStatus({ ...run, resume_blocker: "Capacity" }), "Entries held")
  } catch (cause) {
    throw new Error(phase + ": " + cause.message, { cause })
  } finally {
    await server.close()
  }
})
