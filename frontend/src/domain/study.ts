import type { DiscoveryEvidence, Gap, Percentage, TableLayout } from "@/generated/api/types.gen"
import { instant } from "./instant"
import { ratio, signed } from "./follower"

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
export type Reading = {
  value?: string
  unit?: string
  detail: string
  fraction?: [bigint, bigint]
  revision?: string
  source?: string
}
type Evidence = Pick<DiscoveryEvidence, "revision" | "basis" | "buyer">
type Readings = Partial<Record<FieldId, Reading>>

const amount = (v: string | null) => (v === null ? "unknown" : signed(BigInt(v) * 10n ** 12n))
// A wire value can be syntactically valid yet belong to a different
// calculation. Check receipts only. Never infer a rate the issuer withheld.
function agrees(p: Percentage | null, n: bigint, d: bigint) {
  return p !== null && d > 0n && p.numerator === String(100n * n) && p.denominator === String(d)
}

function display(p: Percentage) {
  const n = BigInt(p.numerator),
    d = BigInt(p.denominator)
  const rounded = ratio(n, d, 2)
  if (n === 0n || rounded !== "0.00") return rounded
  // Retain the sign and first significant digit across a rounded zero.
  const places = 1 + d.toString().length - (n < 0n ? -n : n).toString().length
  return ratio(n, d, places)?.replace(/0+$/, "")
}
const utc = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z")

// The server owns eligibility, grouping and exact operands. Never attach a
// simulated measure to a different wallet, publication or observation clock.
export function studyReadings(address: string, evidence: Evidence): Readings {
  const { buyer, revision, basis } = evidence
  const study = buyer.study
  const observed = instant(basis.observed_at)
  if (
    !study ||
    study.address !== address ||
    buyer.address !== address ||
    study.revision !== revision ||
    observed === undefined ||
    study.start_ms >= study.end_ms ||
    study.end_ms > study.known_ms ||
    BigInt(study.known_ms) * 1000000n > observed
  )
    return {}

  const context =
    " Test simulation · Predictions · " +
    study.context +
    " · " +
    study.terms +
    " · " +
    utc(study.start_ms) +
    " to " +
    utc(study.end_ms) +
    " (exclusive). Known " +
    utc(study.known_ms) +
    " · observed " +
    basis.observed_at +
    " · " +
    study.method +
    " · " +
    study.source.slice(0, 12)
  const read = (p: Percentage | null, detail: string, unit = "%"): Reading => ({
    detail: detail + context,
    value: p ? display(p) : undefined,
    fraction: p ? [BigInt(p.numerator), BigInt(p.denominator)] : undefined,
    unit: unit + " · test simulation",
    source: study.source,
  })
  const conflict = read(null, "Conflicting evidence. Check the original receipt.")
  const values: Readings = {}
  const peer = study.priority
  if (peer) {
    const valid =
      peer.events >= 2 &&
      peer.peers >= 2 &&
      peer.tied > 0 &&
      peer.below + peer.tied <= peer.peers &&
      peer.survives === BigInt(peer.without_best) > 0n &&
      agrees(peer.score, BigInt(2 * peer.below + peer.tied - 1), BigInt(2 * (peer.peers - 1)))
    values.priority = !valid
      ? conflict
      : read(
          peer.score,
          peer.below +
            " of " +
            peer.peers +
            " below, " +
            peer.tied +
            " tied. " +
            peer.events +
            " matched events · lower bound " +
            amount(peer.lower) +
            " USD/share. " +
            "Without the strongest event, total excess " +
            amount(peer.without_best) +
            " USD per one-share entry. " +
            (peer.survives ? "Still positive." : "No positive margin.") +
            " Order by surviving margin first, then lower bound and event count. Relative standing only.",
          "/ 100"
        )
  }
  const position = study.inventory
  if (position) {
    const coverage = position.classified + "/" + position.total + " classified"
    const { total, classified, overlapping, duration_ms, efficiency, net, turnover } = position
    const cash =
      net === null && turnover === null
        ? !efficiency
        : total > 0 &&
          classified === total &&
          net !== null &&
          turnover !== null &&
          (turnover === "0" ? !efficiency : agrees(efficiency, BigInt(net), BigInt(turnover)))
    values.turnover_return = !cash
      ? conflict
      : read(
          position.efficiency,
          position.net === null
            ? "Need reconciled trading cash and flat opening and closing positions. " +
                coverage +
                "."
            : "Leader net " +
                amount(position.net) +
                " USD after fees and rebates on " +
                amount(position.turnover) +
                " USD gross buys and sales. Flat at both ends. " +
                (position.efficiency ? "No marks needed." : "Zero cash turnover.")
        )
    const history =
      total > 0 &&
      classified <= total &&
      overlapping <= classified &&
      duration_ms >= overlapping &&
      duration_ms <= overlapping * (study.end_ms - study.start_ms) &&
      (classified === 0
        ? !position.exposure
        : agrees(position.exposure, BigInt(overlapping), BigInt(classified))) &&
      agrees(position.minimum, BigInt(overlapping), BigInt(total)) &&
      agrees(position.maximum, BigInt(overlapping + total - classified), BigInt(total))
    values.opposite_inventory = !history
      ? conflict
      : read(
          position.exposure,
          position.overlapping +
            " markets with overlap · " +
            coverage +
            " · " +
            position.duration_ms +
            " ms summed across markets. " +
            (position.classified < position.total
              ? "All-market range " +
                display(position.minimum) +
                "–" +
                display(position.maximum) +
                "%. "
              : "") +
            "Intent unknown.",
          "% · " + coverage
        )
  }
  const capital = study.capital
  function gap(g: Gap, window: string, limit: number) {
    const { reference, follower, difference, rate, floor, status } = g
    const paired =
      g.total > 0 &&
      g.total <= limit &&
      g.paired === g.total &&
      !!g.reference_id &&
      !!g.follower_id &&
      g.reference_id !== g.follower_id &&
      BigInt(capital) > 0n &&
      g.reference_capital === capital &&
      g.follower_capital === capital
    const aligned =
      paired &&
      reference !== null &&
      follower !== null &&
      difference !== null &&
      (status === "matched" || status === "floor") &&
      BigInt(reference) - BigInt(follower) === BigInt(difference)
    const above =
      reference !== null &&
      floor !== null &&
      BigInt(floor) >= 1n &&
      BigInt(reference) > BigInt(floor)
    const verified =
      aligned &&
      above &&
      status === "matched" &&
      agrees(rate, BigInt(difference), BigInt(reference))
    const consistent =
      status === "matched"
        ? verified
        : !rate && (status === "floor" ? aligned && !above : difference === null)

    const reason = {
      matched: "Positive means the copy earned less.",
      basis: "Need distinct accounts with the same capital and terms.",
      opening: "Opening balances unverified.",
      coverage: "Missing or conflicting market results.",
      floor: g.floor === null ? "Reference error unknown." : "Reference must exceed the floor.",
    }
    const leg = (name: string, id: string | null, net: string | null, budget: string | null) =>
      name +
      (id ? " (" + id + ")" : "") +
      " " +
      amount(net) +
      " USD on " +
      amount(budget) +
      " USD. "
    return read(
      verified ? rate : null,
      window +
        " · " +
        g.paired +
        "/" +
        g.total +
        " markets paired. " +
        (consistent ? reason[status] : "Conflicting comparison evidence.") +
        " " +
        leg("Reference", g.reference_id, g.reference, g.reference_capital) +
        leg("Copy", g.follower_id, g.follower, g.follower_capital) +
        "Gap " +
        amount(aligned ? difference : null) +
        " USD · floor " +
        amount(g.floor) +
        " USD. " +
        "Matched execution cost " +
        amount(aligned ? g.execution : null) +
        " USD · missed " +
        amount(aligned ? g.missed : null) +
        " shares."
    )
  }
  if (study.full) values.profit_gap = gap(study.full, "Full window", 512)
  if (study.recent) values.recent_gap = gap(study.recent, "Latest first buys · up to 20", 20)
  return values
}
