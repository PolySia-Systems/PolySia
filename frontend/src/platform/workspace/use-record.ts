import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useAction, readbackConflict, useProtect } from "@/platform/workspace/action"
import { workspaceQuery, readBack, type ResearchWorkspace } from "@/platform/workspace/query"
import { compareEdit } from "@/domain/edits"

const selections = (w: ResearchWorkspace) => w.selections
export function useSaved(enabled = true) {
  return useQuery({ ...workspaceQuery, enabled, select: selections })
}

export function useRecord<T extends { revision: number; receipt?: string }>(
  current: T,
  fields: readonly (keyof T)[],
  send: (input: T, command: string) => Promise<T | void>,
  select: (data: ResearchWorkspace) => { current: T | undefined; previous?: T },
  read?: () => Promise<{ current: T; previous?: T }>
) {
  const client = useQueryClient()
  const [edit, setEdit] = useState<{ base: T; typed: T }>()
  const [message, setMessage] = useState("")
  const [pending, setPending] = useState<{
    value: T
    command: string
    conflict: boolean
    retry: boolean
  }>()
  const [discard, setDiscard] = useState(false)
  const input = edit?.typed ?? current,
    base = edit?.base ?? current
  const {
    merged,
    overlapping,
    edited,
    changed: changedFields,
  } = compareEdit(base, input, current, fields)
  const conflict = !!edit && current.revision !== base.revision
  const changed = conflict ? edited : changedFields.length > 0
  const action = useAction(async ({ value, check }: { value: T; check: boolean }) => {
    const command = pending?.command ?? crypto.randomUUID()
    let interrupted = check,
      denied = pending?.conflict ?? false
    let verified: T | void = undefined
    if (!check) {
      try {
        verified = await send(value, command)
      } catch (error) {
        if (readbackConflict(error)) denied = true
        interrupted = true
      }
    }
    setPending({ value, command, conflict: denied, retry: false })
    setMessage(
      denied ? "Revision conflict. Loading the saved values…" : "Checking the saved record…"
    )
    try {
      const { current: actual, previous } = verified
        ? { current: verified, previous: undefined }
        : read
          ? await read()
          : select(await readBack(client))
      if (!actual || actual.revision < value.revision) throw new Error()
      const same = fields.every((key) => actual[key] === value[key])
      if (actual.revision === value.revision) {
        setPending({ value, command, conflict: denied, retry: !denied })
        setMessage(
          denied
            ? "Conflict. Check the current revision again."
            : "No matching change yet. The earlier request may still complete. Check again or retry these exact values on the same revision."
        )
        return
      }
      setPending(undefined)
      if (interrupted && "receipt" in value) {
        const receipt = [actual, previous].find(
          (entry) =>
            entry?.revision === value.revision + 1 &&
            entry.receipt === command &&
            fields.every((key) => entry[key] === value[key])
        )
        if (receipt) {
          if (same) setEdit(undefined)
          setMessage(
            (same ? "Matching values found. " : "") +
              "Your request was confirmed at revision " +
              receipt.revision +
              "." +
              (receipt === actual ? "" : " A later edit is saved.") +
              (same ? "" : " Review both versions before changing your draft.")
          )
          return
        }
        if (same) {
          setMessage(
            "Matching values found. The original request cannot be identified. Review the saved revision before discarding your draft."
          )
          return
        }
      }
      if (same) {
        setEdit(undefined)
        setMessage(
          (denied
            ? "Conflict. Another write left matching values. "
            : interrupted
              ? "Matching values found. The original request cannot be identified. "
              : "Saved. ") +
            "Confirmed revision " +
            actual.revision +
            "."
        )
      } else
        setMessage(
          (denied ? "Revision conflict. " : "The saved values differ. ") +
            "Review the saved record before continuing."
        )
    } catch {
      setMessage(
        (denied ? "Conflict. " : "Save unconfirmed. ") + "Keep this tab open and check again."
      )
    }
  })
  const busy = action.isPending
  const dirty = changed || !!pending
  useProtect(dirty || busy)
  function reset() {
    if (busy) return
    setEdit(undefined)
    setDiscard(false)
    if (!pending) {
      setMessage("")
      action.clear()
    }
  }
  return {
    input,
    current,
    base,
    conflict,
    dirty,
    changed,
    changedFields,
    busy,
    pending,
    discard,
    message,
    overlapping,
    error: action.error,
    change(value: T) {
      if (!busy && !pending) {
        action.clear()
        setMessage("")
        setEdit({ base, typed: value })
      }
    },
    save(value: T = input) {
      if (changed && !busy && !conflict && !pending && !discard)
        return action.run({ value, check: false })
    },
    check() {
      if (pending && !busy) return action.run({ value: pending.value, check: true })
    },
    retry() {
      if (pending?.retry && current.revision === pending.value.revision && !busy)
        return action.run({ value: pending.value, check: false })
    },
    keep() {
      setDiscard(false)
    },
    ask() {
      setDiscard(true)
    },
    reset,
    rebase(useMine: boolean) {
      if (busy || pending) return
      const typed = { ...merged }
      if (!useMine)
        for (const key of fields) if (overlapping.includes(String(key))) typed[key] = current[key]
      const remaining = compareEdit(current, typed, current, fields).changed.length > 0
      setEdit(remaining ? { typed, base: current } : undefined)
      setMessage(
        remaining
          ? "Review the combined values before saving."
          : "Using saved values. No changes to save."
      )
      action.clear()
    },
  }
}
