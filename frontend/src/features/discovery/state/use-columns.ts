import { useFollowerPair } from "./use-closed"
import { useMemo, useState } from "react"
import type { Board } from "../model/markets"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRecord } from "@/platform/workspace/use-record"
import { workspaceQuery, publishPreferences, disputedPreferences } from "@/platform/workspace/query"
import { optionSnapshot, saveOptions, type Options } from "@/platform/workspace/options"
import {
  orderHeld,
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
  return {
    revision: record?.revision ?? 0,
    receipt: record?.command,
    key: layoutKey(preset("personal", saved)),
  }
}
function decode(key: string): TableLayout {
  return JSON.parse(key)
}
export function useColumns(
  addresses: string[],
  active: string | undefined,
  standings: Observation[],
  recorded: boolean,
  board?: Board
) {
  const pair = useFollowerPair(addresses, board?.family)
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
    async ({ revision, key }, command) => {
      if (!now || disputedPreferences(client) || revision !== now.revision)
        throw new Error("Check saved settings.")
      const { preferences, period } = now
      const layout = { ...preferences.discovery_layout, predictions_advanced: decode(key) }
      const result = await saveOptions(
        { revision, period, preferences: { ...preferences, discovery_layout: layout } },
        now,
        command
      )
      return selection(publishPreferences(client, result))
    },
    (data) => optionSnapshot(data, selection)
  )
  const [chosen, setQuestion] = useState<Question>()
  const [ordering, setOrdering] = useState<Pick<TableLayout, "sort" | "descending">>()
  const question =
    chosen ?? (now?.preferences.discovery_layout?.predictions_advanced ? "personal" : "overview")
  function choose(q: Question) {
    setQuestion(q)
    setOrdering(undefined)
  }
  const [open, setOpen] = useState(false)
  const personal = decode(editor.current.key)
  // An unconfigured first visit can lead with comparable buyer evidence.
  // Never infer priority from the all-time ranking or override a saved sort.
  const comparable = useMemo(
    () =>
      recorded &&
      board?.discovery?.window.order === "seed" &&
      !orderHeld(board, "priority", new Map()),
    [board, recorded]
  )
  const base = preset(question, personal)
  const initial =
    (question === "all" || question === "overview") && comparable && !base.sort
      ? { sort: "priority" as const, descending: true }
      : undefined
  const applied = { ...base, ...(ordering ?? initial) }
  const staged = decode(editor.input.key)
  const blocked = !now || disputedPreferences(client)
  const change = (input: TableLayout) => editor.change({ ...editor.input, key: layoutKey(input) })
  function close() {
    if (!editor.busy && !editor.pending) editor.reset()
    setOpen(false)
  }
  return {
    pair,
    // Scope the table and both inspectors together. The original Shadow
    // comparison remains available when switching back to Copy results.
    results:
      question === "study"
        ? undefined
        : (question === "all" || question === "overview") && recorded
          ? new Map<string, never>()
          : pair.results,
    question,
    choose,
    applied,
    clearSort: () => setOrdering({ sort: null, descending: true }),
    sortPage(key: NonNullable<TableLayout["sort"]>, descending?: boolean) {
      if (descending !== undefined) {
        setOrdering({ sort: key, descending })
        return
      }
      const current = applied.sort === key
      setOrdering({ sort: current && !applied.descending ? null : key, descending: !current })
    },
    staged,
    personal,
    open,
    editor,
    blocked,
    change,
    close,
    refresh: () => records.refetch(),
    reopen: () => setOpen(true),
    customize(visibleLayout: TableLayout) {
      if (!editor.dirty) change(visibleLayout)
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
export type Columns = ReturnType<typeof useColumns> & { overview?: boolean }
