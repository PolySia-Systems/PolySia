import { budgetFacts } from "./observations.ts"

export function shortlist(
  address: string,
  plan: { budget_usd: string; entry_usd: string; policy: "hold_to_resolution" }
) {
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
  return { row, sample, quote, book, receipt, capacity, result, project }
}

export function singleWalletCases(address: string, plan: Parameters<typeof shortlist>[1]) {
  const { row, sample, quote, book, receipt, capacity, result, project } = shortlist(address, plan)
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
  const cases = [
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
  ]
  return cases.map(([raw, expected]) => ({ response: project(raw), expected }))
}
