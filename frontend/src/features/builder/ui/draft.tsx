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
        }}
      >
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="draft-name">Draft name</FieldLabel>
            <Input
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
              <p className="font-medium">
                Saved revision {current.revision} · {current.name}
              </p>
              <p>
                {current.budget_usd} USD · {current.entry_usd} USD per entry ·{" "}
                {policies[current.policy]}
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
            disabled={!input.address || !s.plan || !input.name.trim() || s.locked || !!s.different}
          >
            {s.previewing ? "Preparing preview…" : "Preview draft"}
          </Button>
        </FieldGroup>
      </form>
      {s.previewError && <Alert>{s.previewError.message}</Alert>}
      {proposal && (
        <div className="border-s-2 border-primary ps-3 leading-relaxed">
          <h3 className="mb-2">Server preview</h3>
          <p>{proposal.preview}</p>
        </div>
      )}
      {s.different && (
        <Alert>
          Another revision is saved. Your input is still here.{" "}
          <Button variant="outline" disabled={s.busy} onClick={() => s.open(current)}>
            Review saved version
          </Button>
        </Alert>
      )}
      {s.writeError && <Alert>{s.writeError.message} Your input is retained.</Alert>}
      {s.checkError && <Alert>{s.checkError.message}</Alert>}
      {(s.saving || s.message) && (
        <div role="status" className="rounded-lg bg-picked p-4">
          <p className="font-medium">
            {s.saving && !s.message ? "Saving inactive draft…" : s.message}
          </p>
          {receipt && (
            <>
              <p className="mt-2 flex gap-2 items-center">
                <FileCheck2 aria-hidden /> Revision {receipt.revision} · {receipt.name}
              </p>
              <p>
                {receipt.budget_usd} USD · {receipt.entry_usd} USD per entry ·{" "}
                {policies[receipt.policy]}
              </p>
              <p className="mt-1">
                <code>{receipt.id}</code>
              </p>
              <details>
                <summary className="min-h-target cursor-pointer py-3">Confirmed preview</summary>
                {receipt.preview}
              </details>
            </>
          )}
        </div>
      )}
      {s.unresolved ? (
        <div className="grid gap-2">
          <p>
            Pending ID <code>{input.id}</code> · requested from revision {input.revision}
          </p>
          <Button onClick={s.recheck} disabled={s.busy}>
            Check this draft
          </Button>
          {s.retryAllowed && (
            <Button variant="outline" disabled={s.busy} onClick={s.retry}>
              Retry same draft
            </Button>
          )}
        </div>
      ) : (
        <Button disabled={!s.canSave} className="whitespace-normal" onClick={s.submit}>
          <Save data-icon="inline-start" />
          Save inactive draft
        </Button>
      )}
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
          {s.unresolved ? "A sent request may still complete. Check saved records by ID." : ""}
          <Button onClick={s.keep}>Keep editing</Button>
          <Button variant="outline" onClick={s.discardChanges}>
            Confirm discard
          </Button>
        </Alert>
      )}
    </Card>
  )
}
