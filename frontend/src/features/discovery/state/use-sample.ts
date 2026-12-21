import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useAction, useProtect, refused } from "@/platform/workspace/action"
import { savedSearch, findTraders, type Command } from "../data/board"
import type { Board } from "../model/markets"

export function useSample(visible: boolean) {
  const [advanced, setAdvanced] = useState(false)
  const [sample, setSample] = useState<Board>()
  const [subject, setSubject] = useState<string>()
  const [uncertain, setUncertain] = useState<Command>()
  const [last, setLast] = useState<Awaited<ReturnType<typeof savedSearch>>["data"]>()
  const [limits, setLimits] = useState({ units: 6, cycles: 1 as 1 | 2, minutes: 5 })
  const directory = useQuery({
    enabled: visible && advanced,
    queryKey: ["discovery", "searches"],
    queryFn: ({ signal }) => savedSearch(undefined, signal),
    retry: false,
    refetchOnWindowFocus: false,
  })
  const status =
    directory.data && (!last || directory.data.data.now_ms > last.now_ms)
      ? directory.data.data
      : last
  const acquisition = useAction(async (input: Command | string) => {
    if (typeof input === "string") return savedSearch(input)
    try {
      return await findTraders(input)
    } catch (error) {
      if (!refused(error)) setUncertain(input)
      throw error
    }
  })
  useProtect(acquisition.isPending || !!uncertain)
  async function submit(input: Command | string) {
    if (
      acquisition.isPending ||
      (uncertain && input !== uncertain.reference && input !== uncertain)
    )
      return
    const reply = await acquisition.run(input)
    if (!reply) return
    setLast(reply.data)
    setUncertain(undefined)
    if (reply.board) {
      setSubject((current) => current ?? reply.board?.rows[0]?.address)
      setSample(reply.board)
    }
  }
  return {
    subject,
    setSubject,
    advanced,
    setAdvanced,
    sample,
    status,
    limits,
    setLimits,
    pending: acquisition.isPending || directory.isFetching,
    error: acquisition.error ?? directory.error,
    uncertain,
    check: (reference: string) => submit(reference),
    refresh: directory.refetch,
    scan: () =>
      status &&
      submit({
        lifetime: status.lifetime,
        reference: crypto.randomUUID(),
        action: "start",
        ...limits,
      }),
    change: (action: "stop" | "resume", search: string, generation: number) =>
      status &&
      submit({
        lifetime: status.lifetime,
        reference: crypto.randomUUID(),
        action,
        search,
        generation,
      }),
  }
}
