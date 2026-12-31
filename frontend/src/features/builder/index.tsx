import { PageHeading } from "@/workspace/page-tools"
import { TraderTiming } from "@/workspace/copy-progress"
import { DraftReference } from "./ui/terms"
import { ItemGroup, Item, ItemContent, ItemActions } from "@/components/ui/item"
import { RuleSummary } from "./ui/rules"
import { formatDecimal } from "@/financial/decimal"
import { utc } from "@/platform/format/time"
import { useLayoutEffect, useRef, useState } from "react"
import {
  ArrowLeft,
  Plus,
  FlaskConical,
  LockKeyhole,
  FilePenLine,
  Files,
  Wallet,
} from "lucide-react"
import type { Target } from "@/domain/target"
import { Alert } from "@/components/ui/alert"
import { focusHeading, useReviewFocus } from "@/components/controls"
import { Button } from "@/components/ui/button"
import { Identity, WalletAddress } from "@/financial/identity"
import { WorkspaceNotice } from "@/workspace/shell"
import { Workbench } from "@/features/builder/ui/workbench"
import { Card } from "@/components/ui/card"
import { SaveHistory } from "./ui/history"
import { ActivationReview } from "./ui/activation"
import { FundingReview } from "./ui/allocation"
import { useActivation } from "./state/use-activation"
import { exitLabel, sizeLabel } from "@/domain/strategy"
import { useBuilder } from "./state/use-builder"

export default function Builder({
  active,
  unavailable,
  resume,
  picks,
  zone,
  returnLabel,
  onReturn,
  discover,
  reviewAccount,
  openRun,
}: {
  active: boolean
  unavailable: boolean
  resume: () => void
  picks?: Target
  zone: string
  returnLabel: string
  onReturn: () => void
  discover: (wallet?: string) => void
  reviewAccount: (wallet: string, anchor: string) => void
  openRun: (id: string) => void
}) {
  const action = useActivation()
  const state = useBuilder(zone, picks, !!action.stage, discover, active)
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
            <Alert role="group" className="gap-1 px-3 py-2 mb-2">
              <div className="flex-1 min-w-[min(100%,13rem)]">
                <strong>Save unconfirmed · {intent.input.name}</strong>
                <p className="text-caption">
                  Draft {intent.input.id} · revision {intent.input.revision + 1}
                </p>
              </div>
              <Button variant="outline" onClick={() => inspect("check-" + intent.input.id)}>
                Review draft save
              </Button>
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
  const invalidAmount = state.amounts.budget ? "budget" : state.amounts.entry ? "entry" : undefined
  const draft = state.input
  const comparing = state.request && !state.single && !state.exampleVisible && state.fixed
  const checkPreview = !!(state.proposal || state.previewError || state.previewing)
  const destination =
    state.different || state.readError
      ? "saved-drafts"
      : (invalidAmount ?? (checkPreview ? "preview-answer" : "draft-name"))
  return (
    <>
      <div className="flex items-center flex-wrap justify-between gap-2 mb-3 wrap-anywhere">
        <div>
          <PageHeading headingRef={title} title="Strategy Builder" />
          {comparing ? (
            <p className="mt-1 text-caption text-muted-foreground">
              {state.addresses.length} {state.addresses.length === 1 ? "wallet" : "wallets"} ·
              Simulated USD · Inactive drafts
            </p>
          ) : (
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-caption">
              <strong>
                <bdi>{draft.name.trim() || "Untitled draft"}</bdi>
                {draft.revision ? " · r" + draft.revision : ""}
              </strong>
              <span className="text-muted-foreground">Inactive · Simulated USD</span>
              {state.readError || state.different ? (
                <strong className="text-warning">Saved version unverified</strong>
              ) : (
                state.dirty && <span className="text-warning">Unsaved edits</span>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center flex-wrap gap-2 @max-[36rem]:w-full @max-[36rem]:[&>button]:flex-[1_1_6.5rem] @max-[36rem]:[&>button]:gap-1 @max-[36rem]:[&>button]:px-1">
          {!comparing && (
            <Button
              variant="outline"
              onClick={() => document.getElementById(destination)?.focus()}
              disabled={state.locked && !checkPreview}
            >
              <FilePenLine aria-hidden />
              {state.different || state.readError
                ? "Check saved version"
                : invalidAmount
                  ? "Fix budget"
                  : checkPreview
                    ? "Review preview"
                    : "Draft terms"}
            </Button>
          )}
          <Button
            variant="ghost"
            className="text-primary tabular-nums"
            onClick={() => document.getElementById("saved-drafts")?.focus()}
          >
            <Files aria-hidden />
            Saved drafts ({state.drafts.length})
          </Button>
          <Button variant="outline" onClick={onReturn}>
            <ArrowLeft className="rtl:-scale-x-100" data-icon="inline-start" /> {returnLabel}
          </Button>
        </div>
      </div>
      {unavailable && !state.single && (
        <Alert>
          The earlier selection is unavailable. Choose wallets in Discovery or select a saved
          wallet.
        </Alert>
      )}
      <Workbench
        state={state}
        liveReview={
          state.receipt && (
            <Button
              className="my-2"
              disabled={
                state.busy ||
                action.busy ||
                !!action.stage ||
                !!state.readError ||
                state.different ||
                state.dirty
              }
              onClick={(event) => focus.review(event.currentTarget, state.receipt!, true)}
            >
              Review Live copy
            </Button>
          )
        }
        timing={
          active &&
          state.input.address && (
            <TraderTiming
              leader={state.input.address}
              draft={state.validRules ? state.input : null}
            />
          )
        }
      >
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
          className="empty:hidden col-span-full"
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
            reviewAccount={reviewAccount}
            openRun={openRun}
          />
        </div>
        <Card
          as="section"
          id="saved-drafts"
          tabIndex={-1}
          className="@container min-w-0 text-sm wrap-anywhere border-x-0 rounded-none shadow-none"
        >
          <div className="pt-2 pb-3">
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <h2 className="flex items-center gap-2 text-base tabular-nums">
                <Files className="size-4 text-primary" aria-hidden />
                Saved drafts · {state.drafts.length}
              </h2>
              <Button variant="ghost" disabled={state.busy} onClick={() => state.open()}>
                <Plus data-icon="inline-start" /> New draft
              </Button>
            </div>
            <p className="text-caption text-muted-foreground">
              Choose a revision to edit or review. Shadow and Live require separate decisions.
            </p>
            <FundingReview drafts={[]} reviewAccount={reviewAccount} />
          </div>
          {!state.readError && !state.drafts.length && (
            <p className="border-t p-4 text-muted-foreground">
              Preview a draft and save it here to review Shadow or Live separately.
            </p>
          )}
          <ItemGroup role="group" aria-label="Saved strategies" className="gap-0">
            {state.drafts.map((d) => (
              <Item
                key={d.id}
                role="group"
                aria-label={[
                  d.name,
                  "revision " + d.revision,
                  state.byAddress.get(d.address)?.name,
                  d.address,
                  d.id,
                ].join(" · ")}
                className="grid border-t px-3 pt-4 pb-2 hover:bg-surface focus-within:bg-surface"
              >
                <ItemContent className="gap-2">
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2 @max-[19rem]:grid-cols-1">
                    <div className="min-w-0 grid gap-1">
                      <h3>
                        {d.name}{" "}
                        <span className="text-caption font-normal text-muted-foreground">
                          · revision {d.revision}
                        </span>
                      </h3>
                      <Identity
                        compact
                        nameOnly={state.needsReference(d)}
                        row={
                          state.byAddress.get(d.address) ?? { name: d.address, address: d.address }
                        }
                      />
                    </div>
                    <div className="text-end @max-[19rem]:text-start">
                      <strong className="text-lg tracking-tight tabular-nums">
                        {formatDecimal(d.budget_usd)} USD
                      </strong>
                      <p className="text-caption text-muted-foreground">Draft budget</p>
                    </div>
                  </div>
                  {state.needsReference(d) && (
                    <div className="text-caption text-muted-foreground">
                      <WalletAddress address={d.address} wallets={state.identities} />
                      <DraftReference id={d.id} />
                    </div>
                  )}
                  <p>
                    {sizeLabel(d.sizing)} · Max {formatDecimal(d.entry_usd)} USD per buy
                  </p>
                  <p className="text-caption text-muted-foreground">{exitLabel(d)}</p>
                  <RuleSummary value={d.rules} />
                </ItemContent>
                <ItemActions className="grid grid-cols-2 @max-[19rem]:grid-cols-1">
                  <Button
                    variant="outline"
                    className="px-2"
                    disabled={state.busy || action.busy || !!action.stage || !!state.readError}
                    onClick={(event) => focus.review(event.currentTarget, d)}
                  >
                    <FlaskConical className="text-primary" aria-hidden /> Review Shadow
                  </Button>
                  <Button
                    variant="outline"
                    className="px-2"
                    disabled={state.busy || action.busy || !!action.stage || !!state.readError}
                    onClick={(event) => focus.review(event.currentTarget, d, true)}
                  >
                    <LockKeyhole className="text-warning" aria-hidden /> Review for Live
                  </Button>
                </ItemActions>
                <ItemActions className="flex-wrap items-start">
                  <Button
                    variant="ghost"
                    className="px-1 text-primary"
                    disabled={state.busy}
                    onClick={() => state.open(d)}
                  >
                    <FilePenLine aria-hidden /> Reopen
                  </Button>
                  <Button
                    variant="ghost"
                    className="px-1 text-muted-foreground"
                    disabled={state.busy}
                    onClick={() => state.open(d, true)}
                  >
                    Duplicate
                  </Button>
                  <SaveHistory draft={d} identified={state.needsReference(d)} />
                </ItemActions>
                <div className="min-w-0 empty:hidden">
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
              </Item>
            ))}
          </ItemGroup>
        </Card>
        <Card as="section" className="min-w-0 text-sm border-x-0 rounded-none shadow-none">
          <div className="pt-2 pb-3">
            <h2
              className="text-base flex items-center gap-2 min-h-target"
              id="saved-wallets"
              tabIndex={-1}
            >
              <Wallet className="size-4 text-primary shrink-0" aria-hidden /> Saved Predictions
              wallets
            </h2>
            <p className="text-caption text-muted-foreground">
              Select one wallet as the source for this draft.
            </p>
          </div>
          {state.wallets
            .filter((w) => w.visible)
            .map((w) => (
              <div
                key={w.address}
                role="group"
                aria-label={"Saved wallet · " + state.identities.name(w)}
                className="flex flex-wrap gap-2 items-center justify-between px-4 py-2 border-t hover:bg-surface focus-within:bg-surface"
              >
                <Identity compact row={w} wallets={state.identities} />
                <Button
                  aria-description={state.identities.name(w)}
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
            <p className="border-t p-4 text-muted-foreground">
              Save a wallet’s ranking in Discovery.
            </p>
          )}
        </Card>
      </Workbench>
    </>
  )
}
