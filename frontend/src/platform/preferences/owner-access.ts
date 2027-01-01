import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { QueryClient, useQueryClient } from "@tanstack/react-query"
import {
  useSession,
  lockThisTab,
  endSession,
  exitWorkspace,
  useSessionList,
  type SessionItem,
} from "./session"
import { useScreenOptions, type Topic } from "./privacy"
import { useProfile } from "./profile"

export function createOwnerClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        staleTime: 0,
      },
    },
  })
}

export function useSessionBoundary() {
  const session = useSession()
  const client = useQueryClient()
  useLayoutEffect(() => {
    if (session.target && !session.active) client.clear()
  }, [session, client])
  return session
}

export function useOwnerAccess() {
  const { target, active, expires } = useSession()
  const owner = useProfile(target)
  const { options, update, saved } = useScreenOptions(active, target)
  const [closing, close] = useState(false)
  const [soon, warn] = useState(false)
  const [notice, show] = useState<{ topic: Topic; message: string }>()
  const post = useCallback(
    (topic: Topic, message: string) => {
      if (options[topic]) show({ topic, message })
    },
    [options]
  )
  useEffect(() => {
    if (!notice) return
    const handle = window.setTimeout(() => show(undefined), 7000)
    return () => window.clearTimeout(handle)
  }, [notice])
  const closingRef = useRef(false)
  const lock = useCallback(() => {
    if (!active || closingRef.current) return
    closingRef.current = true
    close(true)
    void lockThisTab()
  }, [active])
  useEffect(() => {
    if (!active || !expires) return
    const deadline = expires
    const interval = Number(options.idle) * 60000
    const warning = window.setTimeout(() => warn(true), Math.max(0, expires - Date.now() - 300000))
    let last = Date.now()
    let stamp = performance.now()
    let timer: number
    function check(event?: Event) {
      clearTimeout(timer)
      const now = Date.now()
      const mono = performance.now()
      const elapsed = Math.max(now - last, mono - stamp)
      if (now >= deadline || (interval && (now < last || elapsed >= interval))) {
        lock()
        return
      }
      if (event?.isTrusted && !document.hidden && event.type !== "visibilitychange") {
        stamp = mono
        last = now
      }
      if (interval)
        timer = window.setTimeout(check, Math.max(1, interval - Math.max(now - last, mono - stamp)))
    }
    const events = ["keydown", "pointerdown", "wheel", "pointermove", "visibilitychange"]
    for (const name of events)
      document.addEventListener(name, check, { capture: true, passive: true })
    window.addEventListener("pageshow", check)
    check()
    return () => {
      clearTimeout(timer)
      clearTimeout(warning)
      for (const name of events) document.removeEventListener(name, check, true)
      window.removeEventListener("pageshow", check)
    }
  }, [active, expires, lock, options.idle])
  return {
    owner,
    options,
    update,
    lock,
    saved,
    expires,
    post,
    closing,
    notice: notice && options[notice.topic] ? notice : undefined,
    expiring: soon && options.expiry,
  }
}

function label(session: SessionItem) {
  return (session.current ? "This tab" : "Session") + " · " + session.reference.slice(-6)
}

export function useSessionReview(post?: (topic: Topic, message: string) => void) {
  const list = useSessionList()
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

  return {
    items,
    busy,
    message,
    target,
    end,
    refresh: list.refetch,
    review: (item?: SessionItem | "all") => select(item),
    reviewOthers: () => select({ others: items?.filter((item) => !item.current) ?? [] }),
  }
}
