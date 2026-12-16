import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState, useEffect } from "react"
import { useAction } from "@/platform/workspace/action"
import * as api from "../data/connections"

export function useConnections(id: string) {
  const client = useQueryClient()
  const records = useQuery({
    queryKey: ["connections"],
    queryFn: ({ signal }) => api.offers(signal),
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
  })
  const [present, setPresent] = useState(navigator.onLine)
  const [clock, tick] = useState(() => Date.now())
  useEffect(() => {
    function clear() {
      setPresent(false)
      void client.cancelQueries({ queryKey: ["account-section"] })
      client.removeQueries({ queryKey: ["account-section"] })
    }
    function reconnect() {
      setPresent(true)
    }
    const timer = setInterval(() => tick(Date.now()), 1000)
    window.addEventListener("offline", clear)
    window.addEventListener("online", reconnect)
    return () => {
      clearInterval(timer)
      window.removeEventListener("offline", clear)
      window.removeEventListener("online", reconnect)
    }
  }, [client])
  const scope = !present || records.error ? undefined : records.data
  const selected = id ? scope?.accounts.find((a) => a.wallet === id) : scope?.accounts[0]
  const row =
    selected &&
    selected.status !== "pending" &&
    selected.status !== "revoking" &&
    clock >= Date.parse(selected.expires)
      ? { ...selected, status: "expired" as const }
      : selected
  const action = useAction(api.decide)
  const [checking, setChecking] = useState(false)
  const busy = checking || action.isPending
  async function change(kind: api.Decision["action"]) {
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
      })
      await records.refetch()
    } finally {
      setChecking(false)
    }
  }
  return {
    scope,
    clock,
    present,
    row,
    busy,
    change,
    failed: action.error,
    denied: api.unsupported(records.error),
    records,
  }
}

function useSection(scope: string, row: api.Access, section: api.Query["section"]) {
  const query = {
    lifetime: scope,
    revision: row.revision,
    session: row.session,
    wallet: row.wallet,
    section,
  }
  return useQuery({
    queryKey: ["account-section", query],
    queryFn: ({ signal }) => api.section(query, signal),
    gcTime: 0,
    retry: false,
    refetchInterval: 15000,
  })
}
export function useAccount(lifetime: string, row: api.Access, clock: number) {
  const client = useQueryClient()
  const funds = useSection(lifetime, row, "funds")
  const positions = useSection(lifetime, row, "positions")
  const history = useSection(lifetime, row, "history")
  const blocked = [funds, positions, history].some((r) => api.scopeLost(r.error))
  useEffect(() => {
    if (blocked) {
      void client.cancelQueries({ queryKey: ["account-section"] })
      void client.invalidateQueries({ queryKey: ["connections"] })
    }
  }, [blocked, client])
  function latest(query: typeof funds) {
    if (query.error || !query.data || blocked) return
    const age = Math.max(clock, query.dataUpdatedAt) - Date.parse(query.data.observed)
    if (age >= 0 && age < 30000) return query.data
  }
  return {
    blocked,
    cash: latest(funds),
    held: latest(positions),
    past: latest(history),
    waiting: funds.isPending,
    reading: positions.isPending,
    checking: history.isPending,
  }
}
export type { Access } from "../data/connections"
