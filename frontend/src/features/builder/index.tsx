import { useLayoutEffect, useRef } from "react"
import { ArrowLeft, Plus } from "lucide-react"
import type { Target } from "@/domain/target"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Identity } from "@/financial/identity"
import { Workbench } from "@/features/builder/ui/workbench"
import { useBuilder } from "./state/use-builder"

export default function Builder({
  active,
  unavailable,
  picks,
  returnToDiscovery,
}: {
  active: boolean
  unavailable: boolean
  picks?: Target
  returnToDiscovery: () => void
}) {
  const state = useBuilder(picks)
  const title = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (active) title.current?.focus()
  }, [active])
  if (!active)
    return state.effects.open.length || state.decisions.pending.length || state.effects.saving ? (
      <Alert>Builder has a pending save. Open Builder to check it before retrying.</Alert>
    ) : null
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
        <Button variant="outline" onClick={returnToDiscovery}>
          <ArrowLeft data-icon="inline-start" /> Back to Discovery
        </Button>
      </div>
      {unavailable && !state.single && (
        <Alert>
          The original selection is unavailable after this page was reopened. Choose wallets in
          Discovery or select a saved wallet.
        </Alert>
      )}
      {state.readError && (
        <Alert>Workspace refresh failed. Showing the last verified records.</Alert>
      )}
      <Workbench state={state}>
        <section className="min-w-0 text-sm wrap-anywhere">
          <div className="flex flex-wrap items-center gap-2 justify-between">
            <h2>Saved drafts · {state.drafts.length}</h2>
            <Button variant="ghost" disabled={state.busy} onClick={() => state.open()}>
              <Plus data-icon="inline-start" /> New draft
            </Button>
          </div>
          <p className="my-2 text-caption text-muted-foreground">
            After an interruption, check the exact ID and revision. A matching name alone cannot
            identify a lost edit. After a reload, unsent input and unconfirmed IDs may be lost.
            Check saved records before creating a new draft.
          </p>
          {state.drafts.map((d) => (
            <div
              key={d.id}
              className="border-t py-3 flex flex-wrap items-center gap-2 justify-between"
            >
              <div className="min-w-0">
                <h3>
                  {d.name} · revision {d.revision}
                </h3>
                <p>
                  {d.budget_usd} USD · {d.entry_usd} USD per entry
                </p>
                <code className="block text-xs text-muted-foreground">{d.id}</code>
                {state.links
                  ?.filter((r) => r.draft_id === d.id)
                  .map((r) => (
                    <details key={r.run_id} className="mt-1 text-caption">
                      <summary className="cursor-pointer min-h-target py-3">
                        Recorded Shadow run · revision {r.draft_revision} · {r.source}
                      </summary>
                      <p>{r.name} · Read-only link. Current run status is unknown.</p>
                      <code>{r.address}</code>
                      <p>
                        Run ID · <code>{r.run_id}</code>
                      </p>
                    </details>
                  ))}
              </div>
              <Button variant="outline" disabled={state.busy} onClick={() => state.open(d)}>
                Reopen
              </Button>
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
