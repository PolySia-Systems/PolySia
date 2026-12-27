import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useContext, useState, useEffect, useLayoutEffect, useRef } from "react"
import { usePage } from "@/platform/workspace/paging"
import { useAction } from "@/platform/workspace/action"
export { usePublicText as useLocalName } from "@/platform/workspace/action"
import { ActivityRequests, useActivityRead } from "./use-activity"
import { useCurrent, useDirectory } from "@/platform/workspace/use-directory"
import * as api from "@/platform/workspace/connections"

export function useConnections(id: string | null, select: (id: string | null) => void) {
  const client = useQueryClient()
  const records = useDirectory()
  const [, updateRequests] = useContext(ActivityRequests)!
  const [rechecking, setRechecking] = useState(false)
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
  const scope = !present || rechecking || records.error ? undefined : records.data
  useLayoutEffect(() => {
    if (api.unsupported(records.error)) updateRequests([])
    else if (scope)
      updateRequests((previous) => {
        const current = previous.filter(
          ({ subject }) =>
            subject.lifetime === scope.lifetime &&
            scope.accounts.some(
              (a) =>
                a.wallet === subject.wallet &&
                a.revision === subject.revision &&
                a.session === subject.session &&
                a.status === "readable"
            )
        )
        return current.length === previous.length ? previous : current
      })
  }, [scope, records.error, updateRequests])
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
  const [checking, setChecking] = useState(false)
  const [issue, setIssue] = useState("")
  const [existing, setExisting] = useState<string>()
  const attempt = useRef<string | null>(null)
  useLayoutEffect(
    () => () => {
      attempt.current = null
    },
    [id]
  )
  const busy = checking || action.isPending
  async function enroll(key: string, replacing: boolean, delegated: boolean) {
    if (busy || attempt.current || scope?.mode !== "provider" || (replacing && !row)) return
    const operation = crypto.randomUUID()
    attempt.current = operation
    setChecking(true)
    setIssue("")
    setExisting(undefined)
    try {
      let duplicate: string | undefined
      const saved = await api
        .connect(scope.lifetime, operation, key, replacing ? row : undefined, delegated)
        .catch((error: unknown) => {
          duplicate = api.duplicate(error)
          return undefined
        })
      if (attempt.current !== operation) return
      await client.cancelQueries({ queryKey: ["account-section"] })
      client.removeQueries({ queryKey: ["account-section"] })
      const readback = await records.refetch()
      if (attempt.current !== operation) return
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
      attempt.current = null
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
  return {
    scope,
    present,
    row,
    busy,
    enroll,
    issue,
    duplicate: !!existing && row?.operation === existing,
    change,
    failed: action.error,
    clear: () => {
      setIssue("")
      setExisting(undefined)
      action.clear()
    },
    denied: api.unsupported(records.error),
    rechecking,
    proposalFailed: async (error: unknown) => {
      if (!api.scopeLost(error)) return
      setRechecking(true)
      await client.cancelQueries({ queryKey: ["account-section"] })
      client.removeQueries({ queryKey: ["account-section"] })
      // A directory request started before the denial cannot restore access.
      await client.resetQueries({ queryKey: ["connections"] })
      setRechecking(false)
    },
    records,
  }
}

function useSection(
  scope: string,
  row: api.Access,
  section: api.Query["section"],
  enabled: boolean,
  page?: api.Query["page"],
  more?: api.Query["more"]
) {
  const query = {
    lifetime: scope,
    revision: row.revision,
    session: row.session,
    wallet: row.wallet,
    section,
    ...(page ? { page } : {}),
    ...(more ? { more } : {}),
  }
  return useQuery({
    enabled,
    queryKey: ["account-section", query, row.signer, row.operation, row.expires],
    queryFn: ({ signal }) => api.section(query, signal, row.expires),
    gcTime: 0,
    retry: false,
    refetchInterval: more ? false : 15000,
    refetchOnWindowFocus: !more,
  })
}
export function useAccount(lifetime: string, row: api.Access, enabled: boolean, exercise = false) {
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
  const activity = useActivityRead(
    { wallet: row.wallet, session: row.session, lifetime, revision: row.revision },
    enabled && exercise
  )
  const blocked = [
    funds,
    positions,
    history,
    ...(page ? [archive] : []),
    ...(more ? [continuation] : []),
    ...(exercise ? [activity] : []),
  ].some((r) => api.scopeLost(r.error))
  const [attempt, retry] = useState(0)
  const [returned, setReturned] = useState(false)
  const stalePage =
    (page && api.pageConflict(archive.error)) || (more && api.pageConflict(continuation.error))
  const first = more?.feed === "trades" || page ? history.refetch : positions.refetch
  useEffect(() => {
    if (!enabled || !blocked) return
    let active = true
    async function check() {
      const directory = { queryKey: ["connections"] }
      const subject = { lifetime, wallet: row.wallet, session: row.session, revision: row.revision }
      await client.cancelQueries({ queryKey: ["account-section", subject] })
      if (!active) return
      await client.cancelQueries(directory)
      if (!active) return
      await client.refetchQueries(directory, { throwOnError: true })
      if (!active || !stalePage) return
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
  return {
    activity,
    blocked: enabled && blocked,
    retryAccess: () => retry((n) => n + 1),
    returned,
    cash: latest(funds, freshFunds),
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
