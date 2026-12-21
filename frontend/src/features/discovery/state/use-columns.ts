import { useFollowerPair } from "./use-closed"
import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRecord } from "@/platform/workspace/use-record"
import { workspaceQuery, publishPreferences, disputedPreferences } from "@/platform/workspace/query"
import { saveOptions, type Options } from "@/platform/workspace/options"
import { preset, layoutKey, type TableLayout, type Question } from "../model/columns"
function selection(record?: Options) {
  const saved = record?.preferences.discovery_layout?.predictions_advanced
  return { revision: record?.revision ?? 0, key: layoutKey(preset("personal", saved)) }
}
function decode(key: string): TableLayout {
  return JSON.parse(key)
}
export function useColumns(addresses: string[]) {
  const pair = useFollowerPair(addresses)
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
