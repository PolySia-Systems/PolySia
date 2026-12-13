import { useMutation } from "@tanstack/react-query"
import { useRef, useState } from "react"
export { refused } from "@/platform/transport/read"
import { connected } from "@/platform/transport/read"

// Never let an offline first dispatch turn into a queued action on reconnect.
export function useAction<I, O>(execute: (input: I) => Promise<O>) {
  const active = useRef(false)
  const [blocked, setBlocked] = useState<Error>()
  const { mutateAsync, isPending, error, reset } = useMutation({
    mutationFn: execute,
    networkMode: "always",
    gcTime: 0,
    retry: false,
  })
  async function run(input: I) {
    if (active.current) return
    try {
      connected()
    } catch {
      setBlocked(new Error("Offline. Nothing sent. Reconnect and try again."))
      return
    }
    active.current = true
    setBlocked(undefined)
    try {
      return await mutateAsync(input)
    } catch {
      return
    } finally {
      active.current = false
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
