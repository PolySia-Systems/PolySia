import rule from "@/generated/entry.json"
import { instant, sameTime } from "./instant"
import { samePlan, type Plan } from "./strategy"
import { exact, unit } from "./amounts"

export const shareStep = exact(rule.share_increment)
const maxShares = exact(rule.max_shares)
const feeStep = exact(rule.fee_increment_usd)
const rate = exact(rule.fee_rate)
const tradeStep = unit / 10n ** BigInt(rule.trade_price_places)
const priceStep = unit / 10n ** BigInt(rule.book_price_places)
const validSize = (n: bigint) => n <= maxShares && n % shareStep === 0n

// The exact charge must fall in the supplied fee's upward rounding interval.
export function validFee(gross: bigint, fee: bigint) {
  return fee % feeStep === 0n && (fee - feeStep) * unit < gross * rate && gross * rate <= fee * unit
}

// Both callers supply a step-aligned book and cent-aligned allowance.
// The next lot must already exceed it before upward fee rounding.
export function lastAffordableStep(gross: bigint, price: bigint, allowance: bigint) {
  const nextGross = gross + (shareStep * price) / unit
  return nextGross * (unit + rate) > allowance * unit
}

// Check supplied identities and arithmetic. Never approve an entry here.
const validMilliseconds = (n: number) =>
  Number.isSafeInteger(n) && n >= 0 && Number.isFinite(new Date(n).valueOf())
type Item = import("@/generated/api/types.gen").AssessedWallet
export type Evidence = import("@/generated/api/types.gen").BudgetEvidence

export type BudgetDecision = Item | Evidence

export function validSuggestion(record: Evidence) {
  const s = record.suggestion
  if (!s) return true
  const proposal = s.proposal
  const { cost_to_erase, ...facts } = s.profile.direction
  const prior = s.comparison?.prior
  return (
    s.profile.address === record.address &&
    (s.later
      ? s.comparison?.address === record.address &&
        !!s.source.cycle &&
        s.later.cycle > s.source.cycle &&
        !!prior &&
        cost_to_erase?.numerator === prior.cost_to_erase?.numerator &&
        cost_to_erase?.denominator === prior.cost_to_erase?.denominator &&
        Object.entries(facts).every(([key, v]) => prior[key as keyof typeof facts] === v)
      : !s.comparison) &&
    (s.action === "review_fixed"
      ? record.status === "observed_fit" &&
        !!proposal &&
        proposal.address === record.address &&
        samePlan(proposal, record) &&
        s.valid_through_ms !== null &&
        validMilliseconds(s.valid_through_ms) &&
        s.valid_through_ms >= record.decision_ms
      : proposal === null && s.valid_through_ms === null)
  )
}

export function validDecision(result: BudgetDecision, entry: string, policy: Plan["policy"]) {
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
  let leader: bigint | undefined
  function validTrade(shares: string, price: string) {
    const n = exact(shares)
    if (n > maxShares || n % tradeStep) return false
    leader = exact(price)
    return leader > 0n && leader % tradeStep === 0n
  }
  if (
    q === undefined ||
    id === undefined ||
    (!sample && id !== null) ||
    (sample &&
      (observed === undefined ||
        (sample.trade_at !== undefined && trade === undefined) ||
        // Unsupported observations remain exact strings. Only a decision that
        // used the trade price may require it to fit the pricing arithmetic.
        (sample.price !== undefined && !/^(?:0+(?:\.[0-9]+)?|0*1(?:\.0+)?)$/.test(sample.price)) ||
        (book && sample.observed_levels !== undefined) ||
        (bid !== undefined && (bid <= 0n || bid >= unit)) ||
        (tick !== undefined &&
          (!tick ||
            tick > unit ||
            tick % priceStep !== 0n ||
            (bid !== undefined && bid % tick !== 0n))) ||
        (levels?.bid_size !== undefined) !== (bid !== undefined) ||
        (levels?.source_ms !== undefined && !validMilliseconds(levels.source_ms)) ||
        (levels?.received_ms !== undefined && !validMilliseconds(levels.received_ms)) ||
        (levels?.bid_size !== undefined && !validSize(exact(levels.bid_size))) ||
        (sample.side !== undefined && sample.side !== "BUY") ||
        (sample.shares !== undefined && !/[1-9]/.test(sample.shares)) ||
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
            !validTrade(sample.shares, sample.price) ||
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
    ask % priceStep !== 0n ||
    !validSize(minimum) ||
    !validSize(depth) ||
    !validFee((ask * minimum) / unit, cost - (ask * minimum) / unit) ||
    (bid !== undefined && bid >= ask) ||
    (tick !== undefined && ask % tick !== 0n) ||
    (book.source_ms !== undefined && stamp / ms !== BigInt(book.source_ms)) ||
    (qualifying && (observed === undefined || stamp > observed)) ||
    (book.ask_size !== undefined && exact(book.ask_size) !== depth)
  )
    return false
  if (!qualifying) return true
  if (leader === undefined) return false
  const allowance = exact(entry)
  if (!depth) return false
  if (reason_code === "adverse") return ask > leader
  if (ask > leader) return false
  if (reason_code === "minimum") return cost > allowance
  if (cost > allowance) return false
  if (reason_code === "insufficient_depth") return depth < minimum
  if (!q) return false
  const shares = exact(q.requested_shares),
    gross = exact(q.gross_usd),
    fee = exact(q.assumed_fee_usd),
    reserve = exact(q.reserve_usd)
  return (
    sameTime(q.source_at, book.at) &&
    exact(q.minimum_shares) === minimum &&
    exact(q.ask_depth_shares) === depth &&
    exact(q.ask_usd_per_share) === ask &&
    shares >= minimum &&
    depth >= minimum &&
    shares % shareStep === 0n &&
    gross * unit === shares * ask &&
    validFee(gross, fee) &&
    reserve === gross + fee &&
    reserve <= allowance &&
    lastAffordableStep(gross, ask, allowance) &&
    cost <= reserve
  )
}
