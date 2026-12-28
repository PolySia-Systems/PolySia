import type { OrderLimits } from "@/generated/api/types.gen"
import { scaled } from "./amounts"

// The wallet and the mandate answer different questions. Neither value authorizes a send.
export function buyCeiling(limits?: OrderLimits, withheld = false) {
  if (limits?.restriction === "halted") return "0 pUSD · All sends halted"
  if (limits?.restriction === "entries_paused") return "0 pUSD · Entries paused"
  if (limits?.instructions_left === 0) return "0 pUSD · No instructions left"
  if (withheld) return "Withheld · Check restrictions and obligations"
  if (!limits) return "Unknown · Check permission and funds"
  if (scaled(limits.debit_limit) === 0n) return "0 pUSD · No remaining buy capacity"
  return limits.debit_limit + " pUSD including fees · Check price and permission before approval"
}
