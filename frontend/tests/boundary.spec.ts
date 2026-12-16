import { budgetFacts } from "./observations.ts"
import { test, expect } from "@playwright/test"
import { resolve } from "node:path"
import type { WorkspaceResponse as Workspace } from "../src/generated/api/types.gen.ts"
declare global {
  interface Window {
    probe: {
      edit: (
        body: import("../src/generated/api/types.gen.ts").SelectionEditData["body"]
      ) => Promise<string>
      cold: () => Promise<Workspace>
      refresh: () => Promise<Workspace>
      cancel: () => Promise<void>
      reconcile: () => Promise<Workspace>
      cached: () => Workspace
      draft: (d: Workspace["drafts"][number]) => void
      defaults: (d: Workspace) => void
      assess: (input: {
        addresses: string[]
        plan: Pick<typeof plan, "budget_usd" | "entry_usd"> & {
          policy: "hold_to_resolution" | "exit_on_later_sale"
        }
      }) => Promise<import("../src/generated/api/types.gen.ts").ResearchShortlistResponse>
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
  edit_base: "e".repeat(64),
  preview: "Inactive draft",
  terms_id: "a".repeat(64),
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
    family: "predictions" as const,
    source_id: "data_standing" as const,
    source_version: 2 as const,
    observation_id: "b".repeat(64),
    sort: "pnl" as const,
    category: "overall",
    provider_at: null,
    definitions: {
      pnl: { id: "predictions.overall.pnl.week.v1", meaning: "Window", unit: "USDC" },
      volume: { id: "predictions.overall.volume.week.v1", meaning: "Window", unit: "shares" },
    },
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
    standing_scope: {
      family: "predictions" as const,
      category: "overall",
      metric: "pnl_rank" as const,
    },
  },
}
const initial: Workspace = {
  revision: 0,
  period: "week",
  preferences: { ...plan, time_zone: "UTC", appearance: "system" },
  linked_runs: [],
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
    ...budgetFacts(address, original.saved_at, "Unavailable"),
    ...plan,
    status: "insufficient_evidence",
    observation_id: "1".repeat(64),
    market: null,
    minimum_cost: null,
    observed_at: original.saved_at,
    reason: "Unavailable",
    source: "Polymarket Predictions Data API v2 and CLOB order book",
  }
  const last = { ...first, observation_id: "2".repeat(64) }
  const row = { ...original, first_budget_review: first, budget_review: last, revision: 4 }
  const latest = { ...initial, selections: [row], drafts: [draft] }
  const other = "0x" + "c".repeat(40)
  const moved = { ...original, address: other, evidence: { ...original.evidence, address: other } }
  const newer = { ...row, revision: 5, budget_review: { ...last, observation_id: "3".repeat(64) } }
  for (const [json, ok] of [
    [latest, true],
    [
      {
        ...latest,
        selections: [newer, { ...moved, first_budget_review: last, budget_review: last }],
      },
      false,
    ],
    [
      {
        ...latest,
        selections: [
          newer,
          { ...moved, evidence: { ...moved.evidence, observation_id: last.observation_id } },
        ],
      },
      false,
    ],
    [{ ...latest, drafts: [{ ...draft, name: "Other" }] }, false],
    [{ ...latest, drafts: [] }, false],
    [
      {
        ...latest,
        selections: [
          {
            ...row,
            first_budget_review: { ...first, reason: "Clarified explanation" },
            budget_review: { ...last, reason: "Updated wording" },
          },
        ],
      },
      true,
    ],
    [
      {
        ...latest,
        selections: [
          { ...row, revision: 5, budget_review: { ...last, reason_code: "unavailable" } },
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
  const receipt = Date.parse("2026-12-01T10:00:02Z")
  const book = {
    ask: "0.5",
    depth: "5",
    minimum: "1",
    at,
    minimum_cost: "0.505000",
    bid: "0.49",
    bid_size: "1.25",
    ask_size: "5.00",
    tick: "0.01",
    source_ms: Date.parse(at),
    received_ms: receipt,
  }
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
    observed_at: "2026-12-01T10:00:02.000200Z",
    trade_at: "2026-12-01T10:00:01.100Z",
    transaction: "0x" + "7".repeat(64),
    condition: "0x" + "a".repeat(64),
    outcome_index: 1,
    outcome: "No",
    market: "Public market",
    side: "BUY",
    price: "0.50",
    shares: "10",
    asset: "11",
    source: "Polymarket Predictions Data API v2 and CLOB order book",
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
  function project(raw: unknown) {
    const response = raw as typeof result
    return {
      ...response,
      results: response.results.map((r) => {
        const fields = {
          ...budgetFacts(r.address, r.sample.observed_at, r.reason),
          reason_code:
            "reason_code" in r
              ? r.reason_code
              : r.status === "observed_fit"
                ? "fit"
                : r.status === "no_match"
                  ? "adverse"
                  : "missing_book",
        }
        const projection = {
          ...fields,
          ...plan,
          policy: response.policy,
          ...r,
          market: r.sample.market ?? null,
          source: r.sample.source,
          observed_at: r.sample.observed_at,
          minimum_cost: r.sample.book?.minimum_cost ?? null,
        }
        return { ...r, primary_reason: r.reason, reason_code: fields.reason_code, projection }
      }),
    }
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
  // The producer checks age in whole milliseconds at decision time.
  // Even the earliest possible decision cannot precede sample completion.
  const timings = [30_000, 30_001].flatMap((age) => {
    const time = new Date(receipt - age).toISOString()
    const oldBook = { ...book, source_ms: receipt - age, at: time }
    return [
      { ...row, sample: { ...sample, trade_at: time } },
      { ...row, sample: { ...sample, book: oldBook }, entry_quote: { ...quote, source_at: time } },
      { ...row, sample: { ...sample, observed_at: new Date(book.source_ms + age).toISOString() } },
    ].flatMap((value) => [
      [{ ...result, results: [value] }, age === 30_000],
      [
        {
          ...result,
          eligible: 0,
          excluded: 1,
          results: [
            {
              ...value,
              status: "no_match",
              entry_quote: null,
              sample: { ...value.sample, price: "0.45" },
            },
          ],
        },
        age === 30_000,
      ],
      [
        {
          ...result,
          eligible: 0,
          unknown: 1,
          results: [{ ...value, status: "insufficient_evidence", entry_quote: null }],
        },
        true,
      ],
    ])
  })
  for (const [json, ok] of [
    [result, true],
    [{ ...result, results: [{ ...row, sample: { ...sample, price: "0.500000000" } }] }, true],
    [{ ...result, results: [{ ...row, sample: { ...sample, price: "0.500000001" } }] }, false],
    [
      {
        ...result,
        results: [
          {
            ...row,
            sample: { ...sample, book: { ...book, minimum_cost: "0.502500" } },
            entry_quote: { ...quote, assumed_fee_usd: "0.024750", reserve_usd: "4.974750" },
          },
        ],
      },
      false,
    ],
    [
      {
        ...result,
        results: [
          {
            ...row,
            entry_quote: {
              ...quote,
              requested_shares: "2.00",
              gross_usd: "1.00",
              assumed_fee_usd: "0.010000",
              reserve_usd: "1.010000",
            },
          },
        ],
      },
      false,
    ],
    ...timings,
    [
      { ...result, results: [{ ...row, sample: { ...sample, trade_at: "2026-12-01T09:59:59Z" } }] },
      true,
    ],
    [
      {
        ...result,
        policy: "exit_on_later_sale",
        results: [
          { ...row, sample: { ...sample, book: { ...book, bid: undefined, bid_size: undefined } } },
        ],
      },
      true,
    ],
    [{ ...result, entry_capacity: { ...capacity, full_allowance_entries: 0 } }, false],
    [
      {
        ...result,
        entry_capacity: { ...capacity, remaining_approvals: 0, full_allowance_entries: 0 },
      },
      false,
    ],
    [{ ...result, entry_capacity: { ...capacity, remaining_approvals: 65 } }, false],
    [{ ...result, entry_capacity: { ...capacity, hold: "pending" } }, false],
    [{ ...result, entry_capacity: { ...capacity, basis: "run_spendable" } }, false],
    ...invalid.map((change) => [
      { ...result, results: [{ ...row, entry_quote: { ...quote, ...change } }] },
      false,
    ]),
    [{ ...result, results: [{ ...row, sample: { ...sample, stale: true } }] }, false],
    ...[
      { side: "SELL" },
      { side: "SELL", price: "0.10" },
      { price: "0.10" },
      { outcome_index: 2 },
      { shares: "0" },
      { shares: "0.500000001" },
      { shares: "1000000001" },
      { transaction: "wrong" },
      { asset: "bad" },
      { condition: "wrong" },
      {
        trade_at: "2026-12-01T10:01:00Z",
        book: { ...book, received_ms: Date.parse("2026-12-01T09:59:59Z") },
      },
      ...[
        "side",
        "trade_at",
        "outcome_index",
        "condition",
        "transaction",
        "asset",
        "shares",
        "price",
      ].map((key) => ({ [key]: undefined })),
      ...[
        { received_ms: receipt - 3000 },
        { received_ms: receipt - 1000 },
        { received_ms: receipt + 1 },
        { received_ms: undefined },
        { bid: "0.50" },
        { bid: "0.51" },
        { tick: "0" },
        { tick: "0.03" },
      ].map((value) => ({ book: { ...book, ...value } })),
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
            sample: { ...sample, book: { ...book, depth: "0.00", ask_size: "0" } },
          },
        ],
      },
      false,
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
      false,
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
      return r.fulfill({ json: project(json) })
    })
    expect(
      await page.evaluate(
        ({ plan, address }) =>
          window.probe.assess({ addresses: [address], plan }).then(
            () => true,
            () => false
          ),
        {
          plan: {
            ...plan,
            ...(typeof json === "object" &&
            json &&
            "policy" in json &&
            json.policy === "exit_on_later_sale"
              ? { policy: "exit_on_later_sale" as const }
              : {}),
          },
          address,
        }
      )
    ).toBe(ok)
  }
  const other = "0x" + "a".repeat(40)
  const mixed = [
    row,
    {
      ...row,
      address: other,
      observation_id: "8".repeat(64),
      status: "insufficient_evidence",
      reason_code: "unsupported_precision",
      sample: { ...sample, price: "0.5000000000000000001" },
      entry_quote: null,
    },
    {
      ...row,
      address: "0x" + "c".repeat(40),
      observation_id: "9".repeat(64),
      status: "insufficient_evidence",
      reason_code: "depth",
      sample: { ...sample, book: { ...book, depth: "0", ask_size: "0" } },
      entry_quote: null,
    },
  ]
  await page.route("**/api/research-shortlist", (r) =>
    r.fulfill({
      json: project({ ...result, considered: 3, unknown: 2, results: mixed }),
    })
  )
  const observed = await page.evaluate(
    ({ addresses, plan }) => window.probe.assess({ addresses, plan }),
    { addresses: mixed.map((r) => r.address), plan }
  )
  expect(observed.results.map((r) => [r.status, r.sample?.price])).toEqual(
    mixed.map((r) => [r.status, r.sample.price])
  )
  for (const unique of [false, true]) {
    const results = [
      row,
      { ...row, address: other, observation_id: unique ? "9".repeat(64) : row.observation_id },
    ]
    await page.route("**/api/research-shortlist", (r) =>
      r.fulfill({ json: project({ ...result, considered: 2, eligible: 2, results }) })
    )
    expect(
      await page.evaluate(
        ({ addresses, plan }) =>
          window.probe.assess({ addresses, plan }).then(
            () => true,
            () => false
          ),
        { addresses: [address, other], plan }
      )
    ).toBe(unique)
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
      source_id: "data_standing",
      source_version: 2,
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
    ...["baseline_scope", "baseline_rank", "baseline_clock"].map((reason) => [
      {
        ...same,
        reason,
        status: "missing_evidence",
        next_action: "inspect_evidence",
        current: null,
        context: reason === "baseline_scope" ? null : same.context,
        baseline: {
          rank: null,
          observed_at: reason === "baseline_rank" ? original.evidence.observed_at : null,
        },
      },
      false,
    ]),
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
    ...budgetFacts(address, original.saved_at, "Unavailable"),
    ...plan,
    status: "insufficient_evidence" as const,
    observation_id: "1".repeat(64),
    market: null,
    minimum_cost: null,
    observed_at: original.saved_at,
    reason: "Unavailable",
    source: "Polymarket Predictions Data API v2 and CLOB order book",
  }
  const last = { ...first, observation_id: "2".repeat(64) }
  const row = { ...original, first_budget_review: first, budget_review: last, revision: 3 }
  const saved = { ...initial, selections: [row], drafts: [draft] }
  await page.route("**/api/workspace", (r) => r.fulfill({ json: saved }))
  await page.evaluate(() => window.probe.refresh())
  const mutations: { label: string; value: Workspace; scope: "draft" | "defaults" | "bookmark" }[] =
    []
  const draftChanges = {
    terms_id: "b".repeat(64),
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
      // Exercise receipt validation on a verified base, independently of the failed read.
      await page.evaluate(() => window.probe.refresh())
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

test("run links retain their exact historical draft identity across edits and independent updates", async ({
  page,
}) => {
  const link = {
    run_id: "03f19961-f72d-4c36-a084-36af6d51d01a",
    draft_id: draft.id,
    draft_revision: draft.revision,
    name: draft.name,
    address,
    source: "public" as const,
    start_ms: 12345,
  }
  const saved = { ...initial, drafts: [draft], linked_runs: [link] }
  const edited = { ...saved, drafts: [{ ...draft, revision: 2, name: "Changed later" }] }
  const read = async (value: unknown) => {
    await page.route("**/api/workspace", (r) => r.fulfill({ json: value }), { times: 1 })
    return page.evaluate(() =>
      window.probe.refresh().then(
        () => true,
        () => false
      )
    )
  }
  expect(await read(saved)).toBe(true)
  expect(await read(edited)).toBe(true)
  const another = {
    ...link,
    run_id: "68cd7237-112b-411e-95af-55945f614793",
    source: "replay" as const,
  }
  for (const linked_runs of [
    [],
    [link, link],
    [{ ...link, name: "Changed history" }],
    [{ ...link, start_ms: 12347 }],
    [link, { ...another, draft_revision: 3 }],
    [link, { ...another, draft_revision: 2 }],
    [link, { ...another, address: "0x" + "7".repeat(40) }],
  ]) {
    expect.soft(await read({ ...edited, linked_runs })).toBe(false)
  }
  expect(await page.evaluate(() => window.probe.cached())).toEqual(edited)
  const publish = () =>
    page.evaluate(() => {
      const { cached, defaults, draft } = window.probe
      const current = cached()
      return [
        () => defaults({ ...current, revision: 1, period: "month" }),
        () => draft({ ...current.drafts[0], revision: 3 }),
      ].map((send) => {
        try {
          send()
          return true
        } catch {
          return false
        }
      })
    })
  expect(await publish()).toEqual([false, false])
  expect(await page.evaluate(() => window.probe.cached())).toEqual(edited)
  expect(await read({ ...edited, linked_runs: [another, link] })).toBe(true)
  expect(await publish()).toEqual([true, true])
  const recovered = await page.evaluate(() => window.probe.cached())
  expect([recovered.period, recovered.drafts[0].revision]).toEqual(["month", 3])
})

test("saved definitions, identities and original observations stay bound to the right record", async ({
  page,
}) => {
  const id = "3".repeat(64)
  const other = "0x" + "7".repeat(40)
  const row = {
    ...original,
    address: other,
    evidence: {
      ...original.evidence,
      address: other,
      category: "overall",
      family: original.family,
      sort: "pnl" as const,
      observation_id: id,
      definitions: {
        pnl: { id: "predictions.overall.pnl.week.v1", meaning: "Public window", unit: "USDC" },
        volume: {
          id: "predictions.overall.volume.week.v1",
          meaning: "Public window",
          unit: "shares",
        },
      },
    },
  }
  const read = async (value: unknown) => {
    await page.route("**/api/workspace", (r) => r.fulfill({ json: value }), { times: 1 })
    return page.evaluate(() =>
      window.probe.cold().then(
        () => true,
        () => false
      )
    )
  }
  for (const changed of [
    {
      definitions: {
        ...row.evidence.definitions,
        pnl: { ...row.evidence.definitions.pnl, unit: "shares" },
      },
    },
    { standing_scope: { ...row.evidence.standing_scope, category: "esports" } },
    { standing_observed_at: "2026-12-01T09:00:00Z" },
    { standing_available: false },
    { standing_stale: true },
    { source_id: "perps_leaderboard" },
    {
      standing_observed_at: "2026-12-01T09:00:00Z",
      standing_available: false,
      standing_scope: { ...row.evidence.standing_scope, category: "esports" },
      definitions: {
        ...row.evidence.definitions,
        pnl: { ...row.evidence.definitions.pnl, unit: "shares" },
      },
    },
    { sort: "volume" as const },
    { volume: "-2" },
  ])
    expect
      .soft(
        await read({
          ...initial,
          selections: [original, { ...row, evidence: { ...row.evidence, ...changed } }],
        })
      )
      .toBe(false)
  expect(
    await read({
      ...initial,
      selections: [
        {
          ...row,
          evidence: {
            ...row.evidence,
            standing_available: false,
            rank: null,
            pnl: null,
            volume: null,
          },
        },
      ],
    })
  ).toBe(true)
  expect(
    await read({
      ...initial,
      selections: [
        {
          ...row,
          evidence: {
            ...row.evidence,
            standing_scope: null,
            standing_observed_at: null,
            definitions: undefined,
            category: undefined,
            sort: undefined,
            observation_id: undefined,
          },
        },
      ],
    })
  ).toBe(false)
  const third = "0x" + "9".repeat(40)
  const next = { ...row, address: third, evidence: { ...row.evidence, address: third } }
  expect.soft(await read({ ...initial, selections: [original, row, next] })).toBe(false)
  expect(
    await read({
      ...initial,
      selections: [
        original,
        row,
        { ...next, evidence: { ...next.evidence, observation_id: "4".repeat(64) } },
      ],
    })
  ).toBe(true)
})

test("exact UTF-8 bytes and only verified failures establish refusal", async ({ page }) => {
  const request = {
    family: "predictions" as const,
    address,
    revision: 1,
    label: "a".repeat(80),
    visible: true,
    note: "🌔".repeat(972),
  }
  const send = (body = request) => page.evaluate((value) => window.probe.edit(value), body)
  const success = { family: request.family, address, name: "Measured", revision: 2, visible: true }
  const reference = "1".repeat(32)
  const diagnostic = {
    scope: "selectionEdit",
    reason: "rejected",
    observed_at: original.saved_at,
    reference,
    next_action: "Review inputs.",
  }
  const problem = { error: "private-marker", outcome: "refused", diagnostic }
  const responses = [
    { json: success },
    { status: 201, json: success },
    { json: problem },
    { status: 409, json: success },
    { status: 409, json: { ...problem, diagnostic: 5 } },
    { status: 400, json: { error: "refused" } },
    { status: 409, json: problem, headers: { "X-PolySia-Reference": "2".repeat(32) } },
    { status: 403, body: "private-marker", contentType: "text/plain" },
    { status: 409, json: { ...problem, outcome: "unknown" } },
    { status: 400, json: problem },
    ...["ok", "cache_hit", "preview_changed", "timeout"].map((reason) => ({
      status: 400,
      json: { ...problem, diagnostic: { ...diagnostic, reason } },
      headers: { "X-PolySia-Reference": reference },
    })),
    { status: 409, json: problem, headers: { "X-PolySia-Reference": reference } },
  ]
  let sent = 0
  await page.route("**/api/selection-edit", async (route) => {
    const bytes = route.request().postDataBuffer()!
    expect(bytes.byteLength).toBe(4096)
    expect(bytes.toString()).toEqual(JSON.stringify(request))
    await route.fulfill(responses[sent++])
  })
  expect(await send({ ...request, note: request.note + "🌔" })).toContain("too large")
  expect(sent).toBe(0)
  expect(await send()).toBe("committed")
  for (let i = 1; i < responses.length - 1; i++) {
    const answer = await send()
    expect(answer).toMatch(/^unknown /)
    expect(answer).not.toContain("private-marker")
  }
  expect(await send()).toContain("Reference " + reference)
  expect(sent).toBe(responses.length)
})
