import { useLayoutEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useAction } from "@/platform/workspace/action"
import * as api from "../data/orders"
export type { Subject, OrderTerms } from "../data/orders"
const id = () => crypto.randomUUID()
export function useOrders(subject: api.Subject) {
  const read = useQuery({
    queryKey: ["account-section", "orders", subject],
    queryFn: ({ signal }) => api.inspect(subject, signal),
    gcTime: 0,
    retry: false,
    refetchInterval: 3000,
  })
  const [size, setSize] = useState("")
  const [price, setPrice] = useState("")
  const [maximum, setMaximum] = useState("")
  const [asset, setAsset] = useState("")
  const generation = useRef(0)
  const [approved, show] = useState<Awaited<ReturnType<typeof api.prepare>>>()
  function discard() {
    generation.current++
    show(undefined)
  }
  const [unknown, setUnknown] = useState("")
  const book = read.data
  const scope = JSON.stringify([
    subject.wallet,
    subject.session,
    subject.revision,
    subject.lifetime,
    book?.mandate,
    book?.run,
    book?.revision,
    book?.ready,
    book?.paused,
    book?.stopped,
    book?.members,
    book?.manual,
    book?.assets,
    !!read.error,
  ])
  useLayoutEffect(() => {
    discard()
    return () => {
      generation.current++
    }
  }, [scope])
  const input = approved?.body.instruction
  const proposal =
    input &&
    ("draft" in input
      ? book?.members.some((m) => m.draft === input.draft && m.terms === input.terms && !m.held)
      : book?.manual &&
        input.wallet === subject.wallet &&
        input.nominal === size &&
        input.limit === price &&
        input.maximum === maximum &&
        input.asset === (asset || book.assets[0]))
      ? approved
      : undefined
  const review = useAction(async (instruction: api.OrderRequest["instruction"]) => {
    if (!book) return
    discard()
    const pending = generation.current
    const result = await api.prepare(book, {
      subject,
      mandate: book.mandate,
      intent: id(),
      instruction,
    })
    if (pending === generation.current) show(result)
  })
  const commit = useAction(async (command: Parameters<typeof api.commit>[0]) => {
    if ("body" in command && command !== proposal) throw new Error("Review changed.")
    discard()
    const intent = "body" in command ? command.body.intent : ""
    if (intent) setUnknown(intent)
    try {
      await api.commit(command)
      setUnknown("")
    } finally {
      await read.refetch()
    }
  })
  return {
    read,
    size,
    setSize,
    price,
    setPrice,
    maximum,
    setMaximum,
    asset,
    setAsset,
    proposal,
    discard,
    unknown,
    book,
    review,
    commit,
  }
}
