import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useQuery } from "@tanstack/react-query"
import { refused, useAction } from "@/platform/workspace/action"
import * as api from "../data/orders"
export type { Subject, OrderTerms } from "../data/orders"
const id = () => crypto.randomUUID()
export const ApprovalReference = createContext<{
  subscribe: (listener: () => void) => () => void
  current: (key: string) => string | null
  begin: (key: string, intent: string) => boolean
  resolve: (key: string, intent: string) => void
} | null>(null)

export function useOrders(subject: api.Subject) {
  const reference = useContext(ApprovalReference)!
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
  const [retired, setRetired] = useState("")
  const generation = useRef(0)
  const [reviewed, show] = useState<{
    context: { scope: string }
    result: Awaited<ReturnType<typeof api.prepare>>
  }>()
  function discard() {
    generation.current++
    show(undefined)
  }
  const book = read.data?.book
  const key = read.data?.key
  const unknown = useSyncExternalStore(reference.subscribe, () =>
    key ? reference.current(key) : null
  )
  const resolved = !!unknown && book?.records.some((r) => r.intent === unknown)
  useEffect(() => {
    if (resolved && unknown && key) reference.resolve(key, unknown)
  }, [resolved, unknown, key, reference])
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
    book?.records.length,
    unknown,
    !!read.error,
  ])
  // A return to identical wallet and mandate values still starts a new review.
  const context = useMemo(() => ({ scope }), [scope])
  const approved = reviewed?.context === context ? reviewed.result : undefined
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
    if (!book || !key || reference.current(key) !== "") return
    setRetired("")
    discard()
    const pending = generation.current
    const result = await api.prepare(book, {
      subject,
      mandate: book.mandate,
      intent: id(),
      observed_orders: book.records.length,
      instruction,
    })
    if (pending === generation.current) show({ context, result })
  })
  const commit = useAction(async (command: Parameters<typeof api.commit>[0]) => {
    if ("body" in command && command !== proposal) throw new Error("Review changed.")
    discard()
    const intent = "body" in command ? command.body.intent : ""
    if (intent && (!key || !reference.begin(key, intent)))
      throw new Error("Cannot preserve approval reference. Nothing sent.")
    try {
      const result = await api.commit(command)
      if (
        key &&
        "action" in command &&
        command.action === "retire" &&
        result.refused_intent === command.intent
      ) {
        reference.resolve(key, command.intent)
        setRetired(command.intent)
      }
      return result
    } catch (error) {
      if (key && intent && refused(error)) reference.resolve(key, intent)
      throw error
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
    retired,
    denied: !unknown && refused(commit.error),
    book,
    review,
    commit,
  }
}
