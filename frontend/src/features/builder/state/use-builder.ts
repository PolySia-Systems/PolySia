import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { workspaceQuery, readBack, publishDraft } from "@/platform/workspace/query"
import { useAction, refused } from "@/platform/workspace/action"
import { amounts, matches, type Draft, type Plan } from "@/domain/strategy"
import {
  assess,
  describe,
  save,
  confirmed,
  type Proposal,
  type Saved,
  type Assessment,
} from "../data/requests"

function blank({ budget_usd, entry_usd, policy }: Plan): Draft {
  return {
    id: crypto.randomUUID(),
    revision: 0,
    name: "",
    address: "",
    budget_usd,
    entry_usd,
    policy,
  }
}
function edit({ id, revision, name, address, budget_usd, entry_usd, policy }: Saved): Draft {
  return { id, revision, name, address, budget_usd, entry_usd, policy }
}
function selectRecords(w: import("@/platform/workspace/query").ResearchWorkspace) {
  return {
    drafts: w.drafts,
    preferences: w.preferences,
    wallets: w.selections
      .filter((r) => r.family === "predictions")
      .map(({ address, name, visible }) => ({ address, name, visible })),
  }
}
export function useBuilder(picks: string[]) {
  const client = useQueryClient()
  const records = useQuery({ ...workspaceQuery, select: selectRecords })
  const { preferences, wallets, drafts } = records.data!
  const [base, setBase] = useState(() => blank(preferences))
  const [input, setInput] = useState<Draft>(base)
  const [proposal, setProposal] = useState<Proposal>()
  const [result, setResult] = useState<Assessment>()
  const [message, setMessage] = useState("")
  const [unresolved, setUnresolved] = useState<Proposal>()
  const [retryAllowed, setRetryAllowed] = useState(false)
  const [discard, setDiscard] = useState<Draft>()
  const [receipt, setReceipt] = useState<Saved>()
  const current = drafts.find((d) => d.id === input.id)
  const different = current && current.revision !== base.revision
  const dirty = !matches(input, base)
  const plan = amounts(input)
  const addresses = picks.length ? picks : input.address ? [input.address] : []
  const assessment =
    result &&
    plan &&
    result.policy === plan.policy &&
    result.budget_usd === plan.budget_usd &&
    result.entry_usd === plan.entry_usd &&
    result.results.length === addresses.length &&
    result.results.every((r, i) => r.address === addresses[i])
      ? result
      : undefined
  const selected = wallets.find((w) => w.address === input.address)
  const assessRequest = useAction(assess)
  const previewRequest = useAction(describe)
  function reset(value: Draft) {
    assessRequest.clear()
    previewRequest.clear()
    setBase(value)
    setInput(value)
    setProposal(undefined)
    setDiscard(undefined)
    setUnresolved(undefined)
    setReceipt(undefined)
    setRetryAllowed(false)
    setMessage("")
  }
  function change(
    update: Partial<Pick<Draft, "budget_usd" | "entry_usd" | "name" | "address" | "policy">>
  ) {
    previewRequest.clear()
    write.clear()
    check.clear()
    setInput({ ...input, ...update })
    setProposal(undefined)
    setReceipt(undefined)
    setMessage("")
    if ("budget_usd" in update || "entry_usd" in update || "policy" in update) {
      assessRequest.clear()
      setResult(undefined)
    }
  }
  function open(value?: Saved) {
    const next = value ? edit(value) : blank(preferences)
    if (dirty || unresolved) {
      setDiscard(next)
      return
    }
    check.clear()
    write.clear()
    reset(next)
  }
  function accept(value: Saved, interrupted: boolean) {
    reset(edit(value))
    setReceipt(value)
    setMessage(
      interrupted
        ? "The save reply was unverified. Readback found the exact inactive draft. No retry needed."
        : "Inactive draft saved. This save started no run."
    )
  }
  async function verify(intent: Proposal, conflict = false) {
    setRetryAllowed(false)
    setUnresolved(intent)
    setMessage(
      conflict
        ? "Revision conflict. Checking the current draft…"
        : "Save unconfirmed. Checking this draft ID…"
    )
    try {
      const snapshot = await readBack(client)
      const value = snapshot.drafts.find((d) => d.id === intent.input.id)
      if (value && confirmed(intent, value)) {
        accept(value, true)
        return
      }
      if (
        !conflict &&
        ((!value && intent.input.revision === 0) || (value && matches(value, base)))
      ) {
        setRetryAllowed(true)
        setMessage(
          "Readback found no matching change yet. The first request may still complete. Check again or retry this same draft ID and revision."
        )
      } else {
        setMessage(
          "Revision conflict. Your input is retained. Review the saved version before discarding edits."
        )
      }
    } catch {
      setMessage(
        "Save still unconfirmed. Check the connection and read back this draft before retrying."
      )
    }
  }
  const check = useAction((intent: Proposal) => verify(intent))
  const write = useAction(async (intent: Proposal) => {
    let saved: Saved
    try {
      saved = await save(intent)
    } catch (error) {
      if (refused(error)) {
        if (error instanceof Error && "status" in error && error.status === 409) {
          await verify(intent, true)
          return
        }
        throw error
      }
      await verify(intent)
      return
    }
    const published = await publishDraft(client, saved)
    if (published && confirmed(intent, published)) accept(published, false)
    else await verify(intent, true)
  })
  const busy =
    write.isPending || assessRequest.isPending || previewRequest.isPending || check.isPending
  const locked = busy || !!unresolved || !!discard
  const protect = dirty || write.isPending || !!unresolved
  useEffect(() => {
    if (!protect) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [protect])
  return {
    addresses,
    input,
    plan,
    selected,
    preferences,
    wallets,
    drafts,
    current,
    different,
    dirty,
    busy,
    locked,
    proposal,
    assessment,
    message,
    unresolved,
    retryAllowed,
    discard,
    receipt,
    change,
    open,
    canSave: !!proposal && !!selected && !different && !locked && (input.revision === 0 || dirty),
    checking: assessRequest.isPending,
    previewing: previewRequest.isPending,
    saving: write.isPending,
    readError: records.error,
    assessError: assessRequest.error,
    previewError: previewRequest.error,
    writeError: write.error,
    checkError: check.error,
    async assess() {
      if (!plan || !addresses.length || locked) return
      const data = await assessRequest.run({ addresses, plan })
      if (data) setResult(data)
    },
    async preview() {
      if (!plan || !input.address || !input.name.trim() || locked) return
      setProposal(undefined)
      const data = await previewRequest.run({ ...input, ...plan, name: input.name.trim() })
      if (data) setProposal(data)
    },
    submit: () => proposal && !locked && selected && !different && write.run(proposal),
    recheck: () => unresolved && !busy && check.run(unresolved),
    retry: () => retryAllowed && unresolved && !busy && write.run(unresolved),
    keep: () => setDiscard(undefined),
    discardChanges: () => {
      if (discard) {
        check.clear()
        write.clear()
        reset(discard)
      }
    },
  }
}
export type BuilderState = ReturnType<typeof useBuilder>
