import { useFollowerPair } from "./use-closed"
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRecord } from "@/platform/workspace/use-record"
import { workspaceQuery, publishPreferences, disputedPreferences } from "@/platform/workspace/query"
import { saveOptions, type Options } from "@/platform/workspace/options"
import {
  preset,
  layoutKey,
  historyReading,
  type TableLayout,
  type Question,
} from "../model/columns"
import { useRetainedHistory } from "./use-profile"
import type { Observation } from "../data/standing"
function selection(record?: Options) {
  const saved = record?.preferences.discovery_layout?.predictions_advanced
  return { revision: record?.revision ?? 0, key: layoutKey(preset("personal", saved)) }
}
function decode(key: string): TableLayout {
  return JSON.parse(key)
}
export function useColumns(
  addresses: string[],
  active: string | undefined,
  standings: Observation[]
) {
  const pair = useFollowerPair(addresses)
  const retained = [
    useRetainedHistory(active),
    useRetainedHistory(addresses[0]),
    useRetainedHistory(addresses[1]),
    useRetainedHistory(addresses[2]),
  ]
  for (const data of retained)
    if (data)
      pair.results.set(data.address, {
        ...pair.results.get(data.address),
        leader_curve: historyReading(data),
      })
  for (const data of standings) {
    const e = data.projection
    if (
      e?.discovery &&
      e.family === "predictions" &&
      e.category === "overall" &&
      e.period === "all" &&
      !e.stale &&
      e.pnl !== null
    )
      pair.results.set(data.address, {
        ...pair.results.get(data.address),
        realized: {
          value: e.pnl,
          unit: "USDC",
          revision: e.discovery.revision,
          detail: "Separate all-time standing · " + e.standing_observed_at,
        },
      })
  }
  const client = useQueryClient()
  const records = useQuery({ ...workspaceQuery, enabled: false })
  const now = records.data
  const editor = useRecord(
    selection(now),
    ["key"],
    async ({ revision, key }) => {
      if (!now || disputedPreferences(client) || revision !== now.revision)
        throw new Error("Check saved settings.")
      const { preferences, period } = now
      const layout = { ...preferences.discovery_layout, predictions_advanced: decode(key) }
      const result = await saveOptions(
        { revision, period, preferences: { ...preferences, discovery_layout: layout } },
        now
      )
      return selection(publishPreferences(client, result))
    },
    selection
  )
  const [question, choose] = useState<Question>("personal")
  const [open, setOpen] = useState(false)
  const personal = decode(editor.current.key)
  const applied = preset(question, personal)
  const staged = decode(editor.input.key)
  const blocked = !now || disputedPreferences(client)
  const change = (input: TableLayout) => editor.change({ ...editor.input, key: layoutKey(input) })
  function close() {
    if (editor.busy || editor.pending) return
    editor.reset()
    setOpen(false)
  }
  return {
    pair,
    // Scope the table and both inspectors together. The original Shadow
    // comparison remains available when switching back to My copy.
    results:
      question === "study"
        ? undefined
        : question === "dated"
          ? new Map<string, never>()
          : pair.results,
    question,
    choose,
    applied,
    staged,
    personal,
    open,
    editor,
    blocked,
    change,
    close,
    refresh: () => records.refetch(),
    customize() {
      if (!editor.dirty) change(applied)
      setOpen(true)
    },
    apply() {
      if (editor.busy || editor.pending || editor.conflict || blocked) return
      if (!editor.changed) {
        choose("personal")
        close()
        return
      }
      choose("personal")
      return editor.save()
    },
  }
}
export type Columns = ReturnType<typeof useColumns>
