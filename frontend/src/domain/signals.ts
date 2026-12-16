export { default as constraints } from "@/generated/limits.json"
import facts from "@/generated/signals.json"
import type { Diagnostic } from "@/generated/api/types.gen"

export const scanSeconds = facts.scan_interval_ms / 1000

// Only producer-defined guidance may enter a portable diagnostic.
export function nextAction(detail: Diagnostic) {
  const advice = facts.actions[detail.reason]
  return advice === detail.next_action ? advice : undefined
}
