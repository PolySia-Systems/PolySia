import { useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { InputField } from "@/components/ui/field"
import { Alert } from "@/components/ui/alert"
import { ChoiceMenu } from "@/components/controls"
import { WalletAddress } from "@/financial/identity"
import { assessAmounts, policies, type Plan } from "@/domain/strategy"
import { researchPick, type Target } from "@/domain/target"
import { observationTime } from "@/platform/format/time"
import { pageLimit, screen, type useBudgetVisit, SearchIssue } from "../state/budget"
import { periods, type Scope } from "../model/scope"
import { metrics } from "../model/markets"
import type { Standing } from "../state/use-standing"
import { Profile } from "./standing"
import { SearchLayout } from "./search-layout"

const status = {
  observed_fit: "Observed fit",
  no_match: "No match",
  insufficient_evidence: "Insufficient evidence",
}

export function BudgetSearch({
  scope,
  visit,
  zone,
  research,
  build,
}: {
  visit: ReturnType<typeof useBudgetVisit>
  scope: Scope
  zone: string
  research: Standing
  build: (target: Target) => void
}) {
  const { values, edit, batches, show } = visit
  const [error, report] = useState("")
  const [pending, setPending] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const { plan, budget, entry } = assessAmounts(values)
  const last = batches.at(-1)
  const more = !!last?.board.next_cursor && batches.length < pageLimit
  const rows = batches.flatMap((p) => p.result?.results ?? [])
  const fits = rows.filter((r) => r.status === "observed_fit").length
  const unknown = rows.filter((r) => r.status === "insufficient_evidence").length
  const excluded = batches.reduce((n, p) => n + p.skipped, 0)
  const unexamined = batches.reduce((n, p) => n + p.unscreened, 0)
  function change(update: Partial<Plan>) {
    report("")
    show([])
    edit({ ...values, ...update })
  }
  async function check(next: boolean) {
    if (pending) return
    if (!plan) {
      report(budget ?? entry ?? "Check both amounts.")
      return
    }
    const controller = new AbortController()
    request.current = controller
    report("")
    setPending(true)
    const previous = next ? batches : []
    try {
      const batch = await screen(scope, plan, previous, controller.signal)
      if (!controller.signal.aborted) show([...previous, batch])
    } catch (e) {
      if (!controller.signal.aborted)
        report(
          e instanceof SearchIssue ? e.message : "Page unavailable. Retry with the same terms."
        )
    } finally {
      if (request.current === controller) setPending(false)
    }
  }
  return (
    <SearchLayout
      criteria={
        <>
          <h2>Find traders within your budget</h2>
          <p>
            Predictions · {scope.category} · {periods[scope.period]} · ranked by{" "}
            {metrics[scope.sort]}. Check the first three new wallets with reported volume on each of
            up to four pages, starting at page one. Rankings can change between pages.
          </p>
          <form
            className="grid gap-3 @min-[42rem]:grid-cols-3 items-end"
            onSubmit={(event) => {
              event.preventDefault()
              void check(false)
            }}
          >
            <InputField
              id="search-total"
              label="Total budget (USD)"
              inputMode="decimal"
              required
              disabled={pending}
              value={values.budget_usd}
              onChange={(event) => change({ budget_usd: event.target.value })}
            />
            <InputField
              id="search-entry"
              label="Maximum per entry (USD)"
              inputMode="decimal"
              required
              disabled={pending}
              value={values.entry_usd}
              onChange={(event) => change({ entry_usd: event.target.value })}
            />
            <div className="grid gap-2">
              <span className="font-medium">Holding preference</span>
              <ChoiceMenu
                label="Holding preference"
                options={policies}
                value={values.policy}
                disabled={pending}
                onChange={(policy) => change({ policy })}
              />
            </div>
            <p className="@min-[42rem]:col-span-2 text-muted-foreground text-caption">
              Your entry allowance includes the assumed Shadow fee. A sample tests one buy at the
              observed ask. Rank and past returns cannot predict future fills or exits.
            </p>
            <Button type="submit" disabled={pending}>
              {last ? "Restart search" : "Check this budget"}
            </Button>
          </form>
        </>
      }
      results={
        <>
          {error && (
            <Alert>
              {error}
              {last && " Last successful results retained."}
            </Alert>
          )}
          <div role="status">
            {pending
              ? "Checking ranking and market evidence…"
              : last && (
                  <>
                    <strong>
                      {fits
                        ? fits + " observed fit" + (fits === 1 ? "" : "s")
                        : unknown || !rows.length
                          ? "Insufficient evidence"
                          : "No match in the checked set"}
                    </strong>
                    <p>
                      {batches.length} pages · {rows.length} assessed ·{" "}
                      {rows.length - fits - unknown} no match · {unknown} unknown · {excluded}{" "}
                      without reported volume · {unexamined} unexamined on these pages ·{" "}
                      {batches.reduce((n, p) => n + p.duplicate, 0)} repeats.
                    </p>
                    <p>
                      {more
                        ? "More results available"
                        : last.board.next_cursor
                          ? "Four-page limit reached. Later pages unexamined."
                          : "End of ranking."}
                    </p>
                  </>
                )}
          </div>
          <div className="flex gap-2">
            {pending ? (
              <Button
                variant="outline"
                onClick={() => {
                  request.current?.abort()
                  report("Check canceled. No new assessments were applied.")
                }}
              >
                Cancel check
              </Button>
            ) : (
              more && (
                <Button variant="outline" onClick={() => void check(true)}>
                  Check next page
                </Button>
              )
            )}
          </div>
          {batches.map(
            ({ board, result }, i) =>
              result && (
                <div key={i} className="grid gap-3 @min-[52rem]:grid-cols-3">
                  {result.results.map((row) => {
                    const picks = result.results.map(({ address }) => ({
                      ...researchPick(address, board),
                      name: board.rows.find((r) => r.address === address)?.name,
                    }))
                    const picked = picks.find((p) => p.address === row.address)!
                    return (
                      <article
                        key={row.address}
                        className="grid content-start gap-2 border-t pt-3 min-w-0"
                      >
                        <h3 className="wrap-anywhere">{picked.name || "Unnamed trader"}</h3>
                        <WalletAddress address={row.address} />
                        <p className="text-caption text-muted-foreground">
                          Page {i + 1} · {observationTime(board.observed_at, zone, true)}
                        </p>
                        <strong>{status[row.status]}</strong>
                        <p className="whitespace-pre-line wrap-anywhere">{row.reason}</p>
                        <Profile research={research} address={row.address} zone={zone} />
                        <Button
                          variant="outline"
                          disabled={!row.observation_id || pending}
                          id={"budget-review-" + row.address}
                          onClick={() =>
                            build({
                              origin: "Budget search",
                              picks,
                              search: { result, wallet: row.address },
                            })
                          }
                        >
                          Review in Builder
                        </Button>
                      </article>
                    )
                  })}
                </div>
              )
          )}
        </>
      }
    />
  )
}
