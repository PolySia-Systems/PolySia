import { useMutation } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { connected, refused, ReadError } from "@/platform/transport/client"

export { refused }

// An uncertain delivery still needs readback. Only a verified revision
// conflict rules out this write while requiring the current saved value.
export function readbackConflict(error: unknown) {
  if (!refused(error)) return false
  if (error instanceof ReadError && error.status === 409) return true
  throw error
}

// Never let an offline first dispatch turn into a queued action on reconnect.
export function useAction<I, O>(
  execute: (input: I) => Promise<O>,
  scope: (input: I) => string = () => ""
) {
  const active = useRef(new Set<string>())
  const [blocked, setBlocked] = useState<Error>()
  const { mutateAsync, isPending, error, reset } = useMutation({
    mutationFn: execute,
    networkMode: "always",
    gcTime: 0,
    retry: false,
  })
  async function run(input: I) {
    const key = scope(input)
    if (active.current.has(key)) return
    try {
      connected()
    } catch {
      setBlocked(new Error("Offline. Nothing sent. Reconnect and try again."))
      return
    }
    active.current.add(key)
    setBlocked(undefined)
    try {
      const value = await mutateAsync(input)
      reset()
      return value
    } catch {
      return
    } finally {
      active.current.delete(key)
    }
  }
  return {
    run,
    isPending,
    error: blocked ?? error,
    clear: () => {
      reset()
      setBlocked(undefined)
    },
  }
}
export function useProtect(protect: boolean) {
  useEffect(() => {
    if (!protect) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [protect])
}
