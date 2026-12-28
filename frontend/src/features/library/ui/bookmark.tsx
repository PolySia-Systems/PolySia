import { instant } from "@/domain/instant"
import { fields, studyReadings, type FieldId } from "@/domain/study"
import { Label } from "@/components/ui/label"
import { ObservationSeries } from "@/components/observation-series"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { Alert } from "@/components/ui/alert"
import { formatDecimal } from "@/financial/decimal"
import { Checkbox } from "@/components/ui/checkbox"
import { savedTarget, type Target } from "@/domain/target"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input, Textarea } from "@/components/ui/input"
import type { WalletSet } from "@/domain/wallet"
import { Identity, WalletAddress, WalletReference } from "@/financial/identity"
import { ResearchAdvice } from "@/financial/research-advice"
import { MetricValue, PriceComparison, QuoteCost } from "@/financial/values"
import { observationTime } from "@/platform/format/time"
import { policies } from "@/domain/strategy"
import type { Saved, useBookmark } from "../state/use-library"
import { EditActions } from "@/components/edit-actions"
export function BookmarkView({
  record: r,
  state: s,
  zone,
  build,
}: {
  record: Saved
  state: ReturnType<typeof useBookmark>
  zone: string
  build: (p: Target) => void
}) {
  const at = (d: string | number) => observationTime(d, zone, true)
  const { evidence: e, budget_review: latest, first_budget_review: first } = r
  const { pnl, volume } = e
  const review = s.comparison.data
  const disabled = s.busy || !!s.pending || s.discard
  const predictions = r.family === "predictions"
  const measures =
    predictions && e.discovery
      ? studyReadings(r.address, { ...e.discovery, through: instant(r.saved_at) })
      : {}
  return (
    <div className="grid items-start gap-4 px-4 pb-4 min-w-0 wrap-anywhere text-sm @min-[54rem]:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
      <div className="grid gap-3 min-w-0">
        <WalletAddress address={r.address} />
        {predictions && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={s.comparison.isFetching} onClick={s.review}>
              {s.comparison.isFetching ? "Checking standing…" : "Check for change"}
            </Button>
            <Button
              id={"assess-library-" + r.family + "-" + r.address}
              onClick={() => build(savedTarget(r))}
            >
              Assess in Builder
            </Button>
          </div>
        )}
        <div className="grid gap-2">
          <h3>
            First saved standing · {e.period === "all" ? "All time" : e.period} ·{" "}
            {e.category ?? e.standing_scope?.category ?? "Category unverified"}
          </h3>
          <dl className="grid grid-flow-col auto-cols-fr @max-[31rem]:grid-flow-row @max-[31rem]:divide-y @min-[31rem]:divide-x rounded-control border bg-card tabular-nums [&>div]:px-3 [&>div]:py-2 [&_dt]:text-caption [&_dt]:text-muted-foreground [&_dd]:font-semibold [&_dd]:text-base">
            <div>
              <dt>PnL rank</dt>
              <dd>{e.rank ?? "Unavailable"}</dd>
            </div>
            <div>
              <dt>PnL · {e.definitions?.pnl.unit ?? "unit unverified"}</dt>
              <dd>
                <MetricValue value={pnl} kind="change" />
              </dd>
            </div>
            {r.family !== "combos" && (
              <div>
                <dt>Volume · {e.definitions?.volume.unit ?? "unit unverified"}</dt>
                <dd>
                  <MetricValue value={volume} kind="amount" />
                </dd>
              </div>
            )}
          </dl>
          <p className="text-muted-foreground">
            {e.stale ? "Stale · " : ""}
            {e.source} · observed {at(e.observed_at)} · saved {at(r.saved_at)}
          </p>
          {e.discovery && (
            <p className="wrap-anywhere">
              Found through a buy in {e.discovery.buyer.event} at {at(e.discovery.buyer.at)}.
              Outside the {e.discovery.basis.boards[0].size} all-time and{" "}
              {e.discovery.basis.boards[1].size} weekly entries checked. The standing was checked
              separately.
            </p>
          )}
          <Collapsible>
            <CollapsibleTrigger>Definition &amp; original receipt</CollapsibleTrigger>
            <CollapsibleContent>
              <p>{e.definitions?.pnl.meaning ?? "Original definition unavailable."}</p>
              <p>
                Standing clock {e.standing_observed_at ? at(e.standing_observed_at) : "unavailable"}
              </p>
              <p>Provider clock {e.provider_at ? at(e.provider_at) : "unavailable"}</p>
              <code>{e.observation_id ?? "Receipt unavailable"}</code>
              {e.discovery && (
                <p className="wrap-anywhere">
                  Sample {e.discovery.revision} · observed {at(e.discovery.basis.observed_at)} ·
                  transaction {e.discovery.buyer.transaction}
                </p>
              )}
              {Object.entries(measures).map(([key, reading]) => (
                <div key={key} className="mt-2 text-caption tabular-nums">
                  <strong>
                    {fields[key as FieldId][0]} ·{" "}
                    {reading.value === undefined
                      ? "Unavailable"
                      : reading.value + " " + reading.unit}
                  </strong>
                  <p>{reading.detail}</p>
                  <ObservationSeries rows={reading.series} />
                </div>
              ))}
            </CollapsibleContent>
          </Collapsible>
        </div>
        {predictions && (
          <>
            {s.show && s.comparison.error && (
              <Alert>
                {s.comparison.error.message} {review ? "Last verified review shown." : ""}
              </Alert>
            )}
            {s.show && review && (
              <div className="grid gap-2">
                <Alert tone="status" className="mb-0">
                  <h3>
                    {review.status.replaceAll("_", " ")}
                    {review.rank_change
                      ? " · " +
                        review.rank_change.places +
                        " places " +
                        review.rank_change.direction.replaceAll("_", " ")
                      : ""}
                  </h3>
                </Alert>
                <p>{review.explanation}</p>
                <p>
                  Current rank {review.current?.rank ?? "unavailable"} ·{" "}
                  {review.current?.observed_at
                    ? at(review.current.observed_at)
                    : "no verified time"}
                </p>
              </div>
            )}
            {latest && (
              <div className="grid gap-3">
                <h3>Saved budget evidence</h3>
                {[first, latest].map((item, i) =>
                  item && (i === 0 || item.observation_id !== first?.observation_id) ? (
                    <div key={item.observation_id} className="border-s-2 ps-3">
                      <strong>
                        {i
                          ? "Latest"
                          : first?.observation_id === latest.observation_id
                            ? "First and latest"
                            : "First"}{" "}
                        · {item.status.replaceAll("_", " ")}
                      </strong>
                      <p>
                        {formatDecimal(item.budget_usd)} USD · {formatDecimal(item.entry_usd)} USD
                        per entry · {policies[item.policy]}
                      </p>
                      <p>
                        {item.market ?? "Market unavailable"} · {at(item.observed_at)}
                      </p>
                      <Collapsible>
                        <CollapsibleTrigger>Recorded decision</CollapsibleTrigger>
                        <CollapsibleContent>
                          <p className="whitespace-pre-line">{item.reason}</p>
                          <p>
                            {item.minimum_cost === null
                              ? "Minimum cost unavailable"
                              : "Minimum cost · " + formatDecimal(item.minimum_cost) + " USD"}
                          </p>
                          <ResearchAdvice record={item} zone={zone} />
                          <PriceComparison decision={item} />
                          {item.entry_quote ? (
                            <>
                              <p>
                                Saved ask · {formatDecimal(item.entry_quote.ask_usd_per_share)}{" "}
                                USD/share · {item.entry_quote.ask_depth_shares} shares available
                              </p>
                              <QuoteCost quote={item.entry_quote} zone={zone} />
                            </>
                          ) : (
                            <p>No entry quote for this decision.</p>
                          )}
                          <p>Assessed {at(item.decision_ms)}</p>
                          <p>{item.source}</p>
                          <code>{item.observation_id}</code>
                        </CollapsibleContent>
                      </Collapsible>
                    </div>
                  ) : null
                )}
                <p>These are historical observations. Reassess to check current conditions.</p>
              </div>
            )}
          </>
        )}
      </div>
      <Card className="p-3 @max-[24rem]:p-2.5 shadow-none">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3>Private annotations</h3>
          <span className="text-caption text-muted-foreground">
            <bdi>{r.name || r.address}</bdi>
          </span>
        </div>
        <form
          className="grid gap-2 min-w-0"
          onSubmit={(event) => {
            event.preventDefault()
            s.save()
          }}
        >
          <Field className="grid items-center grid-cols-[auto_minmax(0,1fr)] @max-[24rem]:grid-cols-1">
            <FieldLabel htmlFor={"label-" + r.family + r.address}>Label</FieldLabel>
            <Input
              id={"label-" + r.family + r.address}
              name="bookmark-label"
              disabled={disabled}
              maxLength={80}
              autoComplete="off"
              value={s.input.label}
              {...s.text.field((label) => s.update({ label }))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={"note-" + r.family + r.address}>Private note</FieldLabel>
            <Textarea
              id={"note-" + r.family + r.address}
              name="bookmark-note"
              autoComplete="off"
              rows={3}
              maxLength={1000}
              disabled={disabled}
              value={s.input.note}
              {...s.text.field((note) => s.update({ note }))}
            />
          </Field>
          {s.text.warning && <p role="alert">{s.text.warning}</p>}
          <Label className="min-h-target">
            <Checkbox
              checked={s.input.visible}
              disabled={disabled}
              onCheckedChange={(visible) => s.update({ visible })}
            />
            Show in saved research
          </Label>
          <p className="text-muted-foreground text-caption">
            Hiding keeps notes, evidence and drafts. Save to apply changes.
          </p>
          {s.changed && (
            <div className="bg-muted rounded-control p-2 text-caption">
              <h3>
                Confirmed revision {r.revision} · {r.visible ? "Visible" : "Hidden"}
              </h3>
              {r.label || r.note ? (
                <>
                  <p>{r.label || "No label"}</p>
                  <p className="whitespace-pre-wrap">{r.note || "No note"}</p>
                </>
              ) : (
                <p>No saved label or note</p>
              )}
            </div>
          )}
          <EditActions
            state={s}
            title="Save bookmark changes"
            afterDiscard={(form) => {
              const field = s.changedFields[0]
              form
                .querySelector<HTMLElement>(
                  field === "visible"
                    ? '[role="checkbox"]'
                    : field === "note"
                      ? "textarea"
                      : "input"
                )
                ?.focus()
            }}
          />
        </form>
      </Card>
    </div>
  )
}
export function BookmarkSummary({
  id,
  record: r,
  dirty,
  pending,
  conflict,
  identities,
}: {
  record: Saved
  dirty: boolean
  pending: boolean
  conflict: boolean
  id: string
  identities: WalletSet
}) {
  const change = pending
    ? "Check pending save"
    : conflict
      ? "Changed elsewhere"
      : dirty
        ? "Unsaved"
        : ""
  const family = r.family[0].toUpperCase() + r.family.slice(1)
  const revision = (change ? "Saved · Revision " : "Revision ") + r.revision
  const study = r.evidence
  const scope = study.category ?? study.standing_scope?.category ?? "Category unverified"
  const measures = [
    {
      title: "First saved PnL",
      value: study.pnl,
      unit: study.definitions?.pnl.unit,
      kind: "change",
    },
    { title: "Volume", value: study.volume, unit: study.definitions?.volume.unit, kind: "amount" },
  ] as const
  return (
    <CollapsibleTrigger
      id={id}
      className="w-full min-h-adaptive-row flex-row-reverse gap-2 px-4 py-2 font-normal hover:bg-surface aria-expanded:bg-picked aria-expanded:shadow-current focus-visible:-outline-offset-2 @max-[32rem]:px-2"
    >
      <span className="grid min-w-0 flex-1 items-center gap-x-3 gap-y-2 grid-cols-3 @max-[33rem]:grid-cols-2 @max-[19rem]:grid-cols-1 @min-[48rem]:grid-cols-(--library-columns)">
        <span className="min-w-0 col-span-2 grid gap-0.5 @max-[33rem]:col-span-full @min-[48rem]:col-auto">
          <span className="flex items-center flex-wrap gap-x-3">
            <Identity compact nameOnly row={r} />
            <span className="text-compact text-muted-foreground">{revision}</span>
            {!r.visible && <span className="text-caption">Hidden</span>}
            {change && <strong className="text-warning text-caption">{change}</strong>}
            {r.label && <bdi className="text-caption text-muted-foreground">{r.label}</bdi>}
          </span>
          <span className="[&_bdi]:text-xs">
            <WalletReference address={r.address} wallets={identities} />
          </span>
        </span>
        <span className="grid gap-0.5 text-caption text-body @min-[33rem]:@max-[48rem]:text-end">
          <span className="font-medium">{family}</span>
          <span className="text-muted-foreground">
            {study.stale && <span className="text-warning">Stale · </span>}
            {study.period === "all" ? "All time" : study.period} · {scope}
          </span>
        </span>
        <span className="grid gap-0.5 text-caption text-muted-foreground tabular-nums text-end @max-[19rem]:text-start @min-[33rem]:@max-[48rem]:text-start">
          <span className="@min-[48rem]:sr-only">First PnL rank</span>
          <strong className="text-sm text-foreground">{study.rank ?? "Unavailable"}</strong>
        </span>
        {measures.map(({ title, value, unit, kind }) => (
          <span
            key={title}
            className="grid gap-y-0.5 items-baseline text-caption tabular-nums @max-[48rem]:flex @max-[48rem]:flex-wrap @max-[48rem]:gap-x-1.5 last:@min-[19rem]:justify-end last:@min-[19rem]:text-end @min-[33rem]:justify-end @min-[33rem]:text-end"
          >
            <span className="w-full text-muted-foreground @min-[48rem]:sr-only">{title}</span>
            {kind === "amount" && r.family === "combos" ? (
              <span className="text-muted-foreground">Not published</span>
            ) : (
              <>
                <strong className="text-sm font-semibold">
                  <MetricValue kind={kind} value={value} />
                </strong>
                <span className="text-muted-foreground">{unit ?? "unit unverified"}</span>
              </>
            )}
          </span>
        ))}
      </span>
    </CollapsibleTrigger>
  )
}
