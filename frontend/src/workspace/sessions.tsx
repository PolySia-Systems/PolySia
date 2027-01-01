import { useNotice } from "./privacy"
import { useState } from "react"
import { LogOut, RefreshCw, ShieldCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  endSession,
  exitWorkspace,
  useSessionList,
  type SessionItem,
} from "@/platform/preferences/session"

function label(session: SessionItem) {
  return (session.current ? "This tab" : "Session") + " · " + session.reference.slice(-6)
}

export function SessionControls() {
  const list = useSessionList()
  const post = useNotice()
  const [selected, select] = useState<SessionItem | "all" | { others: SessionItem[] }>()
  const [busy, working] = useState(false)
  const [message, notify] = useState("")
  const items = list.isError ? undefined : list.data
  const target =
    selected === "all"
      ? "all"
      : selected && "others" in selected
        ? selected
        : items?.find((s) => s.reference === selected?.reference && s.current === selected?.current)

  async function end() {
    if (!target || busy) return
    working(true)
    notify("")
    try {
      if (target === "all") {
        await exitWorkspace()
        return
      }
      if ("others" in target) {
        for (const item of target.others) await endSession(item)
        notify("Reviewed sessions ended. Any newer sign-ins remain active.")
        post?.("events", "Reviewed sessions ended. This tab remains signed in.")
        return
      }
      await endSession(target)
      if (!target.current) {
        notify("Ended " + label(target) + ".")
        post?.("events", "Another session ended. This tab remains signed in.")
      }
    } catch {
      notify(
        target !== "all" && "others" in target
          ? "Some sessions may have ended. Check the refreshed list."
          : "Sign-out unconfirmed. Refresh the list before trying again."
      )
    } finally {
      if (target !== "all" && ("others" in target || !target.current)) await list.refetch()
      select(undefined)
      working(false)
    }
  }

  return (
    <section aria-label="Owner sessions" className="grid gap-3 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2">
          <ShieldCheck aria-hidden className="size-4 text-primary" />
          Active sessions
        </h3>
        <Button
          size="icon"
          variant="ghost"
          aria-label="Refresh sessions"
          disabled={busy || list.isFetching}
          onClick={() => {
            select(undefined)
            notify("")
            void list.refetch()
          }}
        >
          <RefreshCw aria-hidden />
        </Button>
      </div>
      <p className="text-caption text-muted-foreground">
        Owner access on this installation. Signing out leaves orders, holds and automated runs
        unchanged.
      </p>
      {list.isError && (
        <p role="alert">Cannot verify sessions. Check the connection and refresh.</p>
      )}
      {list.isPending && <p role="status">Checking access…</p>}
      {items?.map((s) => (
        <div key={s.reference} className="flex flex-wrap gap-1 items-center justify-between">
          <div>
            <b>{label(s)}</b>
            <p className="text-caption text-muted-foreground">
              {s.age_seconds < 60 ? "Under a minute" : Math.floor(s.age_seconds / 60) + " min"} at
              last check
            </p>
          </div>
          <Button
            variant="outline"
            aria-label={s.current ? "Sign out of this tab" : "End " + label(s)}
            disabled={busy || list.isFetching}
            onClick={() => select(s)}
          >
            {s.current ? "Sign out" : "End"}
          </Button>
        </div>
      ))}
      {items && items.length > 1 && (
        <Button
          variant="outline"
          disabled={busy || list.isFetching}
          onClick={() => select({ others: items.filter((item) => !item.current) })}
        >
          Sign out other sessions
        </Button>
      )}
      <Button
        variant="outline"
        disabled={busy}
        aria-label="Sign out of all workspace sessions"
        onClick={() => select("all")}
      >
        <LogOut aria-hidden />
        Sign out of all sessions
      </Button>
      {target && (
        <div
          className="grid gap-2 rounded-control border p-3"
          role="group"
          aria-label="Confirm session scope"
        >
          <strong>
            {target === "all"
              ? "Sign out of every session, including this tab?"
              : "others" in target
                ? "End these other sessions only? " + target.others.map(label).join(", ")
                : target.current
                  ? "Sign out of this tab only?"
                  : "End " + label(target) + " only?"}
          </strong>
          <div className="flex gap-2 flex-wrap">
            <Button variant="outline" disabled={busy} onClick={() => select(undefined)}>
              Cancel
            </Button>
            <Button
              disabled={busy || (target !== "all" && list.isFetching)}
              onClick={() => void end()}
            >
              {busy ? "Signing out…" : "Confirm sign-out"}
            </Button>
          </div>
        </div>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  )
}
