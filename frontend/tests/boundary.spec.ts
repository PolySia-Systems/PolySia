import { test, expect } from "@playwright/test"
import { resolve } from "node:path"
import type { Result as Workspace } from "../src/generated/workspace.cjs"
declare global {
  interface Window {
    probe: {
      refresh: () => Promise<Workspace>
      cancel: () => Promise<void>
      reconcile: () => Promise<Workspace>
      cached: () => Workspace
      draft: (d: Workspace["drafts"][number]) => void
      defaults: (d: Workspace) => void
      assess: (input: { addresses: string[]; plan: typeof plan }) => Promise<unknown>
      compare: (record: Workspace["selections"][number]) => Promise<unknown>
    }
  }
}
let script: string
const address = "0x" + "b".repeat(40)
const plan = { budget_usd: "50.00", entry_usd: "5.00", policy: "hold_to_resolution" as const }
const draft = {
  ...plan,
  address,
  id: "c73016db-a050-453d-8201-930b575c4224",
  revision: 1,
  preview: "Inactive draft",
  name: "Test",
}
const original = {
  address,
  family: "predictions" as const,
  name: "Observed",
  revision: 1,
  note: "",
  label: "",
  visible: true,
  saved_at: "2026-12-01T10:00:00.002000Z",
  evidence: {
    address,
    name: "Observed",
    period: "week" as const,
    source: "Polymarket Predictions Data API v2",
    observed_at: "2026-12-01T10:00:00.001001Z",
    stale: false,
    rank: 7,
    pnl: null,
    volume: null,
    standing_observed_at: "2026-12-01T10:00:00.001001Z",
    standing_available: true,
    standing_stale: false,
    standing_scope: { family: "predictions", category: "overall", metric: "pnl_rank" },
  },
}
const initial: Workspace = {
  revision: 0,
  period: "week",
  preferences: { ...plan, time_zone: "UTC", appearance: "system" },
  selections: [original],
  drafts: [],
}
test.beforeAll(async () => {
  const { build } = await import("vite")
  const [result] = [
    await build({
      logLevel: "error",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: {
        lib: { entry: resolve("tests/probe.tsx"), formats: ["iife"], name: "test" },
        write: false,
        license: false,
      },
    }),
  ].flat()
  if (!("output" in result)) throw Error("Missing browser test artifact")
  script = result.output[0].code
})
test.beforeEach(async ({ page }) => {
  await page.route("**/", (r) => r.fulfill({ contentType: "text/html", body: "<main></main>" }))
  await page.goto("/")
  await page.addScriptTag({ content: script })
  await page.route("**/api/workspace", (r) => r.fulfill({ json: initial }))
  await page.evaluate(() => window.probe.refresh())
})
test("overlapping reconciliations share a covering read and cancellation cannot prove absence", async ({
  page,
}) => {
  let count = 0
  const hold = Promise.withResolvers<void>()
  await page.route("**/api/workspace", async (r) => {
    count++
    await hold.promise
    await r.fulfill({ json: { ...initial, drafts: [draft] } })
  })
  const both = page.evaluate(async () =>
    Promise.all(
      [window.probe.reconcile(), window.probe.reconcile()].map((p) =>
        p.then(
          (d) => d.drafts.length,
          () => "unknown"
        )
      )
    )
  )
  await expect.poll(() => count).toBeGreaterThan(0)
  hold.resolve()
  expect(await both).toEqual([1, 1])
  expect(count).toBe(1)
  const blocked = Promise.withResolvers<void>()
  await page.route("**/api/workspace", async (r) => {
    blocked.resolve()
    await r.abort()
  })
  const outcome = page.evaluate(() =>
    window.probe.reconcile().then(
      () => "record",
      () => "unknown"
    )
  )
  await blocked.promise
  expect(await outcome).toBe("unknown")
})
test("explicit cancellation cannot supply an earlier empty cache", async ({ page }) => {
  const hold = Promise.withResolvers<void>(),
    start = Promise.withResolvers<void>()
  await page.route("**/api/workspace", async (r) => {
    start.resolve()
    await hold.promise
    await r.fulfill({ json: { ...initial, drafts: [draft] } })
  })
  const result = page.evaluate(() =>
    window.probe.reconcile().then(
      (d) => String(d.drafts.length),
      () => "unknown"
    )
  )
  await start.promise
  await page.evaluate(() => window.probe.cancel())
  hold.resolve()
  expect(await result).not.toBe("0")
})
for (const order of ["draft", "defaults"])
  test("an older read cannot erase independent updates, first " + order, async ({ page }) => {
    const hold = Promise.withResolvers<void>(),
      start = Promise.withResolvers<void>()
    await page.route("**/api/workspace", async (r) => {
      start.resolve()
      await hold.promise
      await r.fulfill({ json: initial })
    })
    const old = page.evaluate(() => window.probe.refresh().catch(() => null))
    await start.promise
    await page.evaluate(
      async ({ draft, order }) => {
        const api = window.probe
        const preferences = () => api.defaults({ ...api.cached(), revision: 1, period: "month" })
        if (order === "defaults") await preferences()
        await api.draft(draft)
        if (order === "draft") await preferences()
      },
      { draft, order }
    )
    hold.resolve()
    await old
    const saved = await page.evaluate(() => window.probe.cached())
    expect([saved.period, saved.drafts]).toEqual(["month", [draft]])
  })
test("equal revisions cannot contradict, later records cannot rewrite original evidence", async ({
  page,
}) => {
  for (const json of [
    { ...initial, period: "day" },
    { ...initial, selections: [] },
    { ...initial, selections: [{ ...original, visible: false }] },
    {
      ...initial,
      selections: [{ ...original, revision: 2, evidence: { ...original.evidence, rank: 9 } }],
    },
  ]) {
    await page.route("**/api/workspace", (r) => r.fulfill({ json }))
    expect(
      await page.evaluate(() =>
        window.probe.refresh().then(
          () => true,
          () => false
        )
      )
    ).toBe(false)
  }
})

test("reconciliation after dispatch requires a later read, even during focus refresh", async ({
  page,
}) => {
  let count = 0
  const held = Promise.withResolvers<void>(),
    ready = Promise.withResolvers<void>()
  await page.route("**/api/workspace", async (r) => {
    const first = ++count === 1
    if (first) {
      ready.resolve()
      await held.promise
    }
    await r.fulfill({ json: first ? initial : { ...initial, drafts: [draft] } })
  })
  const old = page.evaluate(() => window.probe.refresh())
  await ready.promise
  const next = page.evaluate(() =>
    Promise.all([window.probe.reconcile(), window.probe.reconcile()]).then((rows) =>
      rows.map((r) => r.drafts.length)
    )
  )
  await page.evaluate(() => document.title)
  held.resolve()
  await old
  expect(await next).toEqual([1, 1])
  expect(count).toBe(2)
})
test("verified observations can advance independently without losing first decision or identities", async ({
  page,
}) => {
  const first = {
    ...plan,
    status: "insufficient_evidence",
    observation_id: "1".repeat(64),
    market: null,
    minimum_cost: null,
    observed_at: original.saved_at,
    reason: "Unavailable",
    source: "Public",
  }
  const last = { ...first, observation_id: "2".repeat(64) }
  const row = { ...original, first_budget_review: first, budget_review: last, revision: 4 }
  const latest = { ...initial, selections: [row], drafts: [draft] }
  for (const [json, ok] of [
    [latest, true],
    [{ ...latest, drafts: [{ ...draft, name: "Other" }] }, false],
    [{ ...latest, drafts: [] }, false],
    [
      {
        ...latest,
        selections: [
          {
            ...row,
            revision: 5,
            budget_review: { ...last, reason: "Changed under the same observation" },
          },
        ],
      },
      false,
    ],
    [
      {
        ...latest,
        selections: [
          {
            ...row,
            saved_at: "2026-12-01T11:00:00.002000+01:00",
            evidence: { ...row.evidence, observed_at: "2026-12-01T11:00:00.001001+01:00" },
          },
        ],
      },
      true,
    ],
    [{ ...latest, selections: [{ ...row, revision: 5, first_budget_review: last }] }, false],
    [
      {
        ...latest,
        selections: [{ ...row, revision: 5, visible: false }],
        drafts: [{ ...draft, name: "Other", revision: 2 }],
      },
      true,
    ],
  ] as const) {
    await page.route("**/api/workspace", (r) => r.fulfill({ json }))
    expect(
      await page.evaluate(() =>
        window.probe.refresh().then(
          () => true,
          () => false
        )
      )
    ).toBe(ok)
  }
})
test("quote, budget and capacity relationships through generated contracts", async ({ page }) => {
  const at = "2026-12-01T10:00:00.001001Z"
  const book = { ask: "0.5", depth: "5", minimum: "1", at, minimum_cost: "0.505000" }
  const quote = {
    source_at: "2026-12-01T11:00:00.001001+01:00",
    ask_usd_per_share: "0.5",
    requested_shares: "9.90",
    gross_usd: "4.950",
    assumed_fee_usd: "0.049500",
    reserve_usd: "4.999500",
    minimum_shares: "1",
    ask_depth_shares: "5",
  }
  const sample = {
    book,
    sample_size: 3,
    more: true,
    stale: false,
    observed_at: at,
    source: "Public",
  }
  const row = {
    address,
    status: "observed_fit",
    observation_id: "1".repeat(64),
    reason: "Sample",
    sample,
    entry_quote: quote,
  }
  const capacity = {
    basis: "initial_budget",
    spendable_usd: "50.00",
    entry_usd: "5.00",
    cash_allowances: 10,
    remaining_approvals: 64,
    hold: null,
    full_allowance_entries: 10,
  }
  const result = {
    ...plan,
    considered: 1,
    eligible: 1,
    excluded: 0,
    unknown: 0,
    entry_capacity: capacity,
    universe: "Selected",
    results: [row],
  }
  const invalid = [
    {
      requested_shares: "0.00",
      gross_usd: "1000000.00",
      assumed_fee_usd: "0.01",
      reserve_usd: "1000000.01",
    },
    { source_at: "2026-12-01T10:00:00.001002Z" },
    { requested_shares: "1.00" },
    { reserve_usd: "4.99" },
    { assumed_fee_usd: "0.0000001", reserve_usd: "4.9500001" },
  ]
  for (const [json, ok] of [
    [result, true],
    [{ ...result, entry_capacity: { ...capacity, full_allowance_entries: 0 } }, false],
    ...invalid.map((change) => [
      { ...result, results: [{ ...row, entry_quote: { ...quote, ...change } }] },
      false,
    ]),
    [{ ...result, results: [{ ...row, sample: { ...sample, stale: true } }] }, false],
    ...[
      { trade_at: "bad" },
      { price: "-1" },
      { book: { ...book, bid: "not a price" } },
      { book: { ...book, source_ms: 2 } },
      { book: { ...book, minimum_cost: "0.51" } },
      { book: { ...book, ask_size: "1" } },
      { address: "0x" + "7".repeat(40) },
    ].map((change) => [
      { ...result, results: [{ ...row, sample: { ...sample, ...change } }] },
      false,
    ]),
    [
      {
        ...result,
        eligible: 0,
        excluded: 1,
        results: [
          {
            ...row,
            status: "no_match",
            entry_quote: null,
            sample: { ...sample, book: { ...book, depth: "0.00" } },
          },
        ],
      },
      true,
    ],
    [
      {
        ...result,
        eligible: 0,
        unknown: 1,
        results: [
          {
            ...row,
            status: "insufficient_evidence",
            entry_quote: null,
            sample: { ...sample, book: null, observed_levels: { bid: "0.49", bid_size: "0.87" } },
          },
        ],
      },
      true,
    ],
    [
      {
        ...result,
        results: [{ ...row, status: "no_match", entry_quote: null }],
        eligible: 0,
        excluded: 1,
      },
      true,
    ],
    [
      {
        ...result,
        results: [
          {
            ...row,
            status: "insufficient_evidence",
            sample: { ...sample, stale: true },
            entry_quote: null,
          },
        ],
        eligible: 0,
        unknown: 1,
      },
      true,
    ],
  ]) {
    await page.route("**/api/research-shortlist", (r) => {
      expect(r.request().headers()["x-polysia-entry-illustrations"]).toBe("1")
      return r.fulfill({ json })
    })
    expect(
      await page.evaluate(
        ({ plan, address }) =>
          window.probe.assess({ addresses: [address], plan }).then(
            () => true,
            () => false
          ),
        { plan, address }
      )
    ).toBe(ok)
  }
})
test("standing changes require a comparable later numerical observation", async ({ page }) => {
  const standing = {
    version: 1,
    address,
    saved_at: original.saved_at,
    context: {
      family: "predictions",
      category: "overall",
      metric: "pnl_rank",
      source: original.evidence.source,
      period: "week",
      unit: "ordinal",
    },
    baseline: { rank: 7, observed_at: original.evidence.observed_at },
    current: { rank: 4, observed_at: "2026-12-01T10:00:00.002001Z" },
    rank_change: { places: 3, direction: "toward_first" },
    status: "changed",
    reason: "rank_changed",
    next_action: "review_saved_selection",
    explanation: "Checked",
  }
  const same = {
    ...standing,
    rank_change: null,
    status: "unchanged",
    reason: "rank_unchanged",
    next_action: "none",
    current: { ...standing.current, rank: 7 },
  }
  for (const [json, ok] of [
    [standing, true],
    [same, true],
    [{ ...standing, current: { rank: 4, observed_at: null } }, false],
    [{ ...same, current: standing.baseline }, false],
    [
      {
        ...same,
        current: standing.baseline,
        status: "waiting",
        reason: "awaiting_observation",
        next_action: "wait_for_new_observation",
      },
      true,
    ],
    [
      {
        ...same,
        current: null,
        status: "missing_evidence",
        reason: "current_unavailable",
        next_action: "retry_later",
      },
      true,
    ],
    [{ ...standing, context: null }, false],
    [{ ...standing, rank_change: { places: 1, direction: "toward_first" } }, false],
    [
      {
        ...standing,
        baseline: { ...standing.baseline, observed_at: "2026-12-01T11:00:00.001001+01:00" },
      },
      true,
    ],
  ]) {
    await page.route("**/api/selection-review*", (r) => r.fulfill({ json }))
    expect(
      await page.evaluate(
        (row) =>
          window.probe.compare(row).then(
            () => true,
            () => false
          ),
        original
      )
    ).toBe(ok)
  }
})

test("each persisted field is stable at its revision on full reads and scoped receipts", async ({
  page,
}) => {
  const first = {
    ...plan,
    status: "insufficient_evidence" as const,
    observation_id: "1".repeat(64),
    market: null,
    minimum_cost: null,
    observed_at: original.saved_at,
    reason: "Unavailable",
    source: "Public",
  }
  const last = { ...first, observation_id: "2".repeat(64) }
  const row = { ...original, first_budget_review: first, budget_review: last, revision: 3 }
  const saved = { ...initial, selections: [row], drafts: [draft] }
  await page.route("**/api/workspace", (r) => r.fulfill({ json: saved }))
  await page.evaluate(() => window.probe.refresh())
  const mutations: { label: string; value: Workspace; scope: "draft" | "defaults" | "bookmark" }[] =
    []
  const draftChanges = {
    preview: "Other inactive preview",
    name: " " + draft.name,
    nameAgain: "Different name",
    budget_usd: "51.00",
    entry_usd: "6.00",
    policy: "exit_on_later_sale",
    address: "0x" + "c".repeat(40),
    id: "c73016db-a050-453d-8201-930b575c4225",
  }
  for (const [key, value] of Object.entries(draftChanges)) {
    const field = key === "nameAgain" ? "name" : key
    mutations.push({
      label: "draft " + key,
      scope: "draft",
      value: { ...saved, drafts: [{ ...draft, [field]: value }] },
    })
  }
  for (const [key, value] of Object.entries({
    appearance: "dark",
    time_zone: "Europe/Helsinki",
    budget_usd: "51.00",
    entry_usd: "6.00",
    policy: "exit_on_later_sale",
  })) {
    mutations.push({
      label: "settings " + key,
      scope: "defaults",
      value: { ...saved, preferences: { ...saved.preferences, [key]: value } },
    })
  }
  mutations.push({
    label: "settings period",
    scope: "defaults",
    value: { ...saved, period: "day" },
  })
  for (const [key, value] of Object.entries({
    label: "New label",
    note: "Synthetic change",
    visible: false,
    name: "Changed",
    saved_at: "2026-12-01T10:00:00.002001Z",
    evidence: { ...row.evidence, rank: 9 },
    first_budget_review: last,
    budget_review: first,
  })) {
    mutations.push({
      label: "bookmark " + key,
      scope: "bookmark",
      value: { ...saved, selections: [{ ...row, [key]: value }] },
    })
  }
  for (const { label, value, scope } of mutations) {
    await page.route("**/api/workspace", (r) => r.fulfill({ json: value }), { times: 1 })
    expect
      .soft(
        await page.evaluate(() =>
          window.probe.refresh().then(
            () => true,
            () => false
          )
        ),
        label
      )
      .toBe(false)
    if (scope !== "bookmark" && !["draft id", "draft address"].includes(label)) {
      expect
        .soft(
          await page.evaluate(
            async ({ scope, value }) => {
              try {
                if (scope === "draft") await window.probe.draft(value.drafts[0])
                else await window.probe.defaults(value)
                return true
              } catch {
                return false
              }
            },
            { scope, value }
          ),
          label + " receipt"
        )
        .toBe(false)
    }
  }
  expect(await page.evaluate(() => window.probe.cached())).toEqual(saved)
})
