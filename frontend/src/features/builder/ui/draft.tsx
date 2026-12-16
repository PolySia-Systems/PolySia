import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { formatDecimal } from "@/financial/decimal"
import { Terms } from "./terms"
import { useLayoutEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { Card } from "@/components/ui/card"
import { WalletAddress } from "@/financial/identity"
import { policies } from "@/domain/strategy"
import { FileCheck2, FileText, Save } from "lucide-react"
import type { BuilderState } from "../state/use-builder"

export function DraftEditor({ state: s }: { state: BuilderState }) {
  const { input, current, proposal, receipt } = s
  const { base, discard } = s
  const previous = useRef({ base, discard })
  const keep = useRef<HTMLButtonElement>(null)
  const name = useRef<HTMLInputElement>(null)
  const answer = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const prior = previous.current
    previous.current = { base, discard }
    if (discard !== prior.discard && discard) keep.current?.focus()
    else if (!receipt && (base !== prior.base || prior.discard)) name.current?.focus()
  }, [base, discard, receipt])
  return (
    <Card className="p-6 @max-[36rem]:p-4 gap-4 wrap-anywhere">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>{input.revision ? "Edit inactive draft" : "New inactive draft"}</h2>
        <FileText aria-hidden className="text-muted-foreground" />
      </div>
      {input.address ? (
        <div>
          <p className="text-muted-foreground">
            Predictions wallet{!s.selected ? " · unsaved" : ""}
          </p>
          <WalletAddress address={input.address} />
          {s.addresses.includes(input.address) && (
            <Button
              variant="ghost"
              onClick={() => document.getElementById("pick-" + input.address)?.focus()}
            >
              Back to selected wallet
            </Button>
          )}
          {!s.selected && (
            <p className="text-warning">
              Review and save this wallet’s standing in Discovery to enable saving.
            </p>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground">
          Choose a wallet from your comparison or saved research. A budget assessment is optional.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          s.preview()
          document.getElementById("preview-answer")?.focus()
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="draft-name">Draft name</FieldLabel>
            <Input
              ref={name}
              disabled={s.locked}
              id="draft-name"
              value={input.name}
              maxLength={80}
              required
              onChange={(event) => s.change({ name: event.target.value })}
            />
          </Field>
          {current && !receipt && (
            <div className="bg-muted p-3 rounded-lg">
              {s.dirty && (
                <p className="font-medium text-warning">
                  Unsaved changes · Simulations stay as they were
                </p>
              )}
              <p className="font-medium">
                Saved revision {current.revision} · {current.name}
              </p>
              <p>
                {formatDecimal(current.budget_usd)} USD · {formatDecimal(current.entry_usd)} USD per
                entry · {policies[current.policy]}
              </p>
              <code className="text-xs">{current.address}</code>
            </div>
          )}
          {!receipt && (
            <p>
              Requested · {input.budget_usd || "—"} USD · {input.entry_usd || "—"} USD per entry ·{" "}
              {policies[input.policy]}
            </p>
          )}
          <Button
            variant="outline"
            type="submit"
            disabled={
              !input.address ||
              !s.plan ||
              !input.name.trim() ||
              s.locked ||
              !!s.different ||
              !!proposal
            }
          >
            {s.previewing ? "Preparing preview…" : "Preview draft"}
          </Button>
        </FieldGroup>
      </form>
      <div id="preview-answer" tabIndex={-1} aria-live="polite">
        {s.previewing && <p>Preparing server preview…</p>}
        {s.previewError && <Alert>{s.previewError.message}</Alert>}
        {proposal && (
          <div className="border-s-2 border-primary ps-3 leading-relaxed">
            <h3 className="mb-2">Server preview</h3>
            {!s.dirty && current && (
              <p className="text-muted-foreground">From saved revision {current.revision}</p>
            )}
            <Terms draft={proposal.input} />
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
          {current?.revision === s.base.revision ? (
            <p>
              The draft was restored or replaced. Saved budget {formatDecimal(current.budget_usd)}{" "}
              USD, entry {formatDecimal(current.entry_usd)} USD. Your input is still here.
            </p>
          ) : (
            "Another revision is saved. Your input is still here."
          )}{" "}
          {s.conflict && (
            <>
              <p>
                Started from revision {s.base.revision}.{" "}
                {s.conflict.overlapping.length
                  ? "Both changed " + s.conflict.overlapping.join(", ") + "."
                  : ""}
              </p>
              <Button disabled={s.busy} variant="outline" onClick={() => s.rebase(true)}>
                {s.conflict.overlapping.length
                  ? "Keep my conflicting fields"
                  : "Combine independent changes"}
              </Button>
              {!!s.conflict.overlapping.length && (
                <Button disabled={s.busy} variant="outline" onClick={() => s.rebase(false)}>
                  Use saved conflicting fields
                </Button>
              )}
            </>
          )}
          <Button variant="outline" disabled={s.busy} onClick={() => s.open(current)}>
            Review saved version
          </Button>
        </Alert>
      )}
      <div ref={answer} id="draft-answer" className="grid gap-3 empty:-mb-4" tabIndex={-1}>
        {s.effects.error && <Alert>{s.effects.error.message} Your input is retained.</Alert>}
        {s.effects.notice && <Alert>{s.effects.notice}</Alert>}
        {(s.effects.saving || s.message) && (
          <div role="status" className="rounded-lg bg-picked p-4">
            <p className="font-medium">
              {s.effects.saving && !s.message ? "Saving inactive draft…" : s.message}
            </p>
            {receipt && (
              <>
                <p className="mt-2 flex gap-2 items-center">
                  <FileCheck2 aria-hidden /> Revision {receipt.revision} · {receipt.name}
                </p>
                <p>
                  {formatDecimal(receipt.budget_usd)} USD · {formatDecimal(receipt.entry_usd)} USD
                  per entry · {policies[receipt.policy]}
                </p>
                <p className="mt-1">
                  <code>{receipt.id}</code>
                </p>
                <Collapsible>
                  <CollapsibleTrigger>Current explanation of saved terms</CollapsibleTrigger>
                  <CollapsibleContent>
                    <Terms draft={receipt} />
                  </CollapsibleContent>
                </Collapsible>
              </>
            )}
          </div>
        )}
        {s.effects.open.map((record) => (
          <div
            id={"save-" + record.intent.input.id}
            tabIndex={-1}
            key={record.intent.input.id}
            className="grid gap-2"
          >
            <p role="status">{record.message}</p>
            <p>
              Pending ID <code>{record.intent.input.id}</code> · requested from revision{" "}
              {record.intent.input.revision}
            </p>
            <p>
              {record.intent.input.name} · {formatDecimal(record.intent.input.budget_usd)} USD ·{" "}
              {formatDecimal(record.intent.input.entry_usd)} USD per entry ·{" "}
              {policies[record.intent.input.policy]}
            </p>
            <code>{record.intent.input.address}</code>
            <Button
              onClick={() => {
                answer.current?.focus()
                s.effects.recheck(record)
              }}
              disabled={s.busy}
            >
              Check this draft
            </Button>
            {s.effects.eligible(record) && (
              <Button
                variant="outline"
                disabled={s.busy}
                onClick={() => {
                  answer.current?.focus()
                  s.effects.retry(record)
                }}
              >
                Retry same draft
              </Button>
            )}
          </div>
        ))}
      </div>
      <Button
        disabled={!s.canSave}
        onClick={() => {
          answer.current?.focus()
          s.submit()
        }}
      >
        <Save data-icon="inline-start" />
        Save inactive draft
      </Button>
      <p className="text-caption text-muted-foreground">
        Saving stores this plan only. No account, order or run is created. The entire allocated
        stake would be at risk.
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
    </Card>
  )
}
