import { needsSuppliedReplay, suppliedReplayReason } from "@/domain/strategy"
import { exact, dollars, unit, moneyGuidance } from "@/domain/amounts"
import { formatDecimal } from "@/financial/decimal"
import type { StartState, Input as Request, Pair } from "./use-accounts"

type Simulation = {
  mode: "forward" | "recorded" | "tape"
  chosen: [string, string]
  cash: string
  weights: [string, string]
  cap: string
  source: string
  window: string
  tape: string
  start: string
  record?: Awaited<ReturnType<StartState["check"]["run"]>>
}

function warn(
  field: keyof Simulation | "member1" | "member2" | "weight1" | "weight2",
  message: string
) {
  return { field, message }
}

export function startRequest(s: StartState, input: Simulation) {
  const { mode, chosen, cash, weights, cap, source, window, tape, start, record } = input
  const forward = mode === "forward"
  const drafts = s.drafts.data ?? []
  const pair = chosen.map((id) => drafts.find((draft) => draft.id === id))
  const unsupported = new Set(
    mode === "tape" ? [] : drafts.filter(needsSuppliedReplay).map((d) => d.id)
  )
  const windows = record?.run === source ? record : undefined
  const incompatible = chosen.some((id) => unsupported.has(id))
  const [a, b] = pair
  if (!a || !b || a.id === b.id)
    return warn(!a ? "member1" : "member2", "Choose two different saved drafts.")
  if (incompatible) return warn(unsupported.has(a.id) ? "member1" : "member2", suppliedReplayReason)
  if (forward && (a.policy !== "exit_on_later_sale" || b.policy !== "exit_on_later_sale"))
    return warn(
      a.policy !== "exit_on_later_sale" ? "member1" : "member2",
      "Choose a draft that exits on a later sale for Shared Forward."
    )
  const pool = dollars(cash)
  if (!pool) return warn("cash", "Check shared cash. " + moneyGuidance)
  if (forward) {
    const ceiling = dollars(cap)
    const largest = exact(a.entry_usd) >= exact(b.entry_usd) ? a.entry_usd : b.entry_usd
    const minimum = formatDecimal(largest) + " USD"
    if (exact(largest) > pool.cents * (unit / 100n))
      return warn(
        "cash",
        "Shared cash must cover the largest entry of " +
          minimum +
          ". Set the per-outcome cap to at least " +
          minimum +
          " and no more than shared cash."
      )
    if (!ceiling) return warn("cap", "Check the per-outcome cap. " + moneyGuidance)
    if (exact(largest) > ceiling.cents * (unit / 100n))
      return warn(
        "cap",
        "Fit both entry amounts within the per-outcome cap. Set it to at least " +
          minimum +
          " and no more than shared cash."
      )
    if (ceiling.cents > pool.cents)
      return warn(
        "cap",
        "The per-outcome cap exceeds shared cash of " +
          formatDecimal(pool.value) +
          " USD. Lower the cap or increase shared cash."
      )
  }
  if (mode === "recorded") {
    if (!windows?.windows.length)
      return warn("source", "Inspect an independent run with a recorded window.")
    if (!window) return warn("window", "Choose a recorded window.")
    if (a.address !== windows.leader || b.address !== windows.leader)
      return warn(
        a.address !== windows.leader ? "member1" : "member2",
        "Choose a draft following the recorded wallet."
      )
  }
  if (mode === "tape" && (!Number.isSafeInteger(Number(start)) || Number(start) <= 0))
    return warn("start", "Use a positive start time in Unix milliseconds.")
  const weighted = mode !== "recorded" && weights.some(Boolean)
  if (weighted) {
    const [left, right] = weights.map((w) =>
      /^[0-9]{1,2}(?:\.[0-9]{1,6})?$/.test(w) ? exact(w) : 0n
    )
    if (a.address === b.address)
      return warn(
        "member2",
        "Choose two different leaders for weighted allocation or clear both weights."
      )
    if (!left || !right || left + right !== 100n * unit)
      return warn(
        !left ? "weight1" : "weight2",
        "Enter two positive weights totaling 100% or clear both weights."
      )
  }
  const base = {
    shared_account_id: crypto.randomUUID(),
    drafts: [
      [a.id, a.revision],
      [b.id, b.revision],
    ] as Request["drafts"],
    cash,
  }
  const request: Request = forward
    ? {
        ...base,
        asset_cap_usd: cap,
        ...(weighted && { weights: { [a.id]: weights[0], [b.id]: weights[1] } }),
      }
    : mode === "recorded"
      ? { ...base, source, window }
      : {
          ...base,
          start_ms: Number(start),
          tape,
          ...(weighted && { weights: { [a.id]: weights[0], [b.id]: weights[1] } }),
        }
  return { request, pair: [a, b] as Pair }
}
