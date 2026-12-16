import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { useLayoutEffect, useRef, useState } from "react"
import { ArrowLeft, Plus } from "lucide-react"
import type { Target } from "@/domain/target"
import { Alert } from "@/components/ui/alert"
import { focusHeading, useReviewFocus } from "@/components/controls"
import { Button } from "@/components/ui/button"
import { Identity, WalletAddress } from "@/financial/identity"
import { WorkspaceNotice } from "@/workspace/shell"
import { Workbench } from "@/features/builder/ui/workbench"
import { SaveHistory } from "./ui/history"
import { ActivationReview } from "./ui/activation"
import { useActivation } from "./state/use-activation"
import { sizeLabel } from "@/domain/strategy"
import { useBuilder } from "./state/use-builder"

export default function Builder({
  active,
  unavailable,
  resume,
  picks,
  returnToDiscovery,
  openRun,
}: {
  active: boolean
  unavailable: boolean
  resume: () => void
  picks?: Target
  returnToDiscovery: () => void
  openRun: (id: string) => void
}) {
  const state = useBuilder(picks)
  const action = useActivation()
  const [expanded, expand] = useState("")
  const review = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const inReview = useRef(false)
  const fresh = useRef<HTMLAnchorElement>(null)
  const focus = useReviewFocus(
    action.review,
    action.close,
    state.readError ? "fresh-builder" : "saved-drafts",
    !!state.readError
  )
  useLayoutEffect(() => {
    if (active && state.readError && inReview.current) focusHeading(fresh.current)
  }, [active, state.readError])
  useLayoutEffect(() => {
    if (active)
      title.current?.focus({
        preventScroll: true,
      })
  }, [active])
  useLayoutEffect(() => {
    if (active && (action.stage || action.error)) review.current?.focus()
  }, [active, action.stage, action.error])
  if (!active) {
    function inspect(id: string) {
      resume()
      requestAnimationFrame(() => document.getElementById(id)?.focus())
    }
    return (
      <>
        {action.stage?.kind === "unknown" && (
          <WorkspaceNotice>
            <Alert>
              Shadow activation unconfirmed · {action.stage.intent.saved.id} · revision{" "}
              {action.stage.intent.saved.revision}
              <Button onClick={() => inspect("activation-answer")}>Review activation</Button>
            </Alert>
          </WorkspaceNotice>
        )}
        {state.effects.open.map(({ intent }) => (
          <WorkspaceNotice key={intent.input.id}>
            <Alert>
              Builder has a pending save · {intent.input.id} · revision {intent.input.revision + 1}
              <Button onClick={() => inspect("save-" + intent.input.id)}>Review draft save</Button>
            </Alert>
          </WorkspaceNotice>
        ))}
        {state.decisions.pending.map(({ value }) => (
          <WorkspaceNotice key={value.address}>
            <Alert>
              Builder has a pending save · Budget evidence for {value.address}
              <Button onClick={() => inspect("decision-" + value.address)}>
                Review budget save
              </Button>
            </Alert>
          </WorkspaceNotice>
        ))}
      </>
    )
  }
  return (
    <>
      <div className="flex items-center flex-wrap justify-between gap-3 mb-6">
        <div>
          <h1 ref={title} tabIndex={-1}>
            Strategy Builder
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Predictions · Simulated USD · Inactive drafts
          </p>
        </div>
        <div className="flex items-center flex-wrap gap-2">
          <Button variant="ghost" onClick={() => document.getElementById("saved-drafts")?.focus()}>
            Saved drafts ({state.drafts.length})
          </Button>
          <Button variant="outline" onClick={returnToDiscovery}>
            <ArrowLeft className="rtl:-scale-x-100" data-icon="inline-start" /> Back to Discovery
          </Button>
        </div>
      </div>
      {unavailable && !state.single && (
        <Alert>
          The earlier selection is unavailable. Choose wallets in Discovery or select a saved
          wallet.
        </Alert>
      )}
      <Workbench state={state}>
        {state.readError && (
          <Alert>
            Workspace refresh failed. Showing the last verified records. Current drafts and links
            are unverified. Closing this tab loses unsaved edits. Keep it open while you{" "}
            <a
              id="fresh-builder"
              ref={fresh}
              href="?tool=builder"
              target="_blank"
              rel="noopener noreferrer"
            >
              open Builder in a fresh tab
            </a>{" "}
            and review the saved version again.
          </Alert>
        )}
        <div
          role="group"
          aria-label="Strategy review"
          id="activation-answer"
          ref={review}
          tabIndex={-1}
          className="empty:hidden"
          onFocusCapture={() => {
            inReview.current = true
          }}
          onBlurCapture={(event) => {
            if (event.relatedTarget) inReview.current = false
          }}
        >
          <ActivationReview
            onKeyDown={focus.onKeyDown}
            editor={state}
            action={{ ...action, close: focus.cancel }}
            openRun={openRun}
          />
        </div>
        <section id="saved-drafts" tabIndex={-1} className="min-w-0 text-sm wrap-anywhere">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <h2>Saved drafts · {state.drafts.length}</h2>
            <Button variant="ghost" disabled={state.busy} onClick={() => state.open()}>
              <Plus data-icon="inline-start" /> New draft
            </Button>
          </div>
          <p className="my-2 text-caption text-muted-foreground">
            Saving never starts a simulation. After a lost reply check the ID and revision before
            trying again. Unsent edits stay in this tab.
          </p>
          {state.drafts.map((d) => (
            <div
              key={d.id}
              role="group"
              aria-labelledby={
                "draft-heading-" + d.id + " draft-wallet-" + d.id + " draft-ref-" + d.id
              }
              className="grid gap-2 border-t py-4"
            >
              <div className="min-w-0">
                <h3 id={"draft-heading-" + d.id}>
                  {d.name} · revision {d.revision}
                </h3>
                <p>
                  {sizeLabel(d.sizing)} · {formatDecimal(d.budget_usd)} USD ·{" "}
                  {formatDecimal(d.entry_usd)} USD per entry
                </p>
                <div id={"draft-wallet-" + d.id}>
                  <span>
                    {state.wallets.find((w) => w.address === d.address)?.name ||
                      "Predictions wallet"}
                  </span>
                  <WalletAddress address={d.address} />
                </div>
                <p className="flex items-center flex-wrap gap-x-2 text-caption text-muted-foreground">
                  Draft{" "}
                  <code id={"draft-ref-" + d.id} className="select-all text-xs">
                    {d.id}
                  </code>
                </p>
                <SaveHistory draft={d} />
                {state.links[d.id]?.slice(0, expanded === d.id ? undefined : 1).map((r) => (
                  <div key={r.run_id} className="grid gap-1 my-1">
                    <Button
                      id={"linked-" + r.run_id}
                      variant="ghost"
                      className="justify-self-start whitespace-normal text-start"
                      onClick={() => openRun(r.run_id)}
                    >
                      View Shadow · revision {r.draft_revision} · {r.source}
                    </Button>
                    {expanded === d.id && (
                      <p className="text-caption text-muted-foreground">
                        {r.name} · {utc(r.start_ms)} · <bdi>{r.address}</bdi> · Run {r.run_id}
                      </p>
                    )}
                  </div>
                ))}
                {state.links[d.id]?.length > 1 && (
                  <Button
                    variant="outline"
                    aria-expanded={expanded === d.id}
                    onClick={() => expand(expanded === d.id ? "" : d.id)}
                  >
                    {expanded === d.id
                      ? "Show latest only"
                      : "All linked runs (" + state.links[d.id].length + ")"}
                  </Button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 @min-[34rem]:grid-cols-4 [&>button]:whitespace-normal">
                <Button variant="outline" disabled={state.busy} onClick={() => state.open(d)}>
                  Reopen
                </Button>
                <Button variant="ghost" disabled={state.busy} onClick={() => state.open(d, true)}>
                  Duplicate
                </Button>
                <Button
                  variant="outline"
                  disabled={state.busy || action.busy || !!action.stage || !!state.readError}
                  onClick={(event) => focus.review(event.currentTarget, d)}
                >
                  Review Shadow
                </Button>
                <Button
                  variant="outline"
                  disabled={state.busy || action.busy || !!action.stage || !!state.readError}
                  onClick={(event) => focus.review(event.currentTarget, d, true)}
                >
                  Review for Live
                </Button>
              </div>
            </div>
          ))}
        </section>
        <section className="min-w-0 text-sm">
          <h2 className="mb-3">Saved Predictions wallets</h2>
          {state.wallets
            .filter((w) => w.visible)
            .map((w) => (
              <div
                key={w.address}
                className="flex flex-wrap gap-2 items-center justify-between py-2 border-t"
              >
                <Identity compact row={w} />
                <Button
                  variant="outline"
                  disabled={state.locked}
                  onClick={() => {
                    state.change({ address: w.address })
                    document.getElementById("draft-name")?.focus()
                  }}
                >
                  Use wallet
                </Button>
              </div>
            ))}
          {!state.wallets.some((w) => w.visible) && (
            <p className="text-muted-foreground">
              Save a standing from Discovery to return to a wallet here.
            </p>
          )}
        </section>
      </Workbench>
    </>
  )
}
