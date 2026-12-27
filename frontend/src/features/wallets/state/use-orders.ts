import { useState } from "react"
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
  const [proposal, setProposal] = useState<Awaited<ReturnType<typeof api.prepare>>>()
  const [unknown, setUnknown] = useState("")
  const book = read.data
  const review = useAction(async (instruction: api.OrderRequest["instruction"]) => {
    if (!book) return
    setProposal(undefined)
    setProposal(
      await api.prepare(book, { subject, mandate: book.mandate, intent: id(), instruction })
    )
  })
  const commit = useAction(async (command: Parameters<typeof api.commit>[0]) => {
    setProposal(undefined)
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
    setProposal,
    unknown,
    book,
    review,
    commit,
  }
}
