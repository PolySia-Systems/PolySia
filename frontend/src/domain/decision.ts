import { instant, sameTime } from "./instant"
import { exact, unit, type Plan } from "./strategy"

// Check supplied identities and arithmetic. Never size, price or approve an entry here.
const validMilliseconds = (n: number) =>
  Number.isSafeInteger(n) && n >= 0 && Number.isFinite(new Date(n).valueOf())
type Item = import("@/generated/api/types.gen").AssessedWallet
type Evidence = import("@/generated/api/types.gen").BudgetEvidence

export function validDecision(result: Item | Evidence, entry: string, policy: Plan["policy"]) {
  const { sample, entry_quote: q, observation_id: id, status, reason_code } = result
  const projection = "projection" in result ? result.projection : result
  if (
    projection &&
    (!validMilliseconds(projection.decision_ms) ||
      projection.market !== (sample?.market ?? null) ||
      projection.minimum_cost !== (sample?.book?.minimum_cost ?? null))
  )
    return false
  if (
    (status === "observed_fit") !== (reason_code === "fit") ||
    (status === "no_match") !== ["minimum", "adverse", "insufficient_depth"].includes(reason_code)
  )
    return false
  const maximumAgeMs = BigInt(projection?.age_limit_ms ?? 0)
  const decision = BigInt(projection?.decision_ms ?? 0)
  const book = sample?.book
  const levels = book ?? sample?.observed_levels
  const bid = levels?.bid === undefined ? undefined : exact(levels.bid)
  const tick = levels?.tick === undefined ? undefined : exact(levels.tick)
  const trade = instant(sample?.trade_at)
  const observed = instant(sample?.observed_at)
  const qualifying = status !== "insufficient_evidence"
  const ms = 1000000n
  if (
    q === undefined ||
    id === undefined ||
    (!sample && id !== null) ||
    (sample &&
      (observed === undefined ||
        (sample.trade_at !== undefined && trade === undefined) ||
        (sample.price !== undefined && exact(sample.price) > unit) ||
        (book && sample.observed_levels !== undefined) ||
        (bid !== undefined && (bid <= 0n || bid >= unit)) ||
        (tick !== undefined &&
          (!tick ||
            tick > unit ||
            tick % (unit / 10000n) !== 0n ||
            (bid !== undefined && bid % tick !== 0n))) ||
        (levels?.bid_size !== undefined) !== (bid !== undefined) ||
        (levels?.source_ms !== undefined && !validMilliseconds(levels.source_ms)) ||
        (levels?.received_ms !== undefined && !validMilliseconds(levels.received_ms)) ||
        (sample.side !== undefined && sample.side !== "BUY") ||
        (sample.shares !== undefined && exact(sample.shares) === 0n) ||
        (levels && sample.outcome_index !== 0 && sample.outcome_index !== 1) ||
        (qualifying &&
          (!id ||
            !book ||
            sample.stale ||
            !sample.sample_size ||
            !sample.transaction ||
            !sample.condition ||
            !sample.asset ||
            sample.side !== "BUY" ||
            !sample.shares ||
            !sample.price ||
            !exact(sample.price) ||
            sample.outcome == null ||
            !sample.outcome.trim() ||
            !tick ||
            book.ask_size === undefined ||
            book.source_ms === undefined ||
            book.received_ms === undefined ||
            trade === undefined ||
            trade > observed ||
            // Receipt and source are provided in whole milliseconds. Neither
            // orders the trade relative to the quote.
            BigInt(book.received_ms) < trade / ms ||
            book.received_ms < book.source_ms ||
            BigInt(book.received_ms) * ms > observed ||
            decision < observed / ms ||
            decision - trade / ms > maximumAgeMs ||
            decision - BigInt(book.source_ms) > maximumAgeMs ||
            decision - BigInt(book.received_ms) > maximumAgeMs ||
            (policy === "hold_to_resolution" &&
              (bid === undefined || exact(book.bid_size) === 0n)))))) ||
    (qualifying && !sample) ||
    (status === "observed_fit") !== !!q
  )
    return false
  if (!book) return true
  const ask = exact(book.ask),
    minimum = exact(book.minimum),
    depth = exact(book.depth),
    cost = exact(book.minimum_cost)
  const stamp = instant(book.at)
  if (
    stamp === undefined ||
    ask === 0n ||
    ask >= unit ||
    minimum === 0n ||
    cost * unit < ask * minimum ||
    (bid !== undefined && bid >= ask) ||
    (tick !== undefined && ask % tick !== 0n) ||
    (book.source_ms !== undefined && stamp / ms !== BigInt(book.source_ms)) ||
    (qualifying && (observed === undefined || stamp > observed)) ||
    (book.ask_size !== undefined && exact(book.ask_size) !== depth)
  )
    return false
  if (!q) return true
  const shares = exact(q.requested_shares),
    gross = exact(q.gross_usd),
    fee = exact(q.assumed_fee_usd),
    reserve = exact(q.reserve_usd)
  const micro = unit / 1000000n
  const minimumFee = cost * unit - ask * minimum
  // The two supplied charges use the same basis with at most a micro-dollar
  // rounding interval. Check their overlap without calculating either charge.
  return (
    sameTime(q.source_at, book.at) &&
    ask <= exact(sample?.price) &&
    exact(q.minimum_shares) === minimum &&
    exact(q.ask_depth_shares) === depth &&
    exact(q.ask_usd_per_share) === ask &&
    shares >= minimum &&
    depth >= minimum &&
    shares % (unit / 100n) === 0n &&
    gross * unit === shares * ask &&
    fee > 0n &&
    fee % micro === 0n &&
    reserve === gross + fee &&
    reserve <= exact(entry) &&
    cost <= reserve &&
    minimumFee > 0n &&
    minimumFee % (micro * unit) === 0n &&
    (fee - micro) * minimum * unit < minimumFee * shares &&
    (minimumFee - micro * unit) * shares < fee * minimum * unit
  )
}
