import { utc } from "@/platform/format/time"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { formatDecimal } from "@/financial/decimal"
import { DraftReference, DraftSummary, Terms } from "./terms"
import { useLayoutEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { InputField, FieldGroup } from "@/components/ui/field"
import { MarketLabel } from "./market"
import { RuleSummary } from "./rules"
import { Alert } from "@/components/ui/alert"
import { Identity, WalletAddress, WalletReference } from "@/financial/identity"
import { hasEntryWindow, exitLabel, needsSuppliedReplay, sizeLabel } from "@/domain/strategy"
import { FileCheck2, FileText, Save } from "lucide-react"
import type { BuilderState } from "../state/use-builder"

export function DraftEditor({
  state: s,
  timing,
  liveReview,
}: {
  state: BuilderState
  timing?: React.ReactNode
  liveReview?: React.ReactNode
}) {
  const { input, current, proposal, receipt } = s
  const saved = s.selected?.budget_review
  const { base, discard } = s
  const canPreview = !!(
    input.address &&
    s.plan &&
    s.validSize &&
    s.validRules &&
    input.name.trim() &&
    !s.locked &&
    !s.different &&
    !proposal &&
    !s.previewing
  )
  const previous = useRef({ base, discard })
  const keep = useRef<HTMLButtonElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const answer = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLDivElement>(null)
  const requested = useRef<"preview" | "save" | null>(null)
  useLayoutEffect(() => {
    if (!requested.current) return
    const node = requested.current === "preview" ? preview.current : answer.current
    if (node?.getClientRects().length) {
      requested.current = null
      node.focus()
    }
  })
  useLayoutEffect(() => {
    const prior = previous.current
    previous.current = { base, discard }
    if (discard !== prior.discard && discard) keep.current?.focus()
    else if (!receipt && (base !== prior.base || prior.discard)) name.current?.focus()
  }, [base, discard, receipt])
  return (
    <section
      className={
        "grid min-w-0 border-t wrap-anywhere " + (s.rulesOpen ? "pt-2 gap-1.5" : "pt-3 gap-2")
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base">
          <FileText aria-hidden className="size-4 shrink-0 text-primary" />{" "}
          {input.revision ? "Edit inactive draft" : "New inactive draft"}
        </h2>
        {
          <Button
            variant="ghost"
            onClick={() =>
              s.rulesOpen && s.returnToTiming
                ? s.returnToTiming()
                : document.getElementById("budget")?.focus()
            }
          >
            {s.rulesOpen && s.returnToTiming ? "Back to timing" : "Back to copy settings"}
          </Button>
        }
      </div>
      {current && !receipt && s.needsReference(current) && <DraftReference id={current.id} />}
      {input.address ? (
        <div>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Identity
              compact
              nameOnly
              row={s.selected ?? { address: input.address, name: input.address }}
            />
            {s.addresses.includes(input.address) && (
              <Button
                variant="ghost"
                onClick={() => document.getElementById("pick-" + input.address)?.focus()}
              >
                Back to selected wallet
              </Button>
            )}
          </div>
          <WalletAddress compact wallets={s.identities} address={input.address} />
          {timing}
          {!s.selected && (
            <p className="text-warning">
              Review and save this wallet’s standing in Discovery to enable saving.
            </p>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground">
          Choose one saved wallet or a wallet from your comparison. Budget checks are optional.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!canPreview) return
          requested.current = "preview"
          s.preview()
        }}
      >
        <FieldGroup className={s.rulesOpen ? "gap-1.5" : "gap-3"}>
          <InputField
            label="Draft name"
            ref={name}
            disabled={s.locked}
            id="draft-name"
            value={input.name}
            maxLength={80}
            required
            {...s.text.field((name) => s.change({ name }))}
          />
          {s.text.warning && <p role="alert">{s.text.warning}</p>}
          {input.address &&
            !proposal &&
            !s.previewing &&
            !s.locked &&
            !s.different &&
            (!s.plan || !s.validSize || !s.validRules || !input.name.trim()) && (
              <p className="text-warning">
                {!s.plan
                  ? "Correct the budget before previewing."
                  : !s.validSize
                    ? "Check the copy percentage before previewing."
                    : !s.validRules
                      ? "Review the highlighted entry rules."
                      : "Name the draft to request a preview."}
              </p>
            )}
          {!receipt && (
            <>
              {current && s.dirty && (
                <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                  <h3>Proposed terms</h3>
                  <span className="text-caption text-warning">Unsaved · Runs unchanged</span>
                </div>
              )}
              <MarketLabel value={input.rules} market={s.request?.market} />
              <DraftSummary draft={input} compact={s.rulesOpen} />
            </>
          )}
          <div
            className={
              "grid items-center gap-2 " +
              (s.rulesOpen ? "@min-[26rem]/field-group:grid-cols-[minmax(0,1fr)_auto]" : "")
            }
          >
            {s.rulesOpen && (
              <p className="text-caption text-muted-foreground">
                {needsSuppliedReplay(input) && "Supplied Replay only · "}Live off. Maximum debit
                unavailable without a current quote.
              </p>
            )}
            <Button
              className="transition-none"
              variant={canPreview ? "default" : "outline"}
              type="submit"
              disabled={!canPreview}
            >
              {s.previewing ? "Preparing preview…" : "Preview draft"}
            </Button>
          </div>
          {current && !receipt && s.dirty && (
            <div className="bg-muted p-3 rounded-lg">
              <p className="font-medium">
                Saved revision {current.revision} · {current.name}
              </p>
              <p>
                {sizeLabel(current.sizing)} · {formatDecimal(current.budget_usd)} USD total · Max{" "}
                {formatDecimal(current.entry_usd)} USD per entry · {exitLabel(current)}
              </p>
              <WalletReference address={current.address} wallets={s.identities} />
              <RuleSummary value={current.rules} />
            </div>
          )}
        </FieldGroup>
      </form>
      <div
        ref={preview}
        id="preview-answer"
        className="scroll-my-3 empty:hidden"
        tabIndex={-1}
        aria-live="polite"
      >
        {s.previewing && <p>Preparing server preview…</p>}
        {s.previewError && <Alert>{s.previewError.message}</Alert>}
        {proposal && (
          <div className="border-s-2 border-primary ps-3 leading-relaxed">
            <h3 className="mb-2">Server preview</h3>
            {!s.dirty && current && (
              <p className="text-muted-foreground">From saved revision {current.revision}</p>
            )}
            <MarketLabel value={proposal.input.rules} market={s.request?.market} />
            <Terms wallets={s.identities} draft={proposal.input} />
            {"decision" in proposal &&
              proposal.decision &&
              saved?.observation_id === proposal.decision.observation_id &&
              saved.decision_ms === proposal.decision.decision_ms && (
                <p className="my-2 text-sm" role="status">
                  Saved assessment · {utc(proposal.decision.decision_ms)}.{" "}
                  {
                    {
                      changed: "Terms changed since the budget check.",
                      dated: "The price check has expired.",
                      sampled_fit: "These terms matched the saved sample at preview.",
                      not_proposed: "The saved research made no proposal.",
                    }[proposal.decision.state]
                  }{" "}
                  {!!proposal.decision.differences.length &&
                    "Review " +
                      proposal.decision.differences
                        .map(
                          (key) =>
                            ({
                              entry_usd: "entry amount",
                              budget_usd: "budget",
                              policy: "exit policy",
                              sizing: "sizing",
                              rules: "rules",
                            })[key]
                        )
                        .join(", ") +
                      "."}
                </p>
              )}
            {"timing" in proposal && proposal.timing ? (
              <section aria-label="Historical timing" className="my-3 space-y-1">
                <h4>Timing of {proposal.timing.total} recorded purchases · supplied Replay</h4>
                {proposal.timing.arrivals && (
                  <p>
                    In-window source to observation · {proposal.timing.arrivals.count} timed
                    purchases. Median {proposal.timing.arrivals.median_ms} ms ·{" "}
                    {proposal.timing.arrivals.p95_ms === null
                      ? "p95 requires 20 observations"
                      : "p95 " + proposal.timing.arrivals.p95_ms + " ms"}
                    . Submission and fill delays are separate.
                  </p>
                )}
                <p className="tabular-nums">
                  In window {proposal.timing.inside} · Outside window {proposal.timing.outside} ·
                  Timing unknown {proposal.timing.unknown}
                </p>
                <p>
                  {proposal.timing.expired_on_arrival} in-window signals expired by arrival.
                  Dispatch and fills need a run with these terms.
                </p>
                <Collapsible>
                  <CollapsibleTrigger>History and missing evidence</CollapsibleTrigger>
                  <CollapsibleContent className="wrap-anywhere">
                    <p>
                      {proposal.timing.unlinked} unlinked. Missing or disputed clocks and market
                      schedules leave timing unknown. Coverage between supplied events is
                      unverified.
                    </p>
                    <p>
                      {utc(proposal.timing.start_ms)} to {utc(proposal.timing.through_ms)} ·{" "}
                      {proposal.timing.clock} time
                    </p>
                    <p>
                      Run {proposal.timing.run} · journal through {proposal.timing.cutoff}
                    </p>
                  </CollapsibleContent>
                </Collapsible>
              </section>
            ) : proposal.review && hasEntryWindow(proposal.input.rules) ? (
              <p>
                Timing history unavailable. A single retained Replay with attributable purchases is
                needed. Public activity alone cannot verify whole purchases.
              </p>
            ) : null}
            {proposal.review && (
              <Collapsible className="wrap-anywhere">
                <CollapsibleTrigger>
                  Save reference · revision {proposal.input.revision + 1}
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <p>
                    Draft <bdi>{proposal.input.id}</bdi>
                  </p>
                  <code>{proposal.save_reference}</code>
                  <p>
                    After interruption, compare this reference in Saved drafts. A reference cannot
                    authorize a change.
                  </p>
                </CollapsibleContent>
              </Collapsible>
            )}
          </div>
        )}
      </div>
      {s.different && (
        <Alert>
          <p>
            Editing authority changed since revision {s.base.revision}. Your input is still here.
            {current ? (
              <>
                {" "}
                Saved revision {current.revision} · {current.name} ·{" "}
                {formatDecimal(current.budget_usd)} USD budget · Max{" "}
                {formatDecimal(current.entry_usd)} USD per entry · {exitLabel(current)}.
              </>
            ) : (
              " The saved draft is unavailable."
            )}
          </p>
          {current && (
            <>
              <p>
                Opening the saved version discards your unsaved changes. Review it before editing
                again.
              </p>
              <Button
                id="review-current-draft"
                variant="outline"
                disabled={s.locked}
                onClick={() => s.open(current)}
              >
                Review saved version
              </Button>
            </>
          )}
        </Alert>
      )}
      <div ref={answer} id="draft-answer" className="grid gap-3 empty:hidden" tabIndex={-1}>
        {s.effects.error && <Alert>{s.effects.error.message} Your input is retained.</Alert>}
        {((s.effects.saving && !s.effects.open.length && !s.effects.resolution) ||
          s.message ||
          receipt) && (
          <div>
            {!s.effects.resolution && (
              <Alert tone="status" className="mb-0 font-medium">
                {s.effects.saving && !s.message ? "Saving inactive draft…" : s.message}
              </Alert>
            )}
            {receipt && (
              <>
                <p className="mt-2 flex gap-2 items-center">
                  <FileCheck2 aria-hidden /> Revision {receipt.revision} · {receipt.name}
                </p>
                <p>
                  {formatDecimal(receipt.budget_usd)} USD · Max {formatDecimal(receipt.entry_usd)}{" "}
                  USD per entry · {exitLabel(receipt)}
                </p>
                <p className="mt-1">
                  <code>{receipt.id}</code>
                </p>
                {liveReview}
                <Collapsible>
                  <CollapsibleTrigger>Current explanation of saved terms</CollapsibleTrigger>
                  <CollapsibleContent>
                    <Terms wallets={s.identities} draft={receipt} />
                  </CollapsibleContent>
                </Collapsible>
              </>
            )}
          </div>
        )}
      </div>
      <Button
        variant={s.canSave ? "default" : "outline"}
        disabled={!s.canSave}
        aria-describedby={s.example.data && !s.reviewing ? "example-result" : "preview-answer"}
        onClick={() => {
          requested.current = "save"
          s.submit()
        }}
      >
        <Save data-icon="inline-start" />
        Save inactive draft
      </Button>
      <p className="text-caption text-muted-foreground">
        Saving starts no run or order. Live requires separate approval. The full budget would be at
        risk if traded.
      </p>
      {s.dirty && (
        <Button disabled={s.busy} variant="ghost" onClick={() => s.open(current)}>
          Discard changes
        </Button>
      )}
      {s.discard && (
        <Alert>
          Discard this edit?{" "}
          {s.uncertain ? "A sent request may still complete. Check saved records by ID." : ""}
          <Button ref={keep} onClick={s.keep}>
            Keep editing
          </Button>
          <Button variant="outline" onClick={s.discardChanges}>
            Confirm discard
          </Button>
        </Alert>
      )}
    </section>
  )
}

export function DraftRecovery({ state: s }: { state: BuilderState }) {
  const { open, resolution } = s.effects
  const pending = open.length
  const checking = useRef<string | null>(null)
  const wasPending = useRef(pending)
  useLayoutEffect(() => {
    const focused = document.activeElement
    if (pending && !wasPending.current && focused?.id === "draft-answer") {
      checking.current = s.effects.open[0].intent.input.id
      document.getElementById("check-" + checking.current)?.focus()
    }
    if (resolution && checking.current === resolution.intent.input.id) {
      if (focused === document.body) document.getElementById("save-" + checking.current)?.focus()
      checking.current = null
    }
    wasPending.current = pending
  }, [pending, s.effects.open, resolution])
  return (
    <div className="empty:hidden">
      {[...open, ...(resolution ? [resolution] : [])].map((record) => (
        <div
          id={"save-" + record.intent.input.id}
          tabIndex={-1}
          key={record.intent.input.id}
          className={
            "grid gap-2 mb-4 rounded-control border p-3 text-sm wrap-anywhere " +
            ("matched" in record ? "bg-card" : "border-warning/40 bg-warning/5")
          }
        >
          <h2 className={"matched" in record ? undefined : "text-warning"}>
            {"matched" in record
              ? record.matched
                ? "Draft confirmed"
                : "Save checked"
              : record.conflict
                ? "Revision conflict"
                : "Save unconfirmed"}{" "}
            · {record.intent.input.name}
          </h2>
          <p>
            Draft <code>{record.intent.input.id}</code> · expected revision{" "}
            {record.intent.input.revision + 1}
          </p>
          <p>
            {formatDecimal(record.intent.input.budget_usd)} USD · Max{" "}
            {formatDecimal(record.intent.input.entry_usd)} USD per entry ·{" "}
            {exitLabel(record.intent.input)}
          </p>
          <WalletReference address={record.intent.input.address} wallets={s.identities} />
          {!("matched" in record) && (
            <Button
              className="justify-self-start"
              id={"check-" + record.intent.input.id}
              type="button"
              aria-disabled={s.busy}
              aria-describedby={"save-message-" + record.intent.input.id}
              onClick={() => {
                if (s.busy) return
                checking.current = record.intent.input.id
                s.effects.recheck(record)
              }}
            >
              Check saved draft
            </Button>
          )}
          <p
            role="status"
            aria-atomic="true"
            className="min-h-[2lh]"
            id={"save-message-" + record.intent.input.id}
          >
            <span className="sr-only">
              {record.intent.input.name} · revision {record.intent.input.revision + 1}.{" "}
            </span>
            {record.message}
          </p>
        </div>
      ))}
    </div>
  )
}
