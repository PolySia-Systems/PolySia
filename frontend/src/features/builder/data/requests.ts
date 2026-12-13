import * as shortlist from "@/generated/researchShortlist.cjs"
import * as preview from "@/generated/preview.cjs"
import * as draft from "@/generated/draft.cjs"
import { read, ReadError } from "@/platform/transport/read"
import { samePlan, matches, type Draft, type Plan } from "@/domain/strategy"
export type Assessment = shortlist.Result
export type Saved = draft.Result
export type Proposal = { input: Draft; preview: string }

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
    capacity.full_allowance_entries > capacity.remaining_approvals ||
    capacity.full_allowance_entries > capacity.cash_allowances ||
    rows.length !== addresses.length ||
    result.considered !== rows.length ||
    result.eligible !== rows.filter((r) => r.status === "observed_fit").length ||
    result.excluded !== rows.filter((r) => r.status === "no_match").length ||
    result.unknown !== rows.filter((r) => r.status === "insufficient_evidence").length ||
    rows.some(({ address, status, sample, entry_quote: q, observation_id, reason }, i) => {
      const book = sample?.book
      return (
        address !== addresses[i] ||
        !reason.trim() ||
        q === undefined ||
        observation_id === undefined ||
        (status !== "insufficient_evidence" && (!observation_id || !book || sample?.stale)) ||
        (status === "observed_fit") !== !!q ||
        (!!q &&
          (!book ||
            Date.parse(q.source_at) !== Date.parse(book.at) ||
            q.ask_depth_shares !== book.depth ||
            q.minimum_shares !== book.minimum ||
            q.ask_usd_per_share !== book.ask))
      )
    })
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
  return (
    matches({ ...proposal.input, revision: proposal.input.revision + 1 }, value) &&
    value.preview === proposal.preview
  )
}
export async function save(proposal: Proposal) {
  const result = await read(draft, { body: proposal.input })
  if (!confirmed(proposal, result)) throw new ReadError("Draft receipt mismatch.")
  return result
}
