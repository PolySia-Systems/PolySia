import { walletSet } from "@/domain/wallet"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { workspaceQuery, type ResearchWorkspace } from "@/platform/workspace/query"
import { useAction, useProtect, usePublicText } from "@/platform/workspace/action"
import {
  edit,
  initialExample,
  samePlan,
  normalizedRules,
  assessAmounts,
  rangeIssue,
  ruleIssues,
  guidance,
  sameDraftInput,
  type Draft,
  type Plan,
} from "@/domain/strategy"
import type { Target } from "@/domain/target"
import { describe, type Proposal, type Saved } from "../data/requests"
import { assess, type Assessment } from "@/platform/workspace/assessment"
import { useDraftSave } from "./use-draft-save"
import { useExample } from "./use-example"
import { useDecision } from "./use-decision"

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
function selectRecords(w: ResearchWorkspace) {
  const links: Record<string, ResearchWorkspace["linked_runs"]> = {}
  for (const link of w.linked_runs) (links[link.draft_id] ??= []).push(link)
  const predictions = w.selections.filter((s) => s.family === "predictions")
  const byAddress = new Map(predictions.map((w) => [w.address, w]))
  // A unique wallet can still refer to several independently saved strategies.
  const seen = new Set<string>()
  const repeated = new Set<string>()
  for (const { address } of w.drafts) {
    const wallet = address.toLowerCase()
    if (seen.has(wallet)) repeated.add(wallet)
    seen.add(wallet)
  }
  return {
    byAddress,
    repeated,
    identities: walletSet([...byAddress.keys(), ...w.drafts.map((d) => d.address)]),
    drafts: w.drafts,
    links,
    preferences: w.preferences,
    wallets: predictions.map(
      ({ address, name, visible, revision, budget_review, first_budget_review }) => ({
        address,
        name,
        visible,
        revision,
        budget_review,
        first_budget_review,
      })
    ),
  }
}
const fields = ["name", "sizing", "rules", "budget_usd", "entry_usd", "policy", "address"] as const
export function useBuilder(
  zone: string,
  request: Target | undefined,
  reviewing: boolean,
  discover: (wallet?: string) => void,
  active: boolean
) {
  const records = useQuery({ ...workspaceQuery, select: selectRecords })
  const { preferences, wallets, drafts, links, byAddress, identities, repeated } = records.data!
  const [base, setBase] = useState(() => blank(preferences))
  const [input, setInput] = useState<Draft>(base)
  const [percentage, rememberPercentage] = useState("50")
  const [discard, setDiscard] = useState<Draft>()
  const [message, setMessage] = useState("")
  const [receipt, setReceipt] = useState<Saved>()
  const [target, setTarget] = useState({ request, single: "" })
  if (request !== target.request) setTarget({ request, single: request ? "" : input.address })
  const single = target.single
  const addresses = single ? [single] : (request?.picks.map((p) => p.address) ?? [])
  const current = drafts.find((d) => d.id === input.id)
  // A revision number alone cannot establish continuity across a restore.
  const different = current ? !sameDraftInput(current, base) : base.revision > 0
  const dirty = !sameDraftInput(input, base)
  const sizing = input.sizing
  const fixed = (!sizing || sizing.mode === "fixed") && !input.rules
  const validSize =
    sizing?.mode !== "percentage" ||
    (new RegExp(guidance["sizing.percent"].pattern).test(sizing.percent ?? "") &&
      /[1-9]/.test(sizing.percent ?? ""))
  const amounts = assessAmounts(input)
  const plan = amounts.plan
  const ranges = input.rules?.windows?.map(rangeIssue)
  const issues = ruleIssues(input.rules)
  const validRules = !Object.keys(issues).length && !ranges?.some((row) => row.lower || row.upper)
  const [selectedBuy, selectBuy] = useState<"9" | "11">("11")
  const [rulesOpen, setRulesOpen] = useState(false)
  const [riskOpen, setRiskOpen] = useState(false)
  const [pricesOpen, setPricesOpen] = useState(false)
  function correctLimit(
    key:
      | "condition_usd"
      | "outcome_usd"
      | "run_usd"
      | "account_usd"
      | "entry"
      | "copy-ratio"
      | "price_max"
      | "price_min"
      | "order_min_usd"
      | "source_min_usd"
  ) {
    if (key === "entry" || key === "copy-ratio") {
      document.getElementById(key)?.focus()
      return
    }
    setRulesOpen(true)
    if (
      key === "price_min" ||
      key === "price_max" ||
      key === "source_min_usd" ||
      key === "order_min_usd"
    )
      setPricesOpen(true)
    else setRiskOpen(true)
    requestAnimationFrame(() => document.getElementById("rule-" + key)?.focus())
  }
  const [returnToTiming, setReturn] = useState<() => void>()
  function editRules(open: boolean) {
    setRulesOpen(open)
    if (!open) {
      setReturn(undefined)
      setPricesOpen(false)
      setRiskOpen(false)
    }
  }
  const [requested, showExample] = useState(false)
  const exampleVisible =
    requested ||
    !!sizing ||
    !!input.rules ||
    // Reviewing a saved wallet must not dispatch an implicit example request.
    (!input.address &&
      (!request || request.origin === "Rankings") &&
      !!plan &&
      samePlan(plan, initialExample.plan))
  // One comparison candidate may supply a wallet for the illustration.
  // Never silently retarget an edit that already belongs to another wallet.
  const exampleWallet = input.address || (addresses.length === 1 ? addresses[0] : undefined)
  const rules = input.rules && validRules ? normalizedRules(input.rules) : undefined
  const example = useExample(
    active,
    exampleVisible && !different && !records.error && plan && validSize && validRules
      ? {
          ...plan,
          sizing: sizing ?? { mode: "fixed" },
          ...(exampleWallet && { id: input.id, revision: input.revision, address: exampleWallet }),
          ...(rules && { rules }),
        }
      : undefined
  )
  const selected = wallets.find((w) => w.address === input.address)
  const [preview, setPreview] = useState<{
    target: typeof target
    data: Proposal | { input: Draft; terms_id: string; review?: never }
  }>()
  const effects = useDraftSave(
    input,
    records.error ? undefined : drafts,
    preview && preview.data.review !== undefined ? preview.data : undefined,
    (intent) => setPreview((current) => (current?.data === intent ? undefined : current)),
    (saved, text) => {
      const confirmed = edit(saved)
      rememberPercentage(confirmed.sizing?.percent ?? "50")
      setBase(confirmed)
      setInput(confirmed)
      setReceipt(saved)
      setMessage(text)
      setPreview(undefined)
      setDiscard(undefined)
    }
  )

  const [result, setResult] = useState<{
    target: typeof target
    data: Assessment
    revision: number
  }>()
  const decisions = useDecision()
  const [assessed, setAssessed] = useState<typeof target>()
  const [described, setDescribed] = useState<typeof target>()
  const assessRequest = useAction(async (args: Parameters<typeof assess>[0]) => {
      const received = await assess(args)
      decisions.verify(received)
      return received
    }),
    previewRequest = useAction(async (draft: Draft) => {
      try {
        return await describe(draft)
      } catch (error) {
        if (error instanceof Error && "status" in error && error.status === 409)
          await records.refetch()
        throw error
      }
    })
  const proposal =
    preview && preview.target === target && sameDraftInput(preview.data.input, input) && !different
      ? preview.data
      : undefined
  const assessment =
    fixed &&
    result &&
    result.target === target &&
    result.revision === input.revision &&
    !different &&
    plan &&
    result.data.entry_usd === plan.entry_usd &&
    result.data.budget_usd === plan.budget_usd &&
    result.data.policy === plan.policy
      ? result.data
      : undefined
  const checking = assessRequest.isPending,
    previewing = previewRequest.isPending
  const busy = effects.saving || checking || previewing || decisions.busy
  const locked = busy || !!discard
  const uncertain = effects.affects(input)
  const canSave =
    (!exampleVisible || !!example.data) &&
    !!proposal &&
    proposal.review !== undefined &&
    !!selected &&
    !different &&
    !records.error &&
    !locked &&
    !uncertain &&
    (input.revision === 0 || dirty)
  useProtect(dirty)
  function clearOutput() {
    setPreview(undefined)
    setReceipt(undefined)
    setMessage("")
    previewRequest.clear()
    effects.clear()
  }
  function replace(value: Draft) {
    editRules(false)
    clearOutput()
    assessRequest.clear()
    setInput(value)
    rememberPercentage(value.sizing?.percent ?? "50")
    setBase(value)
    setDiscard(undefined)
    setResult(undefined)
    setTarget({ request, single: value.address })
  }
  function open(value?: Saved, duplicate = false) {
    if (busy) return
    const next = !value
      ? blank(preferences)
      : duplicate
        ? {
            ...blank(value),
            ...(value.sizing && { sizing: value.sizing }),
            ...(value.rules && { rules: value.rules }),
            name: value.name.slice(0, 74) + " copy",
            address: value.address,
          }
        : edit(value)
    if (dirty) {
      setDiscard(next)
      return
    }
    replace(next)
  }
  function change(update: Partial<Pick<Draft, (typeof fields)[number]>>) {
    if (locked) return
    if (update.sizing?.mode === "percentage") rememberPercentage(update.sizing.percent ?? "")
    const next = { ...input, ...update }
    setInput(next)
    if (sameDraftInput(input, next)) return
    clearOutput()
    if (
      "sizing" in update ||
      "rules" in update ||
      "budget_usd" in update ||
      "entry_usd" in update ||
      "policy" in update
    ) {
      assessRequest.clear()
      setResult(undefined)
    }
    if (update.address && (!request || single || !addresses.includes(update.address)))
      setTarget({ request, single: update.address })
  }
  return {
    input,
    base,
    text: usePublicText(),
    reviewing,
    example,
    exampleVisible,
    showExample,
    selectedBuy,
    selectBuy,
    rulesOpen,
    riskOpen,
    setRiskOpen,
    pricesOpen,
    setPricesOpen,
    correctLimit,
    discover,
    returnToTiming,
    inspectTiming: (restore: () => void) => setReturn(() => restore),
    editRules,
    current,
    request,
    importSearch() {
      if (!request?.search || locked || dirty || uncertain || different) return
      const { result: data, wallet } = request.search
      const draft = { ...blank(data), address: wallet }
      replace(draft)
      const next = { request, single: "" }
      setTarget(next)
      decisions.verify(data)
      setResult({ target: next, data, revision: 0 })
    },
    single,
    addresses,
    plan,
    fixed,
    validSize,
    ranges,
    validRules,
    issues,
    amounts,
    percentage,
    selected,
    preferences: { ...preferences, time_zone: zone },
    byAddress,
    identities,
    wallets,
    drafts,
    links,
    different,
    dirty,
    busy,
    locked,
    proposal,
    assessment,
    message: different ? "" : message,
    discard,
    receipt: different ? undefined : receipt,
    change,
    open,
    canSave,
    checking: checking && assessed === target,
    previewing,
    decisions,
    effects,
    uncertain,
    needsReference: (draft: Saved) =>
      repeated.has(draft.address.toLowerCase()) ||
      !!identities.marks(draft.address) ||
      !!records.error ||
      effects.open.some((r) => r.intent.input.id === draft.id),
    readError: records.error,
    assessError: assessed === target ? assessRequest.error : null,
    previewError: described === target ? previewRequest.error : null,
    useComparison: () => setTarget({ request, single: "" }),
    useDraftWallet: () => setTarget({ request, single: input.address }),
    retained: (address: string) =>
      assessment && decisions.decisionState(assessment, address, byAddress.get(address)),
    retain(address: string) {
      const wallet = byAddress.get(address)
      const observation_id = assessment?.results.find((r) => r.address === address)?.observation_id
      if (
        !assessment ||
        assessRequest.error ||
        !wallet ||
        !observation_id ||
        locked ||
        decisions.decisionState(assessment, address, wallet)
      )
        return
      return decisions.save({ address, revision: wallet.revision, observation_id, assessment })
    },
    async assess() {
      if (!fixed || !plan || !addresses.length || locked || different) return
      setAssessed(target)
      const data = await assessRequest.run({
        addresses,
        plan,
        source: single ? undefined : request?.publication,
        later: single ? undefined : request?.later,
      })
      if (data) setResult({ target, data, revision: input.revision })
    },
    async preview() {
      if (
        !validSize ||
        !validRules ||
        !plan ||
        !input.address ||
        !input.name.trim() ||
        locked ||
        different
      )
        return
      if (proposal) return
      effects.clear()
      if (current && !dirty) {
        setPreview({ target, data: { input: edit(current), terms_id: current.terms_id } })
        return
      }
      setPreview(undefined)
      setDescribed(target)
      const data = await previewRequest.run({
        ...input,
        ...plan,
        ...(rules && { rules }),
        name: input.name.trim(),
      })
      if (data) setPreview({ target, data })
    },
    submit: () => proposal && proposal.review !== undefined && canSave && effects.submit(proposal),
    keep: () => setDiscard(undefined),
    discardChanges: () => {
      if (discard) replace(discard)
    },
  }
}
export type BuilderState = ReturnType<typeof useBuilder>
