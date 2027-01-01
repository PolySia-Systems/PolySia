import { useQueryClient } from "@tanstack/react-query"
import { useState, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react"
import { reviewedActivity } from "@/domain/activity"
import { usePage } from "@/platform/workspace/paging"
import { useAction } from "@/platform/workspace/action"
export { usePublicText as useLocalName } from "@/platform/workspace/action"
import { useCurrent, useDirectory, useSection } from "@/platform/workspace/use-directory"
import * as api from "@/platform/workspace/connections"
export { useCurrent }

// Keep the panel ticket in the authenticated workspace when private views unmount.
// Only non-secret request metadata lives here. Never restart a pending action on remount.
export function useAccessHandoff(id: string | null) {
  const [checking, setChecking] = useState(false)
  const [issue, setIssue] = useState("")
  const [existing, setExisting] = useState<string>()
  const attemptRef = useRef<string | null>(null)
  useLayoutEffect(
    () => () => {
      attemptRef.current = null
    },
    [id]
  )
  const [pending, setPending] = useState<{
    ticket: api.ConnectionTicket
    plan: api.ConnectionPlan
    deadline: number
    cancelUntil: number
  }>()
  const [notice, explain] = useState("")
  const [readCode, setReadCode] = useState<string>()
  return {
    checking,
    setChecking,
    issue,
    setIssue,
    existing,
    setExisting,
    attemptRef,
    pending,
    setPending,
    notice,
    explain,
    readCode,
    setReadCode,
  }
}
export type Handoff = ReturnType<typeof useAccessHandoff>

export function useConnections(
  id: string | null,
  select: (id: string | null) => void,
  handoff: Handoff
) {
  const client = useQueryClient()
  const records = useDirectory()
  const [present, setPresent] = useState(navigator.onLine)
  useEffect(() => {
    function clear() {
      setPresent(false)
      void client.cancelQueries({ queryKey: ["account-section"] })
      client.removeQueries({ queryKey: ["account-section"] })
    }
    function reconnect() {
      setPresent(true)
    }
    window.addEventListener("offline", clear)
    window.addEventListener("online", reconnect)
    return () => {
      window.removeEventListener("offline", clear)
      window.removeEventListener("online", reconnect)
    }
  }, [client])
  const scope = !present || records.error ? undefined : records.data
  // Only the very first verified directory may offer a default. Once removed,
  // even a returning wallet needs an explicit choice before private reads.
  const selected =
    id === "" && scope?.mode === "isolated"
      ? scope.accounts[0]
      : scope?.accounts.find((a) => a.wallet === id)
  useLayoutEffect(() => {
    if (!scope) return
    if (id === "" && selected) select(selected.wallet)
    else if (id && !selected) select(null)
  }, [scope, selected, id, select])
  const current = useCurrent(selected?.deadline)
  const row =
    selected?.status === "readable" && !current
      ? { ...selected, status: "expired" as const }
      : selected
  const action = useAction(api.decide)
  const {
    checking,
    setChecking,
    issue,
    setIssue,
    existing,
    setExisting,
    attemptRef,
    pending,
    setPending,
    notice,
    explain,
    readCode,
    setReadCode,
  } = handoff
  const waiting = useCurrent(pending?.deadline)
  // Finish conservatively from submission. Keep cancellation for the entire
  // possible server window, including time spent waiting for the request.
  const cancellable = useCurrent(pending?.cancelUntil)
  useEffect(() => {
    if (!pending || cancellable || checking) return
    setPending(undefined)
    explain("Request window ended. Check account status before requesting a new connection.")
  }, [checking, pending, cancellable, setPending, explain])
  const prepared = scope?.signing.find(
    (s) => s.session === row?.session && s.wallet === row?.wallet
  )
  const currentSigner = useCurrent(prepared?.deadline)
  const busy = checking || action.isPending
  const matches =
    pending &&
    scope?.execution === "live" &&
    pending.plan.lifetime === scope.lifetime &&
    pending.plan.replace?.session === row?.session &&
    pending.plan.replace?.revision === row?.revision &&
    (!row || (!row.paused && !row.delegation))

  const signerIssue =
    scope?.execution !== "live"
      ? "Signing is unavailable. Check this installation in the launcher."
      : row?.delegation
        ? "Delegated access cannot request a signer. Select a directly owned wallet."
        : row?.paused
          ? "Read access is paused. Resume access before requesting a signer."
          : row && !["readable", "expired"].includes(row.status)
            ? "This connection is ineligible. Renew read access or select another wallet."
            : ""
  async function requestSigner(limits: api.ConnectionPlan["scope"]) {
    if (busy || pending || attemptRef.current) return
    if (signerIssue || scope?.execution !== "live" || (row && limits.wallet !== row.wallet)) {
      explain(signerIssue || "Selection changed. Check the original wallet before continuing.")
      return
    }
    const operation = crypto.randomUUID()
    const lifetime = scope.lifetime
    const plan = {
      operation,
      lifetime,
      scope: limits,
      hours: Math.ceil(limits.minutes / 60),
      ...(row
        ? {
            replace: { lifetime, wallet: row.wallet, session: row.session, revision: row.revision },
          }
        : {}),
    }
    const deadline = performance.now() + 90000
    attemptRef.current = operation
    setChecking(true)
    explain("")
    try {
      const ticket = await api.requestSigner(plan)
      // Selection changes fence publication, but must never orphan cancellation.
      // A single busy handoff serializes requests across panel remounts.
      setPending({ ticket, plan, deadline, cancelUntil: performance.now() + 90000 })
    } catch {
      explain(
        "Request unconfirmed. Check limits, sign-in and worker status. A pending request expires in 90 seconds."
      )
    } finally {
      attemptRef.current = null
      setChecking(false)
    }
  }

  async function resolveSigner(cancel: boolean) {
    if (!pending || busy || attemptRef.current || (!cancel && !(matches && waiting))) return
    const { ticket, plan } = pending
    attemptRef.current = ticket.operation
    setChecking(true)
    explain("")
    try {
      if (cancel) {
        await api.cancelSigner(ticket)
        setPending(undefined)
        explain("Request cancelled. No spending permission granted.")
        return
      }
      const saved = await api.finishSigner(ticket).catch(() => undefined)
      await client.cancelQueries({ queryKey: ["account-section"] })
      client.removeQueries({ queryKey: ["account-section"] })
      const verified = await refreshDirectory()
      if (attemptRef.current !== ticket.operation) return
      const result = verified?.accounts.find(
        (a) => a.operation === ticket.operation && a.status === "readable"
      )
      if (
        !result ||
        verified?.lifetime !== plan.lifetime ||
        result.delegation ||
        result.paused ||
        (saved && (saved.session !== result.session || saved.wallet !== result.wallet)) ||
        (plan.scope.wallet && result.wallet !== plan.scope.wallet) ||
        (row && (row.signer !== result.signer || result.revision <= row.revision))
      ) {
        explain(
          "Connection unconfirmed. Check the launcher and the original wallet. Cancel any pending request before trying again."
        )
        return
      }
      setPending(undefined)
      select(result.wallet)
      explain(
        verified.signing.some((s) => s.session === result.session)
          ? "Check the resolved wallet and signer. Review spending separately in Builder."
          : "Read access confirmed. Signing unavailable. Check the worker and venue restrictions before reconnecting."
      )
    } catch {
      explain(
        "Reply unconfirmed. Verify account status. Unfinished requests expire after 90 seconds."
      )
    } finally {
      attemptRef.current = null
      setChecking(false)
    }
  }
  async function enroll(replacing: boolean, delegated: boolean, hours: number) {
    if (busy || attemptRef.current || scope?.mode !== "provider" || (replacing && !row)) return
    const operation = crypto.randomUUID()
    attemptRef.current = operation
    setChecking(true)
    setIssue("")
    setReadCode(operation.slice(0, 8))
    setExisting(undefined)
    try {
      let duplicate: string | undefined
      const saved = await api
        .connect(scope.lifetime, operation, replacing ? row : undefined, delegated, hours)
        .catch((error: unknown) => {
          duplicate = api.duplicate(error)
          return undefined
        })
      if (attemptRef.current !== operation) return
      await client.cancelQueries({ queryKey: ["account-section"] })
      client.removeQueries({ queryKey: ["account-section"] })
      const readback = await records.refetch()
      if (attemptRef.current !== operation) return
      if (
        !replacing &&
        duplicate &&
        !readback.isError &&
        readback.data?.lifetime === scope.lifetime
      ) {
        const matches = readback.data.accounts.filter((a) => a.operation === duplicate)
        if (matches.length === 1) {
          setExisting(duplicate)
          select(matches[0].wallet)
          return
        }
      }
      const current = readback.data?.accounts.find(
        (a) => a.operation === operation && a.status === "readable"
      )
      if (
        readback.isError ||
        readback.data?.lifetime !== scope.lifetime ||
        !current ||
        (saved && (current.session !== saved.session || current.wallet !== saved.wallet))
      ) {
        setIssue(
          delegated
            ? "Session unconfirmed. Check the owner connection, CLOB scope and expiry at Polymarket. Check this wallet before retrying."
            : "Connection unconfirmed. Check the account list before retrying. Verify the signer and existing access at Polymarket."
        )
        return
      }
      select(current.wallet)
    } finally {
      attemptRef.current = null
      setReadCode(undefined)
      setChecking(false)
    }
  }
  async function change(kind: api.Decision["action"], label?: string) {
    if (!row || !scope || busy) return
    const operation = kind === "connect" ? crypto.randomUUID() : row.operation
    if (!operation) return
    setChecking(true)
    try {
      await client.cancelQueries({ queryKey: ["account-section"] })
      client.removeQueries({ queryKey: ["account-section"] })
      await action.run({
        operation,
        lifetime: scope.lifetime,
        session: row.session,
        wallet: row.wallet,
        revision: row.revision,
        action: kind,
        ...(label ? { label } : {}),
      })
      await records.refetch()
    } finally {
      setChecking(false)
    }
  }
  async function refreshDirectory() {
    const result = await records.refetch({ throwOnError: true })
    return result.isSuccess && result.fetchStatus === "idle" ? result.data : undefined
  }
  async function hidePrivate(checkedDirectory: boolean) {
    if (!row || !scope) return
    const subject = {
      lifetime: scope.lifetime,
      wallet: row.wallet,
      session: row.session,
      revision: row.revision,
    }
    // Even a returning grant needs an explicit choice and fresh sections.
    select(null)
    setChecking(true)
    setIssue("No file downloaded. Private readings hidden. Choose a verified account to continue.")
    client.removeQueries({ queryKey: ["account-section", subject] })
    try {
      if (!checkedDirectory) await records.refetch()
    } finally {
      setChecking(false)
    }
  }
  return {
    scope,
    present,
    refreshDirectory,
    hidePrivate,
    row,
    busy,
    readCode,
    enroll,
    requestSigner,
    signerIssue,
    resolveSigner,
    ticket: pending?.ticket,
    canFinish: !!matches && waiting,
    prepared: currentSigner ? prepared : undefined,
    notice,
    issue,
    duplicate: !!existing && row?.operation === existing,
    change,
    failed: action.error,
    clear: () => {
      setIssue("")
      setExisting(undefined)
      explain("")
      action.clear()
    },
    denied: api.unsupported(records.error),
    records,
  }
}

export function useAccount(
  lifetime: string,
  row: api.Access,
  enabled: boolean,
  access: Pick<ReturnType<typeof useConnections>, "refreshDirectory" | "hidePrivate">
) {
  const client = useQueryClient()
  const funds = useSection(lifetime, row, "funds", enabled)
  const positions = useSection(lifetime, row, "positions", enabled)
  const history = useSection(lifetime, row, "history", enabled)
  const [selected, setPage] = useState<api.Query["page"]>()
  const snapshot = history.data?.activity_window?.snapshot
  const page = selected && selected.snapshot === snapshot ? selected : undefined
  const archive = useSection(lifetime, row, "history", enabled && !!page, page ?? null)
  const [more, readMore] = useState<api.Query["more"]>()
  const continuation = useSection(
    lifetime,
    row,
    more?.feed === "trades" ? "history" : "positions",
    enabled && !!more,
    undefined,
    more
  )
  // A denial invalidates every pending export for this mounted account.
  // Hide its evidence synchronously before any directory retry can finish.
  const [denial] = useState(() => new AbortController())
  const denied = useSyncExternalStore(
    (wake) => {
      denial.signal.addEventListener("abort", wake)
      return () => denial.signal.removeEventListener("abort", wake)
    },
    () => denial.signal.aborted
  )
  const blocked =
    denied ||
    [funds, positions, history, ...(page ? [archive] : []), ...(more ? [continuation] : [])].some(
      (r) => api.scopeLost(r.error)
    )
  const [attempt, retry] = useState(0)
  const handled = useRef(0)
  const [returned, setReturned] = useState(false)
  const stalePage =
    (page && api.pageConflict(archive.error)) || (more && api.pageConflict(continuation.error))
  const first = more?.feed === "trades" || page ? history.refetch : positions.refetch
  useEffect(() => {
    if (!enabled || !blocked || denied) return
    let active = true
    async function check() {
      const directory = { queryKey: ["connections"] }
      const subject = { lifetime, wallet: row.wallet, session: row.session, revision: row.revision }
      await client.cancelQueries({ queryKey: ["account-section", subject] })
      if (!active) return
      await client.cancelQueries(directory)
      if (!active) return
      await client.refetchQueries(directory, { throwOnError: true })
      if (!active || (!stalePage && attempt === handled.current)) return
      const state = client.getQueryState<Awaited<ReturnType<typeof api.offers>>>(directory.queryKey)
      const access = state?.data?.accounts.find((a) => a.wallet === row.wallet)
      if (
        state?.status !== "success" ||
        state.fetchStatus !== "idle" ||
        state.data?.lifetime !== lifetime ||
        access?.status !== "readable" ||
        access.session !== row.session ||
        access.revision !== row.revision ||
        access.operation !== row.operation ||
        access.signer !== row.signer ||
        access.deadline <= performance.now()
      )
        return
      // After an explicit retry, discard every section for this grant. A
      // directory refresh alone cannot make a rejected response trustworthy.
      if (!stalePage) {
        handled.current = attempt
        await client.resetQueries({ queryKey: ["account-section", subject] })
        return
      }
      // The old token keeps private fields hidden until fresh, scoped evidence
      // has arrived. A delayed response cannot select a page on another account.
      const result = await first({ throwOnError: true })
      if (!active || !result.isSuccess || result.fetchStatus !== "idle") return
      setPage(undefined)
      readMore(undefined)
      setReturned(true)
    }
    void check().catch(() => {
      // Remain blocked until the owner retries or the directory changes.
    })
    return () => {
      active = false
    }
  }, [
    blocked,
    denied,
    client,
    enabled,
    stalePage,
    first,
    lifetime,
    row.wallet,
    row.session,
    row.revision,
    row.operation,
    row.signer,
    attempt,
  ])
  const freshFunds = useCurrent(funds.data?.validUntil)
  const freshPositions = useCurrent(positions.data?.validUntil)
  const freshHistory = useCurrent(history.data?.validUntil)
  const freshArchive = useCurrent(archive.data?.validUntil)
  const freshContinuation = useCurrent(continuation.data?.validUntil)
  function latest(query: typeof funds, current: boolean) {
    if (enabled && current && !query.error && !blocked) return query.data
  }
  // Page and period responses can arrive after a grant changes. Both must
  // finish with a fresh directory read before displaying or saving evidence.
  async function checkPrivate<T extends { until: number }>(
    signal: AbortSignal,
    read: (active: AbortSignal) => Promise<T>
  ) {
    const active = AbortSignal.any([signal, denial.signal])
    let checkedDirectory = false
    try {
      active.throwIfAborted()
      const result = await read(active)
      active.throwIfAborted()
      const directory = await access.refreshDirectory()
      checkedDirectory = true
      active.throwIfAborted()
      const until = Math.min(result.until, api.grantDeadline(lifetime, row, directory))
      if (!navigator.onLine || performance.now() >= until) throw Error()
      return { ...result, until }
    } catch (error) {
      if (!signal.aborted && !denial.signal.aborted && api.scopeLost(error)) {
        denial.abort()
        await access.hidePrivate(checkedDirectory)
      }
      throw error
    }
  }
  return {
    signer: row.signer,
    grant: row.operation,
    blocked: enabled && blocked,
    retryAccess: () => retry((n) => n + 1),
    returned,
    cash: latest(funds, freshFunds),
    verifyPage:
      enabled && !blocked && !funds.isPaused && !history.isPaused && !positions.isPaused
        ? (
            section: NonNullable<typeof funds.data>,
            view: "positions" | "activity" | "trades",
            withAttribution: boolean,
            signal: AbortSignal
          ) =>
            checkPrivate(signal, (active) =>
              api.pageEvidence(
                lifetime,
                row,
                section,
                view,
                latest(funds, freshFunds),
                withAttribution ? latest(history, freshHistory) : undefined,
                active
              )
            ).then(({ until }) => until)
        : undefined,
    held: latest(positions, freshPositions),
    more,
    readMore: (next: api.Query["more"]) => {
      setReturned(false)
      readMore(next)
    },
    continued: more ? latest(continuation, freshContinuation) : undefined,
    continuationFailed:
      !!more && !continuation.isPending && (!!continuation.error || !freshContinuation),
    past: enabled && freshHistory && !blocked ? history.data : undefined,
    period:
      enabled && freshHistory && !blocked && !history.error && row.operation && snapshot
        ? async (start: number, end: number, search: string, signal: AbortSignal) => {
            const evidence = history.data
            if (!evidence) throw Error()
            const result = await checkPrivate(signal, (active) =>
              api.period(
                {
                  lifetime,
                  wallet: row.wallet,
                  session: row.session,
                  revision: row.revision,
                  interval: { start, end, search, snapshot, operation: row.operation! },
                },
                active,
                row
              )
            )
            const until = Math.min(evidence.validUntil, result.until)
            if (performance.now() >= until) throw Error()
            return { data: reviewedActivity(result.data, evidence), until }
          }
        : undefined,
    pageIndex: page?.index ?? 0,
    older: page && freshHistory ? latest(archive, freshArchive) : undefined,
    pageFailed: !!page && !archive.isPending && (!!archive.error || !freshArchive),
    readPage: (index: number) => setPage(snapshot && index ? { snapshot, index } : undefined),
    historyRetained: !!history.error && freshHistory && !blocked,
    waiting: funds.isPending,
    reading: positions.isPending,
    checking: history.isPending,
    refreshingFunds: funds.isFetching,
    retryFunds: () => enabled && !blocked && funds.refetch({ cancelRefetch: false }),
    refreshingPositions: positions.isFetching,
    retryPositions: () => enabled && !blocked && positions.refetch({ cancelRefetch: false }),
    refreshingHistory: history.isFetching,
    retryHistory: () => enabled && !blocked && history.refetch({ cancelRefetch: false }),
  }
}
export function useAccountPage<T>(items: T[], size = 8) {
  const paging = usePage(undefined, String(items.length))
  const end = paging.page * size
  return {
    paging,
    next: end < items.length ? String(end) : null,
    rows: items.slice(end - size, end),
  }
}

export type { Access } from "@/platform/workspace/connections"
