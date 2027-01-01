import { useLayoutEffect, useRef, useState } from "react"
import { activityFile, civil, sameActivity, seconds } from "@/domain/activity"
import { differenceText, scaled } from "@/domain/amounts"
import { download } from "@/platform/format/download"
import type { useAccount } from "./use-connections"

type Facts = ReturnType<typeof useAccount>
export function contributions(facts: Facts, asset: string, shares: string) {
  const past = facts.historyRetained ? undefined : facts.past
  const legs = past?.trades?.filter((leg) => leg.asset === asset) ?? []
  const sums = { manual: 0n, copy: 0n, outside: 0n, unknown: 0n, fees: 0n, sold: 0n }
  const reductions = { manual: 0n, copy: 0n }
  for (const leg of legs) {
    if (!leg.receipt) {
      if (leg.side === "BUY" && leg.state === "CONFIRMED" && leg.transaction)
        sums[leg.outside ? "outside" : "unknown"] += scaled(leg.shares)
      continue
    }
    if (leg.side === "BUY") sums[leg.receipt.origin] += scaled(leg.shares)
    else {
      sums.sold += scaled(leg.shares)
      reductions[leg.receipt.origin] += scaled(leg.shares)
    }
    sums.fees += scaled(leg.receipt.fee)
  }
  if (!sums.manual && !sums.copy && !sums.sold && !sums.outside && !sums.unknown) return null
  const difference = scaled(shares) - sums.manual - sums.copy - sums.outside
  const sold = legs.filter((l) => l.side === "SELL")
  const linked =
    past?.signer_covered &&
    facts.held?.coverage === "complete" &&
    legs.every((l) => l.state === "CONFIRMED" && l.transaction) &&
    new Set(legs.flatMap((l) => (l.receipt ? [l.receipt.execution] : []))).size <= 1 &&
    difference + sums.sold === sums.unknown &&
    sold.every((leg) => {
      const link = leg.receipt
      if (!link?.opening || !link.run) return false
      const group = legs.filter((l) => l.receipt?.opening === link.opening)
      return (
        group.some((l) => l.side === "BUY" && l.receipt?.intent === link.opening) &&
        group.every(
          (l) =>
            !!l.receipt &&
            l.receipt.run === link.run &&
            (link.origin === "manual"
              ? l.receipt.origin === "manual"
              : l.receipt.origin === "copy" &&
                l.receipt.draft === link.draft &&
                l.receipt.revision === link.revision &&
                l.receipt.leader === link.leader)
        ) &&
        group.reduce((sum, l) => sum + (l.side === "BUY" ? 1n : -1n) * scaled(l.shares), 0n) >= 0n
      )
    })
  return {
    manualBuys: differenceText(sums.manual),
    copyBuys: differenceText(sums.copy),
    outsideBuys: differenceText(sums.outside),
    feesPusd: differenceText(sums.fees),
    sales: differenceText(sums.sold),
    remaining: linked
      ? {
          manual: differenceText(sums.manual - reductions.manual),
          copy: differenceText(sums.copy - reductions.copy),
          outside: differenceText(sums.outside),
          unknown: differenceText(sums.unknown),
        }
      : null,
    signerObserved: past?.observed,
    unresolved: linked
      ? null
      : !past?.signer_covered
        ? "Partial signer history. Remaining shares unresolved."
        : sold.length || difference < 0n
          ? "Sales or other reductions may have changed these lots. Remaining shares unresolved."
          : differenceText(difference) + " shares above verified buys have unknown origin.",
  }
}
type PositionView = "open" | "redeemable" | "closed"
export type Inventory = PositionView | "activity"
export function useStatementSelection(through?: string) {
  const [{ position, history }, setSelection] = useState<{
    position: PositionView
    history?: "activity" | "trades"
  }>({ position: "open", history: "activity" })
  function choose(view: Inventory | "trades") {
    setSelection(
      view === "activity" || view === "trades" ? { position, history: view } : { position: view }
    )
  }
  return { view: history ?? position, position, choose, editor: usePeriodDates(through) }
}
type Read = NonNullable<ReturnType<typeof useAccount>["period"]>
type Evidence = Awaited<ReturnType<Read>>
// Only editable UTC boundaries and the editor mode survive temporary revalidation.
export function usePeriodDates(through?: string) {
  const limit = through ? Math.floor(Date.parse(through) / 1000) + 1 : undefined
  const [dates, setDates] = useState<{ start: string; end: string }>()
  const [custom, setCustom] = useState(false)
  if (!dates && limit) setDates({ start: civil(limit - 86400), end: civil(limit) })
  return { dates, setDates, custom, setCustom }
}

export function useStatementPeriod(
  editor: ReturnType<typeof usePeriodDates>,
  through: string | undefined,
  snapshot: string | undefined,
  read: Read | undefined,
  inReport: boolean
) {
  const [query, filter] = useState<string>()
  const search = (query ?? "").trim().toLowerCase()
  const limit = through ? Math.floor(Date.parse(through) / 1000) + 1 : undefined
  const { dates } = editor
  const { start = "", end = "" } = dates ?? {}
  const a = seconds(start),
    b = seconds(end)
  const valid =
    Number.isSafeInteger(a) &&
    Number.isSafeInteger(b) &&
    a > 0 &&
    limit !== undefined &&
    b <= limit &&
    b > a &&
    b - a <= 31 * 86400 &&
    search.length <= 64
  const [review, show] = useState<Evidence>()
  const [message, say] = useState("")
  const [busy, wait] = useState(false)
  const pending = useRef<AbortController | null>(null)
  // Keep the chosen UTC boundaries when history advances. Only the evidence expires.
  const scope = JSON.stringify([snapshot, !!read, start, end, search])
  const [last, remember] = useState({ scope, snapshot })
  if (last.scope !== scope) {
    remember({ scope, snapshot })
    show(undefined)
    say(
      !review && !busy
        ? ""
        : last.snapshot !== snapshot
          ? "Wallet history changed. Review the period again."
          : "Dates or filter changed. Review the period again."
    )
    wait(false)
  }
  useLayoutEffect(() => () => pending.current?.abort(), [scope, inReport])
  if (!inReport && busy) {
    wait(false)
    say("")
  }
  useLayoutEffect(() => {
    if (!review) return
    const timeout = setTimeout(
      () => {
        show(undefined)
        say("The observation expired. Review the same period again.")
      },
      Math.max(0, review.until - performance.now())
    )
    return () => clearTimeout(timeout)
  }, [review])
  async function fetchPeriod(format?: "csv" | "json") {
    if (!inReport || !read || !valid || busy) return
    const controller = new AbortController()
    pending.current = controller
    const { signal } = controller
    wait(true)
    say("Checking access and activity…")
    try {
      const latest = await read(a, b, search, signal)
      signal.throwIfAborted()
      if (!format) {
        show(latest)
        say("")
        return
      }
      if (!review || review.until <= performance.now() || !sameActivity(latest.data, review.data)) {
        show(undefined)
        say("Activity or coverage changed. Review the period again.")
        return
      }
      const file = activityFile(review.data, format)
      signal.throwIfAborted()
      if (Math.min(latest.until, review.until) <= performance.now()) throw Error()
      download(file, "polysia-activity." + format)
      say("Private file prepared. Keep it safe after removing the account.")
    } catch {
      if (!signal.aborted) {
        show(undefined)
        say(
          (format ? "No file created." : "Period unavailable.") +
            " Check access and refresh history, or choose a shorter period."
        )
      }
    } finally {
      if (!signal.aborted) wait(false)
    }
  }
  return { query, filter, valid, busy, message, review, fetchPeriod }
}
