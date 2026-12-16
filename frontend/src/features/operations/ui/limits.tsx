import { Button } from "@/components/ui/button"
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Card } from "@/components/ui/card"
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
  restore: "Recovery hold · reads stopped",
}
export function Limits({ control: s }: { control: ReturnType<typeof useLimits> }) {
  const { state, draft, review, submit } = s
  const busy = submit.isPending || !!s.unknown
  if (!state || !draft)
    return (
      <p role="status">
        {s.status.isPending
          ? "Checking public capacity…"
          : "Public capacity unavailable. Check the workspace connection."}
      </p>
    )
  return (
    <Card as="section" className="p-5 grid gap-3">
      <h2>Public reads</h2>
      <p className="font-medium">{reasons[state.reason]}</p>
      <p>
        {state.outstanding} of {state.effective.concurrency} in flight · {state.spent} of{" "}
        {state.effective.budget} units used in the last {state.window_ms / 1000} seconds
      </p>
      <p>
        Saved revision {state.revision} ·{" "}
        {state.applied === state.revision ? "Applied" : "Pending next admission"}
      </p>
      {state.routes.map((r) => (
        <p key={r.route}>
          {r.route} · up to {Math.min(r.cap, state.effective.concurrency ?? 0)} in flight ·{" "}
          {r.attempts} attempts · {r.retries} retries · {r.errors} errors{" "}
          {r.retry_at_ms > state.observed_ms ? "· retry after " + utc(r.retry_at_ms) : ""}
        </p>
      ))}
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
                <code>python3 tools/ops.py reads authorize --fingerprint {s.fingerprint}</code>
              )}
              <Button variant="outline" onClick={() => s.status.refetch()}>
                Check operator access
              </Button>
            </>
          )}
          {fields.map((k) => (
            <Field key={k}>
              <FieldLabel stacked>
                {names[k]} · {state.requested[k] ?? "Auto"}
                {state.permitted && !state.held && (
                  <Input
                    inputMode="numeric"
                    placeholder="Auto"
                    disabled={busy}
                    value={draft.values[k]}
                    onChange={(e) => s.update(k, e.target.value)}
                    aria-invalid={s.invalid(k)}
                    aria-describedby={"range-" + k}
                  />
                )}
              </FieldLabel>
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
          {s.unknown && <p>Reference {s.unknown.request.reference}</p>}
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
