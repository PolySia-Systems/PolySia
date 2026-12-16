import { useRef } from "react"
import { WorkspaceNotice } from "@/workspace/shell"
import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { useDefaults } from "./state/use-settings"
import { Preferences } from "./ui/preferences"

export default function Settings({
  active,
  resume,
  inspect,
}: {
  active: boolean
  resume: () => void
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
    <section ref={form} className="max-w-3xl mx-auto grid gap-5">
      <h1>Settings</h1>
      <p>
        Display times use your selected zone. Report dates remain UTC. The appearance menu in the
        header changes this tab temporarily.
      </p>
      <Preferences state={defaults} />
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
