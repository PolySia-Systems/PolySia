import { useRef } from "react"
import { WorkspaceNotice } from "@/workspace/shell"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { useDefaults } from "./state/use-settings"
import type { DisplayAppearance } from "@/domain/preferences"
import { Preferences } from "./ui/preferences"

export default function Settings({
  active,
  resume,
  inspect,
  theme,
}: {
  active: boolean
  resume: () => void
  theme: DisplayAppearance
  inspect: (tool: "operations" | "builder" | "shared") => void
}) {
  const defaults = useDefaults()
  const form = useRef<HTMLDivElement>(null)
  if (!active)
    return defaults.pending || defaults.busy ? (
      <WorkspaceNotice>
        <Alert>
          Settings has an unconfirmed save.{" "}
          <Button
            variant="outline"
            onClick={() => {
              resume()
              requestAnimationFrame(() =>
                form.current?.querySelector<HTMLButtonElement>("button[data-reconcile]")?.focus()
              )
            }}
          >
            Review pending defaults
          </Button>
        </Alert>
      </WorkspaceNotice>
    ) : null
  return (
    <section ref={form} className="max-w-6xl mx-auto grid gap-5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h1>Settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">Workspace defaults</p>
        </div>
        <h2 className="text-sm font-normal text-muted-foreground">
          {defaults.readError ? "Last verified" : "Confirmed"} · revision{" "}
          {defaults.current.revision}
        </h2>
      </div>
      {defaults.readError && (
        <Alert>
          Current settings could not be verified. Your changes are still here.
          <Button variant="outline" onClick={defaults.refresh}>
            Check current settings
          </Button>
        </Alert>
      )}
      <Preferences theme={theme} state={defaults} />
      <section className="grid gap-3">
        <h2>Reviewed choices</h2>
        <p>Changes apply to new runs after review. Active strategies keep their original terms.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => inspect("builder")}>
            Edit strategy rules in Builder
          </Button>
          <Button variant="outline" onClick={() => inspect("shared")}>
            Review shared allocations
          </Button>
          <Button variant="outline" onClick={() => inspect("operations")}>
            Inspect public read limits in Operations
          </Button>
        </div>
      </section>
    </section>
  )
}
