import { useState, useEffect, useContext, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { dollars, exact, unit } from "@/domain/amounts"
import { section } from "@/platform/workspace/connections"
import { ApprovalReference, useDirectory, useCurrent } from "@/platform/workspace/use-directory"
import { refused, useAction } from "@/platform/workspace/action"
import {
  activate,
  allocation,
  decision,
  resolveDecision,
  type AllocationRequest,
  type AllocationReview,
} from "../data/allocation"
import type { Saved } from "../data/requests"

const valid = /^\d{1,7}(?:\.\d{1,6})?$/
type Picked = { saved: Saved; weight: string; separate?: boolean }
function assess(
  picks: Picked[],
  account: { wallet: string; signer: string },
  cap: string,
  fees: string,
  automatic: boolean
) {
  const maximum = dollars(cap)
  if (!maximum)
    return "Enter a joint limit between 0.01 and 1,000,000 pUSD with up to two decimals."
  if (!valid.test(fees) || exact(fees) > exact(cap))
    return "Enter a fee limit within the joint cap."
  if (!picks.length) return
  const leaders = picks.map(({ saved }) => saved.address.toLowerCase())
  if (leaders.some((a) => a === account.wallet || a === account.signer))
    return "You cannot follow this wallet or its signer."
  if (new Set(leaders).size !== picks.length) return "Choose each trading address only once."
  if (
    picks.some(({ weight }) => !valid.test(weight) || exact(weight) === 0n) ||
    picks.reduce((sum, { weight }) => sum + exact(weight), 0n) !== 100n * unit
  )
    return "Enter a positive weight for each leader totaling 100%."
  for (const { saved, weight } of picks) {
    if (saved.rules?.account_usd && exact(cap) > exact(saved.rules.account_usd)) {
      return (
        "Lower the joint cap to " +
        saved.rules.account_usd +
        " pUSD or less for " +
        saved.name +
        "."
      )
    }
    if (
      !automatic &&
      (saved.policy !== "hold_to_resolution" || saved.rules?.stop_loss || saved.rules?.take_profit)
    )
      return (
        saved.name +
        " requires a monitored exit route. Review automatic copy or choose hold to resolution without exit triggers."
      )
    if (saved.sizing && saved.sizing.mode !== "fixed")
      return saved.name + " requires a hard quantity bound. Choose a fixed amount."
    const cents = (maximum.cents * exact(weight)) / (100n * unit)
    if (!cents || cents > dollars(saved.budget_usd)!.cents)
      return "Choose a positive allocation within the saved budget for " + saved.name + "."
  }
}

export function useAllocation(saved: Saved | undefined, drafts: Saved[], suggested?: string) {
  const directory = useDirectory()
  const [wallet, choose] = useState(suggested ?? "")
  const [picks, select] = useState<Picked[]>(saved ? [{ saved, weight: "100" }] : [])
  const [cap, limit] = useState(saved?.budget_usd ?? "")
  const [fees, setFees] = useState("")
  const [monitor, authorize] = useState("")
  const [exitMode, setExitMode] = useState("")
  const [turnover, setTurnover] = useState("")
  const [saleScope, allowSales] = useState("")
  const [request, freeze] = useState<AllocationRequest>()
  const [present, online] = useState(navigator.onLine)
  useEffect(() => {
    function offline() {
      authorize("")
      freeze(undefined)
      choose("")
      online(false)
    }
    const restored = () => online(true)
    window.addEventListener("offline", offline)
    window.addEventListener("online", restored)
    return () => {
      window.removeEventListener("offline", offline)
      window.removeEventListener("online", restored)
    }
  }, [])
  const scope =
    present && !directory.isError && !directory.isPaused && directory.data?.mode === "provider"
      ? directory.data
      : undefined
  const choices = scope?.accounts.filter((a) => a.status === "readable" && !a.paused) ?? []
  const selected = choices.find((a) => a.wallet === wallet)
  const current = useCurrent(selected?.deadline)
  const row = current ? selected : undefined
  const subject =
    row && scope
      ? {
          wallet: row.wallet,
          session: row.session,
          revision: row.revision,
          lifetime: scope.lifetime,
        }
      : undefined
  const journal = useContext(ApprovalReference)!
  const book = !!row && !!scope?.order_reviews?.includes(row.wallet)
  const receiptOnly = !!row && !!scope?.receipt_only?.includes(row.wallet)
  const result = useQuery({
    queryKey: ["account-section", "allocation-result", subject, book],
    queryFn: ({ signal }) => decision(subject!, signal),
    enabled: !!subject && !!scope?.order_reviews,
    gcTime: 0,
    retry: false,
  })
  const record = subject && !result.isError && !result.isPaused ? result.data : undefined
  const key = record?.key
  const pending = useSyncExternalStore(journal.subscribe, () => (key ? journal.current(key) : null))
  const accepted = record?.data.accepted
  useEffect(() => {
    if (key && pending && accepted?.request === pending) journal.resolve(key, pending)
  }, [accepted, key, pending, journal])
  const changed = picks.some(
    ({ saved: s }) =>
      !drafts.some(
        (d) =>
          d.id === s.id &&
          d.terms_id === s.terms_id &&
          d.revision === s.revision &&
          d.address === s.address
      )
  )
  const candidate = scope?.signing.find(
    (s) => s.wallet === row?.wallet && s.session === row?.session
  )
  const signing = useCurrent(candidate?.deadline) ? candidate : undefined
  const scopeId = JSON.stringify([subject, signing?.writer, signing?.expires_ms])
  const [selectedLive, selectLive] = useState("")
  const capable = scope?.execution === "live"
  const live = capable && !!subject && selectedLive === scopeId
  if (selectedLive && !live) selectLive("")
  const automatic = !!subject && monitor === scopeId && picks.length > 0
  const manualSales = !!subject && !saved && saleScope === scopeId
  const reductions =
    manualSales ||
    picks.some(
      ({ saved }) =>
        saved.policy !== "hold_to_resolution" || saved.rules?.stop_loss || saved.rules?.take_profit
    )
  const canReduce = !!subject && (book || receiptOnly) && reductions && (!saved || automatic)
  const corrective = canReduce && exitMode === scopeId
  if (exitMode && !corrective) setExitMode("")
  const mismatch =
    live &&
    (!signing ||
      (saved ? !signing.automatic : !signing.manual) ||
      (reductions && !signing.reductions))
  const reason =
    corrective &&
    (!valid.test(turnover) ||
      exact(turnover) <= 0n ||
      (live && signing && exact(turnover) > exact(signing.maximum)))
      ? "Enter a positive cumulative turnover within the signer limit."
      : mismatch
        ? "Use Connect for Live in Accounts and include the selected actions."
        : live && saved && !automatic
          ? "Choose automatic copy to review this leader."
          : changed
            ? "Saved terms changed. Reopen the current drafts."
            : row
              ? assess(picks, row, cap, fees, automatic)
              : undefined
  const grouped = automatic && picks.some((pick) => pick.separate)
  let anchor = picks[0]?.saved.id
  const groups: Record<string, string> = {}
  for (const { saved, separate } of picks) {
    if (separate) anchor = saved.id
    groups[saved.id] = anchor
  }
  if (monitor && !automatic) authorize("")
  if (saleScope && !manualSales) allowSales("")
  const plan =
    subject && !reason
      ? {
          subject,
          ...(live ? { live: true as const } : {}),
          ...(live && automatic && signing?.future ? { future: true as const } : {}),
          maximum: dollars(cap)!.value,
          ...(corrective ? { exit_turnover: turnover } : {}),
          fees,
          ...(automatic ? { automatic: true as const } : {}),
          ...(reductions ? { reductions: true as const } : {}),
          ...(grouped ? { groups } : {}),
          members: picks.map(({ saved: d, weight }) => ({
            draft: d.id,
            revision: d.revision,
            terms: d.terms_id,
            leader: d.address,
            weight,
          })),
        }
      : undefined
  // Only an explicit review of these exact inputs can start a private read.
  const frozen =
    request && plan && JSON.stringify(request) === JSON.stringify(plan) ? request : undefined
  if (request && !frozen) freeze(undefined)
  const review = useQuery({
    queryKey: ["allocation-review", frozen, scopeId, scope?.restriction],
    queryFn: async ({ signal }) => {
      if (!frozen || !row) throw new Error("Check current access.")
      const receipt = await allocation(frozen, signal)
      const limit = receipt.permission
      if (
        frozen.live &&
        limit &&
        (!signing ||
          limit.writer !== signing.writer ||
          limit.expires_ms !== signing.expires_ms ||
          limit.entries !== signing.entries ||
          exact(limit.per_order) > exact(signing.per_order) ||
          exact(frozen.maximum) > exact(signing.maximum) ||
          exact(frozen.fees) > exact(signing.fees))
      )
        throw new Error("Signer changed. Check this wallet in Accounts.")
      if (receipt.replaces) await result.refetch()
      const cash = await section({ ...frozen.subject, section: "funds" }, signal, row.expires)
      return { receipt, cash }
    },
    enabled: !!frozen,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const fresh = useCurrent(review.data?.cash.validUntil)
  const retiring = review.data?.receipt.replaces
  // The directory and decision receipt are scoped to this read session. After
  // reconnecting, only the server's locked review can identify a retired session.
  // Never import its receipt or treat an unavailable current decision as empty.
  const eligible =
    book && !receiptOnly
      ? !!retiring &&
        retiring.mandate === accepted?.review.permission?.mandate &&
        (record?.data.control === "paused" || record?.data.control === "expired")
      : record?.data.control === "unverified" && accepted === null && (!receiptOnly || !!retiring)
  const [submitted, mark] = useState<AllocationReview>()
  const [outcome, resolved] = useState<Awaited<ReturnType<typeof resolveDecision>>>()
  const resolve = useAction(async () => {
    if (!subject || !key || !pending || journal.current(key) !== pending) return
    const data = await resolveDecision(subject, pending)
    freeze(undefined)
    resolved(data)
    await Promise.all([result.refetch(), directory.refetch()])
    journal.resolve(key, pending)
  })
  const cash = review.data?.cash
  const canConfirm =
    !!key &&
    pending === "" &&
    !result.isFetching &&
    eligible &&
    !!frozen &&
    fresh &&
    !review.isError &&
    !review.isFetching &&
    !review.isPaused &&
    !!review.data?.receipt.permission &&
    submitted !== review.data.receipt &&
    cash?.closed_only === false &&
    !!cash.source &&
    (!cash.coverage_hold || (cash.coverage_hold === "approvals" && !!retiring?.lots))
  const confirm = useAction(async (receipt: AllocationReview) => {
    if (
      !canConfirm ||
      !frozen ||
      receipt !== review.data?.receipt ||
      submitted === receipt ||
      !key ||
      !eligible ||
      result.isFetching
    )
      throw new Error("Review this account again.")
    const request = crypto.randomUUID()
    if (!journal.begin(key, request)) throw new Error("Check the original mandate.")
    resolved(undefined)
    mark(receipt)
    try {
      await activate(receipt, request)
    } catch (error) {
      if (refused(error)) journal.resolve(key, request)
      throw error
    } finally {
      await Promise.all([result.refetch(), directory.refetch()])
    }
  })
  function edit(update: () => void) {
    freeze(undefined)
    update()
  }
  return {
    directory,
    capable,
    signing,
    restriction: scope?.restriction,
    live,
    selectLive: (enabled: boolean) => edit(() => selectLive(enabled ? scopeId : "")),
    confirm,
    attempted: submitted && submitted === review.data?.receipt,
    rejected: refused(confirm.error),
    book,
    receiptOnly,
    result,
    receipt: record?.data,
    unresolved: !!pending && pending !== accepted?.request,
    resolve,
    outcome: outcome && outcome.subject.session === row?.session ? outcome : undefined,
    eligible,
    canConfirm,
    choices,
    row,
    wallet,
    picks,
    cap,
    fees,
    reason,
    automatic,
    groups,
    monitor: (enabled: boolean) => edit(() => authorize(enabled ? scopeId : "")),
    canReduce,
    corrective,
    turnover,
    exitOnly: (enabled: boolean) =>
      edit(() => {
        setExitMode(enabled ? scopeId : "")
        setTurnover("")
      }),
    changeTurnover: (value: string) => edit(() => setTurnover(value)),
    manualSales,
    allowSales: (enabled: boolean) => edit(() => allowSales(enabled ? scopeId : "")),
    plan,
    choose: (value: string) => edit(() => choose(value)),
    update: (next: Picked[]) => edit(() => select(next)),
    limit: (value: string) => edit(() => limit(value)),
    charge: (value: string) => edit(() => setFees(value)),
    check: () => (frozen ? void review.refetch({ cancelRefetch: false }) : freeze(plan)),
    reading: review.isFetching,
    failed: !!frozen && (review.isError || review.isPaused),
    stale: !!frozen && !!review.data && !fresh,
    evidence:
      frozen && !review.isError && !review.isFetching && !review.isPaused && fresh
        ? review.data
        : undefined,
  }
}
export type { Saved }
