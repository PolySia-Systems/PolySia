import { ratio, signed, type closedResult, type Outcomes } from "@/domain/follower"
import type { TableLayout } from "@/generated/api/types.gen"
import type { Board, Trader } from "./markets"
export type { TableLayout }
import {
  scaled,
  sourceUnit,
  trySignedScale,
  signedScale,
  cumulativeChange,
  differenceText,
} from "@/domain/amounts"
import { instant } from "@/domain/instant"
import type { ExploreDetailResponse } from "@/generated/api/types.gen"
import {
  amount,
  activityReading,
  captureFor,
  activityFor,
  fields,
  studyReadings,
  type Reading,
  type FieldId,
} from "@/domain/study"
export { fields, groups, type Reading, type FieldId } from "@/domain/study"
export const ids = Object.keys(fields) as FieldId[]
export const questions = {
  all: "All " + ids.length,
  overview: "Overview",
  trader: "Trader evidence",
  copy: "Copy results",
  risk: "Exposure",
  personal: "My layout",
}
export type Question = keyof typeof questions | "study"
// Keep each result next to its time series. Stored personal orders are independent.
const leadFields: FieldId[] = [
  "wallet",
  "priority",
  "realized",
  "leader_curve",
  "copy_net",
  "daily_copy",
]
const presets: Record<Question, FieldId[]> = {
  overview: [
    "wallet",
    "priority",
    "realized",
    "leader_curve",
    "copy_net",
    "daily_copy",
    "copy_wins",
    "profit_gap",
    "profit_factor",
    "markets",
    "active_days",
    "turnover_return",
    "average_buy",
  ],
  all: [...leadFields, ...ids.filter((k) => !leadFields.includes(k))],
  study: [
    "wallet",
    "priority",
    "turnover_return",
    "opposite_inventory",
    "profit_gap",
    "recent_gap",
  ],
  personal: ["wallet", "active_days", "markets", "realized"],
  trader: [
    "wallet",
    "priority",
    "active_days",
    "markets",
    "turnover_return",
    "realized",
    "leader_curve",
  ],
  risk: [
    "wallet",
    "priority",
    "leader_curve",
    "profit_gap",
    "opposite_inventory",
    "turnover_return",
    "markets",
    "average_buy",
    "active_days",
    "recent_gap",
  ],
  copy: [
    "wallet",
    "priority",
    "copy_net",
    "daily_copy",
    "copy_wins",
    "profit_gap",
    "profit_factor",
    "recent_net",
    "recent_wins",
    "recent_gap",
    "markets",
  ],
}
// Adapt only the standard overview when the entire page lacks a replay.
// Mixed coverage, paired Shadow evidence and personal views keep every field.
export function missingReplays(board: Board, results?: OutcomesByWallet) {
  const sample = board.discovery
  if (!sample?.buyers.length) return
  const addresses = new Set(board.rows.map((row) => row.address))
  const buyers = sample.buyers.filter((buyer) => addresses.has(buyer.address))
  if (!buyers.length) return
  // The result map also retains public history and standing reads. Only
  // copy evidence displayed for a current wallet can change this projection.
  for (const row of board.rows) {
    for (const id of ids) {
      if (fields[id][1] !== 3) continue
      const reading = suppliedReading(board, row, id, results)
      if (
        reading?.value !== undefined ||
        reading?.series?.some(([, value]) => trySignedScale(value.replace(/^\+/, "")) !== undefined)
      )
        return
    }
  }
  let capacity = 0
  for (const buyer of buyers) {
    if (buyer.study) return
    const status = captureFor(buyer, sample.revision)?.copy_status
    if (status === "capacity") capacity++
    else if (status !== "no_replay") return // Unknown is not evidence of no recording.
  }
  return { capacity, unrecorded: buyers.length - capacity }
}

// A simpler projection never resets the sort, selected wallets or evidence.
export function overview(layout: TableLayout, enriched: boolean, publicOnly = false): TableLayout {
  const keys: FieldId[] = publicOnly
    ? [
        "wallet",
        "realized",
        "leader_curve",
        "markets",
        "active_days",
        "average_buy",
        "turnover_return",
        "opposite_inventory",
      ]
    : enriched
      ? [
          ...leadFields,
          "copy_wins",
          "profit_gap",
          "profit_factor",
          "markets",
          "active_days",
          "turnover_return",
        ]
      : ["wallet", "realized", "markets", "active_days", "average_buy"]
  return {
    ...layout,
    order: [...keys, ...ids.filter((k) => !keys.includes(k))],
    hidden: ids.filter((k) => !keys.includes(k)),
    pinned: null,
    widths: {},
  }
}
export function preset(question: Question, layout?: TableLayout): TableLayout {
  if (layout && question === "personal") return layout
  const selected = presets[question]
  const hidden = ids.filter((k) => !selected.includes(k))
  return {
    order: [...selected, ...hidden],
    hidden,
    pinned: null,
    sort: layout?.sort ?? null,
    descending: layout?.descending ?? true,
    widths: {},
  }
}
export function visible(layout: TableLayout) {
  return layout.order
    .filter((id) => !layout.hidden.includes(id))
    .sort((a, b) => Number(b === "wallet") - Number(a === "wallet"))
}
export function size(layout: TableLayout, id: FieldId) {
  return layout.widths[id] ?? (id === "wallet" ? 220 : 162)
}
export function layoutKey(l: TableLayout) {
  const order = l.order
  const hidden = order.filter((k) => l.hidden.includes(k))
  const widths = Object.fromEntries(
    order.filter((k) => l.widths[k] !== undefined).map((k) => [k, l.widths[k]])
  )
  return JSON.stringify({
    order,
    hidden,
    pinned: l.pinned,
    sort: l.sort,
    descending: l.descending,
    widths,
  })
}
export function historyReading(data: ExploreDetailResponse): Reading {
  const rows = data.rows,
    first = rows[0],
    last = rows.at(-1)
  const diff = cumulativeChange(rows, instant(data.observed_at))
  if (!last || diff === undefined)
    return { detail: "Need two ordered cumulative endpoints known at observation." }
  const value = differenceText(diff)
  return {
    value,
    unit: "USDC",
    series: rows.map((r) => [r.at!, r.value ?? "Missing"]),
    detail:
      "Cumulative change · " +
      first.at +
      " to " +
      last.at +
      " · " +
      rows.length +
      " points. " +
      data.coverage +
      " Observed " +
      data.observed_at,
  }
}
export type OutcomesByWallet = Map<string, Partial<Record<FieldId, Reading>>> & {
  interval?: { board: Board; period: PeriodDays; blocked: boolean }
}
export function copyReadings(facts: NonNullable<ReturnType<typeof closedResult>>, window: string) {
  const values: Partial<Record<FieldId, Reading>> = {}
  const full = facts.markets?.full,
    recent = facts.markets?.recent
  const counts = (set: Outcomes) =>
    set.wins +
    " wins · " +
    set.losses +
    " losses · " +
    set.flats +
    " flat · " +
    set.missed +
    " missed · " +
    set.entries.length +
    " observed markets. " +
    window
  function wins(set: Outcomes): Reading {
    const n = BigInt(set.wins) * 100n,
      d = BigInt(set.wins + set.losses)
    return {
      value: ratio(n, d, 1),
      unit: "%",
      fraction: [n, d],
      detail: (d ? "" : "No non-flat closed outcomes. ") + counts(set),
    }
  }
  values.copy_net = {
    value: signed(facts.net),
    unit: "USD",
    detail: "Flat at both boundaries. Fees " + signed(facts.fees) + " USD included. " + window,
  }
  const day = facts.days.at(-1)!
  values.daily_copy = {
    value: signed(day.net!),
    unit: "USD · " + day.date,
    series: facts.days.map((d) => [
      d.date,
      d.net === undefined || d.net === null ? "Missing" : signed(d.net),
    ]),
    detail: "Last complete UTC day. Inspect the 14-day series in Compare. " + window,
  }
  if (full && recent) {
    values.copy_wins = wins(full)
    const payoff = ratio(full.positive * BigInt(full.losses), full.negative * BigInt(full.wins), 2)
    values.profit_factor = {
      value: ratio(full.positive, full.negative, 2),
      unit: "×",
      fraction: [full.positive, full.negative],
      detail:
        (full.losses
          ? "Gains " + signed(full.positive) + " / losses " + signed(full.negative) + " USD. "
          : "No losses for a denominator. ") +
        (payoff ? "Average win / loss " + payoff + ". " : "") +
        counts(full),
    }
    values.recent_wins = wins(recent)
    values.recent_net = {
      value: signed(recent.net),
      unit: "USD",
      detail: "Latest distinct first buys. " + counts(recent),
    }
  } else {
    for (const k of ["copy_wins", "profit_factor", "recent_wins", "recent_net"] as const)
      values[k] = { detail: "Market attribution does not cover this result. " + window }
  }
  return values
}
// Scope the cache to a single projection. A later render or an independent
// read must revalidate the evidence even when the object identity is stable.
export function observeRows(board: Board, results?: OutcomesByWallet) {
  const cache = new Map<string, ReturnType<typeof studyReadings>>()
  return (row: Trader, id: FieldId) => readField(board, row, id, results, cache)
}
export function observed(board: Board, row: Trader, id: FieldId, results?: OutcomesByWallet) {
  return readField(board, row, id, results)
}
function suppliedReading(board: Board, row: Trader, id: FieldId, results?: OutcomesByWallet) {
  const interval = results?.interval
  // Comparison picks retain their own source pages. No selection can inherit
  // another page's amount or fall through to a full replay during a period view.
  if (id === "copy_net" && results && interval) {
    const held =
      interval.blocked ||
      interval.board.stale ||
      board.stale ||
      !board.discovery ||
      board.discovery.revision !== interval.board.discovery?.revision
    if (held || board !== interval.board || !results.has(row.address))
      return periodNet(board, row, interval.period, held)
  }
  const reading = results?.get(row.address)?.[id]
  if (reading && (!reading.revision || reading.revision === board.discovery?.revision))
    return reading
}
// The linked comparison owns the whole copy column, even when its wallets
// are filtered out. Do not mix the archived replay back into that view.
function hasShadowResults(results: OutcomesByWallet) {
  return Array.from(results.values()).some(
    (report) => report.copy_net && !report.copy_net.replayDays
  )
}
function readField(
  board: Board,
  row: Trader,
  id: FieldId,
  results?: OutcomesByWallet,
  cache?: Map<string, ReturnType<typeof studyReadings>>
): Reading {
  const known = suppliedReading(board, row, id, results)
  if (known) return known
  const buyer = board.discovery?.buyers.find((r) => r.address === row.address)
  if ((buyer?.study || buyer?.automatic) && board.discovery && board.family === "predictions") {
    const { revision, basis, issuedMs } = board.discovery
    // The response clock is floored to whole milliseconds.
    const through = Number.isSafeInteger(issuedMs)
      ? BigInt(issuedMs) * 1000000n + 999999n
      : undefined
    const source = !results && !!buyer.study
    let readings = cache?.get(row.address)
    if (!readings) {
      readings = studyReadings(row.address, { buyer, revision, basis, through }, source)
      cache?.set(row.address, readings)
    }
    const reading = readings[id]
    if (reading && fields[id][1] === 3 && results && hasShadowResults(results))
      return {
        detail: buyer.automatic
          ? "Choose All 17 to inspect the recorded replay separately."
          : "Shadow has no paired reference. Choose Test simulation to inspect the separate study.",
      }
    if (reading) return reading
  }
  const facts =
    (buyer && board.discovery && activityFor(buyer, board.discovery.revision)) || undefined
  switch (id) {
    case "wallet":
      return { value: row.address, detail: buyer ? "Outside both boards" : "All-time board" }
    case "realized":
      return {
        value: row.pnl ?? undefined,
        unit: "USDC",
        detail:
          row.pnl !== null
            ? board.definitions.pnl.meaning
            : "Check this wallet’s all-time standing.",
      }
    case "active_days":
    case "markets":
    case "average_buy":
      return activityReading(id, facts)
    case "turnover_return":
      return {
        detail: facts?.turnover_usdc
          ? facts.turnover_usdc + " USDC turnover. Matching marked PnL missing."
          : "Need trading cash and net PnL for the same interval.",
      }
    case "opposite_inventory":
      return { detail: "Opening inventory and overlap durations unverified." }
    case "priority":
      return { detail: "No independent peer group with verified outcomes." }
    case "leader_curve":
      return { detail: "Check the scope in Profile & positions → PnL history." }
    case "profit_gap":
    case "recent_gap":
      return { detail: "No positive matched reference with identical opportunities." }
    case "recent_net":
    case "recent_wins":
      return { detail: "Cannot verify the latest 20 distinct markets." }
    default:
      return { detail: "Select two wallets to check compatible Shadow receipts." }
  }
}
// A shared time caption is truthful only for matching series endpoints.
// Mixed observation windows retain their individual dates in each reading.
export function trendLabel(rows: Trader[], read: ReturnType<typeof observeRows>) {
  let first: bigint | undefined, last: bigint | undefined
  for (const row of rows) {
    const series = read(row, "leader_curve").series
    if (!series?.length) continue
    const start = instant(series[0][0])
    const end = instant(series.at(-1)![0])
    if (
      start === undefined ||
      end === undefined ||
      end <= start ||
      (first !== undefined && (start !== first || end !== last))
    )
      return "Trend"
    first = start
    last = end
  }
  if (first === undefined || last === undefined) return "Trend"
  const day = 86_400_000_000_000n
  const span = last - first
  return span % day === 0n && span / day < 1000n ? "Trend · " + span / day + "D" : "Trend"
}

export const pageFilters = {
  all: "Any copy result",
  known: "Has copy results",
  profitable: "Positive copy PnL",
  losses: "Negative copy PnL",
  complete: "14 complete days",
  missing: "No copy result",
}
export const limits = {
  priority: "Min. priority",
  copy_wins: "Min. win rate (%)",
  markets: "Min. markets",
  profit_gap: "Max. profit gap (%)",
}
export type Limit = keyof typeof limits
export type PageFilter = {
  kind: keyof typeof pageFilters
  starred: boolean
  bounds: Partial<Record<Limit, string>>
}
export const unrestricted: PageFilter = { kind: "all", starred: false, bounds: {} }

export function invalidLimit(key: Limit, text: string) {
  if (!text) return false
  if (key === "markets") return !/^\d{1,12}$/.test(text)
  const n = trySignedScale(text)
  return n === undefined || (key !== "profit_gap" && (n < 0n || n > 100n * sourceUnit))
}

export function filterPage(
  rows: Trader[],
  board: Board,
  filter: PageFilter,
  stars: ReadonlySet<string>,
  results?: OutcomesByWallet
) {
  const { kind, starred, bounds } = filter
  const keys = (Object.keys(limits) as Limit[]).filter((key) => bounds[key])
  if (kind === "all" && !starred && !keys.length) return rows
  const thresholds = keys.map((key) => [key, signedScale(bounds[key]!)] as const)
  const read = observeRows(board, results)
  return rows.filter((row) => {
    if (starred && !stars.has(row.address)) return false
    for (const [key, threshold] of thresholds) {
      const reading = read(row, key)
      if (reading.value === undefined) return false
      const [n, d] = reading.fraction ?? []
      const delta =
        n !== undefined && d !== undefined
          ? n * sourceUnit - threshold * d
          : signedScale(reading.value.replace(/^\+/, "")) - threshold
      if (key === "profit_gap" ? delta > 0n : delta < 0n) return false
    }
    if (kind === "all") return true
    if (kind === "complete") return !!dailyWindow(read(row, "daily_copy").series)
    const v = read(row, "copy_net").value?.replace(/^\+/, "")
    if (kind === "missing") return v === undefined
    const n = trySignedScale(v)
    if (n === undefined) return false
    return kind === "known" || (kind === "profitable" ? n > 0n : n < 0n)
  })
}

export type PeriodDays = 14 | 30 | 90

// Only total the requested completed daily changes. A replay's overall result can
// include other dates, so subtracting the best day from that total is unsafe.
export function dailyWindow(series: Reading["series"], days: PeriodDays = 14) {
  if (series?.length !== days) return
  let total = 0n,
    best = 0n,
    index = 0,
    previous: bigint | undefined
  for (const [i, [date, raw]] of series.entries()) {
    const at = instant(date + "T00:00:00Z")
    const n = trySignedScale(raw.replace(/^\+/, ""))
    if (
      at === undefined ||
      (previous !== undefined && at - previous !== 86400000000000n) ||
      n === undefined
    )
      return
    total += n
    if (i === 0 || n > best) {
      best = n
      index = i
    }
    previous = at
  }
  return {
    series,
    total: differenceText(total),
    index,
    best: differenceText(best),
    without: differenceText(total - best),
  }
}

// Only label a shared simulation window if every displayed total covers the same dates.
export function copyDuration(board: Board, results?: OutcomesByWallet) {
  const read = observeRows(board, results)
  let span: Reading["windowMs"]
  for (const row of board.rows) {
    const { value, windowMs } = read(row, "copy_net")
    if (value === undefined) continue
    if (!windowMs || (span && (span[0] !== windowMs[0] || span[1] !== windowMs[1]))) return
    span = windowMs
  }
  if (!span) return
  const days = (span[1] - span[0]) / 86_400_000
  return Number.isInteger(days) && days > 0 ? days + "D" : undefined
}

type Subject = { board: Board; row: Trader }

export function replayWindows(subjects: Subject[], period: PeriodDays = 14) {
  if (subjects.length < 2) return
  return alignedWindows(subjects, period)
}

export function recordedWindow(subject: Subject, period: PeriodDays) {
  return alignedWindows([subject], period)?.[0]
}

// Bind the displayed starting capital and period arithmetic to the same
// verified journal receipt. An unrelated public standing cannot supply it.
function replayReceipt({ board, row }: Subject) {
  const sample = board.discovery
  const buyer = sample?.buyers.find((b) => b.address === row.address)
  const copy = captureFor(buyer, sample?.revision)?.copy_result
  if (
    board.stale ||
    !sample ||
    !copy ||
    !copy.run ||
    copy.interrupted ||
    !/^[1-9]\d*$/.test(copy.capital)
  )
    return
  const readings = observeRows(board, new Map())
  const net = readings(row, "copy_net")
  if (
    net.value === undefined ||
    !net.windowMs ||
    net.windowMs[0] !== copy.start_ms ||
    net.windowMs[1] !== copy.through_ms
  )
    return
  const key = [sample.revision, copy.capital, copy.start_ms, copy.through_ms].join("/")
  return { copy, key, readings }
}

export function simulationBasis(
  board: Board | undefined,
  rows: Trader[],
  blocked: boolean,
  results: OutcomesByWallet | undefined
) {
  const missing = (detail: string) => ({ label: "Unavailable", detail })
  if (blocked || board?.stale) return missing("Refresh the sample to verify the recorded replays.")
  if (!board?.discovery || !rows.length) return missing("No buyer replays in the current results.")
  if (!results) return missing("This separate study does not use recorded replay capital.")
  const interval = results.interval
  if (interval && (interval.board !== board || interval.blocked))
    return missing("Refresh the sample to verify the selected period.")
  if (hasShadowResults(results))
    return missing(
      "A linked Shadow result uses a separate run. Choose Overview to inspect recorded replay capital."
    )
  const runs = new Set<string>()
  const keys = new Set<string>()
  let capital = ""
  for (const row of rows) {
    const subject = { board, row }
    const receipt = replayReceipt(subject)
    if (!receipt || runs.has(receipt.copy.run))
      return missing("Each visible trader needs a distinct, verified and uninterrupted replay.")
    if (interval) {
      const shown = suppliedReading(board, row, "copy_net", results)
      if (shown?.value === undefined || shown.replayDays !== interval.period)
        return missing(
          "Some visible traders lack complete " + interval.period + "-day replay evidence."
        )
    }
    runs.add(receipt.copy.run)
    keys.add(receipt.key)
    capital = receipt.copy.capital
  }
  return keys.size > 1
    ? {
        label: "Mixed",
        detail:
          "Starting amounts or replay dates differ across these traders. Inspect individual Copy PnL details.",
      }
    : {
        label: amount(capital) + " USD",
        detail:
          "Starting capital per trader across the visible recorded replays. The observation period changes PnL, not starting capital.",
      }
}

function alignedWindows(subjects: Subject[], period: PeriodDays) {
  const windows = []
  let basis: string | undefined
  const runs = new Set<string>()
  for (const { board, row } of subjects) {
    const receipt = replayReceipt({ board, row })
    if (!receipt || runs.has(receipt.copy.run)) return
    const { copy, readings, key } = receipt
    // The replay terms include the leader. Compare dates and starting capital
    // for the display scale only. Never infer equivalent execution terms.
    const day = 86_400_000
    if (copy.start_ms > (Math.floor(copy.through_ms / day) - period) * day) return
    if (basis !== undefined && basis !== key) return
    basis = key
    runs.add(copy.run)
    const recent = readings(row, "daily_copy").series
    if (!recent || recent.length !== 14) return
    const prior = copy.prior_daily
    const prefix: NonNullable<Reading["series"]> = []
    if (period > 14) {
      if (!prior || ![16, 76].includes(prior.length) || prior.length < period - 14) return
      const start = Math.floor(copy.through_ms / day) - period
      for (const [i, v] of prior.slice(14 - period).entries()) {
        if (typeof v !== "string" || !/^-?\d+$/.test(v)) return
        prefix.push([new Date((start + i) * day).toISOString().slice(0, 10), amount(v)])
      }
    }
    const days = dailyWindow([...prefix, ...recent], period)
    if (!days) return
    windows.push({ row, ...days, capital: copy.capital })
  }
  return windows
}

// A period is a view of one archived replay. Keep the 14-day sparkline, market
// counts and recent outcomes on their own explicit clocks. Never replace a
// separate follower comparison with a captured result.
export function periodReadings(
  board: Board,
  period: PeriodDays,
  blocked: boolean
): OutcomesByWallet {
  const values: OutcomesByWallet = new Map()
  values.interval = { board, period, blocked }
  for (const row of board.rows) {
    values.set(row.address, { copy_net: periodNet(board, row, period, blocked) })
  }
  return values
}

function periodNet(board: Board, row: Trader, period: PeriodDays, blocked: boolean): Reading {
  const days = blocked ? undefined : recordedWindow({ board, row }, period)
  const basis = { revision: board.discovery?.revision, replayDays: period }
  return days
    ? {
        ...basis,
        value: days.total,
        unit: "USD",
        detail:
          period +
          " completed UTC days · " +
          days.series[0][0] +
          " to " +
          days.series[period - 1][0] +
          ". Simulated copy PnL after costs. Starting capital " +
          amount(days.capital) +
          " USD. Other metrics keep their own intervals.",
        windowMs: [
          Date.parse(days.series[0][0] + "T00:00:00Z"),
          Date.parse(days.series[period - 1][0] + "T00:00:00Z") + 86_400_000,
        ],
      }
    : {
        ...basis,
        detail:
          blocked || board.stale
            ? "Refresh the sample to check these results."
            : "No complete " + period + "-day replay for this trader.",
      }
}

export function orderHeld(
  board: Board,
  key: FieldId,
  results?: OutcomesByWallet,
  compatible = false
) {
  if (
    ["priority", "turnover_return", "opposite_inventory", "profit_gap", "recent_gap"].includes(key)
  ) {
    const available = board.rows
      .map((row) => observed(board, row, key, results))
      .filter((reading) => reading.value !== undefined)
    return (
      available.length < 2 ||
      !available[0].source ||
      available.some((reading) => reading.source !== available[0].source)
    )
  }
  if (key === "copy_net" && results?.interval) return true
  return (
    fields[key][1] === 3 &&
    (!compatible ||
      board.rows.filter((r) => results?.get(r.address)?.[key]?.value !== undefined).length !== 2)
  )
}

export function readingOrder(
  layout: TableLayout,
  board: Board,
  results?: OutcomesByWallet,
  compatible = false
) {
  const key = layout.sort
  if (!key || orderHeld(board, key, results, compatible)) return board.rows
  const values = new Map(board.rows.map((r) => [r.address, observed(board, r, key, results)]))
  // Only parse values that the comparator needs. Ties, missing values and exact
  // fractions should not force a parse of their (possibly rounded) labels.
  const numbers = new Map<string, bigint>()
  function numeric(text: string) {
    let n = numbers.get(text)
    if (n === undefined) {
      n = text.startsWith("-") ? -scaled(text.slice(1)) : scaled(text.replace(/^\+|^</, ""))
      numbers.set(text, n)
    }
    return n
  }
  return [...board.rows].sort((a, b) => {
    const av = values.get(a.address)?.value,
      bv = values.get(b.address)?.value
    if (av === undefined || bv === undefined)
      return Number(av === undefined) - Number(bv === undefined)
    const af = values.get(a.address)?.fraction,
      bf = values.get(b.address)?.fraction
    if (af && bf) {
      const cross = af[0] * bf[1] - bf[0] * af[1]
      return (cross < 0n ? -1 : cross > 0n ? 1 : 0) * (layout.descending ? -1 : 1)
    }
    if (av === bv) return 0
    const cmp = key === "wallet" ? av.localeCompare(bv) : numeric(av) - numeric(bv)
    return (cmp < 0 ? -1 : cmp > 0 ? 1 : 0) * (layout.descending ? -1 : 1)
  })
}

// Placement only exists within an unfiltered page already ordered by verified
// priority. Use the same exact fractions as readingOrder, never the ring label.
export function priorityPlaces(rows: Trader[], read: ReturnType<typeof observeRows>) {
  const places = new Map<string, number>()
  let previous: Reading["fraction"]
  let place = 0
  for (const [index, row] of rows.entries()) {
    const { fraction, value } = read(row, "priority")
    if (!fraction || value === undefined) continue
    if (!previous || fraction[0] * previous[1] !== previous[0] * fraction[1]) place = index + 1
    places.set(row.address, place)
    previous = fraction
  }
  return places
}
