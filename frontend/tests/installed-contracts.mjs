import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { api, registry, uri } from "../generator/registry.mjs"

// The producer supplies the actual HTTP request. Resolve its operation against
// OpenAPI here, independently of which scenario the producer says it exercised.
const expected = new Map()
for (const [operation, names] of Object.entries({
  health: ["ready"],
  run: ["snapshot", "public"],
  runExport: ["lifetime", "period", "oneSided", "salePeriod"],
  jointSource: ["windows"],
  activate: ["activated"],
  pause: ["paused"],
  jointStart: ["started"],
  jointStep: ["compact", "matched", "requested", "partial"],
  jointReport: ["replay", "forward", "sameLeader", "mixed"],
  jointPeriod: ["sharedPeriod", "future", "largePeriod", "mixedPeriod"],
  jointForwardStart: ["forwardStart"],
  jointSupervise: ["subscribed"],
})) {
  for (const name of names) {
    assert(!expected.has(name), "Repeated sample obligation " + name)
    expected.set(name, operation)
  }
}
const ajv = await registry()
const examples = {}
const checks = {}
for (const line of readFileSync(0, "utf8").trim().split(/\r?\n/)) {
  const [name, path, method, data] = JSON.parse(line)
  assert(expected.has(name), "Unexpected or repeated sample " + name)
  assert.equal(api.paths[path]?.[method]?.operationId, expected.get(name), "Wrong operation for " + name)
  expected.delete(name)
  const check = ajv.getSchema(
    uri +
      "#/paths/" +
      path.replaceAll("/", "~1") +
      "/" +
      method +
      "/responses/200/content/application~1json/schema"
  )
  assert.ok(check(data), name + " " + JSON.stringify(check.errors?.slice(0, 3)))
  examples[name] = data
  checks[name] = check
}

assert.equal(expected.size, 0, "Missing samples " + [...expected.keys()].join(", "))
assert.equal(examples.public.run, examples.activated.run)
assert.equal(examples.public.config.source, "public")
assert.equal(examples.snapshot.config.source, "replay")
assert.equal(examples.compact.shared_account_id, examples.started.shared_account_id)
assert.deepEqual(Object.keys(examples.compact.current).sort(), ["finished", "shared_account_id", "version"])
assert.equal(examples.compact.current.finished, false)
assert.equal(examples.forwardStart.current.config.mode, "joint_shadow_forward")
assert.equal(examples.forwardStart.shared_account_id, examples.forward.shared_account_id)
const { lifetime, period, snapshot, forward, replay, matched, sharedPeriod, future } = examples
assert.equal(lifetime.intents[0].result.status, "FILLED")
assert.equal(lifetime.intents[1].result.suppressed, "pause")
assert.equal(lifetime.intents[2].result.status, "CANCELED")
assert.equal(lifetime.pending_settlement_usd, "0.00000001")
assert.equal(lifetime.intents[3].result, null)
assert.ok(period.raw_intent_result_basis.includes("export"))
assert.deepEqual(period.snapshot_at_export, snapshot)
assert.equal(sharedPeriod.period.status, "reconciled")
assert.equal(future.period.status, "incomplete")
assert.equal(forward.state.journal.filter((row) => row.kind === "matched").length, 2)
assert.equal(matched.decision, "matched")
assert.deepEqual(matched.current, replay)
assert.ok(examples.windows.windows[0].entry_floor_ms > 0)

function reject(name, change) {
  const damaged = structuredClone(examples[name])
  change(damaged)
  assert.equal(checks[name](damaged), false, name + " accepted " + change)
}

const producer = examples.ready.release.source_revision
const firstMatch = (data) => data.journal.find((row) => row.kind === "matched").evidence
assert.equal(firstMatch(lifetime).matched_by, producer)
assert.equal(replay.state.journal[1].matched_by, producer)
reject("lifetime", (data) => (firstMatch(data).matched_by = "unknown"))
reject("replay", (data) => (data.state.journal[1].matched_by = "unknown"))
const historical = structuredClone(lifetime)
delete firstMatch(historical).matched_by
assert.ok(checks.lifetime(historical))

// A level is either quoted with its depth or unavailable. Missing and null both
// represent absence. Zero depth is observable even when execution is impossible.
const levels = [
  [undefined, undefined, true],
  [undefined, null, true],
  [null, undefined, true],
  [null, null, true],
  ["0.50", "0", true],
  ["0.50", undefined, false],
  ["0.50", null, false],
  [undefined, "1", false],
  [null, "1", false],
]
for (const [name, event] of [
  ["lifetime", lifetime.observations[0].event],
  ["period", period.observations[0].event],
  ["replay", replay.request.events[0]],
  ["forward", forward.state.observations[0]],
]) {
  const saved = event.book
  const { tick, minimum, received_ms, source_ms } = saved
  for (const [ask, ask_size, validAsk] of levels) {
    for (const [bid, bid_size, validBid] of levels) {
      event.book = JSON.parse(
        JSON.stringify({ tick, minimum, received_ms, source_ms, ask, ask_size, bid, bid_size })
      )
      assert.equal(
        checks[name](examples[name]),
        validAsk && validBid,
        name + JSON.stringify(event.book)
      )
    }
  }
  event.book = saved
}

const { salePeriod, mixed, mixedPeriod } = examples
assert.equal(salePeriod.observations[1].event.side, "SELL")
assert.equal(mixed.request.events[1].side, "SELL")
assert.equal(mixed.config.sale_notices_allowed, true)
assert.equal(examples.sameLeader.config.sale_notices_allowed, false)
reject("sameLeader", (data) => {
  const sale = data.request.events[0]
  delete sale.price
  delete sale.shares
  sale.sale_policy = "hold_to_resolution"
})
reject("mixedPeriod", (data) => (data.policy.sale_notices_allowed = false))
reject("replay", (data) => (data.config.sale_notices_allowed = true))
reject("mixedPeriod", (data) => (data.period.decisions[4].member = null))
reject("mixed", (data) => delete data.state.journal[1].source_ms)
reject("mixed", (data) => delete data.state.journal[3].outcome_index)
assert.equal(mixed.request.events[2].sale_policy, "hold_to_resolution")
assert.equal(mixedPeriod.period.decisions[2].observation.side, "SELL")
assert.equal(mixedPeriod.period.decisions[4].observation.sale_policy, "hold_to_resolution")
assert.equal(mixedPeriod.period.decisions[4].evidence.financial_effect, "none")
for (const key of ["price", "shares"]) {
  for (const name of ["oneSided", "salePeriod"])
    reject(name, (record) => delete record.observations[1].event[key])
  reject("forward", (data) => {
    const event = data.state.observations[0]
    event.side = "SELL"
    delete event[key]
  })
  reject("mixed", (data) => delete data.request.events[1][key])
  reject("mixedPeriod", (data) => delete data.period.decisions[2].observation[key])
}
reject("mixed", (data) => delete data.request.events[2].sale_policy)
reject("mixedPeriod", (data) => (data.period.decisions[2].observation = mixed.request.events[2]))
reject("replay", (data) => (data.request.events[0] = mixed.request.events[2]))
reject("forward", (data) => (data.state.observations[0] = mixed.request.events[2]))
reject("salePeriod", (data) => (data.observations[1].event = mixed.request.events[2]))

// Approval, disposition and their period projection describe the same side.
for (const [index, side, level, opposite] of [
  [0, "BUY", "ask", "bid"],
  [2, "SELL", "bid", "ask"],
]) {
  const other = side === "BUY" ? "SELL" : "BUY"
  const after = level + "_after"
  const wrong = opposite + "_after"
  const view = (data) => data.period.decisions[index]
  const match = (data) => data.state.journal[index + 1]
  assert.equal(view(mixedPeriod).observation.side, side)
  reject("mixedPeriod", (data) => (view(data).observation.side = other))
  reject("mixed", (data) => (data.state.journal[index].member = null))
  for (const key of ["member", "asset", "source_id", "intent_id"]) {
    for (const i of [index, index + 1])
      reject("mixedPeriod", (data) => (data.period.decisions[i][key] = null))
  }
  reject("mixedPeriod", (data) => (view(data).kind = "settlement_disputed"))
  reject("mixed", (data) => (match(data)[wrong] = "0"))
  reject("mixed", (data) => {
    match(data)[wrong] = match(data)[after]
    delete match(data)[after]
  })
  reject("mixed", (data) => (match(data)[after] = "1000000000.01"))
  reject("mixed", (data) => (data.state["remaining_" + level + "s"].level = "1000000000.01"))
  const exhausted = structuredClone(mixed)
  match(exhausted)[after] = "0"
  assert.ok(checks.mixed(exhausted))

  const canceled = structuredClone(mixedPeriod)
  const row = canceled.period.decisions[index + 1]
  const receipt = row.evidence
  for (const key of [
    after,
    "step_id",
    "expected_version",
    "result",
    "gross_usd",
    "fee_usd",
    "cash_after_usd",
    "matched_by",
  ])
    delete receipt[key]
  receipt.financial_effect = "cancel"
  receipt.reason = "expired"
  row.kind = receipt.kind = "unsent_" + side.toLowerCase() + "_suppressed"
  assert.ok(checks.mixedPeriod(canceled))
  row.kind = "unsent_" + other.toLowerCase() + "_suppressed"
  assert.equal(checks.mixedPeriod(canceled), false)
  receipt.kind = row.kind
  assert.equal(checks.mixedPeriod(canceled), false)
  row.kind = receipt.kind = "unsent_entry_suppressed"
  delete receipt.reason
  assert.equal(checks.mixedPeriod(canceled), side === "BUY")
}

const ignored = structuredClone(lifetime)
const signal = ignored.observations[0].event
signal.side = "SELL"
delete signal.price
delete signal.shares
assert.ok(checks.lifetime(ignored))

const { oneSided, requested, partial, largePeriod } = examples
const [buy, sale] = oneSided.intents
assert.equal(buy.intent.size, "9900990099.00")
assert.equal(buy.intent.reserve, "999999.999999")
assert.equal(buy.result.status, "CANCELED")
assert.equal(buy.result.fills[0].size, "15.00")
assert.equal(sale.intent.side, "SELL")
assert.equal(sale.intent.reserve, "0")
assert.equal(sale.result.status, "FILLED")
assert.equal(requested.current.state.pending.order.size, buy.intent.size)
assert.equal(partial.current.state.journal[1].result.fills[0].size, "15.00")
assert.equal(largePeriod.period.status, "reconciled")
assert.equal(partial.current.state.journal[1].ask_after, "0.00000000")
assert.equal(largePeriod.period.decisions[1].evidence.order.size, buy.intent.size)

for (const key of ["ask", "ask_size", "bid", "bid_size"])
  reject("lifetime", (data) => delete data.intents[0].intent.book[key])
for (const [index, level] of ["ask", "bid"].entries()) {
  reject("oneSided", (data) => delete data.intents[index].intent.book[level])
  reject("oneSided", (data) => delete data.intents[index].intent.book[level + "_size"])
  reject("oneSided", (data) => (data.intents[index].intent.book[level + "_size"] = "0"))
}
reject("oneSided", (data) => (data.intents[0].intent.reserve = "0"))
reject("oneSided", (data) => (data.intents[1].intent.reserve = "0.01"))
reject("oneSided", (data) => (data.intents[0].result.fills[0].size = "1000000000.01"))
reject("requested", (data) => (data.current.state.pending.reserve_usd = "0"))
reject("requested", (data) => (data.current.state.pending.order.size = "9900990099.01"))
reject("partial", (data) => delete data.current.state.journal[1].order.book.ask)
reject("largePeriod", (data) => (data.period.decisions[1].evidence.reserve_usd = "0"))

for (const name of ["lifetime", "period"]) {
  for (const key of ["journal", "observations", "intents"])
    reject(name, (record) => delete record[key])
  reject(name, (record) => delete record.journal[0].seq)
  reject(name, (record) => (record.journal[0].kind = "matched"))
  reject(name, (record) => (record.observations[0].event.book.ask = 0.5))
  reject(name, (record) => (record.intents[0].intent.reserve = "-0.01"))
  reject(name, (record) => (record.intents[0].intent.reserve = "0.123456789012345"))
  reject(name, (record) => (record.intents[0].result.fills = []))
  reject(name, (record) => (record.intents[0].result.events = []))
  reject(
    name,
    (record) =>
      (record.observations.find(({ event }) => event.side === "RESOLVE").event.payout = "0.1234567")
  )
  reject(name, (record) => delete record.intents[0].result.fills[0].trade_id)
  reject(name, (record) => (record.intents[0].result.fills[0].price = "1.01"))
  reject(name, (record) => (record.intents[0].result.fills[0].size = "0.001"))
  reject(name, (record) => (record.intents[0].result.suppressed = "gap"))
  reject(name, (record) => delete record.intents[3].result)
}

assert.equal(checks.lifetime(snapshot), false)
assert.equal(checks.snapshot(lifetime), false)
reject("period", (data) => delete data.raw_intent_result_basis)
reject("period", (data) => (data.period.activity.cash_usd = 1))
reject("period", (data) => (data.period.activity.fees_usd = "-1.0"))
assert.ok(
  checks.period({
    ...period,
    period: { ...period.period, activity: { ...period.period.activity, cash_usd: "-1.00" } },
  })
)
assert.ok(lifetime.intents[2].result.fills.length > 0)
reject("period", (data) => (data.snapshot_at_export = lifetime))
reject("lifetime", (data) => (data.period = period.period))
reject("ready", (data) => (data.ready = false))
reject("snapshot", (data) => delete data.state.cash)
reject("snapshot", (data) => (data.entry_capacity.basis = "initial_budget"))
reject("started", (data) => (data.current = forward))
reject("subscribed", (data) => (data.current = replay))
reject("subscribed", (data) => (data.supervised = null))
reject("subscribed", (data) => (data.action = "resume"))
reject("forward", (data) => delete data.resume_blocker)
reject("paused", (data) => delete data.current)
reject("matched", (data) => delete data.step_id)
reject("replay", (data) => delete data.request.events)
reject("replay", (data) => delete data.request.events[0].price)
reject("replay", (data) => (data.request.events[0].side = "UNSUPPORTED"))
for (const price of ["-0.1", 0.5, false, "0.500000001", "0"]) {
  reject("replay", (data) => Object.assign(data.request.events[0], { side: "SELL", price }))
  reject("lifetime", (data) => Object.assign(data.observations[0].event, { side: "SELL", price }))
}
reject("replay", (data) => delete data.state.journal[1].result)
reject("replay", (data) => (data.config.schedule[0] = ["0", false]))
reject("forward", (data) => (data.state.observations[0].shares = "1.00 USD"))
reject("forward", (data) => delete data.state.receipts[0].readers)
reject("sharedPeriod", (data) => delete data.period.decisions[0].evidence.reserve_usd)
reject("future", (data) => (data.period.status = "reconciled"))
console.log("Verified installed PostgreSQL responses, export variants and contract regressions.")
