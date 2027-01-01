import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { refused, useAction } from "@/platform/workspace/action"
import { ApprovalReference, refreshAttention } from "@/platform/workspace/use-directory"
import { orderEligibility } from "./order-eligibility"
import * as api from "../data/orders"
export type { Subject, OrderTerms } from "../data/orders"
const id = () => crypto.randomUUID()

export function useOrders(subject: api.Subject) {
  const client = useQueryClient()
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
  const [opening, setOpening] = useState("")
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
  const previous = useRef<api.OrderBook | undefined>(undefined)
  // Both control responses and worker updates can change which receipts verify origin.
  const observe = useCallback(
    (current: api.OrderBook) => {
      const prior = previous.current
      previous.current = current
      if (prior && api.postingsChanged(prior, current))
        return client.resetQueries({
          queryKey: ["account-section", { ...current.subject, section: "history" }],
        })
    },
    [client]
  )
  useEffect(() => {
    if (book) void observe(book)
  }, [book, observe])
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
    book?.restriction,
    book?.exit_turnover,
    book?.exit_coverage,
    book?.stopped,
    book?.members,
    book?.manual,
    book?.manual_sales,
    book?.assets,
    book?.records.map((r) => [r.intent, r.status, r.opening, r.fills]),
    book?.lots,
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
        ("opening" in input
          ? input.opening === opening && input.maximum_fee === maximum && book.manual_sales
          : !opening && input.maximum === maximum) &&
        input.asset === (asset || book.assets[0]))
      ? approved
      : undefined
  const eligibility =
    book && !read.error ? orderEligibility(book, unknown, asset, opening) : undefined
  function permitted(instruction: api.OrderRequest["instruction"]) {
    if (!book || !eligibility) return false
    if ("draft" in instruction)
      return (
        eligibility.canIncrease &&
        !book.automatic &&
        book.members.some(
          (m) => m.draft === instruction.draft && m.terms === instruction.terms && !m.held
        )
      )
    if (
      !book.manual ||
      instruction.wallet !== subject.wallet ||
      instruction.asset !== eligibility.selected ||
      !size ||
      !price ||
      !maximum ||
      instruction.nominal !== size ||
      instruction.limit !== price
    )
      return false
    return "opening" in instruction
      ? eligibility.canSell &&
          instruction.opening === opening &&
          instruction.maximum_fee === maximum
      : eligibility.canIncrease && !opening && instruction.maximum === maximum
  }
  const review = useAction(async (instruction: api.OrderRequest["instruction"]) => {
    if (!book || !key || reference.current(key) !== "" || !permitted(instruction))
      throw new Error("Check the original approval before reviewing another order.")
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
    if (!book || read.error) throw new Error("Order evidence unavailable.")
    if ("body" in command) {
      if (
        command !== proposal ||
        review.isPending ||
        command.body.mandate !== book.mandate ||
        !permitted(command.body.instruction) ||
        book.members.some((member) => member.draft === command.result.member && member.held)
      )
        throw new Error("Review changed.")
    } else {
      const current = command.subject
      if (
        current.wallet !== subject.wallet ||
        current.session !== subject.session ||
        current.revision !== subject.revision ||
        current.lifetime !== subject.lifetime ||
        command.mandate !== book.mandate
      )
        throw new Error("Account changed.")
      if (command.action === "retire") {
        if (!unknown || command.intent !== unknown || resolved) throw new Error("Intent changed.")
      } else if (command.action === "cancel" || command.action === "reconcile") {
        const row = book.records.find((r) => r.intent === command.intent)
        if (
          !row ||
          (command.action === "cancel"
            ? book.receipt_only ||
              command.control !== book.revision ||
              row.status !== "reserved" ||
              row.unit !== "pUSD"
            : ["reserved", "withheld"].includes(row.status) ||
              command.resolves !== row.disputed_report?.reference)
        )
          throw new Error("Check the original order.")
      } else if (book.stopped || book.receipt_only || command.revision !== book.revision) {
        throw new Error("Check the current mandate.")
      }
    }
    discard()
    const intent = "body" in command ? command.body.intent : ""
    if (intent && (!key || !reference.begin(key, intent)))
      throw new Error("Cannot preserve approval reference. Nothing sent.")
    try {
      const result = await api.commit(command)
      if ("action" in command && command.action === "reconcile") await observe(result)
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
      await Promise.all([
        read.refetch(),
        refreshAttention(client),
        client.resetQueries({ queryKey: ["account-section", { ...subject, section: "funds" }] }),
      ])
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
    opening,
    setOpening,
    asset,
    setAsset,
    proposal,
    discard,
    unknown,
    retired,
    eligibility: commit.isPending || review.isPending ? undefined : eligibility,
    denied: !unknown && refused(commit.error),
    hold: api.orderHold(review.error),
    book,
    review,
    commit,
  }
}
