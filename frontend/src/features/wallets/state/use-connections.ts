import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useAction } from "@/platform/workspace/action"
import * as api from "../data/connections"

export function useConnections() {
  const client = useQueryClient()
  const records = useQuery({
    queryKey: ["connections"],
    queryFn: ({ signal }) => api.offers(signal),
    gcTime: 0,
    retry: false,
    refetchInterval: 5000,
  })
  const [id, select] = useState("")
  const scope = records.error ? undefined : records.data
  const row = scope?.accounts.find((a) => a.wallet === id) ?? scope?.accounts[0]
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
    row,
    select,
    busy,
    change,
    failed: action.error,
    denied: api.unsupported(records.error),
    records,
  }
}

export function useSection(scope: string, row: api.Access, section: api.Query["section"]) {
  const query = {
    lifetime: scope,
    revision: String(row.revision),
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
export type { Access } from "../data/connections"
