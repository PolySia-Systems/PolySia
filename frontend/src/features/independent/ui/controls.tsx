import { focusHeading, useReviewFocus } from "@/components/controls"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { useControls, type Run, type ControlActivity } from "../state/use-controls"

const labels = {
  pause: "Pause entries",
  resume: "Resume entries",
  supervise: "Start monitoring",
  unsupervise: "Stop monitoring",
}
const effects = {
  pause:
    "Cancel any unsent buy and release its reservation. Monitoring stays as it is. Sales and settlement can continue.",
  resume:
    "Clear the entry pause and gap for new observations only. This does not start monitoring.",
  supervise:
    "Request one reader for this run. Paused entries remain paused. Verify the next poll separately.",
  unsupervise:
    "Stop automatic public reading and pause entries. Cancel unsent buys, not pending sales. Existing holdings and settlement obligations remain. Restart reading and resume entries separately.",
}

export function Controls({
  run,
  blocked,
  activity,
}: {
  run: Run
  blocked: boolean
  activity: ControlActivity
}) {
  const { review, slots, submit, current, open, close } = useControls(run, activity, blocked)
  const stale =
    blocked ||
    (review?.action === "resume" && run.resume_blocker !== null) ||
    (!!review && review.version !== run.control_version)
  const focus = useReviewFocus(open, close, "independent-" + run.run, stale)
  if (run.config.source !== "public") return null
  const { state, config } = run
  const busy = (!!current && !current.result) || submit.isPending || !!review || blocked
  return (
    <section className="text-sm grid gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        {(
          [
            state.paused || state.gap ? "resume" : "pause",
            state.supervised ? "unsupervise" : "supervise",
          ] as const
        ).map((action) => (
          <Button
            key={action}
            variant="outline"
            disabled={busy || (action === "resume" && run.resume_blocker !== null)}
            onClick={(e) => focus.review(e.currentTarget, action)}
          >
            {labels[action]}
          </Button>
        ))}
        <span className="text-muted-foreground">
          Monitoring shows the saved setting. Check Operations for worker evidence.
        </span>
      </div>
      {(state.paused || state.gap) && run.resume_blocker && <p>{run.resume_blocker}</p>}
      {review && (
        <Card className="p-4 grid gap-3" onKeyDown={focus.onKeyDown}>
          <strong tabIndex={-1} ref={focusHeading}>
            Independent Shadow · {config.draft?.name ?? config.leader}{" "}
            {config.draft && " · revision " + config.draft.revision}
          </strong>
          <p>
            Run {run.run} · {formatDecimal(run.spendable_usd)} simulated USD available
          </p>
          <p>{effects[review.action]}</p>
          {!blocked && slots.data && !slots.error && !slots.isPaused ? (
            <p>
              {slots.data.occupied} of {slots.data.limit} readers in use at{" "}
              {utc(slots.data.observed_ms)}. The server checks availability on request.
            </p>
          ) : (
            <p>Reader occupancy unknown. Inspect Operations.</p>
          )}
          {stale && (
            <Alert>
              Control status changed or could not be verified. Close and review the current state.
            </Alert>
          )}
          <div ref={focus.actions} className="flex gap-2 flex-wrap scroll-my-3">
            <Button
              focusableWhenDisabled
              disabled={!!stale || submit.isPending}
              onClick={() => submit.run(review.action)}
            >
              Confirm · {labels[review.action]}
            </Button>
            <Button variant="ghost" onClick={focus.cancel}>
              Cancel
            </Button>
          </div>
        </Card>
      )}
      {submit.error && <Alert>{submit.error.message}</Alert>}
      {current && (
        <p role="status">
          {current.request} · {utc(current.at)} · {current.result ?? "Checking the result…"}
        </p>
      )}
    </section>
  )
}
