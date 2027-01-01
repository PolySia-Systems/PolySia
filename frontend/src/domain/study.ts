import { canScale, cumulativeChange, trySignedScale } from "./amounts"
import type {
  WorkspaceResponse,
  DiscoveryEvidence,
  Buyer,
  CapturedResearch,
  StudyReceipt,
  Outcomes,
  Gap,
  PeerRank,
  Percentage,
  TableLayout,
} from "@/generated/api/types.gen"
import { instant } from "./instant"
import { isWalletAddress } from "./wallet"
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
  recent_net: ["Recent copy PnL", 3, "Up to 20 latest first buys · USD"],
  recent_wins: [
    "Recent copy win rate",
    3,
    "Wins / eligible markets from up to 20 latest first buys · %",
  ],
  recent_gap: ["Recent copy profit gap", 3, "Matched shortfall for up to 20 latest first buys · %"],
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
  series?: [string, string][]
  fraction?: [bigint, bigint]
  windowMs?: readonly [number, number]
  replayDays?: 14 | 30 | 90
  revision?: string
  source?: string
}
type Evidence = Pick<DiscoveryEvidence, "revision" | "basis" | "buyer"> & {
  through: bigint | undefined
}
type Readings = Partial<Record<FieldId, Reading>>

export const amount = (v: string | null) =>
  v === null ? "unknown" : signed(BigInt(v) * 10n ** 12n)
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
function offlineReadings(address: string, evidence: Evidence): Readings {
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
  return evidenceReadings(study, context, " · test simulation")
}
type Scope = Pick<StudyReceipt, "source"> &
  Partial<
    Pick<
      StudyReceipt,
      "priority" | "inventory" | "start_ms" | "end_ms" | "capital" | "full" | "recent"
    >
  >
const signedInteger = (v: string) => typeof v === "string" && /^-?[0-9]{1,28}$/.test(v)
function validPriority(peer: PeerRank) {
  return (
    [peer.events, peer.peers, peer.below, peer.tied].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n <= 512
    ) &&
    peer.events >= 2 &&
    peer.peers >= 2 &&
    peer.tied > 0 &&
    peer.below + peer.tied <= peer.peers &&
    signedInteger(peer.lower) &&
    signedInteger(peer.without_best) &&
    peer.survives === BigInt(peer.without_best) > 0n &&
    peer.score != null &&
    agrees(peer.score, BigInt(2 * peer.below + peer.tied - 1), BigInt(2 * (peer.peers - 1)))
  )
}

function evidenceReadings(study: Scope, context: string, suffix: string) {
  const read = (p: Percentage | null, detail: string, unit = "%"): Reading => ({
    detail: detail + context,
    value: p ? display(p) : undefined,
    fraction: p ? [BigInt(p.numerator), BigInt(p.denominator)] : undefined,
    unit: unit + suffix,
    source: study.source,
  })
  const conflict = read(null, "Conflicting evidence. Check the original receipt.")
  const values: Readings = {}
  const peer = study.priority
  if (peer) {
    values.priority = !validPriority(peer)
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
  if (position && study.end_ms !== undefined && study.start_ms !== undefined) {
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
      !!capital &&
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

// Preserve each source clock and cohort. A later standing, a live comparison
// and a dated replay can all be valid without describing the same window.
export function captureFor(buyer: Buyer | undefined, revision?: string) {
  const capture = buyer?.automatic
  if (capture && capture.address === buyer?.address && capture.revision === revision) return capture
}
export function activityFor(buyer: Buyer, revision: string) {
  return captureFor(buyer, revision)?.window ?? buyer.activity
}

function meanBuy(cash: bigint, n: number) {
  const divisor = BigInt(n) * 10n ** 250n
  const rounded = (cash + divisor / 2n) / divisor
  return rounded === 0n && cash > 0n ? "<0.000001" : amount(String(rounded))
}

export function activityReading(
  id: "active_days" | "markets" | "average_buy",
  facts: Buyer["activity"]
): Reading {
  switch (id) {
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
      const cash = trySignedScale(facts.bought_usdc)
      const turnover = trySignedScale(facts.turnover_usdc)
      if (
        !Number.isSafeInteger(facts.purchases) ||
        !Number.isSafeInteger(facts.purchased_markets) ||
        facts.purchased_markets < 1 ||
        facts.purchased_markets > facts.purchases ||
        facts.purchased_markets > facts.markets ||
        cash === undefined ||
        facts.bought_usdc.startsWith("-") ||
        (facts.turnover_usdc != null && (turnover === undefined || turnover < cash))
      )
        return { detail: "Conflicting purchase counts or amounts. Check the original activity." }
      return {
        value: meanBuy(cash, facts.purchased_markets),
        fraction: [cash, BigInt(facts.purchased_markets)],
        unit: "USDC",
        detail:
          facts.bought_usdc +
          " USDC across " +
          facts.purchased_markets +
          " markets. Mean " +
          meanBuy(cash, facts.purchases) +
          " USDC per observed buy leg before fees. Based on public prices and sizes.",
      }
    }
  }
}

// These checks bind redundant receipt fields. The journal and the choice of
// markets remain server-owned. A contradictory figure invalidates only its dependents.
function windowEvidence(o: Outcomes, size: number) {
  const { wins, losses, flats, skipped, unresolved, markets } = o
  const counts =
    markets === size &&
    markets > 0 &&
    [wins, losses, flats, skipped, unresolved].every((n) => Number.isSafeInteger(n) && n >= 0) &&
    wins + losses + flats + skipped + unresolved === markets
  const positive = BigInt(o.gross_wins),
    negative = BigInt(o.gross_losses)
  const gross =
    counts &&
    positive >= 0n &&
    negative >= 0n &&
    positive > 0n === wins > 0 &&
    negative > 0n === losses > 0
  const cash =
    gross &&
    positive - negative === BigInt(o.subtotal) &&
    o.net === (unresolved ? null : o.subtotal)
  const rate =
    counts &&
    (wins + losses === 0
      ? o.win_rate === null
      : agrees(o.win_rate, BigInt(wins), BigInt(wins + losses)))
  return { cash, rate, gross, positive, negative }
}

// Compare the issuer's declared places with its tie key. Never generate a replacement score.
function order(a: PeerRank, b: PeerRank) {
  if (a.survives !== b.survives) return a.survives ? 1 : -1
  const difference = BigInt(a.lower) - BigInt(b.lower)
  return difference === 0n ? Math.sign(a.events - b.events) : difference > 0n ? 1 : -1
}

// Source event IDs are decimal strings, never numbers or normalized aliases.
const isEventId = (id: string) => typeof id === "string" && /^[1-9][0-9]{0,30}$/.test(id)

function panelReading(c: CapturedResearch, panels: Evidence["basis"]["panels"]) {
  if (typeof c.panel !== "string" || !/^[a-f0-9]{64}$/.test(c.panel)) return
  const panel = panels?.[c.panel]
  if (!panel || panel.method !== "matched-events.v1" || !Array.isArray(panel.members)) return

  // One percentile depends on every contributor, including those outside the visible page.
  const members = new Set<string>()
  for (const m of panel.members) {
    if (
      typeof m?.address !== "string" ||
      !isWalletAddress(m.address) ||
      members.has(m.address.toLowerCase())
    )
      return
    members.add(m.address.toLowerCase())
  }
  const ranked: PeerRank[] = []
  for (const { address, priority, pairs } of panel.members) {
    if (!Array.isArray(pairs)) return
    if (priority === null && pairs.length === 0) continue
    if (!priority || !validPriority(priority) || pairs.length !== priority.events) return
    const used = new Set<string>()
    for (const pair of pairs) {
      if (
        typeof pair?.wallet !== "string" ||
        !members.has(pair.wallet.toLowerCase()) ||
        pair.wallet.toLowerCase() === address.toLowerCase() ||
        !isEventId(pair.event) ||
        !isEventId(pair.control)
      )
        return
      used.add(pair.event)
      used.add(pair.control)
    }
    if (used.size !== 2 * pairs.length) return
    ranked.push(priority)
  }
  for (const r of ranked) {
    if (
      r.peers !== ranked.length ||
      r.below !== ranked.filter((x) => x.below < r.below).length ||
      r.tied !== ranked.filter((x) => x.below === r.below).length ||
      ranked.some((x) => order(r, x) !== Math.sign(r.below - x.below))
    )
      return
  }
  const priority = panel.members.find((m) => m.address === c.address)?.priority
  if (priority) return { panel, priority, source: c.panel, excluded: members.size - ranked.length }
}

function capturedReadings(
  c: CapturedResearch,
  observed: bigint,
  through: bigint | undefined,
  panels: Evidence["basis"]["panels"]
): Readings {
  const values: Readings = {}
  const detail = c.public
  const cutoff = detail.address === c.address ? instant(detail.captured_at) : undefined
  const known = (stamp: string | null | undefined) => {
    const at = instant(stamp)
    return (
      at !== undefined &&
      cutoff !== undefined &&
      through !== undefined &&
      at <= cutoff &&
      cutoff <= through
    )
  }
  const reminder = detail.refresh_due ? " Refresh due at capture." : ""
  const pending = "Needs a scheduled standing and PnL lookup with spare attempts."
  values.realized =
    known(detail.standing_at) && detail.realized != null && canScale(detail.realized)
      ? {
          value: detail.realized,
          unit: "USDC",
          detail: "All-time Predictions standing · " + detail.standing_at + "." + reminder,
        }
      : {
          detail: !detail.standing_at
            ? pending
            : known(detail.standing_at) && detail.realized == null
              ? "No all-time result at " + detail.standing_at + "."
              : "Standing could not be verified for this wallet.",
        }
  const points = detail.series ?? []
  const delta = cumulativeChange(points, instant(detail.series_at))
  values.leader_curve =
    known(detail.series_at) &&
    delta !== undefined &&
    detail.change != null &&
    trySignedScale(detail.change) === delta
      ? {
          value: detail.change,
          unit: "USDC",
          detail: "Cumulative change · observed " + detail.series_at + "." + reminder,
          series: points.map((p) => [p.at, p.value ?? "Missing"]),
        }
      : { detail: detail.series_at ? "Need two verified endpoints." : pending }
  const copy = c.copy_result
  // The issuer determines eligibility. Check that the supplied receipt belongs
  // to this participant and was knowable at the time of this sample.
  const r =
    copy &&
    c.copy_status === "recorded_replay" &&
    copy.leader === c.address &&
    copy.start_ms >= 0 &&
    copy.start_ms < copy.through_ms &&
    BigInt(copy.through_ms) * 1000000n <= observed
      ? copy
      : undefined
  const peer = panelReading(c, panels)
  if (
    peer &&
    r &&
    !r.interrupted &&
    peer.panel.start_ms === r.start_ms &&
    peer.panel.end_ms === r.through_ms + 1
  ) {
    Object.assign(
      values,
      evidenceReadings(
        { priority: peer.priority, source: peer.source },
        " " +
          peer.panel.method +
          " · " +
          utc(peer.panel.start_ms) +
          " to " +
          utc(peer.panel.end_ms) +
          " · " +
          peer.excluded +
          " excluded. Descriptive only.",
        " · replay"
      )
    )
  } else
    values.priority = {
      detail: "Need two comparable replays with at least two matched events each.",
    }
  const wallet = c.wallet_inventory
  if (
    wallet &&
    wallet.address === c.address &&
    wallet.start_ms < wallet.end_ms &&
    wallet.end_ms <= wallet.known_ms &&
    BigInt(wallet.known_ms) * 1000000n <= observed
  ) {
    const { gross_buys: gross, purchased_markets: markets, result } = wallet
    if (
      gross != null &&
      markets != null &&
      markets > 0 &&
      markets <= result.total &&
      result.turnover != null &&
      BigInt(gross) > 0n &&
      BigInt(gross) <= BigInt(result.turnover)
    ) {
      const cash = BigInt(gross) * 10n ** 250n
      values.average_buy = {
        value: meanBuy(cash, markets),
        fraction: [cash, BigInt(markets)],
        unit: "USDC",
        detail:
          amount(gross) +
          " USDC in reconciled purchases before fees across " +
          markets +
          " markets · " +
          utc(wallet.start_ms) +
          " to " +
          utc(wallet.end_ms) +
          ".",
      }
    }
    Object.assign(
      values,
      evidenceReadings(
        {
          inventory: wallet.result,
          start_ms: wallet.start_ms,
          end_ms: wallet.end_ms,
          source: wallet.source,
        },
        " Wallet fills · " +
          utc(wallet.start_ms) +
          " to " +
          utc(wallet.end_ms) +
          " · known " +
          utc(wallet.known_ms) +
          ".",
        ""
      )
    )
  } else
    values.turnover_return = values.opposite_inventory = {
      detail:
        "Supply opening balances, wallet fills and transfers for this period. Public trades alone leave balances unknown.",
    }

  if (!r) {
    const detail = {
      no_replay: "No recorded copy. Run an independent replay with this wallet.",
      capacity: "Replay batch full. Check a later sample.",
      incomplete_replay: "Check the replay journal and settlement evidence.",
      ambiguous_replay: "Several copies qualify. Pair a single replay with a reference.",
      recorded_replay: "Replay identity or timing does not match this sample.",
    }[c.copy_status]
    for (const id of Object.keys(fields) as FieldId[])
      if (fields[id][1] === 3) values[id] = { detail }
    return values
  }
  const context =
    " Replay " +
    r.run +
    " · journal " +
    r.sequence +
    " · " +
    utc(r.start_ms) +
    " to " +
    utc(r.through_ms) +
    "." +
    (r.interrupted ? " Observation interrupted. Recorded outcomes only." : "")
  const day = 86400000
  const series: NonNullable<Reading["series"]> = r.daily.map((v, i) => [
    utc((Math.floor(r.through_ms / day) - 14 + i) * day).slice(0, 10),
    v === null ? "Missing" : amount(v),
  ])
  const last = r.daily[13]
  values.daily_copy = {
    value: last === null ? undefined : amount(last),
    unit: "USD · " + series[13][0],
    series,
    detail:
      "14 completed UTC days. Missing dates need observed intervals and both balances." + context,
  }
  const conflict = { detail: "Conflicting replay receipt. Check the original journal." + context }
  const all = r.full.outcomes
  const shared = all.markets <= 20
  const resolved = r.recent === "full" ? r.full : r.recent
  const latestWindow = shared === (r.recent === "full") ? resolved : null
  const outcomes = (o: Outcomes, recent: boolean, evidence: ReturnType<typeof windowEvidence>) => {
    const summary =
      (recent ? "Latest first buys · up to 20. " : "Full window. ") +
      o.wins +
      " wins · " +
      o.losses +
      " losses · " +
      o.flats +
      " flat · " +
      o.skipped +
      " skipped · " +
      o.unresolved +
      " unresolved."
    values[recent ? "recent_net" : "copy_net"] = !evidence.cash
      ? conflict
      : {
          value: o.net === null ? undefined : amount(o.net),
          windowMs: recent || r.interrupted ? undefined : [r.start_ms, r.through_ms],
          unit: "USD",
          detail:
            summary +
            " Closed subtotal " +
            amount(o.subtotal) +
            " USD." +
            (recent
              ? ""
              : " Fees " +
                amount(r.fees) +
                " USD included on " +
                amount(r.capital) +
                " USD." +
                (r.return_percent &&
                o.net !== null &&
                agrees(r.return_percent, BigInt(o.net), BigInt(r.capital))
                  ? " Return " + display(r.return_percent) + "%."
                  : "")) +
            context,
        }
    values[recent ? "recent_wins" : "copy_wins"] = !evidence.rate
      ? conflict
      : {
          value: o.win_rate ? display(o.win_rate) : undefined,
          fraction: o.win_rate
            ? [BigInt(o.win_rate.numerator), BigInt(o.win_rate.denominator)]
            : undefined,
          unit: "%",
          detail: summary + (o.win_rate ? "" : " Need a non-flat closed market.") + context,
        }
  }
  const whole = windowEvidence(all, all.markets)
  const latest = latestWindow && (shared ? whole : windowEvidence(latestWindow.outcomes, 20))
  outcomes(all, false, whole)
  if (latestWindow && latest) outcomes(latestWindow.outcomes, true, latest)
  else values.recent_net = values.recent_wins = conflict
  const { profit_factor: factor, average_payoff: payoff } = all
  const factorAgrees =
    whole.gross &&
    (whole.negative === 0n
      ? !factor
      : factor?.numerator === all.gross_wins && factor.denominator === all.gross_losses)
  const payoffAgrees =
    payoff &&
    payoff.numerator === String(whole.positive * BigInt(all.losses)) &&
    payoff.denominator === String(whole.negative * BigInt(all.wins))
  values.profit_factor = !factorAgrees
    ? conflict
    : {
        value: factor ? display(factor) : undefined,
        unit: "×",
        detail:
          (factor
            ? "Gross wins " +
              amount(all.gross_wins) +
              " USD / losses " +
              amount(all.gross_losses) +
              " USD."
            : "No realized losses.") +
          (payoff && payoffAgrees ? " Average win / loss " + display(payoff) + "×." : "") +
          context,
      }
  if (
    r.reference_status !== "paired" ||
    r.interrupted ||
    !r.reference_run ||
    r.reference_run === r.run
  ) {
    const needs = {
      detail:
        "Need a matching mirror replay. Reference " +
        r.reference_status.replaceAll("_", " ") +
        "." +
        context,
    }
    values.profit_gap = values.recent_gap = r.full.gap || latestWindow?.gap ? conflict : needs
    return values
  }
  values.profit_gap = values.recent_gap = conflict
  // Compare each window to its own recorded net. An unresolved early
  // market can leave the recent window fully verified.
  const bound = (gap: Gap | null, outcome: Outcomes, cash: boolean) => {
    if (
      gap &&
      cash &&
      gap.reference_id === r.reference_run &&
      gap.follower_id === r.run &&
      gap.follower === outcome.net &&
      gap.total === outcome.markets
    )
      return gap
    return null
  }
  const full = bound(r.full.gap, all, whole.cash)
  const recent =
    latestWindow &&
    latest &&
    (shared ? full : bound(latestWindow.gap, latestWindow.outcomes, latest.cash))
  Object.assign(
    values,
    evidenceReadings({ full, recent, capital: r.capital, source: r.run }, context, " · replay")
  )
  return values
}
export function studyReadings(address: string, evidence: Evidence, offline = false): Readings {
  const c = captureFor(evidence.buyer, evidence.revision)
  const observed = instant(evidence.basis.observed_at)
  if (c && !offline && address === c.address && observed !== undefined)
    return {
      ...Object.fromEntries(
        (["active_days", "markets", "average_buy"] as const).map((id) => [
          id,
          activityReading(id, activityFor(evidence.buyer, evidence.revision)),
        ])
      ),
      ...capturedReadings(c, observed, evidence.through, evidence.basis.panels),
    }
  return offlineReadings(address, evidence)
}

export function savedReadings(record: WorkspaceResponse["selections"][number]): Readings {
  const { address, family, saved_at, evidence } = record
  return family === "predictions" && evidence.discovery
    ? studyReadings(address, { ...evidence.discovery, through: instant(saved_at) })
    : {}
}
