import { useState, type ReactNode, type Ref } from "react"
import { CircleCheck, TriangleAlert, Wallet, ReceiptText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import type { reviewedActivity } from "@/domain/activity"
import { differenceText, signedScale } from "@/domain/amounts"
import { WalletReference } from "@/financial/identity"
import { columnScale, MetricValue } from "@/financial/values"
import { utc } from "@/platform/format/time"

type Evidence = ReturnType<typeof reviewedActivity>
type Report = Evidence["report"]

function records(n: number) {
  return n === 1 ? "1 record" : n + " records"
}

// Both amounts use one zero and one scale. Only the bar geometry is rounded.
function Drivers({ valuation }: { valuation: NonNullable<Report["valuation"]> }) {
  const income = signedScale(valuation.income_usdc)
  const unrealized = signedScale(valuation.unrealized_change_usdc)
  const low = unrealized < 0n ? unrealized : 0n
  const high = unrealized > income ? unrealized : income
  const position = (n: bigint) =>
    high === low ? 0 : Number(((n - low) * 10000n) / (high - low)) / 100
  const zero = position(0n)
  const origin = { left: zero + "%" }
  const scale = columnScale([valuation.income_usdc, valuation.unrealized_change_usdc])
  return (
    <figure data-picture="" aria-label="Sources of net change in USDC" className="grid gap-3">
      {[
        { label: "Cash income", value: valuation.income_usdc, end: position(income) },
        {
          label: "Unrealized change",
          value: valuation.unrealized_change_usdc,
          end: position(unrealized),
        },
      ].map(({ label, value, end }) => (
        <div key={label} className="grid gap-1.5">
          <div className="flex flex-wrap justify-between items-baseline gap-x-3">
            <span>{label}</span>{" "}
            <span className="ms-auto text-end">
              <MetricValue kind="change" value={value} decimals={scale} /> USDC
            </span>
          </div>
          <div aria-hidden className="relative h-1.5 rounded-full bg-divider">
            <span
              className="absolute inset-y-0 rounded-full bg-primary"
              style={{ left: Math.min(zero, end) + "%", width: Math.abs(end - zero) + "%" }}
            />
            {zero > 0 && (
              <span className="absolute -inset-y-1 w-px bg-muted-foreground" style={origin} />
            )}
          </div>
        </div>
      ))}
      {zero > 0 && (
        <div aria-hidden className="relative -mt-2 text-caption text-muted-foreground">
          <span
            className="relative inline-block"
            style={{ ...origin, transform: "translateX(-" + zero + "%)" }}
          >
            0
          </span>
        </div>
      )}
    </figure>
  )
}

function WalletResult({ report }: { report: Report }) {
  const basis = report.valuation ?? report.cash
  if (!basis) {
    return (
      <div className="grid items-start gap-3 border-t pt-4 @min-[44rem]:grid-cols-2 @min-[44rem]:gap-8">
        <div className="grid gap-1.5">
          <h4 className="text-xl tracking-tight font-semibold">Reported amounts only</h4>
          <p>
            {report.interval.search
              ? "Clear the report filter and review again to check net performance."
              : report.complete
                ? "The wallet feed ended, but the records do not establish net performance."
                : report.reason === "continuing" || report.reason === "interrupted"
                  ? "Wallet activity may be missing. History refreshes automatically while this account is open. Select Review period again after the refresh."
                  : "Wallet activity may be missing. Compare these records with your history at Polymarket."}
          </p>
        </div>
        <p className="text-muted-foreground text-pretty">
          Net performance requires complete flows, opening and closing values, position costs and
          verified fees. Unrealized change also needs comparable prices.
        </p>
      </div>
    )
  }
  const marked = basis.basis === "unchanged_open_inventory"
  const net = marked ? basis.net_usdc : basis.income_usdc
  const balances = [
    { label: marked ? "Opening value" : "Opening cash", value: basis.opening_usdc },
    { label: "Deposits less withdrawals", value: basis.external_usdc, flow: true },
    { label: marked ? "Net change" : "Cash income", value: net, result: true },
    { label: marked ? "Closing value" : "Closing cash", value: basis.closing_usdc },
  ]
  const decimals = columnScale(balances.map(({ value }) => value))
  return (
    <section
      aria-label={marked ? "Marked period result" : "Reported cash result"}
      className="grid gap-2"
    >
      <div className="grid gap-5 items-center @min-[44rem]:grid-cols-2 @min-[44rem]:gap-10">
        <div className="grid content-start gap-4">
          <div className="grid gap-1">
            <h4 className="font-semibold text-base">
              {marked ? "Net change after external flows" : "Cash income after external flows"}
            </h4>
            <p className="font-semibold text-3xl @min-[38rem]:text-4xl tracking-tight">
              <MetricValue kind="change" value={net} />{" "}
              <span className="text-lg tracking-normal font-medium">USDC</span>
            </p>
          </div>
          {marked ? (
            <>
              <div className="text-pretty">
                Reported value changed by{" "}
                <strong>
                  <MetricValue
                    kind="change"
                    value={differenceText(
                      signedScale(basis.closing_usdc) - signedScale(basis.opening_usdc)
                    )}
                    decimals={decimals}
                  />{" "}
                  USDC
                </strong>
                . Deposits less withdrawals were{" "}
                <strong>
                  <MetricValue kind="change" value={basis.external_usdc} decimals={decimals} /> USDC
                </strong>
                . The result above excludes these transfers.
              </div>
              <Drivers valuation={basis} />
            </>
          ) : (
            <div className="grid gap-2">
              <p>
                Cash change including deposits and withdrawals ·{" "}
                <MetricValue kind="amount" value={basis.change_usdc} /> USDC
              </p>
              <p className="text-muted-foreground text-pretty">
                No trade or position events in scope. Unreported balances are excluded, so total
                wallet equity is unknown.
              </p>
            </div>
          )}
        </div>
        <dl
          aria-label={marked ? "Wallet value breakdown" : "Cash breakdown"}
          className="bg-muted px-4 py-2 rounded-control"
        >
          {balances.map(({ label, value, flow, result }) => (
            <div
              key={label}
              className="flex items-baseline flex-wrap justify-between gap-x-3 py-2.5 last:border-t last:font-semibold last:text-base"
            >
              <dt>{label}</dt>
              <dd className="ms-auto text-end font-semibold">
                {flow && signedScale(value) > 0n && "+"}
                <MetricValue
                  kind={result ? "change" : "amount"}
                  value={value}
                  decimals={decimals}
                />{" "}
                USDC
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {marked ? (
        <Collapsible>
          <CollapsibleTrigger className="flex-wrap gap-x-2 gap-y-1">
            Open positions ({basis.holdings.length})
            <span className="font-normal text-muted-foreground">Unchanged shares · No sales</span>
          </CollapsibleTrigger>
          <CollapsibleContent className="grid gap-3 pb-3">
            <p>
              Cash <MetricValue kind="amount" value={basis.opening_cash_usdc} /> →{" "}
              <MetricValue kind="amount" value={basis.closing_cash_usdc} /> USDC
            </p>
            <ul className="divide-y">
              {basis.holdings.map((h) => (
                <li key={h.asset} className="grid gap-x-4 gap-y-1 py-2 @min-[42rem]:grid-cols-2">
                  <strong>
                    Asset <bdi>{h.asset}</bdi> · <MetricValue kind="amount" value={h.shares} />{" "}
                    shares
                  </strong>
                  <span>
                    Price <MetricValue kind="amount" value={h.opening_price} /> →{" "}
                    <MetricValue kind="amount" value={h.closing_price} /> USDC
                  </span>
                  <span>
                    Entry cost <MetricValue kind="amount" value={h.entry_cost_usdc} /> USDC
                  </span>
                  <span>
                    Fees paid <MetricValue kind="amount" value={h.entry_fees_usdc} /> USDC
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground max-w-prose">
              Prices use the last second before each UTC boundary. Entry fees were paid before this
              period.
            </p>
          </CollapsibleContent>
        </Collapsible>
      ) : (
        <p className="text-muted-foreground">
          Opening cash includes {records(basis.opening_records)} from before this period.
        </p>
      )}
    </section>
  )
}

function WalletRecords({ entries }: { entries: Report["entries"] }) {
  const [limit, setLimit] = useState(20)
  return (
    <>
      <ol className="divide-y">
        {entries.slice(0, limit).map(({ version, current, observed, event: e }) => (
          <li className="grid gap-1 py-3" key={e.reference + "/" + version}>
            <strong className={current ? "" : "text-warning"}>
              {current ? "Current" : "Superseded"} · v{version} · {e.kind} {e.side}
            </strong>
            {(e.market || e.outcome) && (
              <p>
                {e.market} {e.outcome}
              </p>
            )}
            <p>
              {e.amount_usdc === null ? (
                "Amount unknown"
              ) : (
                <>
                  <MetricValue kind="amount" value={e.amount_usdc} /> USDC
                </>
              )}
              {e.shares !== null && (
                <>
                  {" "}
                  · <MetricValue kind="amount" value={e.shares} /> shares
                </>
              )}
            </p>
            <p className="text-muted-foreground">
              Occurred {utc(e.occurred)} · Learned {utc(observed)}
            </p>
            <p className="text-muted-foreground">
              Transaction <bdi>{e.transaction}</bdi>
            </p>
          </li>
        ))}
      </ol>
      {limit < entries.length && (
        <Button variant="outline" onClick={() => setLimit(limit + 20)}>
          Show more versions ({entries.length - limit} remaining)
        </Button>
      )}
    </>
  )
}

function WalletActivity({ report }: { report: Report }) {
  const decimals = columnScale(report.totals.map((t) => t.amount_usdc))
  return (
    <section aria-label="Wallet activity in period" className="grid content-start gap-2">
      <h3 className="flex items-center gap-2">
        <Wallet className="size-4 text-muted-foreground" aria-hidden />
        Wallet activity · USDC
      </h3>
      <p className="text-muted-foreground">
        {report.records} current {report.records === 1 ? "record" : "records"} ·{" "}
        {report.corrections ? (
          <>
            {report.corrections} earlier {report.corrections === 1 ? "version" : "versions"}{" "}
            excluded
          </>
        ) : (
          "No corrections"
        )}
      </p>
      <ul className="divide-y">
        {report.totals.map((t) => (
          <li
            key={JSON.stringify([t.kind, t.side])}
            className="flex items-baseline justify-between flex-wrap gap-x-2 py-2"
          >
            <span>
              <span className="font-medium">
                {t.kind} {t.side}
              </span>{" "}
              <span className="text-muted-foreground">· {records(t.records)}</span>
            </span>
            <strong className="ms-auto text-end">
              {t.amount_usdc === null ? (
                "Amount unknown"
              ) : (
                <>
                  <MetricValue kind="amount" value={t.amount_usdc} decimals={decimals} /> USDC
                </>
              )}
            </strong>
          </li>
        ))}
      </ul>
      {report.entries.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger>
            Wallet records and versions ({report.entries.length})
          </CollapsibleTrigger>
          <CollapsibleContent>
            <WalletRecords entries={report.entries} />
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}

function SignerFills({ signer }: { signer: Evidence["signer_evidence"] }) {
  return (
    <section aria-label="Signer fills in period" className="grid content-start gap-2">
      <h3 className="flex items-center gap-2">
        <ReceiptText className="size-4 text-muted-foreground" aria-hidden />
        Signer fills · pUSD
      </h3>
      <p className="text-muted-foreground">
        <span className={signer.complete ? "" : "text-warning font-medium"}>
          {signer.complete ? "End of signer feed" : "Partial signer coverage"}
        </span>{" "}
        · <span className="inline-block max-w-full">{utc(signer.observed)}</span>
      </p>
      <p>
        {signer.legs.length ? (
          <>
            {signer.legs.length} matching {signer.legs.length === 1 ? "leg" : "legs"}. Signer cash
            is separate from wallet totals.
          </>
        ) : (
          "No matching fills in the reviewed records."
        )}
      </p>
      {signer.unmatched > 0 && (
        <p className="text-warning text-pretty">
          {signer.unmatched} {signer.unmatched === 1 ? "leg" : "legs"} without verified cash
          excluded from subtotals.
        </p>
      )}
      {signer.subtotals.map((t) => (
        <div key={t.execution} className="grid gap-1">
          <h4 className="font-semibold">
            {t.execution === "live" ? "Live" : "Isolated"} · {t.records} verified{" "}
            {t.records === 1 ? "leg" : "legs"}
          </h4>
          <p className="flex flex-wrap justify-between gap-x-3">
            <span>Settled cash</span>
            <strong>
              <MetricValue kind="amount" value={t.settled_cash_pusd} /> pUSD
            </strong>
          </p>
          <p className="flex flex-wrap justify-between gap-x-3">
            <span>Fees included</span>
            <span>
              <MetricValue kind="amount" value={t.fee_pusd} /> pUSD
            </span>
          </p>
        </div>
      ))}
      {signer.closed.map((lot) => (
        <div key={lot.opening}>
          <strong>
            {lot.execution === "live" ? "Live" : "Isolated"} · Realized {lot.realized_pusd} pUSD
            after {lot.fee_pusd} fees
          </strong>
          <p>
            Fully closed {lot.shares} shares of {lot.asset}. Included in settled cash.
          </p>
          <p className="text-muted-foreground">
            Opening <bdi>{lot.opening}</bdi>
          </p>
        </div>
      ))}
      {signer.legs.length > 0 && (
        <Collapsible>
          <CollapsibleTrigger>
            Matching fills and receipts ({signer.legs.length})
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ol>
              {signer.legs.map((t) => (
                <li key={JSON.stringify([t.order, t.trade])} className="grid gap-1 border-t py-3">
                  <strong>
                    {t.attribution} · {t.state} · {t.side} {t.shares} at {t.price} pUSD
                  </strong>
                  <p>
                    Settled cash{" "}
                    {t.settled_cash_pusd === null ? "unknown" : t.settled_cash_pusd + " pUSD"} · Fee{" "}
                    {t.receipt ? t.receipt.fee + " pUSD" : "unknown"}
                  </p>
                  <p className="text-muted-foreground">
                    Matched {utc(t.matched)} · Updated {utc(t.updated)} · Asset <bdi>{t.asset}</bdi>{" "}
                    · Order <bdi>{t.order}</bdi> · Trade <bdi>{t.trade}</bdi>
                  </p>

                  {t.receipt && (
                    <p>
                      {t.receipt.execution} · Intent {t.receipt.intent} ·{" "}
                      {t.receipt.origin === "copy" ? (
                        <>
                          Leader {t.receipt.leader} · Strategy {t.receipt.draft} r
                          {t.receipt.revision} · Run {t.receipt.run}
                        </>
                      ) : (
                        <>Manual instruction {t.receipt.instruction}</>
                      )}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}

export function PeriodReport({
  data,
  children,
  ref,
}: {
  data: Evidence
  children: ReactNode
  ref: Ref<HTMLDivElement>
}) {
  const { report } = data
  return (
    <div ref={ref} className="grid min-w-0 gap-4 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="grid gap-1">
          <h3 className="text-base">
            {report.cash ? "Reported cash only" : "Wallet report"} · USDC
          </h3>
          <WalletReference address={data.wallet} />
        </div>
        <div className="grid gap-1">
          {report.complete ? (
            <p className="inline-flex items-center gap-2">
              <CircleCheck aria-hidden className="size-4 shrink-0" />
              End of wallet feed for this period
            </p>
          ) : (
            <p className="inline-flex items-center gap-2 font-semibold text-warning">
              <TriangleAlert aria-hidden className="size-4 shrink-0" />
              Partial wallet coverage ·{" "}
              {report.reason === "continuing"
                ? "More history needed"
                : report.reason === "interrupted"
                  ? "Refresh interrupted"
                  : report.reason === "ambiguous"
                    ? "Missing or conflicting records"
                    : "Provider limit reached"}
            </p>
          )}
          {report.valuation && (
            <p className="text-muted-foreground">Reported cash and open positions only</p>
          )}
        </div>
      </div>
      <WalletResult report={report} />
      <div className="flex flex-wrap items-start justify-between gap-x-5 border-y">
        {children}
        <Collapsible className="min-w-0">
          <CollapsibleTrigger>Report identity and version</CollapsibleTrigger>
          <CollapsibleContent className="grid gap-1 pb-3 text-muted-foreground">
            <p>Wallet cutoff {utc(report.through)}</p>
            <p>
              Installation {data.lifetime} · Wallet {data.wallet}
            </p>
            <p>
              Signer {data.signer} · Access revision {data.revision} · Grant{" "}
              {report.interval.operation}
            </p>
            <p>
              Version {report.interval.snapshot} · Checked {utc(data.verified_at)}
            </p>
          </CollapsibleContent>
        </Collapsible>
      </div>
      <div className="grid gap-4 pb-2 @min-[44rem]:grid-cols-2 @min-[44rem]:gap-10">
        <WalletActivity report={report} />
        <SignerFills signer={data.signer_evidence} />
      </div>
    </div>
  )
}
