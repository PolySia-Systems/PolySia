import { ratio, signed, type closedResult, type Outcomes } from "@/domain/follower"
import type { TableLayout } from "@/generated/api/types.gen"
import type { Board, Trader } from "./markets"
export type { TableLayout }
import { scaled } from "@/domain/strategy"
import { instant } from "@/domain/instant"
import type { ExploreDetailResponse } from "@/generated/api/types.gen"
export type FieldId = TableLayout["order"][number]
export const groups = ["Identity", "Leader performance", "Behavior", "Copy results"] as const
export const fields = {
  wallet: ["Trader", 0, "Address and source"],
  priority: ["Review priority", 1, "Comparable peer percentile · 0–100"],
  daily_copy: ["Daily copy PnL", 3, "14 completed UTC days · simulated USD"],
  realized: ["Lifetime realized PnL", 1, "All-time Predictions · USDC"],
  leader_curve: ["Leader PnL history", 1, "Cumulative profile series · USDC"],
  copy_net: ["Simulated net PnL", 3, "After costs and external flows · USD"],
  copy_wins: ["Copy win rate", 3, "Wins / non-flat closed markets · %"],
  profit_gap: ["Copy profit gap", 3, "Shortfall against positive matched reference · %"],
  profit_factor: ["Copy profit factor", 3, "Positive / absolute negative market outcomes"],
  active_days: ["Active days", 2, "Distinct observed UTC dates"],
  recent_net: ["Recent copy PnL", 3, "Frozen recent markets · USD"],
  recent_wins: ["Recent copy win rate", 3, "Wins / eligible recent markets · %"],
  recent_gap: ["Recent copy profit gap", 3, "Matched recent total shortfall · %"],
  markets: ["Markets traded", 2, "Distinct observed conditions"],
  turnover_return: ["PnL / cash turnover", 1, "Net trading PnL / cash traded · %"],
  average_buy: ["Average bought per market", 2, "Gross purchases / markets bought · USDC"],
  opposite_inventory: [
    "Two-sided exposure",
    2,
    "Simultaneous opposite inventory / classified markets · %",
  ],
} as const satisfies Record<FieldId, readonly [string, number, string]>
export const ids = Object.keys(fields) as FieldId[]
export const questions = {
  personal: "My layout",
  trader: "Trader evidence",
  risk: "Risk",
  copy: "My copy",
}
export type Question = keyof typeof questions
const presets: Record<Question, FieldId[]> = {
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
  risk: ["wallet", "opposite_inventory", "markets", "average_buy", "active_days", "profit_gap"],
  copy: ["wallet", "copy_net", "daily_copy", "copy_wins", "profit_gap", "profit_factor"],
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
export type Reading = {
  value?: string
  unit?: string
  detail: string
  fraction?: [bigint, bigint]
  revision?: string
}
const signedScale = (value: string) =>
  value.startsWith("-") ? -scaled(value.slice(1)) : scaled(value)
export function historyReading(data: ExploreDetailResponse): Reading {
  const rows = data.rows,
    first = rows[0],
    last = rows.at(-1)
  const stamps = rows.map((r) => instant(r.at))
  const observed = instant(data.observed_at)
  if (
    !last ||
    rows.length < 2 ||
    !first.value ||
    !last.value ||
    observed === undefined ||
    stamps.some((t, i) => t === undefined || t > observed || (i > 0 && t <= stamps[i - 1]!)) ||
    rows.some((r) => r.value !== null && !/^-?\d{1,512}(?:\.\d{1,256})?$/.test(r.value))
  )
    return { detail: "Need two ordered cumulative endpoints known at observation." }
  const diff = signedScale(last.value) - signedScale(first.value)
  const text = (diff < 0n ? -diff : diff).toString().padStart(257, "0")
  const value =
    (diff < 0n ? "-" : "") + text.slice(0, -256) + "." + text.slice(-256).replace(/0{1,254}$/, "")
  return {
    value,
    unit: "USDC",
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
export type OutcomesByWallet = Map<string, Partial<Record<FieldId, Reading>>>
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
export function observed(
  board: Board,
  row: Trader,
  id: FieldId,
  results?: OutcomesByWallet
): Reading {
  const known = results?.get(row.address)?.[id]
  if (known && (!known.revision || known.revision === board.discovery?.revision)) return known
  const buyer = board.discovery?.buyers.find((r) => r.address === row.address)
  const facts = buyer?.activity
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
      return {
        value: facts?.days.toString(),
        unit: "UTC days",
        detail: facts
          ? "Latest activity " + facts.latest + " · Sample only. Other dates may be missing."
          : "No attributable trade history in view.",
      }
    case "markets":
      return {
        value: facts?.markets.toString(),
        unit: "observed",
        detail: facts
          ? "Open and closed counts need inventory."
          : "No condition-level history in view.",
      }
    case "average_buy": {
      if (!facts?.bought_usdc || !facts.purchased_markets || facts.ambiguous)
        return {
          detail: facts?.ambiguous
            ? "Indistinguishable purchase legs."
            : "No verified gross purchase amounts.",
        }
      const cash = scaled(facts.bought_usdc)
      const mean = (n: number) => {
        const divisor = BigInt(n) * 10n ** 250n
        const rounded = (cash + divisor / 2n) / divisor
        if (rounded === 0n && cash > 0n) return "<0.000001"
        return (
          String(rounded / 1000000n) +
          "." +
          (rounded % 1000000n)
            .toString()
            .padStart(6, "0")
            .replace(/0{1,4}$/, "")
        )
      }
      return {
        value: mean(facts.purchased_markets),
        unit: "USDC",
        detail:
          facts.bought_usdc +
          " USDC across " +
          facts.purchased_markets +
          " markets. Mean " +
          mean(facts.purchases) +
          " USDC per observed buy leg before fees. Whole-order grouping unverified.",
      }
    }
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
export function orderHeld(
  board: Board,
  key: FieldId,
  results?: OutcomesByWallet,
  compatible = false
) {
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
  const values = new Map(board.rows.map((r) => [r.address, observed(board, r, key, results).value]))
  const amounts = new Map(board.discovery?.buyers.map((b) => [b.address, b.activity]))
  return [...board.rows].sort((a, b) => {
    const av = values.get(a.address),
      bv = values.get(b.address)
    if (av === undefined || bv === undefined)
      return Number(av === undefined) - Number(bv === undefined)
    if (key === "average_buy") {
      const x = amounts.get(a.address)!,
        y = amounts.get(b.address)!
      const delta =
        scaled(x.bought_usdc!) * BigInt(y.purchased_markets) -
        scaled(y.bought_usdc!) * BigInt(x.purchased_markets)
      return (delta < 0n ? -1 : delta > 0n ? 1 : 0) * (layout.descending ? -1 : 1)
    }
    const af = results?.get(a.address)?.[key]?.fraction,
      bf = results?.get(b.address)?.[key]?.fraction
    if (af && bf) {
      const cross = af[0] * bf[1] - bf[0] * af[1]
      return (cross < 0n ? -1 : cross > 0n ? 1 : 0) * (layout.descending ? -1 : 1)
    }
    if (av === bv) return 0
    const numeric = (text: string) =>
      text.startsWith("-") ? -scaled(text.slice(1)) : scaled(text.replace(/^\+|^</, ""))
    const cmp = key === "wallet" ? av.localeCompare(bv) : numeric(av) - numeric(bv)
    return (cmp < 0 ? -1 : cmp > 0 ? 1 : 0) * (layout.descending ? -1 : 1)
  })
}
