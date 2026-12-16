import {
  jointForwardStart,
  jointList,
  jointPause,
  jointPeriod,
  jointRelease,
  jointReport,
  jointResume,
  jointReview,
  jointSource,
  jointStart,
  jointStep,
  jointSupervise,
  jointUnsupervise,
} from "@/generated/api/sdk.gen"
import type {
  ControlReceipt,
  JointReviewData,
  JointReportResponse,
  StartReview,
  DraftResponse,
  JointListData,
} from "@/generated/api/types.gen"
import { policy, ReadError } from "@/platform/transport/client"
import { identical } from "@/platform/transport/values"
import { alignedPeriod, verifiedExposure, verifiedStart } from "./evidence"
import { sameAmount, exact, unit } from "@/domain/strategy"
export type Input = JointReviewData["body"]
export type Account = JointReportResponse
export type Pair = [DraftResponse, DraftResponse]
export type Start = { request: Input; review: StartReview }
export type Control = "pause" | "resume" | "supervise" | "unsupervise" | "release"
export type Step = { step_id: string; version: string; shared_account_id: string }
function assertMatch(condition: unknown): asserts condition {
  if (!condition)
    throw new ReadError(
      "The account, revision or evidence did not match. Check the original record."
    )
}

export async function list(query: JointListData["query"], signal: AbortSignal) {
  const data = (await jointList({ ...policy(signal), query })).data
  assertMatch(
    new Set(data.accounts.map((r) => r.id)).size === data.accounts.length &&
      (!data.next_cursor || query?.cursor !== data.next_cursor) &&
      data.accounts.every(
        (r) =>
          (!query?.mode || r.mode === query.mode) &&
          (r.mode === "joint_shadow_forward") === (r.supervised !== null) &&
          Object.keys(r.members).length === 2 &&
          Object.keys(r.paused).length === 2 &&
          (r.supervised !== false || Object.values(r.paused).every(Boolean)) &&
          (!r.restore_hold || !r.supervised) &&
          Object.keys(r.members).every((key) => Object.hasOwn(r.paused, key))
      )
  )
  return data
}
export async function source(run: string) {
  const data = (await jointSource({ ...policy(), query: { run } })).data
  assertMatch(
    data.run === run &&
      data.windows.every(
        (w) =>
          w.run === run &&
          w.leader === data.leader &&
          w.source === data.source &&
          w.first_seq <= w.last_seq
      )
  )
  return data
}
export async function preview({ request, pair }: { request: Input; pair: Pair }): Promise<Start> {
  const { data } = await jointReview({ ...policy(), body: request })
  const forward = "asset_cap_usd" in request
  assertMatch(
    request.shared_account_id === data.shared_account_id &&
      verifiedStart(data) &&
      data.exposure.source === (data.replay?.source ?? "public") &&
      sameAmount(request.cash, data.cash) &&
      (forward
        ? data.mode === "joint_shadow_forward" &&
          data.replay === null &&
          sameAmount(request.asset_cap_usd, data.asset_cap_usd ?? "")
        : data.mode === "joint_shadow_replay" &&
          data.replay !== null &&
          ("tape" in request
            ? data.replay.source === "supplied" && data.replay.start_ms === request.start_ms
            : data.replay.source === "recorded")) &&
      pair[0].id !== pair[1].id &&
      Object.keys(data.members).length === 2 &&
      data.leaders === new Set(pair.map((d) => d.address)).size &&
      pair.every((d) => {
        const member = data.members[d.id]
        return (
          member?.revision === d.revision &&
          member.name === d.name &&
          member.leader === d.address &&
          d.entry_usd === member.entry_usd &&
          d.budget_usd === member.budget_usd &&
          identical(d.sizing, member.sizing) &&
          identical(d.rules, member.rules) &&
          member.weight === ("tape" in request ? request.weights?.[d.id] : undefined) &&
          (member.weight === undefined
            ? member.allocation_usd === undefined
            : !!member.allocation_usd &&
              exact(member.allocation_usd) ===
                (((exact(request.cash) * exact(member.weight)) / unit / unit) * unit) / 100n) &&
          d.policy === member.policy
        )
      })
  )
  return { request, review: data }
}
export async function account(
  id: string,
  signal?: AbortSignal,
  reviewed?: Start,
  previous?: Account
) {
  const { data } = await jointReport({ ...policy(signal), query: { shared_account_id: id } })
  if (previous?.version === data.version) {
    assertMatch(
      identical(effects(previous.state), effects(data.state)) &&
        identical(previous.state.pending, data.state.pending) &&
        identical(previous.state.controls, data.state.controls)
    )
  }
  return verifiedAccount(data, id, reviewed)
}
function verifiedAccount(data: Account, id: string, reviewed?: Start) {
  const ids = Object.keys(data.config.members)
  assertMatch(
    data.shared_account_id === id &&
      verifiedExposure(data) &&
      ids.length === 2 &&
      Object.keys(data.state.members).length === 2 &&
      ids.every(
        (key) =>
          data.state.members[key] &&
          data.request.revisions[key] === data.config.members[key].revision
      ) &&
      (!data.state.pending || ids.includes(data.state.pending.member))
  )
  if (reviewed) {
    const { review, request } = reviewed
    assertMatch(
      review.mode === data.config.mode &&
        identical(data.config.members, review.members) &&
        data.request.starting_cash_usd === review.cash
    )
    if ("asset_cap_usd" in request)
      assertMatch(
        "asset_cap_usd" in data.request && data.request.asset_cap_usd === review.asset_cap_usd
      )
    if (review.replay)
      assertMatch(
        "events" in data.request &&
          data.request.start_ms === review.replay.start_ms &&
          identical(data.request.events, review.replay.events) &&
          "schedule" in data.config &&
          identical(data.config.schedule[0] ?? null, review.replay.first_claim) &&
          (review.replay.source === "recorded") === "recorded" in data.request
      )
    if ("source" in request)
      assertMatch(
        "recorded" in data.request &&
          data.request.recorded?.digest === request.window &&
          data.request.recorded.run === request.source
      )
    if ("tape" in request)
      assertMatch(
        "events" in data.request &&
          data.request.start_ms === request.start_ms &&
          !("recorded" in data.request) &&
          review.replay?.source === "supplied"
      )
  }
  return data
}
export async function period(
  run: Account,
  dates: { from: string; through: string },
  signal: AbortSignal
) {
  const id = run.shared_account_id
  const { data } = await jointPeriod({
    ...policy(signal),
    query: { shared_account_id: id, ...dates },
  })
  assertMatch(
    data.shared_account_id === id &&
      dates.from === data.period.from &&
      dates.through === data.period.through &&
      alignedPeriod(run, data)
  )
  return data
}

export async function start({ review, request }: Start) {
  const proof = review.review
  const { data } =
    "asset_cap_usd" in request
      ? await jointForwardStart({ ...policy(), body: { ...request, review: proof } })
      : await jointStart({ ...policy(), body: { ...request, review: proof } })
  assertMatch(
    data.shared_account_id === request.shared_account_id &&
      (!data.current || data.current.shared_account_id === data.shared_account_id)
  )
  return {
    outcome: data.outcome,
    current:
      data.current && verifiedAccount(data.current, request.shared_account_id, { review, request }),
  }
}
export function absent(error: unknown) {
  return error instanceof ReadError && error.definite && error.status === 404
}
function effects(state: Account["state"]) {
  return {
    paused: Object.fromEntries(Object.entries(state.members).map(([id, m]) => [id, m.paused])),
    supervised: "supervised" in state ? state.supervised : null,
    restore_hold: state.restore_hold,
  }
}
export function checkResult(receipt: ControlReceipt, current: Account, reviewed: Account) {
  assertMatch(
    identical(current.config, reviewed.config) && identical(current.request, reviewed.request)
  )
  if (current.version !== receipt.version) {
    // A changed result cannot have the pre-command version as its successor.
    assertMatch(current.version !== receipt.reviewed_version)
    return
  }
  const pending = reviewed.state.pending
  const suppressed =
    pending?.order.side === "BUY" &&
    ((receipt.action === "pause" && receipt.member === pending.member) ||
      (receipt.outcome === "committed" &&
        (receipt.action === "supervise" || receipt.action === "unsupervise")))
  assertMatch(identical(current.state.pending, suppressed ? null : pending))
  const actual = effects(current.state)
  assertMatch(
    identical(actual.paused, receipt.paused) &&
      actual.supervised === receipt.supervised &&
      actual.restore_hold === receipt.restore_hold
  )
}
export async function control(run: Account, action: Control, member?: string) {
  const body = { shared_account_id: run.shared_account_id, version: run.version }
  const expected = effects(run.state)
  let data: ControlReceipt
  if (action === "pause" || action === "resume") {
    assertMatch(member && run.config.members[member])
    expected.paused[member] = action === "pause"
    const command = action === "pause" ? jointPause : jointResume
    data = (await command({ ...policy(), body: { ...body, member } })).data
  } else {
    const command = {
      supervise: jointSupervise,
      unsupervise: jointUnsupervise,
      release: jointRelease,
    }[action]
    if (action === "release") expected.restore_hold = false
    else if (expected.supervised !== (action === "supervise")) {
      expected.supervised = action === "supervise"
      for (const id of Object.keys(expected.paused)) expected.paused[id] = true
    }
    data = (await command({ ...policy(), body })).data
  }
  const pending = run.state.pending
  const cancelsBuy =
    pending && pending.order.side === "BUY" && action === "pause" && member === pending.member
  const changed = !!cancelsBuy || !identical(expected, effects(run.state))
  assertMatch(
    data.shared_account_id === body.shared_account_id &&
      data.action === action &&
      data.member === (member ?? null) &&
      data.reviewed_version === body.version &&
      (data.version !== body.version) === changed &&
      (data.outcome === "committed") === changed &&
      identical(data.paused, expected.paused) &&
      data.restore_hold === expected.restore_hold &&
      data.supervised === expected.supervised
  )
  if (data.current) checkResult(data, verifiedAccount(data.current, body.shared_account_id), run)
  return data
}
export async function step(input: Step) {
  const { data } = await jointStep({
    ...policy(undefined, 55000),
    body: { ...input, compact: true },
  })
  assertMatch(
    input.step_id === data.step_id &&
      data.shared_account_id === input.shared_account_id &&
      (!data.current || data.current.shared_account_id === input.shared_account_id)
  )
  return data
}

export const invalidTape = (error: unknown) => error instanceof ReadError && error.field === "tape"
