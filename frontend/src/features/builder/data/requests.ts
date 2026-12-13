import { sampleSource } from "@/domain/ranking"
import { instant, sameTime } from "@/domain/instant"
import * as shortlist from "@/generated/researchShortlist.cjs"
import * as preview from "@/generated/preview.cjs"
import * as draft from "@/generated/draft.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { exact, unit, samePlan, type Draft, type Plan } from "@/domain/strategy"
export type Assessment = shortlist.Result
export type Saved = draft.Result
export type Proposal = { input: Draft; preview: string }

// Check supplied identities and arithmetic. Never size, price or approve an entry here.
// explore.timing_failures checks all three clocks at the server decision.
// Observation completion supplies a lower bound for that unseen instant.
const maximumAgeMs = 30_000n
const validMilliseconds = (n: number) =>
  Number.isSafeInteger(n) && n >= 0 && Number.isFinite(new Date(n).valueOf())
function consistent(
  { address, sample, entry_quote: q, observation_id: id, status }: Assessment["results"][number],
  entry: string,
  policy: Plan["policy"]
) {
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
      (sample.source !== sampleSource ||
        observed === undefined ||
        (sample.address !== undefined && sample.address !== address) ||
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
            observed / ms - trade / ms > maximumAgeMs ||
            observed / ms - BigInt(book.source_ms) > maximumAgeMs ||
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
export async function assess({ addresses, plan }: { addresses: string[]; plan: Plan }) {
  const [first, ...others] = addresses
  const result = await read(shortlist, {
    body: { addresses: [first, ...others], ...plan },
    header: { "X-PolySia-Entry-Illustrations": "1" },
  })
  const capacity = result.entry_capacity
  const rows = result.results
  const receipts = rows.map((r) => r.observation_id).filter(Boolean)
  if (
    !samePlan(result, plan) ||
    !capacity ||
    capacity.spendable_usd !== plan.budget_usd ||
    capacity.entry_usd !== plan.entry_usd ||
    !Number.isSafeInteger(capacity.cash_allowances) ||
    capacity.cash_allowances < 1 ||
    capacity.full_allowance_entries !==
      Math.min(capacity.cash_allowances, capacity.remaining_approvals) ||
    exact(plan.entry_usd) * BigInt(capacity.cash_allowances) > exact(plan.budget_usd) ||
    exact(plan.entry_usd) * (BigInt(capacity.cash_allowances) + 1n) <= exact(plan.budget_usd) ||
    !result.universe.trim() ||
    new Set(receipts).size !== receipts.length ||
    new Set(addresses).size !== addresses.length ||
    rows.length !== addresses.length ||
    result.considered !== rows.length ||
    result.eligible !== rows.filter((r) => r.status === "observed_fit").length ||
    result.excluded !== rows.filter((r) => r.status === "no_match").length ||
    result.unknown !== rows.filter((r) => r.status === "insufficient_evidence").length ||
    rows.some(
      (row, i) =>
        row.address !== addresses[i] ||
        !row.reason.trim() ||
        !consistent(row, plan.entry_usd, plan.policy)
    )
  )
    throw new ReadError(
      "The assessment does not match these wallets, allowances or observations. Check again."
    )
  return result
}
export async function describe(input: Draft): Promise<Proposal> {
  const result = await read(preview, { body: input })
  if (!result.preview.trim()) throw new ReadError("The preview is empty. Request a new preview.")
  return { input, preview: result.preview }
}
export function confirmed({ input, preview }: Proposal, value: Saved) {
  const expected = { ...input, revision: input.revision + 1 }
  if (!Object.entries(expected).every(([key, field]) => value[key] === field)) return false
  // The server derives this text from the same inputs in this release. A
  // different writer can change the inputs, but cannot change only the preview.
  if (value.preview !== preview) throw new ReadError("Inconsistent draft preview.")
  return true
}
export async function save(proposal: Proposal) {
  const result = await read(draft, { body: proposal.input })
  if (!confirmed(proposal, result)) throw new ReadError("Draft receipt mismatch.")
  return result
}
