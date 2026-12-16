import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { formatDecimal } from "@/financial/decimal"
import type { BuilderState } from "../state/use-builder"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { Card } from "@/components/ui/card"
import { Field, FieldGroup, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { ChoiceMenu } from "@/components/controls"
import { StrategyRules } from "./rules"
import { CopySize } from "./copy-size"
import { policies } from "@/domain/strategy"
import { MetricValue, QuoteCost } from "@/financial/values"
import { Identity, WalletAddress } from "@/financial/identity"
import { observationTime } from "@/platform/format/time"
import { ArrowRight, ScanLine, Check } from "lucide-react"

const outcomes = {
  observed_fit: "Observed fit",
  no_match: "No match",
  insufficient_evidence: "Insufficient evidence",
}

export function Assessment({ state: s }: { state: BuilderState }) {
  const { input, assessment: data, addresses, preferences } = s
  const capacity = data?.entry_capacity
  return (
    <section className="min-w-0 grid gap-5">
      <Card className="p-5 @max-[36rem]:p-4 gap-3 @container">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2>Copy settings</h2>
          {s.single ? (
            <Identity compact row={s.selected ?? { name: s.single, address: s.single }} />
          ) : s.request ? (
            <h3>Assessing · {s.request.origin}</h3>
          ) : (
            <span className="text-muted-foreground">No wallet selected</span>
          )}
        </div>
        {s.single && s.ambiguous(s.single) && (
          <code className="text-xs text-end wrap-anywhere select-all">{s.single}</code>
        )}
        {!s.single && !!addresses.length && (
          <div className="text-sm space-y-2 wrap-anywhere">
            {addresses.map((a, i) => (
              <div key={a} role="group" aria-label={"Assessment " + (i + 1)}>
                <Identity
                  row={{
                    name: s.request?.picks.find((p) => p.address === a)?.name ?? a,
                    address: a,
                  }}
                />
                <WalletAddress address={a} />
              </div>
            ))}
            {!!input.address && (
              <Button variant="outline" onClick={s.useDraftWallet}>
                Assess draft wallet only
              </Button>
            )}
          </div>
        )}
        {s.single && s.request && (
          <Button variant="outline" onClick={s.useComparison}>
            Return to {s.request.origin.toLowerCase()} · {s.request.picks.length}
          </Button>
        )}
        <form
          onSubmit={(event) => {
            event.preventDefault()
            s.assess()
            document.getElementById("assessment-answer")?.focus()
          }}
        >
          <FieldGroup className="gap-3">
            <div className="grid gap-3 grid-cols-2 @max-[19rem]:grid-cols-1">
              <Field data-invalid={!s.plan}>
                <FieldLabel htmlFor="budget">Total budget · USD</FieldLabel>
                <Input
                  id="budget"
                  className="font-semibold tabular-nums"
                  required
                  inputMode="decimal"
                  disabled={s.locked}
                  aria-invalid={!s.plan}
                  aria-describedby={s.plan ? "plan-note" : "plan-note budget-error"}
                  value={input.budget_usd}
                  onChange={(event) => s.change({ budget_usd: event.target.value })}
                />
              </Field>
              <Field data-invalid={!s.plan}>
                <FieldLabel htmlFor="entry">
                  {s.fixed ? "Per entry · USD" : "Max per buy · USD"}
                </FieldLabel>
                <Input
                  id="entry"
                  className="font-semibold tabular-nums"
                  required
                  inputMode="decimal"
                  disabled={s.locked}
                  aria-invalid={!s.plan}
                  aria-describedby={s.plan ? "plan-note" : "plan-note budget-error"}
                  value={input.entry_usd}
                  onChange={(event) => s.change({ entry_usd: event.target.value })}
                />
              </Field>
            </div>
            <CopySize state={s} />
            <Field>
              <span className="font-medium">Holding policy</span>
              <ChoiceMenu
                className="w-full justify-between whitespace-normal"
                label="Holding policy"
                options={policies}
                value={input.policy}
                disabled={s.locked}
                onChange={(policy) =>
                  s.change({
                    policy,
                    ...(input.rules &&
                      policy === "hold_to_resolution" && {
                        rules: { ...input.rules, fraction_sold: false },
                      }),
                  })
                }
              />
              <FieldDescription id="plan-note">
                {input.revision
                  ? "Opened from draft revision " + input.revision + "."
                  : "Started with workspace defaults of " +
                    formatDecimal(s.base.budget_usd) +
                    " USD total and " +
                    formatDecimal(s.base.entry_usd) +
                    " USD per entry."}{" "}
                Editing here leaves preferences unchanged.
              </FieldDescription>
            </Field>
            <StrategyRules state={s} />
            {!s.plan && (
              <Alert id="budget-error">
                Use 0.01 to 1,000,000 USD with up to two decimals. The entry allowance must fit
                inside the budget.
              </Alert>
            )}
            <div className="border-t pt-4 grid gap-2">
              <h3>What can your budget cover?</h3>
              <p className="text-muted-foreground">
                Sample recent Predictions buys for up to three wallets, in your selection order.
              </p>
              <Button
                variant="outline"
                className="justify-self-start"
                type="submit"
                disabled={!s.fixed || !s.plan || !addresses.length || s.locked || s.different}
              >
                <ScanLine data-icon="inline-start" />
                {s.checking ? "Assessing…" : data ? "Assess again" : "Assess budget"}
              </Button>
              <p className="text-muted-foreground text-caption">
                {s.fixed
                  ? "An assessment records a sample. No cash is reserved."
                  : "Recent-buy assessment supports simple fixed amounts only."}
              </p>
            </div>
          </FieldGroup>
        </form>
        <div id="assessment-answer" tabIndex={-1} aria-live="polite">
          {s.checking && <p>Checking selected wallets…</p>}
          {s.assessError && (
            <Alert>
              {s.assessError.message} {data ? "Showing the last verified assessment." : ""}
            </Alert>
          )}
          {capacity && data && (
            <div role="status" className="border-t pt-4">
              <p className="flex flex-wrap gap-x-3 items-baseline">
                <strong className="text-3xl tracking-tight tabular-nums">
                  {capacity.full_allowance_entries}
                </strong>{" "}
                full allowances of {formatDecimal(capacity.entry_usd)} USD before cash returns
              </p>
              <p className="mt-1 text-caption text-muted-foreground">
                {capacity.cash_allowances} covered by initial cash · {capacity.remaining_approvals}{" "}
                entry approvals. Each needs a separate eligible opportunity.
              </p>
              <p className="mt-3 font-medium">
                {data.eligible} observed fit · {data.excluded} no match · {data.unknown}{" "}
                insufficient evidence
              </p>
              <p className="mt-1 text-muted-foreground">
                {data.universe} Observed fit predicts neither fills nor profit.
              </p>
            </div>
          )}
        </div>
      </Card>
      {!!addresses.length && (
        <div>
          <h2>Selected wallets</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Choose one wallet for your draft. Save its standing in Discovery before saving a draft.
          </p>
        </div>
      )}
      {addresses.map((address, index) => {
        const row = data?.results[index]
        const sample = row?.sample
        const q = row?.entry_quote
        const book = sample?.book
        const received = (book ?? sample?.observed_levels)?.received_ms
        const wallet = s.wallets.find((w) => w.address === address)
        const picked = address === input.address
        const retained = s.retained(address)
        return (
          <article key={address} className="text-sm border-t pt-4 min-w-0 wrap-anywhere">
            <div className="flex flex-wrap gap-2 justify-between items-center">
              <Identity compact row={wallet ?? { address, name: address }} />
              <span className="text-caption text-muted-foreground">
                Pick {index + 1} ·{" "}
                {wallet ? (wallet.visible ? "Saved" : "Saved, hidden") : "Unsaved"}
              </span>
            </div>
            <WalletAddress address={address} />
            {!s.single && s.request && (
              <p className="text-caption text-muted-foreground wrap-anywhere mb-2">
                {s.request.picks[index].source} · {s.request.picks[index].category} ·{" "}
                {s.request.picks[index].period} · {s.request.picks[index].sort} ·{" "}
                {s.request.picks[index].stale ? "Stale · " : ""}
                {observationTime(s.request.picks[index].observed_at, preferences.time_zone, true)}
                {" · Provider "}
                {s.request.picks[index].provider_at
                  ? observationTime(
                      s.request.picks[index].provider_at!,
                      preferences.time_zone,
                      true
                    )
                  : "unavailable"}
              </p>
            )}
            {row && (
              <>
                <h3 className="mb-1">{outcomes[row.status]}</h3>
                <p>{row.primary_reason}</p>
                {sample && (
                  <p className="mt-2 text-muted-foreground text-caption">
                    {sample.stale ? "Stale · " : ""}
                    {sample.market && <>{sample.market} · </>}
                    {sample.outcome && <>{sample.outcome} · </>}
                    {sample.sample_size} activity rows {sample.more ? "· partial sample " : ""}·{" "}
                    {observationTime(sample.observed_at, preferences.time_zone, true)}
                  </p>
                )}
                {book && (
                  <dl className="grid grid-cols-3 @max-[32rem]:grid-cols-1 gap-3 mt-4 text-caption text-muted-foreground [&_dd]:font-medium [&_dd]:text-foreground">
                    <div>
                      <dt>Ask · USD/share</dt>
                      <dd>
                        <MetricValue kind="amount" value={book.ask} />
                      </dd>
                    </div>
                    <div>
                      <dt>Depth · shares</dt>
                      <dd>
                        <MetricValue kind="amount" value={book.depth} />
                      </dd>
                    </div>
                    <div>
                      <dt>Minimum · USD</dt>
                      <dd>
                        <MetricValue kind="amount" value={book.minimum_cost} />
                      </dd>
                    </div>
                  </dl>
                )}
                <Collapsible>
                  <CollapsibleTrigger>Evidence &amp; limits</CollapsibleTrigger>
                  <CollapsibleContent>
                    <p className="whitespace-pre-line leading-relaxed">{row.reason}</p>
                    {sample && sample.trade_at && sample.price && (
                      <p>
                        Leader buy · {sample.shares && <>{sample.shares} shares at </>}
                        {formatDecimal(sample.price)} USD/share at{" "}
                        {observationTime(sample.trade_at, preferences.time_zone, true)}
                      </p>
                    )}
                    {sample?.transaction && (
                      <p className="text-caption">
                        Transaction <code>{sample.transaction}</code>
                      </p>
                    )}
                    {sample?.condition && (
                      <p className="text-caption">
                        Condition <code>{sample.condition}</code> · Token{" "}
                        <code>{sample.asset ?? "unavailable"}</code>
                        {sample.outcome_index != null && (
                          <> · Outcome index {sample.outcome_index}</>
                        )}
                      </p>
                    )}
                    {received !== undefined && (
                      <p>
                        Book received · {observationTime(received, preferences.time_zone, true)}
                      </p>
                    )}
                    {book?.bid && (
                      <p>
                        Bid · {formatDecimal(book.bid)} USD/share{" "}
                        {book.bid_size ? " · " + book.bid_size + " shares" : ""}
                      </p>
                    )}
                    {sample?.observed_levels?.bid && (
                      <p>
                        Bid · {formatDecimal(sample.observed_levels.bid)} USD/share{" "}
                        {sample.observed_levels.bid_size
                          ? " · " + sample.observed_levels.bid_size + " shares"
                          : ""}{" "}
                        · ask unavailable
                      </p>
                    )}
                    {q && <QuoteCost quote={q} zone={preferences.time_zone} />}
                    {book && (
                      <p>
                        Minimum {book.minimum} shares · quote{" "}
                        {observationTime(book.at, preferences.time_zone, true)}
                      </p>
                    )}
                    <p className="mt-3 text-caption text-muted-foreground">
                      {sample?.source ?? "No sample"} ·{" "}
                      <code>{row.observation_id ?? "No receipt"}</code>
                    </p>
                  </CollapsibleContent>
                </Collapsible>
              </>
            )}
            <Button
              variant={picked ? "default" : "outline"}
              id={"pick-" + address}
              disabled={s.locked}
              className="mt-2"
              onClick={() => {
                if (!picked) s.change({ address })
                document.getElementById("draft-name")?.focus()
              }}
            >
              {picked ? <Check /> : <ArrowRight className="rtl:-scale-x-100" />}
              {picked ? "Selected for draft" : "Use for draft"}
            </Button>
            {!s.assessError &&
              wallet &&
              row?.observation_id &&
              (retained === "first" ? (
                <p>First decision on file. The latest retained decision differs.</p>
              ) : retained === "latest" ? (
                <p className="mt-2">Decision on file · bookmark revision {wallet.revision}</p>
              ) : (
                <Button
                  variant="ghost"
                  className="mt-2"
                  disabled={s.locked || s.decisions.blocked(address)}
                  onClick={() => s.retain(address)}
                >
                  Save budget evidence
                </Button>
              ))}
            {s.decisions.status?.value.address === address &&
              s.decisions.status.value.assessment === data && (
                <p role="status">{s.decisions.status.message}</p>
              )}
          </article>
        )
      })}
      {s.decisions.error && <Alert>{s.decisions.error.message}</Alert>}
      {s.decisions.pending.map((record) => (
        <Alert key={record.value.address}>
          {record.conflict ? "Conflict. " : ""}Budget evidence unconfirmed for{" "}
          <code className="wrap-anywhere">{record.value.address}</code> · revision{" "}
          {record.value.revision}. The earlier request may still complete.{" "}
          <Button
            id={"decision-" + record.value.address}
            disabled={s.busy}
            onClick={() => s.decisions.check(record)}
          >
            Check saved decision
          </Button>
          {record.retry &&
            s.wallets.some(
              (w) => w.address === record.value.address && w.revision === record.value.revision
            ) && (
              <Button disabled={s.busy} onClick={() => s.decisions.retry(record)}>
                Retry identical decision
              </Button>
            )}
        </Alert>
      ))}
    </section>
  )
}
