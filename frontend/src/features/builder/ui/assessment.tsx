import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { formatDecimal } from "@/financial/decimal"
import type { BuilderState } from "../state/use-builder"
import { ResearchAdvice } from "@/financial/research-advice"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Field, FieldGroup, focusIssue, InputField, FieldDescription } from "@/components/ui/field"
import { ChoiceMenu } from "@/components/controls"
import { MarketChoice } from "./market"
import { StrategyRules } from "./rules"
import { CopySize, CopyPreview, EffectRecap, type EffectPlacement } from "./copy-size"
import { policies } from "@/domain/strategy"
import { MetricValue, PriceComparison, QuoteCost } from "@/financial/values"
import { Identity, WalletAddress, WalletReference } from "@/financial/identity"
import { observationTime, providerTime } from "@/platform/format/time"
import { ArrowRight, ScanLine, Check, SlidersHorizontal, Wallet } from "lucide-react"

const outcomes = {
  observed_fit: "Observed fit",
  no_match: "No match",
  insufficient_evidence: "Insufficient evidence",
}

function DraftChoice({ state: s, address }: { state: BuilderState; address: string }) {
  const picked = address === s.input.address
  return (
    <Button
      id={"pick-" + address}
      disabled={s.locked || s.different}
      variant={!picked && (!s.input.address || s.addresses.length === 1) ? "default" : "outline"}
      onClick={() => {
        if (!picked) s.change({ address })
        document.getElementById("draft-name")?.focus()
      }}
    >
      {picked ? <Check /> : <ArrowRight className="rtl:-scale-x-100" />}
      {picked ? "Selected for draft" : "Use for draft"}
    </Button>
  )
}

export function Assessment({ state: s, children }: { state: BuilderState; children?: ReactNode }) {
  const [requestedRecap, setRecap] = useState<EffectPlacement["recap"]>(null)
  // A correction can reopen Advanced without going through its disclosure button.
  const recap = requestedRecap === "rules" && s.rulesOpen ? null : requestedRecap
  function showRecap(at: EffectPlacement["recap"]) {
    const result = document.getElementById("example-result")?.getBoundingClientRect()
    const viewport = window.visualViewport
    const top = viewport?.offsetTop ?? 0
    const bottom = top + (viewport?.height ?? window.innerHeight)
    setRecap(!result || result.top < top || result.bottom > bottom ? at : null)
  }
  const { input, assessment: data, addresses, preferences } = s
  const answer = useRef<HTMLDivElement>(null)
  const readingAt = useRef<number | null>(null)
  useLayoutEffect(() => {
    const result = answer.current
    if (!result || document.activeElement !== result || readingAt.current !== window.scrollY) return
    // Follow this explicit assessment only while the reader stays with its answer.
    result.scrollIntoView({ block: "nearest" })
    readingAt.current = s.checking ? window.scrollY : null
  }, [s.checking, data, s.assessError])
  const capacity = data?.entry_capacity
  const candidate = !s.single && s.request?.picks.length === 1 ? s.request.picks[0] : undefined
  const budget = !!s.request && !s.single && !s.exampleVisible && s.fixed
  const draftBesideSettings = s.rulesOpen || !s.exampleVisible
  const budgetGroup = useRef<HTMLDivElement>(null)
  const effect = useRef<HTMLParagraphElement>(null)
  const jump = useRef<HTMLButtonElement>(null)
  const [needsJump, setNeedsJump] = useState(false)
  useLayoutEffect(() => {
    const group = budgetGroup.current
    const note = effect.current
    if (!budget || !group || !note) return
    const fit = () => {
      // Measure the initial layout without the shortcut's own grid row.
      const link = jump.current
      const extra = link
        ? link.getBoundingClientRect().height + parseFloat(getComputedStyle(group).rowGap)
        : 0
      const needed =
        note.getBoundingClientRect().bottom + window.scrollY - extra > window.innerHeight
      if (!needed && link && document.activeElement === link)
        document.getElementById("budget-check")?.focus()
      setNeedsJump(needed)
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(group)
    window.addEventListener("resize", fit)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", fit)
    }
  }, [budget])
  const saved = candidate && s.byAddress.get(candidate.address)
  const check = (
    <Card
      id="budget-check"
      tabIndex={-1}
      className={
        budget
          ? "grid content-start gap-2 overflow-visible bg-surface p-4 shadow-none @min-[49rem]:row-span-2"
          : "grid gap-y-1 gap-x-3 items-center overflow-visible rounded-none! bg-transparent border-x-0 border-b-0 shadow-none pt-3 @min-[28rem]:grid-cols-[minmax(0,1fr)_auto]"
      }
    >
      <div>
        <h3 className={budget ? "text-base @max-[49rem]:sr-only" : "text-sm"}>
          What can this budget cover?
        </h3>
        <p className="text-caption text-muted-foreground">
          Sample recent Predictions buys in wallet order.
        </p>
      </div>
      <Button
        variant={budget ? "default" : "outline"}
        type="submit"
        aria-describedby="assessment-effect"
        disabled={!s.fixed || !s.plan || !addresses.length || s.locked || s.different}
      >
        <ScanLine data-icon="inline-start" />
        {s.checking ? "Assessing…" : data ? "Assess again" : "Assess budget"}
      </Button>
      <p
        ref={effect}
        className="col-span-full text-muted-foreground text-caption"
        id="assessment-effect"
      >
        {!s.fixed
          ? "Recent-buy assessment supports simple fixed amounts only."
          : !addresses.length
            ? "Choose a wallet to assess recent buys."
            : !s.single && s.request?.publication
              ? "Checks current prices against the selected research" +
                (s.request.later ? " through check " + s.request.later.cycle : "") +
                ". Records a new sample. No cash is reserved."
              : "Records a sample. No cash is reserved."}
      </p>
      <div
        ref={answer}
        id="assessment-answer"
        tabIndex={-1}
        aria-live="polite"
        className="scroll-my-4 col-span-full"
      >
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
              {data.eligible} observed fit · {data.excluded} no match · {data.unknown} insufficient
              evidence
            </p>
            <p className="mt-1 text-muted-foreground">
              {data.universe} Observed fit predicts neither fills nor profit.
            </p>
          </div>
        )}
      </div>
    </Card>
  )
  return (
    <section className="min-w-0 grid gap-5">
      <div ref={budgetGroup} className="grid gap-2 @min-[49rem]:gap-3 min-w-0 @container">
        <div className="flex items-center justify-between gap-2 flex-wrap border-b">
          <h2
            id="copy-settings"
            tabIndex={-1}
            className="flex gap-2 min-h-target items-center text-sm tracking-tight text-primary border-b-2 border-primary"
          >
            <SlidersHorizontal aria-hidden className="size-4" />
            {budget ? "Budget check" : "Copy settings"}
          </h2>
          {s.single ? (
            <Identity
              compact
              wallets={s.identities}
              row={s.selected ?? { name: s.single, address: s.single }}
            />
          ) : s.request ? (
            <p className="text-caption text-muted-foreground">
              From {s.request.origin.toLowerCase()}
            </p>
          ) : (
            <div className="flex items-center flex-wrap gap-2">
              <p className="text-caption text-muted-foreground">
                No wallet selected · Choose a source to preview a draft
              </p>
              <Button
                variant="default"
                type="button"
                onClick={
                  s.wallets.some((w) => w.visible)
                    ? () => document.getElementById("saved-wallets")?.focus()
                    : () => s.discover()
                }
              >
                <Wallet aria-hidden /> Choose wallet
              </Button>
            </div>
          )}
        </div>
        {s.request?.search && s.assessment !== s.request.search.result && (
          <div className="grid gap-2 justify-items-start">
            <p>
              Original search ·{" "}
              <MetricValue kind="amount" value={s.request.search.result.budget_usd} /> USD total ·{" "}
              <MetricValue kind="amount" value={s.request.search.result.entry_usd} /> USD per entry
              · wallet …{s.request.search.wallet.slice(-6)}
            </p>
            <Button
              type="button"
              disabled={s.locked || s.dirty || s.uncertain || s.different}
              onClick={s.importSearch}
            >
              Use search terms and original assessment
            </Button>
            {s.dirty && <p>Save your changes or open a new draft first.</p>}
          </div>
        )}
        {budget && needsJump && (
          <Button
            ref={jump}
            variant="plain"
            size="plain"
            className="justify-self-start"
            onClick={() => document.getElementById("budget-check")?.focus()}
          >
            Review budget
          </Button>
        )}
        {candidate && (
          <div
            role="group"
            aria-label="Assessment 1"
            className="grid gap-y-1 gap-x-2 grid-cols-[minmax(0,1fr)_auto] items-center"
          >
            <div className="flex items-baseline flex-wrap gap-x-2">
              <Identity
                compact
                nameOnly
                row={
                  saved ?? { address: candidate.address, name: candidate.name ?? candidate.address }
                }
              />
              <span className="text-caption text-muted-foreground">
                {!saved && "Unsaved · "}
                {!saved ? (
                  <Button
                    variant="plain"
                    size="plain"
                    className="text-primary text-start whitespace-normal"
                    onClick={() => s.discover(candidate.address)}
                  >
                    Review ranking to save
                  </Button>
                ) : candidate.stale ? (
                  "Stale observation"
                ) : !candidate.provider_at ? (
                  providerTime(candidate.provider_at, preferences.time_zone)
                ) : (
                  "Saved observation"
                )}
              </span>
            </div>
            <div className="@min-[30rem]:row-span-2">
              <DraftChoice state={s} address={candidate.address} />
            </div>
            <div className="col-span-full @min-[30rem]:col-span-1 leading-none">
              <WalletReference address={candidate.address} wallets={s.identities} />
            </div>
          </div>
        )}
        {!s.single && !candidate && !!addresses.length && (
          <div className="text-sm grid gap-x-6 gap-y-2 @min-[49rem]:grid-cols-2 border-b pb-2 wrap-anywhere">
            {addresses.map((address, i) => {
              const wallet = s.byAddress.get(address)
              const pick = s.request?.picks.find((p) => p.address === address)
              return (
                <div
                  key={address}
                  role="group"
                  aria-label={"Assessment " + (i + 1)}
                  className="grid"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Identity
                      compact
                      nameOnly
                      row={wallet ?? { address, name: pick?.name ?? address }}
                    />
                    <span className="text-caption text-muted-foreground shrink-0">
                      {wallet ? (wallet.visible ? "Saved" : "Saved, hidden") : "Unsaved"}
                    </span>
                  </div>
                  <WalletAddress compact address={address} wallets={s.identities} />
                  {s.request?.boardTime && pick && (
                    <small className="text-caption text-muted-foreground">
                      {pick.stale && "Stale · "}Picked from{" "}
                      {observationTime(pick.observed_at, preferences.time_zone, true)}
                    </small>
                  )}
                </div>
              )
            })}
            {!!input.address && (
              <Button variant="outline" onClick={s.useDraftWallet}>
                Assess draft wallet only
              </Button>
            )}
          </div>
        )}
        {!s.single && s.request?.boardTime && (
          <p className="text-caption text-warning">
            Earlier snapshot · Original picks retained. Board observed{" "}
            {observationTime(s.request.boardTime, preferences.time_zone, true)}.
          </p>
        )}
        {s.request?.market && <MarketChoice state={s} market={s.request.market} />}
        {s.single && s.request && !!s.request.picks.length && (
          <Button variant="outline" onClick={s.useComparison}>
            Return to {s.request.origin.toLowerCase()} · {s.request.picks.length}
          </Button>
        )}
        <div
          className={
            budget
              ? "grid gap-y-4 @min-[49rem]:grid-rows-[auto_1fr] @min-[49rem]:grid-cols-[minmax(0,1.12fr)_minmax(0,1fr)] @min-[49rem]:gap-x-6 items-start"
              : "wsplit formgrid copyExample @min-[49rem]:grid-rows-[auto_1fr]"
          }
        >
          <Card
            className={
              budget
                ? "order-2 overflow-visible rounded-none! border-0 shadow-none @min-[49rem]:col-start-1"
                : "wpanel previewPane overflow-visible shadow-none @min-[49rem]:col-start-2 @min-[49rem]:row-start-1 " +
                  (draftBesideSettings ? "" : "@min-[49rem]:sticky @min-[49rem]:top-3")
            }
          >
            <CopyPreview state={s} recap={recap} />
          </Card>
          <div
            className={
              budget
                ? "min-w-0 order-1 col-span-full @container"
                : "wpanel grid gap-4 content-start @container @min-[49rem]:col-start-1 @min-[49rem]:row-start-1 " +
                  (draftBesideSettings ? "@min-[49rem]:row-span-2" : "")
            }
          >
            <form
              id="assess-budget"
              noValidate
              onSubmit={(event) => {
                event.preventDefault()
                if (focusIssue(event.currentTarget)) return
                s.assess()
                answer.current?.focus({ preventScroll: true })
                readingAt.current = window.scrollY
              }}
            >
              <FieldGroup
                className={
                  budget
                    ? "grid gap-3 @min-[49rem]:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] @min-[49rem]:gap-x-6 items-start"
                    : "gap-2.5"
                }
              >
                <div className="grid gap-2 min-w-0">
                  <CopySize state={s} recap={recap} showRecap={showRecap} />
                  <div
                    className="grid gap-3 grid-cols-2 @max-[19rem]:grid-cols-1"
                    onInput={() => showRecap("amount")}
                  >
                    <InputField
                      label="Total budget · USD"
                      id="budget"
                      required
                      disabled={s.locked}
                      className="font-semibold tabular-nums text-base"
                      issue={s.amounts.budget}
                      value={input.budget_usd}
                      onDecimalChange={(budget_usd) => s.change({ budget_usd })}
                    />
                    <InputField
                      label={s.fixed ? "Per entry · USD" : "Max per buy · USD"}
                      id="entry"
                      required
                      disabled={s.locked}
                      className="font-semibold tabular-nums text-base"
                      issue={s.amounts.entry}
                      value={input.entry_usd}
                      onDecimalChange={(entry_usd) => s.change({ entry_usd })}
                    />
                  </div>
                  {recap === "amount" && <EffectRecap state={s} />}
                </div>
                {budget && check}
                <div className="grid gap-3 min-w-0 @container">
                  <Field className="@min-[28rem]:grid @min-[28rem]:grid-cols-[auto_1fr] @min-[28rem]:items-center @min-[28rem]:gap-x-4">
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
                    <FieldDescription className="col-span-full text-caption" id="plan-note">
                      {input.revision
                        ? "Based on revision " + input.revision + "."
                        : "Defaults · " +
                          formatDecimal(s.base.budget_usd) +
                          " USD total · " +
                          formatDecimal(s.base.entry_usd) +
                          " USD per entry."}{" "}
                      Changes apply only to this draft.
                    </FieldDescription>
                  </Field>
                  <StrategyRules state={s} recap={recap} showRecap={showRecap} />
                </div>
                {!budget && check}
              </FieldGroup>
            </form>
          </div>
          <aside
            aria-label="Inactive drafts"
            className={
              budget
                ? "min-w-0 order-3"
                : draftBesideSettings
                  ? "min-w-0 @min-[49rem]:col-start-2 @min-[49rem]:sticky @min-[49rem]:top-3"
                  : "min-w-0 @min-[49rem]:col-start-1"
            }
          >
            {children}
          </aside>
        </div>
      </div>
      {!!addresses.length && (
        <div className="border-t pt-4">
          <h2 className="text-base">Selected wallets</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Review the observation behind each wallet. A saved standing is required to save a draft.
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
        const retained = s.retained(address)
        return (
          <article key={address} className="text-sm border-t pt-4 min-w-0 wrap-anywhere">
            <div className="flex flex-wrap gap-2 justify-between items-center">
              <Identity
                compact
                row={
                  wallet ?? {
                    address,
                    name: s.request?.picks.find((p) => p.address === address)?.name ?? address,
                  }
                }
              />
              <span className="text-caption text-muted-foreground">
                Pick {index + 1} ·{" "}
                {wallet ? (wallet.visible ? "Saved" : "Saved, hidden") : "Unsaved"}
              </span>
            </div>
            <WalletAddress wallets={s.identities} address={address} />
            {!candidate && <DraftChoice state={s} address={address} />}
            {!s.single && s.request && (
              <p className="text-caption text-muted-foreground wrap-anywhere mb-2">
                {s.request.picks[index].source} · {s.request.picks[index].category} ·{" "}
                {s.request.picks[index].period} · {s.request.picks[index].sort} ·{" "}
                {s.request.picks[index].stale ? "Stale · " : ""}
                {observationTime(s.request.picks[index].observed_at, preferences.time_zone, true)}
                {" · "}
                {providerTime(s.request.picks[index].provider_at, preferences.time_zone)}
              </p>
            )}
            {row && (
              <>
                <h3 className="mb-1">{outcomes[row.status]}</h3>
                <p>{row.primary_reason}</p>
                {row.projection?.suggestion && (
                  <ResearchAdvice record={row.projection} zone={preferences.time_zone} />
                )}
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
                    <PriceComparison decision={row} />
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
