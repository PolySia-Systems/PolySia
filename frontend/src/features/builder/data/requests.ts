import {
  preview as callPreview,
  entryExample,
  draft as callDraft,
  draftReceipt,
  activate as callActivate,
  run as callRun,
} from "@/generated/api/sdk.gen"
import { hasEntryWindow, initialExample, reviewRules } from "@/domain/strategy"
import { verifiedRun } from "@/domain/run"
import { instant } from "@/domain/instant"
import { identical } from "@/platform/transport/values"
import { validFee, lastAffordableStep, shareStep } from "@/domain/decision"
import { policy, ReadError } from "@/platform/transport/client"
import { sameSize, type Draft } from "@/domain/strategy"
import { exact, unit } from "@/domain/amounts"
export type Assessment = import("@/generated/api/types.gen").ResearchShortlistResponse
export type Saved = import("@/generated/api/types.gen").DraftResponse
export type Proposal = { input: Draft } & import("@/generated/api/types.gen").PreviewResponse

export async function describe(input: Draft): Promise<Proposal> {
  const result = (await callPreview({ ...policy(), body: input })).data
  const t = result.timing
  if (
    t &&
    (t.address !== input.address ||
      t.terms_id !== result.terms_id ||
      t.clock !== input.rules?.clock ||
      !hasEntryWindow(input.rules) ||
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
  const basis = data.limit === null ? price : exact(data.limit)
  const minimum = exact(data.minimum)
  const cap = exact(plan.entry_usd)
  const maximumPrice = exact(plan.rules?.price_max ?? "1")
  const above = price > maximumPrice
  const below = price < exact(plan.rules?.price_min ?? "0")
  // Only for the illustration. The modeled ask and leader price coincide.
  const rules = plan.rules
  // The illustration has a recorded clock and no provider market mapping.
  // A decisive refusal can still precede either missing fact.
  const timed = hasEntryWindow(rules)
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
    (rules?.first_seconds === undefined || elapsed < BigInt(rules.first_seconds) * 1000000000n) &&
    (rules?.last_seconds === undefined ||
      end - source <= BigInt(rules.last_seconds) * 1000000000n) &&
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
    candidate <= maximumPrice &&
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
      const sourceGross = exact(row.leader_gross)
      const sourceBelow = sourceGross < exact(rules?.source_min_usd ?? "0")
      const cost = exact(row.target_cost)
      const orderBelow = cost < exact(rules?.order_min_usd ?? "0")
      const charge = exact(row.fee)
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
        sourceGross * unit !== price * leader ||
        (plan.sizing.mode === "mirror" && size !== leader) ||
        gross * unit !== size * basis ||
        size % shareStep !== 0n ||
        !validFee(gross, charge) ||
        gross + charge !== cost ||
        exact(row.debit) !== (row.skip === null ? cost : 0n) ||
        (row.skip === "rounded size below market minimum") !== size < minimum ||
        (row.skip === "target exceeds all-in entry ceiling") !== (size >= minimum && cost > cap) ||
        row.skip === "target exceeds remaining spendable cash"
      )
    })
  )
    throw new ReadError("Unverified sizing example. Review your inputs.")
  return data
}
