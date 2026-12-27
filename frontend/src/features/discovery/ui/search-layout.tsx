import type { ReactNode } from "react"

export function SearchLayout({ criteria, results }: { criteria: ReactNode; results: ReactNode }) {
  return (
    <section className="grid gap-3 p-4 border rounded-lg bg-card" aria-label="Budget search">
      {criteria}
      {results}
    </section>
  )
}
