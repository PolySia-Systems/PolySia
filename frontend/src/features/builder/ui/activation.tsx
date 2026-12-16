import { WalletAddress } from "@/financial/identity"
import { formatDecimal } from "@/financial/decimal"
import { Card } from "@/components/ui/card"
import { Terms } from "./terms"
import { ArrowRight, Play } from "lucide-react"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import type { Activation } from "../state/use-activation"
import type { BuilderState } from "../state/use-builder"
import { policies, sameDraftInput } from "@/domain/strategy"

export function ActivationReview({
  action,
  onKeyDown,
  editor,
  openRun,
}: {
  onKeyDown: React.KeyboardEventHandler
  action: Activation
  editor: BuilderState
  openRun: (id: string) => void
}) {
  const step = action.stage
  if (!step) return action.error ? <Alert>{action.error.message}</Alert> : null
  const { saved } = step.intent
  const mode = step.kind === "live" ? "Live" : "Shadow"
  const title = mode + " review"
  const current = editor.drafts.find((d) => d.id === saved.id)
  const links = editor.links[saved.id] ?? []
  const exists = links.some((r) => r.draft_revision === saved.revision && r.source === "public")
  const stale =
    editor.readError ||
    !current ||
    !sameDraftInput(current, saved) ||
    current.terms_id !== saved.terms_id
  if (
    ((step.kind === "review" || step.kind === "live") && stale) ||
    (step.kind === "found" &&
      (editor.readError || !links.some((link) => link.run_id === step.report.run)))
  ) {
    return (
      <Card
        as="section"
        aria-label={title}
        onKeyDown={onKeyDown}
        className="p-5 grid gap-3 text-sm wrap-anywhere"
      >
        <h2>
          {title} · {saved.name} · Revision {saved.revision}
        </h2>
        <WalletAddress address={saved.address} />
        <code>{saved.id}</code>
        <Alert>
          Review no longer verified. Check the current saved draft and linked simulations before
          starting a new review. Your edits are still here.
        </Alert>
        <Button variant="ghost" disabled={action.busy} onClick={action.close}>
          Cancel
        </Button>
      </Card>
    )
  }
  if (step.kind === "live")
    return (
      <Card
        as="section"
        onKeyDown={onKeyDown}
        aria-label={title}
        className="p-5 grid gap-3 text-sm wrap-anywhere"
      >
        <p className="text-warning font-medium">{mode} disabled · No trading authorization</p>
        <h2>
          {saved.name} · Revision {saved.revision}
        </h2>
        <WalletAddress address={saved.address} />
        <p className="text-xl tabular-nums font-semibold">0 USD authorized</p>
        <p>
          Real orders are unavailable on this installation. No trading permission or funds are
          attached. Shadow stays unchanged.
        </p>
        <p>
          Draft maximum · {formatDecimal(saved.entry_usd)} USD per entry,{" "}
          {formatDecimal(saved.budget_usd)} USD total.
        </p>
        <Button onClick={action.close}>Back to saved drafts</Button>
        <code>{saved.id}</code>
        <p>Saved simulation assumptions</p>
        <Terms draft={saved} identified />
      </Card>
    )
  const supplied =
    !!saved.rules || saved.sizing?.mode === "percentage" || saved.sizing?.mode === "mirror"
  return (
    <Card
      as="section"
      onKeyDown={step.kind === "review" ? onKeyDown : undefined}
      aria-label={title}
      className="p-5 grid gap-3 text-sm wrap-anywhere"
    >
      <p className="text-primary font-medium">Independent {mode} · Simulation only</p>
      <h2>
        {saved.name} · Saved revision {saved.revision}
      </h2>
      <p>
        {formatDecimal(saved.budget_usd)} simulated USD · {formatDecimal(saved.entry_usd)} USD per
        entry · {policies[saved.policy]}
      </p>
      <div className="text-caption text-muted-foreground">
        <WalletAddress address={saved.address} />
        <p>
          Draft <bdi>{saved.id}</bdi>
        </p>
      </div>
      {action.error && <Alert>{action.error.message}</Alert>}
      {step.kind === "review" && (
        <>
          {editor.dirty && (
            <Alert>
              Your unfinished changes stay in Builder. Only the saved values above apply.
              {editor.input.id === saved.id && (
                <p>
                  Unsubmitted · {editor.input.name || "Unnamed"} ·{" "}
                  {editor.input.budget_usd || "Unset"} USD budget ·{" "}
                  {editor.input.entry_usd || "Unset"} USD per entry ·{" "}
                  {policies[editor.input.policy]} · <bdi>{editor.input.address}</bdi>
                </p>
              )}
            </Alert>
          )}
          <Terms draft={saved} identified />
          {supplied ? (
            <Alert>
              Public activity cannot verify all required action and market facts. Use supplied
              Replay with complete actions. No monitoring started.
            </Alert>
          ) : (
            <p>
              {exists
                ? "A simulation is already linked. Check it without changing its monitoring."
                : "Create a separate simulation or find the existing one. A new simulation starts with monitoring off."}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={action.busy || supplied} onClick={action.proceed}>
              <Play aria-hidden />
              {exists ? "Find existing simulation" : "Create Shadow simulation"}
            </Button>
            <Button variant="ghost" disabled={action.busy} onClick={action.close}>
              Cancel
            </Button>
          </div>
        </>
      )}
      {step.kind === "checking" && <p role="status">Checking the linked simulation…</p>}
      {step.kind === "unknown" && (
        <>
          <Alert>
            Outcome unknown. No second request was sent. Check the saved link before continuing.
          </Alert>
          <Button onClick={action.proceed} disabled={action.busy}>
            Check again
          </Button>
        </>
      )}
      {step.kind === "found" && (
        <>
          <div role="status">
            <p className="font-semibold">
              {step.interrupted ? "Reply interrupted. Simulation found." : "Simulation verified."}
            </p>
            <p>
              {step.report.state.supervised ? "Monitoring requested" : "Monitoring off"} ·{" "}
              {step.report.state.paused ? "Entries paused" : "Entries enabled"} at last check
            </p>
            <p>
              Run <bdi>{step.report.run}</bdi>
            </p>
            <p>This request may have found an earlier run. It did not switch monitoring.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => openRun(step.report.run)}>
              View simulation <ArrowRight className="rtl:-scale-x-100" aria-hidden />
            </Button>
            <Button variant="ghost" onClick={action.close}>
              Done
            </Button>
          </div>
        </>
      )}
    </Card>
  )
}
