import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { Identity, WalletAddress, WalletReference } from "@/financial/identity"
import { formatDecimal } from "@/financial/decimal"
import { Card } from "@/components/ui/card"
import { DraftSummary, Terms } from "./terms"
import { ArrowRight, Play, LockKeyhole, FlaskConical } from "lucide-react"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import type { Activation } from "../state/use-activation"
import type { BuilderState } from "../state/use-builder"
import { reviewRules, policies, sameDraftInput } from "@/domain/strategy"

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
        <WalletAddress compact wallets={editor.identities} address={saved.address} />
        <code>{saved.id}</code>
        <Alert>
          Review no longer verified. Check the current saved draft and linked simulations before
          starting a new review. Your edits are still here.
        </Alert>
        <Button variant="default" disabled={action.busy} onClick={action.close}>
          Cancel
        </Button>
      </Card>
    )
  }
  const supplied =
    !!saved.rules || saved.sizing?.mode === "percentage" || saved.sizing?.mode === "mirror"
  const live = step.kind === "live"
  const Badge = live ? LockKeyhole : FlaskConical
  const heading = (
    <>
      <div className="flex items-center justify-between gap-2 flex-wrap border-b pb-3">
        <h2 className="flex items-center gap-2">
          <Badge aria-hidden className={live ? "text-warning" : "text-primary"} />
          {title}
        </h2>
        <span className={live ? "text-warning font-semibold" : "text-primary font-semibold"}>
          {live ? "Live disabled" : "Simulation only"}
        </span>
      </div>
      <h3>
        {saved.name} · Revision {saved.revision}
      </h3>
      <div>
        <Identity
          nameOnly
          compact
          row={
            editor.byAddress.get(saved.address) ?? { name: saved.address, address: saved.address }
          }
        />
        <WalletAddress compact wallets={editor.identities} address={saved.address} />
        <p className="text-caption text-muted-foreground">
          Draft <code className="select-all">{saved.id}</code>
        </p>
      </div>
    </>
  )
  if (live)
    return (
      <Card
        as="section"
        onKeyDown={onKeyDown}
        aria-label={title}
        className="p-5 grid gap-3 text-sm wrap-anywhere"
      >
        {heading}
        <div>
          <p className="text-2xl tabular-nums font-semibold tracking-tight">0 USD authorized</p>
          <p>No trading authorization. Real orders are unavailable here. Shadow stays unchanged.</p>
        </div>
        <DraftSummary draft={saved} mode="live" />
        <div className="flex flex-wrap gap-2">
          <Button onClick={action.close}>Back to saved drafts</Button>
          <Button variant="outline" onClick={action.tryShadow}>
            <FlaskConical aria-hidden />
            Try in Shadow
          </Button>
        </div>
        <Collapsible>
          <CollapsibleTrigger>Saved simulation assumptions</CollapsibleTrigger>
          <CollapsibleContent>
            <Terms draft={saved} identified />
          </CollapsibleContent>
        </Collapsible>
      </Card>
    )
  return (
    <Card
      as="section"
      onKeyDown={step.kind === "review" ? onKeyDown : undefined}
      aria-label={title}
      className="p-5 grid gap-3 text-sm wrap-anywhere"
    >
      {heading}
      <div>
        <p className="text-2xl tabular-nums font-semibold tracking-tight">
          {formatDecimal(saved.budget_usd)} simulated USD
        </p>
        <p>
          Independent Shadow · No real funds. Fee {Number(reviewRules[saved.policy].fee_rate) * 100}
          % of gross.
        </p>
      </div>
      <DraftSummary draft={saved} mode="shadow" />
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
                  {policies[editor.input.policy]} ·{" "}
                  <WalletReference address={editor.input.address} wallets={editor.identities} />
                </p>
              )}
            </Alert>
          )}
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
            <Button
              variant={supplied ? "outline" : "default"}
              disabled={action.busy || supplied}
              onClick={action.proceed}
            >
              <Play aria-hidden />
              {exists ? "Find existing simulation" : "Create Shadow simulation"}
            </Button>
            <Button
              variant={supplied ? "default" : "ghost"}
              disabled={action.busy}
              onClick={action.close}
            >
              Cancel
            </Button>
          </div>
          <Collapsible>
            <CollapsibleTrigger>Simulation terms and risks</CollapsibleTrigger>
            <CollapsibleContent>
              <Terms draft={saved} identified />
            </CollapsibleContent>
          </Collapsible>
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
