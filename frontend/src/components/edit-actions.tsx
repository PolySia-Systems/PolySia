import { useLayoutEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
type Editor = {
  error: Error | null | undefined
  message: string
  current: { revision: number }
  base: { revision: number }
  busy: boolean
  conflict: boolean
  changed: boolean
  discard: boolean
  overlapping: string[]
  pending?: { retry: boolean; value: { revision: number } }
  rebase: (keep: boolean) => void
  keep: () => void
  reset: () => void
  check: () => void
  retry: () => void
  ask: () => void
}
export function EditActions({
  state: s,
  title,
  valid = true,
  labels,
  afterDiscard,
}: {
  state: Editor
  afterDiscard: (form: HTMLFormElement) => void
  title: string
  valid?: boolean
  labels?: Record<string, string>
}) {
  const keep = useRef<HTMLButtonElement>(null)
  const ask = useRef<HTMLButtonElement>(null)
  const restore = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    if (s.discard) {
      keep.current?.focus()
      restore.current = () => ask.current?.focus()
    } else {
      restore.current?.()
      restore.current = null
    }
  }, [s.discard])
  return (
    <div className="grid gap-3 text-sm">
      {s.error && <Alert>{s.error.message} Your input is retained.</Alert>}
      {s.message && (
        <Alert tone="status" className="mb-0">
          {s.message}
        </Alert>
      )}
      {s.conflict && !s.pending && (
        <Alert>
          Revision {s.current.revision} is saved. Your edit started at revision {s.base.revision}.
          Unrelated saved changes will be preserved.
          {s.overlapping.length ? (
            <>
              <p>
                Both edits changed {s.overlapping.map((key) => labels?.[key] ?? key).join(", ")}.
              </p>
              <Button
                type="button"
                disabled={s.busy}
                variant="outline"
                onClick={() => s.rebase(true)}
              >
                Keep my conflicting fields
              </Button>
              <Button
                type="button"
                disabled={s.busy}
                variant="outline"
                onClick={() => s.rebase(false)}
              >
                Use saved conflicting fields
              </Button>
            </>
          ) : (
            <Button
              type="button"
              disabled={s.busy}
              variant="outline"
              onClick={() => s.rebase(true)}
            >
              Combine independent changes
            </Button>
          )}
        </Alert>
      )}
      {s.discard ? (
        <Alert>
          Discard this edit and use the current saved record?
          <Button ref={keep} type="button" onClick={s.keep}>
            Keep editing
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={(event) => {
              const form = event.currentTarget.form
              if (form) restore.current = () => afterDiscard(form)
              s.reset()
            }}
          >
            Confirm discard
          </Button>
        </Alert>
      ) : (
        <div className="flex items-center flex-wrap gap-2">
          {s.pending ? (
            <Button data-reconcile="" type="button" disabled={s.busy} onClick={s.check}>
              Check saved values
            </Button>
          ) : (
            <Button
              type="submit"

              disabled={s.busy || s.conflict || !s.changed || !valid}
            >
              {s.busy ? "Checking…" : title}
            </Button>
          )}
          {s.pending?.retry && s.current.revision === s.pending.value.revision && (
            <Button type="button" disabled={s.busy} onClick={s.retry}>
              Retry identical edit
            </Button>
          )}
          {s.changed && !s.pending && (
            <Button ref={ask} type="button" disabled={s.busy} variant="ghost" onClick={s.ask}>
              Discard changes
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
