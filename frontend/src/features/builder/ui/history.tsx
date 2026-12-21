import { DraftReference } from "./terms"
import { WalletAddress } from "@/financial/identity"
import { Field, FieldLabel } from "@/components/ui/field"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Alert } from "@/components/ui/alert"
import { useSaveHistory, type Saved } from "../state/use-save-history"

function Lookup({ draft }: { draft: Saved }) {
  const { revision, choose, proof, show, check } = useSaveHistory(draft)
  return (
    <form
      className="grid gap-2 my-3"
      onSubmit={(event) => {
        event.preventDefault()
        void check.run(Number(revision))
      }}
    >
      <Field>
        <FieldLabel stacked>
          Saved revision
          <Input
            name={"saved-revision-" + draft.id}
            type="number"
            step={1}
            required
            min={1}
            max={2147483647}
            value={revision}
            disabled={check.isPending}
            onChange={(e) => {
              choose(e.target.value)
              show(undefined)
              check.clear()
            }}
          />
        </FieldLabel>
      </Field>
      <Button variant="outline" type="submit" disabled={check.isPending}>
        Check save receipt
      </Button>
      {check.error && <Alert>{check.error.message}</Alert>}
      <div role="status">
        {check.isPending && "Checking save…"}
        {proof === null &&
          "No receipt found. A pending request may still complete. Check again before retrying."}
        {proof && (
          <>
            <p>
              {proof.same_lifetime ? "Recorded" : "Historical · before restore"} · revision{" "}
              {proof.revision} · {proof.recorded_at}
            </p>
            <p>
              Save reference <code>{proof.reference}</code>
            </p>
            <p>
              Terms <code>{proof.terms_id}</code>
            </p>
            <p>The save was recorded. The sender is unknown. This did not activate a run.</p>
          </>
        )}
      </div>
    </form>
  )
}

export function SaveHistory({ draft, identified }: { draft: Saved; identified: boolean }) {
  return (
    <Collapsible className="ms-auto data-[open]:basis-full">
      <CollapsibleTrigger>Check earlier saves</CollapsibleTrigger>
      <CollapsibleContent>
        {!identified && (
          <>
            <DraftReference id={draft.id} />
            <WalletAddress address={draft.address} />
          </>
        )}
        <p>After a lost reply, check the ID and revision before retrying.</p>
        <Lookup draft={draft} key={draft.revision} />
      </CollapsibleContent>
    </Collapsible>
  )
}
