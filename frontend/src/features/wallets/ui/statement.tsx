import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useId, useState } from "react"
import { Button } from "@/components/ui/button"
import { InputField } from "@/components/ui/field"
import { ChoiceMenu } from "@/components/controls"
import { MetricValue } from "@/financial/values"
import { utc } from "@/platform/format/time"
import type { useAccount } from "../state/use-connections"

type Facts = ReturnType<typeof useAccount>
const views = {
  activity: "Wallet activity",
  trades: "Signer trades",
  open: "Open positions",
  redeemable: "Redeemable positions",
  closed: "Closed positions",
}

export function Statement({ facts: { cash, held, past, historyRetained } }: { facts: Facts }) {
  const [view, choose] = useState<keyof typeof views>("activity")
  const [query, filter] = useState("")
  const [size, more] = useState(8)
  const id = useId()
  const search = query.trim().toLowerCase()
  function includes(...fields: (string | null | undefined)[]) {
    return !search || fields.some((value) => value?.toLowerCase().includes(search))
  }
  const positions = view === "open" || view === "closed" || view === "redeemable"
  const section = positions ? held : past
  const complete =
    view === "trades"
      ? past?.signer_covered
      : view === "redeemable"
        ? held?.redeemable_covered
        : view === "closed"
          ? held?.closed_covered
          : section?.coverage === "complete"
  const results =
    view === "activity"
      ? past?.movements
          ?.filter((m) =>
            includes(
              m.kind,
              m.side,
              m.market,
              m.asset,
              m.transaction,
              m.outcome,
              m.occurred,
              m.condition
            )
          )
          .map((m) => (
            <li key={m.reference}>
              <strong>
                {m.kind} {m.side} · {utc(m.occurred)}
              </strong>
              <p>
                {m.market} {m.outcome}
              </p>
              <p>
                {m.shares !== null && <>{m.shares} shares · </>}
                {m.price !== null && <>{m.price} USDC/share · </>}
                {m.amount_usdc !== null ? m.amount_usdc + " USDC" : "No collateral amount reported"}
              </p>
              <p>
                Transaction <code>{m.transaction}</code>
              </p>
              {m.asset && (
                <p>
                  Asset <code>{m.asset}</code>
                </p>
              )}
            </li>
          ))
      : view === "trades"
        ? past?.trades
            ?.filter((t) =>
              includes(t.side, t.trade, t.order, t.transaction, t.asset, t.state, t.matched)
            )
            .map((t) => (
              <li key={JSON.stringify([t.trade, t.order])}>
                <strong>
                  {t.side} · {t.role} · {t.state}
                </strong>
                {t.receipt ? (
                  <Collapsible>
                    <CollapsibleTrigger>
                      PolySia · {t.receipt.origin === "copy" ? "Copy" : "Manual"} · See receipt
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <p>
                        Intent <code>{t.receipt.intent}</code> · Settled fee {t.receipt.fee} pUSD
                      </p>
                      {t.receipt.origin === "copy" ? (
                        <>
                          <p>
                            Strategy {t.receipt.draft} · revision {t.receipt.revision} · run{" "}
                            {t.receipt.run}
                          </p>
                          <p>
                            Leader {t.receipt.leader} · action {t.receipt.occurrence}
                          </p>
                        </>
                      ) : (
                        <p>Manual instruction {t.receipt.instruction}</p>
                      )}
                    </CollapsibleContent>
                  </Collapsible>
                ) : (
                  <p>Origin unknown · No unique settled receipt for this leg.</p>
                )}
                <p>
                  {t.shares} shares at {t.price} pUSD/share · rate {t.fee_rate_bps} bps
                </p>
                <p>
                  Order <code>{t.order}</code> · Trade <code>{t.trade}</code>
                </p>
                <p>
                  Matched {utc(t.matched)} · Updated {utc(t.updated)}
                </p>
                <p>
                  Asset <code>{t.asset}</code>
                </p>
                {t.transaction && (
                  <p>
                    Transaction <code>{t.transaction}</code>
                  </p>
                )}
              </li>
            ))
        : held?.positions
            ?.filter(
              (r) =>
                r.state === view.toUpperCase() &&
                includes(r.asset, r.market, r.condition, r.outcome)
            )
            .map((r) => (
              <li key={r.asset}>
                <strong>
                  {r.market || r.condition} · {r.outcome ?? "Unknown outcome"}
                </strong>
                <p>
                  {r.state}
                  {r.archived ? " · Archived" : ""} · {r.shares} shares · Average {r.average} · Mark{" "}
                  {r.mark} USDC/share
                </p>
                <p>
                  Realized {r.realized} USDC · Unrealized {r.unrealized} USDC
                </p>
                <p>
                  Asset <code>{r.asset}</code>
                </p>
              </li>
            ))
  return (
    <section
      className="grid gap-3 p-4 border-t @min-[56rem]:col-span-2 min-w-0"
      aria-labelledby={id}
    >
      <h2 id={id}>Account statement</h2>
      {held?.portfolio_usdc != null && (
        <p>
          Portfolio · <MetricValue value={held.portfolio_usdc} kind="amount" /> USDC ·{" "}
          {utc(held.observed)}. Cash is shown separately in pUSD.
        </p>
      )}
      {cash?.source && (
        <p>
          Wallet-wide orders as of {utc(cash.observed)}. Check Polymarket for cancellation and
          settlement.
        </p>
      )}
      <div className="flex flex-wrap gap-3 items-end">
        <ChoiceMenu
          label="Statement section"
          options={views}
          value={view}
          onChange={(v) => {
            choose(v)
            more(8)
            filter("")
          }}
        />
        <InputField
          name="statement-filter"
          label="Filter these records"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            filter(e.target.value)
            more(8)
          }}
        />
      </div>
      <div className="text-caption text-muted-foreground grid gap-1">
        <p>
          {view === "trades"
            ? "Polymarket CLOB · Current signer only"
            : "Polymarket Data API · Selected wallet"}{" "}
          {section && "· Read " + utc(section.observed)}
        </p>
        <p>
          Wallet activity and signer trades can describe the same transaction. Do not add them
          together. Origin and actual fees remain unverified without a settled receipt.
        </p>
        {historyRetained && !positions && <p>Refresh failed. Showing the last verified report.</p>}
      </div>
      <p role="status">
        {!results
          ? "Waiting for verified records."
          : results.length +
            " matching records · " +
            (complete
              ? "End of this feed"
              : "Partial coverage. Additional or ambiguous events may be missing.")}
      </p>
      <ul className="divide-y [&>li]:py-3 wrap-anywhere tabular-nums [&_code]:select-all">
        {results?.slice(0, size)}
      </ul>
      {results && results.length > size && (
        <Button variant="outline" onClick={() => more(size + 8)}>
          Show more records
        </Button>
      )}
    </section>
  )
}
