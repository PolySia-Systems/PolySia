import type { VisitLink } from "@/workspace/navigation"
import { useRef } from "react"
import { WorkspaceNotice } from "@/workspace/shell"
import { Alert } from "@/components/ui/alert"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { useDefaults } from "./state/use-settings"
import { modes, type DisplayAppearance } from "@/domain/preferences"
import { ChoiceMenu } from "@/components/controls"
import { Sun, Moon } from "lucide-react"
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
  inspect: (tool: "operations" | "builder" | "shared") => VisitLink
}) {
  const defaults = useDefaults()
  const Icon = theme.shown === "dark" ? Moon : Sun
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
      <Card
        as="section"
        aria-label="Tab appearance"
        className="flex-row items-center justify-between flex-wrap gap-2 bg-surface shadow-none px-5 py-3 @max-[28rem]:p-4"
      >
        <div>
          <h2 className="text-sm font-semibold">Appearance for this tab</h2>
          <p className="text-caption text-muted-foreground">
            Changes immediately. Other tabs keep their settings.
          </p>
        </div>
        <ChoiceMenu
          label="Appearance for this tab"
          className="min-w-[13rem] @max-[35rem]:w-full"
          icon={<Icon aria-hidden />}
          value={theme.override ?? "workspace"}
          options={{ workspace: "Default · " + modes[defaults.current.appearance], ...modes }}
          onChange={theme.change}
        />
      </Card>
      {defaults.readError && (
        <Alert>
          Current settings could not be verified. Your changes are still here.
          <Button variant="outline" onClick={defaults.refresh}>
            Check current settings
          </Button>
        </Alert>
      )}
      <Preferences state={defaults} />
      <section className="grid gap-3">
        <h2>Reviewed choices</h2>
        <p>Changes apply to new runs after review. Active strategies keep their original terms.</p>
        <div className="flex flex-wrap gap-2">
          <a {...inspect("builder")}> Edit strategy rules in Builder</a>
          <a {...inspect("shared")}> Review shared allocations</a>
          <a {...inspect("operations")}> Inspect public read limits in Operations</a>
        </div>
      </section>
    </section>
  )
}
