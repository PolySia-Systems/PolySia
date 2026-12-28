import { Button } from "@/components/ui/button"
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Gauge } from "lucide-react"
import { Alert } from "@/components/ui/alert"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { fields, rules, useLimits } from "../state/use-limits"
import { utc } from "@/platform/format/time"

const names = { concurrency: "Concurrency cap", budget: "Request budget" }
const reasons = {
  automatic: "Automatic pacing",
  operator: "Operator ceiling",
  budget: "Budget used · waiting for units",
  draining: "Waiting for in-flight requests",
  pressure: "Temporary provider slowdown",
  unresolved: "Reader lost · public reads held",
  restore: "Recovery hold · reads stopped",
}
export function Limits({ control: s }: { control: ReturnType<typeof useLimits> }) {
  const { state, draft, review, submit } = s
  const busy = submit.isPending || !!s.unknown
  if (!state || !draft)
    return (
      <section className="grid gap-2 border-t pt-4">
        <h2 className="flex items-center gap-2 text-base">
          <Gauge aria-hidden className="size-4 text-primary" />
          Public reads
        </h2>
        <p role="status" className="text-caption text-muted-foreground">
          {s.status.isPending
            ? "Checking public capacity…"
            : "Public capacity unavailable. Check the workspace connection and refresh status."}
        </p>
        {s.unknown && (
          <p className="text-warning">
            Outcome unknown. Keep this tab open to check the original change when capacity returns.
          </p>
        )}
      </section>
    )
  return (
    <section className="border-t pt-4 grid gap-2 tabular-nums">
      <h2 className="flex items-center gap-2 text-base">
        <Gauge aria-hidden className="size-4 text-primary" />
        Public reads
      </h2>
      <p className="font-medium">{reasons[state.reason]}</p>
      {state.unresolved > 0 && (
        <Alert>
          {state.unresolved} expired with no result. The host operator must verify shutdown and
          reconcile outstanding work.
        </Alert>
      )}
      <div className="grid grid-cols-2 @max-[25rem]:grid-cols-1 border rounded-control bg-surface @min-[25rem]:divide-x @max-[25rem]:divide-y">
        <p className="p-3 text-caption text-muted-foreground">
          <strong className="block text-lg tracking-tight text-foreground">
            {state.outstanding} of {state.effective.concurrency}
          </strong>{" "}
          in flight
        </p>
        <p className="p-3 text-caption text-muted-foreground">
          <strong className="block text-lg tracking-tight text-foreground">
            {state.spent} of {state.effective.budget}
          </strong>{" "}
          units used in the last {state.window_ms / 1000} seconds
        </p>
      </div>
      <p>
        Saved revision {state.revision} ·{" "}
        {state.applied === state.revision ? "Applied" : "Pending next admission"}
      </p>
      <p className="text-muted-foreground">
        Shadow reserve · {state.reserved_units} units per {state.window_ms / 1000} seconds ·{" "}
        {state.protected_spent} used · {state.protected_active} active
      </p>
      {state.reason === "budget" && state.next_unit_ms && (
        <p>
          First unit returns at {utc(state.next_unit_ms)}. Waiting work checks again automatically.
        </p>
      )}
      {!state.routes.length && (
        <p>
          {state.held
            ? "Verify recovery before resuming public reads."
            : "No public demand recorded. The next eligible request checks current capacity."}
        </p>
      )}
      {state.deliveries.map((d) => (
        <div key={d.workload} className="grid gap-1">
          <p>
            {d.workload === "shadow" ? "Shadow" : d.workload} · {d.valid_on_time} verified on time ·{" "}
            {d.late} late · {d.unverified} unverified
          </p>
          <p className="text-muted-foreground">
            Read deadline {d.deadline_ms / 1000} s · {state.window_ms / 1000} s window starting{" "}
            {utc(d.window_start_ms)} · one result per shared read
          </p>
        </div>
      ))}
      {state.routes.length > 0 && (
        <>
          <p className="text-muted-foreground">
            {state.held
              ? "Verify recovery before resuming public reads."
              : state.reason === "pressure"
                ? "Affected routes slow down automatically. Check their next eligible time below."
                : state.reason === "draining"
                  ? "New reads wait for outstanding work to finish."
                  : "The next eligible request checks current capacity."}
          </p>
          <Collapsible>
            <CollapsibleTrigger>HTTP attempts by route</CollapsibleTrigger>
            <CollapsibleContent className="grid gap-3">
              {state.routes.map((r) => (
                <div key={r.route} className="grid gap-1">
                  <p>
                    {r.route} · up to {Math.min(r.cap, state.effective.concurrency ?? 0)} in flight
                    · {state.window_ms / 1000} s from {utc(r.window_start_ms)} · {r.attempts}{" "}
                    started · {r.retries} retries{" "}
                    {r.retry_at_ms > state.observed_ms ? "· retry after " + utc(r.retry_at_ms) : ""}
                  </p>
                  <p className="text-muted-foreground">
                    Completed in this window · {r.errors} errors · {r.successes} HTTP{" "}
                    {r.successes === 1 ? "success" : "successes"} · {r.waiting ?? 0} waiting
                    {r.waiting ? " · oldest " + r.oldest_ms + " ms" : ""} · {r.wait_ms} ms total
                    wait for starts
                    {r.limited ? " · " + r.limited + " rate limited" : ""}
                    {r.slow ? " · " + r.slow + " slow" : ""}
                    {r.cap !== r.previous
                      ? " · automatic adjustment " + r.previous + " → " + r.cap
                      : ""}
                  </p>
                  <p className="text-muted-foreground">
                    Cumulative · {r.total_starts} started · {r.total_outcomes} HTTP outcomes.
                    Completions can include earlier starts.
                  </p>
                </div>
              ))}
            </CollapsibleContent>
          </Collapsible>
        </>
      )}
      <Collapsible>
        <CollapsibleTrigger>Advanced read limits</CollapsibleTrigger>
        <CollapsibleContent className="grid gap-3 pt-2">
          <p>
            All discretionary public reads on this installation. Each attempt costs one unit,
            including retries. Changes apply at the next admission. Shadow readers keep their
            reserve.
          </p>
          {!state.permitted && (
            <>
              <p>Read only. To edit for five minutes, authorize this tab on the verified host.</p>
              {s.fingerprint && (
                <code className="wrap-anywhere">
                  python3 tools/ops.py reads authorize --fingerprint {s.fingerprint}
                </code>
              )}
              <Button variant="outline" onClick={() => s.status.refetch()}>
                Check operator access
              </Button>
            </>
          )}
          {fields.map((k) => (
            <Field key={k}>
              {state.permitted && !state.held ? (
                <FieldLabel stacked>
                  {names[k]} · {state.requested[k] ?? "Auto"}
                  <Input
                    name={"limit-" + k}
                    inputMode="numeric"
                    placeholder="Auto"
                    disabled={busy}
                    value={draft.values[k]}
                    onChange={(e) => s.update(k, e.target.value)}
                    aria-invalid={s.invalid(k)}
                    aria-describedby={"range-" + k}
                  />
                </FieldLabel>
              ) : (
                <p>
                  {names[k]} · {state.requested[k] ?? "Auto"}
                </p>
              )}
              <FieldDescription id={"range-" + k}>
                {s.invalid(k) ? "Enter " : ""}
                {rules[k].minimum}–{state.maximum[k]} {rules[k].unit} or leave empty for Auto.
              </FieldDescription>
              {state.permitted && !state.held && (
                <Button variant="outline" disabled={busy} onClick={() => s.update(k, "")}>
                  Reset {names[k]} to Auto
                </Button>
              )}
            </Field>
          ))}
          {s.stale && (
            <Alert>
              Limits changed. Your values are retained. Review current limits before starting
              another edit.
            </Alert>
          )}
          {s.edit && (
            <div className="flex flex-wrap gap-2">
              {!review && (
                <Button
                  disabled={
                    busy || !state.permitted || state.held || s.stale || fields.some(s.invalid)
                  }
                  onClick={() => submit.run(false)}
                >
                  Preview limits
                </Button>
              )}
              <Button disabled={busy} variant="outline" onClick={s.discard}>
                Discard edit
              </Button>
            </div>
          )}
          {review && !s.stale && (
            <Alert>
              <p>Revision {draft.revision} · next public admission</p>
              {fields.map((k) => (
                <p key={k}>
                  {names[k]} · {review.before[k] ?? "Auto"} → {review.after[k] ?? "Auto"}
                </p>
              ))}
              <p>Excess work waits. Spent units stay charged. No job starts.</p>
              <Button
                disabled={busy || !state.permitted || state.held}
                onClick={() => submit.run(true)}
              >
                Apply read limits
              </Button>
            </Alert>
          )}
          {s.notice && <p role="status">{s.notice}</p>}
          {s.unknown && (
            <Alert>
              <p>Reference {s.unknown.request.reference}</p>
              <Button
                variant="outline"
                disabled={!state.permitted || s.check.isPending}
                onClick={() => s.check.run(undefined)}
              >
                Check original change
              </Button>
              {s.check.error && (
                <p>No verified receipt. Keep the reference and check with the operator.</p>
              )}
            </Alert>
          )}
          {state.permitted && state.recent.length > 0 && (
            <Collapsible>
              <CollapsibleTrigger>Recent confirmed changes</CollapsibleTrigger>
              <CollapsibleContent>
                {state.recent.map((r) => (
                  <p key={r.request.reference}>
                    Revision {r.resulting_revision} · {r.after.concurrency ?? "Auto"} in flight ·{" "}
                    {r.after.budget ?? "Auto"} units · {r.request.reference}
                    <span className="block wrap-anywhere">
                      {r.authority === "host"
                        ? "Host operator"
                        : r.authority
                          ? "Delegated session " + r.authority
                          : "Authority unknown"}
                    </span>
                  </p>
                ))}
              </CollapsibleContent>
            </Collapsible>
          )}
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}
