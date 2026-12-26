import { sameAmount } from "./amounts"
// Apply only fields the editor changed from its own baseline. A concurrent
// change to the same field needs an explicit choice.
export function compareEdit<T extends { revision: number }>(
  base: T,
  typed: T,
  saved: T,
  fields: readonly (keyof T)[]
) {
  const merged = { ...saved }
  const overlapping: string[] = []
  const changed: string[] = []
  let edited = false
  for (const key of fields) {
    const same = (a: T, b: T) =>
      a[key] === b[key] ||
      ((key === "entry_usd" || key === "budget_usd") && sameAmount(String(a[key]), String(b[key])))
    if (same(base, typed)) continue
    edited = true
    if (base === saved || !same(typed, saved)) {
      if (base !== saved && !same(base, saved)) overlapping.push(String(key))
      changed.push(String(key))
    }
    merged[key] = typed[key]
  }
  return { merged, overlapping, changed, edited }
}
