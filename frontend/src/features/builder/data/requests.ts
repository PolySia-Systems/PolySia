import { instant, sameTime } from "@/domain/instant"
import * as shortlist from "@/generated/researchShortlist.cjs"
import * as preview from "@/generated/preview.cjs"
import * as draft from "@/generated/draft.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { samePlan, type Draft, type Plan } from "@/domain/strategy"
export type Assessment = shortlist.Result
export type Saved = draft.Result
export type Proposal = { input: Draft; preview: string }

// Check supplied identities and arithmetic. Never size, price or approve an entry here.
const unit = 10n ** 18n
function exact(text: unknown) {
  if (typeof text !== "string" || !/^\d{1,20}(?:\.\d{1,18})?$/.test(text))
    throw new ReadError("Unverified decimal in sample.")
  const [whole, fraction = ""] = text.split(".")
  return BigInt(whole + fraction.padEnd(18, "0"))
}
function consistent(
  { address, sample, entry_quote: q, observation_id: id, status }: Assessment["results"][number],
  entry: string
) {
  const book = sample?.book
  const levels = book ?? sample?.observed_levels
  const bid = levels?.bid === undefined ? undefined : exact(levels.bid)
  const trade = instant(sample?.trade_at)
  const observed = instant(sample?.observed_at)
  if (
    q === undefined ||
    id === undefined ||
    (!sample && id !== null) ||
    (sample &&
      (!sample.source.trim() ||
        observed === undefined ||
        (sample.address !== undefined && sample.address !== address) ||
        (sample.trade_at !== undefined && trade === undefined) ||
        (sample.price !== undefined && exact(sample.price) > unit) ||
        (book && sample.observed_levels !== undefined) ||
        (bid !== undefined && (bid <= 0n || bid >= unit)) ||
        (levels?.bid_size !== undefined && bid === undefined) ||
        (levels?.source_ms !== undefined && !Number.isSafeInteger(levels.source_ms)) ||
        (levels?.received_ms !== undefined && !Number.isSafeInteger(levels.received_ms)) ||
        (status !== "insufficient_evidence" &&
          ((trade !== undefined && trade > observed) ||
            (levels?.received_ms !== undefined &&
              levels?.source_ms !== undefined &&
              levels.received_ms < levels.source_ms))))) ||
    (status !== "insufficient_evidence" &&
      (!id || !book || sample?.stale || !sample?.sample_size)) ||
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
    (book.source_ms !== undefined && stamp !== BigInt(book.source_ms) * 1000000n) ||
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
    (sample?.price === undefined || ask <= exact(sample.price)) &&
    observed !== undefined &&
    stamp <= observed &&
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
  if (
    !samePlan(result, plan) ||
    !capacity ||
    capacity.basis !== "initial_budget" ||
    capacity.hold !== null ||
    capacity.spendable_usd !== plan.budget_usd ||
    capacity.entry_usd !== plan.entry_usd ||
    !Number.isSafeInteger(capacity.cash_allowances) ||
    !Number.isSafeInteger(capacity.remaining_approvals) ||
    capacity.remaining_approvals < 0 ||
    capacity.cash_allowances < 1 ||
    capacity.full_allowance_entries !==
      Math.min(capacity.cash_allowances, capacity.remaining_approvals) ||
    exact(plan.entry_usd) * BigInt(capacity.cash_allowances) > exact(plan.budget_usd) ||
    exact(plan.entry_usd) * (BigInt(capacity.cash_allowances) + 1n) <= exact(plan.budget_usd) ||
    !result.universe.trim() ||
    new Set(addresses).size !== addresses.length ||
    rows.length !== addresses.length ||
    result.considered !== rows.length ||
    result.eligible !== rows.filter((r) => r.status === "observed_fit").length ||
    result.excluded !== rows.filter((r) => r.status === "no_match").length ||
    result.unknown !== rows.filter((r) => r.status === "insufficient_evidence").length ||
    rows.some(
      (row, i) =>
        row.address !== addresses[i] || !row.reason.trim() || !consistent(row, plan.entry_usd)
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
export function confirmed(proposal: Proposal, value: Saved) {
  const expected = {
    ...proposal.input,
    revision: proposal.input.revision + 1,
    preview: proposal.preview,
  }
  return Object.entries(expected).every(([key, field]) => value[key] === field)
}
export async function save(proposal: Proposal) {
  const result = await read(draft, { body: proposal.input })
  if (!confirmed(proposal, result)) throw new ReadError("Draft receipt mismatch.")
  return result
}
