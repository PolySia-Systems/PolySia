import {
  researchShortlist as callResearchShortlist,
  preview as callPreview,
  entryExample,
  draft as callDraft,
  draftReceipt,
  activate as callActivate,
  run as callRun,
} from "@/generated/api/sdk.gen"
import { initialExample, reviewRules } from "@/domain/strategy"
import { verifiedCapacity, verifiedRun } from "@/domain/run"
import { instant } from "@/domain/instant"
import { identical } from "@/platform/transport/values"
import type { Target } from "@/domain/target"
import { validDecision, validFee, lastAffordableStep, shareStep } from "@/domain/decision"
import { sampleFacts } from "@/domain/observation"
import { policy, ReadError } from "@/platform/transport/client"
import { exact, unit, sameSize, samePlan, type Draft, type Plan } from "@/domain/strategy"
export type Assessment = import("@/generated/api/types.gen").ResearchShortlistResponse
export type Saved = import("@/generated/api/types.gen").DraftResponse
export type Proposal = { input: Draft } & import("@/generated/api/types.gen").PreviewResponse

function consistent(result: Assessment["results"][number], entry: string, policy: Plan["policy"]) {
  const { address, sample, entry_quote: q, observation_id: id, status, projection } = result
  if (
    id !== (projection?.observation_id ?? null) ||
    (projection &&
      (!sample ||
        projection.address !== address ||
        projection.policy !== policy ||
        projection.entry_usd !== entry ||
        !projection.source.trim() ||
        !projection.sample.source.trim() ||
        !sample.source.trim() ||
        projection.observed_at !== sample.observed_at ||
        projection.status !== status ||
        !projection.reason.trim() ||
        !projection.primary_reason.trim() ||
        projection.reason_code !== result.reason_code ||
        !identical(sampleFacts(projection.sample), sampleFacts(sample)) ||
        !identical(projection.entry_quote, q)))
  )
    return false
  return validDecision(result, entry, policy)
}
export async function assess({
  addresses,
  plan,
  source,
}: {
  addresses: string[]
  plan: Plan
  source?: Target["publication"]
}) {
  const [first, ...others] = addresses
  const result = (
    await callResearchShortlist({
      ...policy(),
      body: { addresses: [first, ...others], ...plan, ...(source && { source }) },
      headers: { "X-PolySia-Entry-Illustrations": "1" },
    })
  ).data
  const capacity = result.entry_capacity
  const rows = result.results
  const receipts = rows.map((r) => r.observation_id).filter(Boolean)
  if (
    !samePlan(result, plan) ||
    !capacity ||
    capacity.basis !== "initial_budget" ||
    capacity.cash_allowances < 1 ||
    !verifiedCapacity(
      capacity,
      plan.budget_usd,
      plan.entry_usd,
      reviewRules[plan.policy].sale_limits?.entry_intents ?? reviewRules[plan.policy].max_intents
    ) ||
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
        !row.primary_reason.trim() ||
        (row.projection && !identical(row.projection.suggestion?.source, source)) ||
        (row.projection?.suggestion && !validSuggestion(row.projection, plan)) ||
        (row.projection && row.projection.budget_usd !== plan.budget_usd) ||
        !consistent(row, plan.entry_usd, plan.policy)
    )
  )
    throw new ReadError(
      "The assessment does not match these wallets, allowances or observations. Check again."
    )
  return result
}
function validSuggestion(
  record: NonNullable<Assessment["results"][number]["projection"]>,
  plan: Plan
) {
  const s = record.suggestion!
  const proposal = s.proposal
  return (
    s.profile.address === record.address &&
    (s.action === "review_fixed"
      ? record.status === "observed_fit" &&
        !!proposal &&
        proposal.address === record.address &&
        samePlan(proposal, plan) &&
        s.valid_through_ms !== null &&
        s.valid_through_ms >= record.decision_ms
      : proposal === null && s.valid_through_ms === null)
  )
}
export async function describe(input: Draft): Promise<Proposal> {
  const result = (await callPreview({ ...policy(), body: input })).data
  const t = result.timing
  if (
    t &&
    (t.address !== input.address ||
      t.terms_id !== result.terms_id ||
      t.clock !== input.rules?.clock ||
      !(input.rules?.windows || input.rules?.first_seconds || input.rules?.last_seconds) ||
      t.total !== t.inside + t.outside + t.unknown ||
      t.expired_on_arrival > t.inside ||
      t.total + t.unlinked > 512 ||
      t.start_ms < 0 ||
      t.through_ms < t.start_ms ||
      !Number.isFinite(new Date(t.through_ms).getTime()))
  )
    throw new ReadError("Timing evidence changed. Preview the same terms again.")
  if (
    (result.decision && result.decision.terms_id !== result.terms_id) ||
    !identical(result.base, input) ||
    !identical(result.rules, reviewRules[input.policy])
  )
    throw new ReadError(
      "The reviewed strategy or cost model changed. Refresh and check your draft."
    )
  return { input, ...result }
}
export function confirmed({ input, terms_id }: Proposal, value: Saved) {
  const expected = { ...input, revision: input.revision + 1 }
  if (
    !Object.entries(expected).every(
      ([key, field]) => key === "edit_base" || identical(value[key as keyof Saved], field)
    )
  )
    return false
  if (!sameSize(value.sizing, input.sizing) || !identical(value.rules, input.rules)) return false
  if (value.terms_id !== terms_id) throw new ReadError("Inconsistent saved terms.")
  return true
}
export async function save(proposal: Proposal) {
  const result = (
    await callDraft({ ...policy(), body: { ...proposal.input, review: proposal.review } })
  ).data
  if (!confirmed(proposal, result)) throw new ReadError("Draft receipt mismatch.")
  return result
}

export async function receipt(id: string, revision: number) {
  const { data } = await draftReceipt({
    ...policy(),
    query: { draft: id, revision: String(revision) },
  })
  if (data.receipt && (data.receipt.draft_id !== id || data.receipt.revision !== revision))
    throw new ReadError("Save evidence does not match the requested draft and revision.")
  return data.receipt
}

export async function activate(saved: Saved, review: string) {
  return (
    await callActivate({ ...policy(), body: { draft: saved.id, revision: saved.revision, review } })
  ).data.run
}

export async function inspectActivation(saved: Saved, id: string) {
  const result = (await callRun({ ...policy(), query: { run: id } })).data
  const { config } = result
  if (
    !verifiedRun(result) ||
    result.run !== id ||
    config.source !== "public" ||
    config.draft?.id !== saved.id ||
    config.draft.revision !== saved.revision ||
    config.draft.name !== saved.name ||
    config.leader !== saved.address ||
    config.budget !== saved.budget_usd ||
    config.entry !== saved.entry_usd ||
    !sameSize(config.sizing, saved.sizing) ||
    !identical(config.rules, saved.rules) ||
    config.policy !== saved.policy
  )
    throw new ReadError("The simulation does not match the saved terms.")
  return result
}

export function initialFor(plan?: import("@/generated/api/types.gen").EntryExample) {
  return plan && identical(plan, initialExample.plan) ? initialExample : undefined
}

export async function example(
  plan: import("@/generated/api/types.gen").EntryExample,
  signal: AbortSignal
) {
  const { data } = await entryExample({ ...policy(signal), body: plan })
  const price = exact(data.price)
  const basis = exact(data.limit ?? data.price)
  const minimum = exact(data.minimum)
  const cap = exact(plan.entry_usd)
  const above = price > exact(plan.rules?.price_max ?? "1")
  const below = price < exact(plan.rules?.price_min ?? "0")
  // Only for the illustration. The modeled ask and leader price coincide.
  const rules = plan.rules
  // The illustration has a recorded clock and no provider market mapping.
  // A decisive refusal can still precede either missing fact.
  const timed = rules?.windows || rules?.first_seconds || rules?.last_seconds
  const unsupported =
    !!rules &&
    ((["tags", "conditions", "outcomes"] as const).some(
      (key) => rules[key] || rules[`exclude_${key}`]
    ) ||
      (rules.clock === "execution" && !!timed))
  // The generated illustration fixes one recorded instant for both buys.
  // Check its membership against both the request and supplied intervals.
  const source = BigInt(initialExample.examples[0].decision.source_ms) * 1000000n
  const origin = instant(initialExample.windows[0].start)!
  const end = instant(initialExample.windows[0].end)!
  const elapsed = source - origin
  const percent = (elapsed * 100n * unit) / (end - origin)
  const inside =
    (!rules?.first_seconds || elapsed < BigInt(rules.first_seconds) * 1000000000n) &&
    (!rules?.last_seconds || end - source <= BigInt(rules.last_seconds) * 1000000000n) &&
    (!rules?.windows ||
      rules.windows.some(({ lower, upper }) => exact(lower) <= percent && percent < exact(upper)))
  const covered = data.windows.some(({ start, end }) => {
    const from = instant(start),
      until = instant(end)
    return from !== undefined && until !== undefined && from <= source && source < until
  })
  const outsideWindow = rules?.clock === "recorded" && !inside
  const tick = unit / 100n
  const allowed = (candidate: bigint) =>
    candidate < unit &&
    candidate <= exact(plan.rules?.price_max ?? "1") &&
    (candidate - price) * 100n <= exact(plan.rules?.adverse_cents ?? "0") &&
    (candidate - price) * 100n <= exact(plan.rules?.slippage_cents ?? "0")
  if (
    !identical(data.plan, plan) ||
    covered !== inside ||
    price <= 0n ||
    price >= unit ||
    basis < price ||
    basis >= unit ||
    price !== exact(initialExample.price) ||
    minimum !== exact(initialExample.minimum) ||
    (data.limit === null) !== (above || below) ||
    (data.limit !== null && (basis % tick !== 0n || !allowed(basis) || allowed(basis + tick))) ||
    exact(data.examples[0].leader_shares) >= exact(data.examples[1].leader_shares) ||
    exact(data.examples[0].target) > exact(data.examples[1].target) ||
    data.examples.some((row, index) => {
      const { decision } = row
      const reference = initialExample.examples[index]
      const leader = exact(row.leader_shares)
      const size = exact(row.target)
      const gross = (size * basis) / unit
      const sourceBelow = exact(row.leader_gross) < exact(rules?.source_min_usd ?? "0")
      const orderBelow = exact(row.target_cost) < exact(rules?.order_min_usd ?? "0")
      const charge = exact(row.fee)
      const cost = exact(row.target_cost)
      const exceeds = (maximum?: string) => maximum !== undefined && cost > exact(maximum)
      // Check the returned bids against their exact cost basis and the venue tick.
      // No exit level exists for a row that cannot be sized or priced.
      let blockedExit = false
      for (const [percent, bid, sign] of [
        [rules?.stop_loss, decision.stop_bid, -1n],
        [rules?.take_profit, decision.profit_bid, 1n],
      ] as const) {
        if (!percent || row.skip || data.limit === null) {
          if (bid !== null) return true
          continue
        }
        if (bid === null || !rules?.sell_floor) return true
        const level = exact(bid)
        if (level * size * 100n !== cost * (100n * unit + sign * exact(percent))) return true
        const executable = ((level + (sign > 0n ? tick - 1n : 0n)) / tick) * tick
        if (executable < exact(rules.sell_floor) || executable >= unit) blockedExit = true
      }
      // Every reported refusal needs a witness, including generic rule skips.
      // Multiple constraints may bind. The producer owns their precedence.
      const refusal = {
        above_limit: above,
        below_limit: below,
        below_minimum: size < minimum,
        entry_cap: row.skip === "target exceeds all-in entry ceiling",
        source_floor: sourceBelow,
        order_floor: orderBelow,
        condition_usd: exceeds(rules?.condition_usd),
        outcome_usd: exceeds(rules?.outcome_usd),
        account_usd: exceeds(rules?.account_usd),
        run_usd: exceeds(rules?.run_usd),
        rule: outsideWindow || blockedExit,
      }
      return (
        !identical(decision.basis, plan) ||
        decision.leader_shares !== row.leader_shares ||
        row.leader_shares !== reference.leader_shares ||
        !decision.reason.trim() ||
        decision.source_ms !== reference.decision.source_ms ||
        decision.dispatch_ms !== reference.decision.dispatch_ms ||
        (decision.status === "skip"
          ? decision.debit !== "0" || !refusal[decision.cause]
          : Object.values(refusal).some(Boolean) ||
            decision.cause !== null ||
            (decision.status === "unknown"
              ? decision.debit !== null || !unsupported
              : unsupported || decision.debit !== row.debit)) ||
        (plan.sizing.mode === "fixed" &&
          (gross + charge > cap || !lastAffordableStep(gross, basis, cap))) ||
        (plan.sizing.mode === "minimum" && (size < minimum || size - shareStep >= minimum)) ||
        (plan.sizing.mode === "percentage" &&
          (leader * exact(plan.sizing.percent)) / (100n * unit * shareStep) !== size / shareStep) ||
        leader <= 0n ||
        exact(row.leader_gross) * unit !== price * leader ||
        (plan.sizing.mode === "mirror" && size !== leader) ||
        gross * unit !== size * basis ||
        size % shareStep !== 0n ||
        !validFee(gross, charge) ||
        gross + charge !== exact(row.target_cost) ||
        exact(row.debit) !== (row.skip === null ? exact(row.target_cost) : 0n) ||
        (row.skip === "rounded size below market minimum") !== size < minimum ||
        (row.skip === "target exceeds all-in entry ceiling") !==
          (size >= minimum && exact(row.target_cost) > cap) ||
        row.skip === "target exceeds remaining spendable cash"
      )
    })
  )
    throw new ReadError("Unverified sizing example. Review your inputs.")
  return data
}
