import { Label } from "@/components/ui/label"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { Alert } from "@/components/ui/alert"
import { formatDecimal } from "@/financial/decimal"
import { Checkbox } from "@/components/ui/checkbox"
import { savedTarget, type Target } from "@/domain/target"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input, Textarea } from "@/components/ui/input"
import { Identity, WalletAddress } from "@/financial/identity"
import { MetricValue, QuoteCost } from "@/financial/values"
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
  return (
    <div className="grid gap-4 min-w-0 wrap-anywhere text-sm">
      <WalletAddress address={r.address} />
      <div className="grid gap-2">
        <h3>
          First saved standing · {e.period === "all" ? "All time" : e.period} ·{" "}
          {e.category ?? e.standing_scope?.category ?? "Category unverified"}
        </h3>
        <div className="grid grid-cols-3 gap-3 @max-[28rem]:grid-cols-1 tabular-nums">
          <div>
            PnL rank <strong>{e.rank ?? "Unavailable"}</strong>
          </div>
          <div>
            PnL · {e.definitions?.pnl.unit ?? "unit unverified"}{" "}
            <MetricValue value={pnl} kind="change" />
          </div>
          {r.family !== "combos" && (
            <div>
              Volume · {e.definitions?.volume.unit ?? "unit unverified"}{" "}
              <MetricValue value={volume} kind="amount" />
            </div>
          )}
        </div>
        <p className="text-muted-foreground">
          {e.stale ? "Stale · " : ""}
          {e.source} · observed {at(e.observed_at)} · saved {at(r.saved_at)}
        </p>
        <Collapsible>
          <CollapsibleTrigger>Definition &amp; original receipt</CollapsibleTrigger>
          <CollapsibleContent>
            <p>{e.definitions?.pnl.meaning ?? "Original definition unavailable."}</p>
            <p>
              Standing clock {e.standing_observed_at ? at(e.standing_observed_at) : "unavailable"}
            </p>
            <p>Provider clock {e.provider_at ? at(e.provider_at) : "unavailable"}</p>
            <code>{e.observation_id ?? "Receipt unavailable"}</code>
          </CollapsibleContent>
        </Collapsible>
      </div>
      {predictions && (
        <>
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
          {s.show && s.comparison.error && (
            <Alert>
              {s.comparison.error.message} {review ? "Last verified review shown." : ""}
            </Alert>
          )}
          {s.show && review && (
            <div role="status" className="bg-picked rounded-lg p-4">
              <h3>
                {review.status.replaceAll("_", " ")}
                {review.rank_change
                  ? " · " +
                    review.rank_change.places +
                    " places " +
                    review.rank_change.direction.replaceAll("_", " ")
                  : ""}
              </h3>
              <p>{review.explanation}</p>
              <p>
                Current rank {review.current?.rank ?? "unavailable"} ·{" "}
                {review.current?.observed_at ? at(review.current.observed_at) : "no verified time"}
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
                      {formatDecimal(item.budget_usd)} USD · {formatDecimal(item.entry_usd)} USD per
                      entry · {policies[item.policy]}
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
      <form
        className="grid gap-3 border-t pt-4"
        onSubmit={(event) => {
          event.preventDefault()
          s.save()
        }}
      >
        <Field>
          <FieldLabel htmlFor={"label-" + r.family + r.address}>Label</FieldLabel>
          <Input
            id={"label-" + r.family + r.address}
            disabled={disabled}
            maxLength={80}
            autoComplete="off"
            value={s.input.label}
            onChange={(event) => s.update({ label: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={"note-" + r.family + r.address}>Private note</FieldLabel>
          <Textarea
            id={"note-" + r.family + r.address}
            rows={3}
            maxLength={1000}
            disabled={disabled}
            value={s.input.note}
            onChange={(event) => s.update({ note: event.target.value })}
          />
        </Field>
        <Label className="min-h-target">
          <Checkbox
            checked={s.input.visible}
            disabled={disabled}
            onCheckedChange={(visible) => s.update({ visible })}
          />
          Show in saved research
        </Label>
        <p className="text-muted-foreground">
          Hidden records retain their notes, original evidence and drafts. Changes apply only after
          saving.
        </p>
        {s.changed && (
          <div className="bg-muted rounded-lg p-3">
            <h3>
              Confirmed revision {r.revision} · {r.visible ? "Visible" : "Hidden"}
            </h3>
            <p>{r.label || "No label"}</p>
            <p className="whitespace-pre-wrap">{r.note || "No note"}</p>
          </div>
        )}
        <EditActions state={s} title="Save bookmark changes" />
      </form>
    </div>
  )
}
export function BookmarkSummary({
  record: r,
  dirty,
  pending,
}: {
  record: Saved
  dirty: boolean
  pending: boolean
}) {
  return (
    <CollapsibleTrigger className="w-full flex-wrap justify-between gap-3">
      <Identity compact row={r} />
      <span className="text-caption text-muted-foreground">
        {r.label && <bdi>{r.label} · </bdi>}
        {r.family} · revision {r.revision}
        {r.visible ? "" : " · Hidden"}
        {pending ? " · Check pending save" : dirty ? " · Unsaved" : ""}
      </span>
    </CollapsibleTrigger>
  )
}
