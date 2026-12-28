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
import { editable, guidance, initialPreferences, refreshRates } from "@/domain/preferences"
import { download } from "@/platform/format/download"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { utc } from "@/platform/format/time"
import { Preferences, focusSetting, limits } from "./ui/preferences"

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
  const defaults = useDefaults(active)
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
      <Card as="section" className="p-5">
        <Collapsible
          onOpenChange={(open) => {
            if (open && !defaults.changeRecord) void defaults.readHistory()
          }}
        >
          <CollapsibleTrigger>Advanced · Saved settings and recovery</CollapsibleTrigger>
          <CollapsibleContent className="grid gap-3 text-sm wrap-anywhere">
            <p>
              {defaults.readError ? "Last verified workspace" : "Workspace"} revision{" "}
              {defaults.current.revision}. Saved workspace defaults apply at the time shown for each
              setting. Existing drafts and active runs keep their reviewed values. This tab uses{" "}
              {theme.shown}
              {theme.override
                ? " from a tab override"
                : defaults.current.appearance === "system"
                  ? " from the operating system"
                  : " from the workspace"}
              . Operations refreshes every {refreshRates[defaults.current.operations_refresh]} while
              open.
            </p>
            {defaults.changeRecord && (
              <p>
                Last change {utc(defaults.changeRecord.changed_at)} ·{" "}
                {defaults.changeRecord.keys.join(", ")}
              </p>
            )}
            <dl className="grid gap-2">
              {editable.map((key) => {
                const meta = guidance(key)
                return (
                  <div key={key} className="border-t py-2 grid gap-1">
                    <dt className="font-medium">{meta.unit}</dt>
                    <dd>
                      Saved {defaults.current[key]} · Shipped {initialPreferences[key]} ·{" "}
                      {meta.timing}
                    </dd>
                    <dd>
                      {key === "appearance"
                        ? "This tab uses " +
                          theme.shown +
                          (theme.override
                            ? " from this tab"
                            : defaults.current.appearance === "system"
                              ? " from the operating system"
                              : " from the workspace")
                        : "Workspace default · " +
                          (key === "operations_refresh"
                            ? refreshRates[defaults.current.operations_refresh]
                            : defaults.current[key])}
                    </dd>
                    <dd>{limits(key)}</dd>
                    <dd>
                      <Button
                        variant="outline"
                        disabled={defaults.busy || !!defaults.pending || defaults.discard}
                        onClick={() => form.current && focusSetting(form.current, key)}
                      >
                        Edit {meta.unit}
                      </Button>
                    </dd>
                    <dd>
                      {defaults.changeRecord?.keys.includes(key)
                        ? "Changed in this revision · " + utc(defaults.changeRecord.changed_at)
                        : defaults.current.revision === 0
                          ? "Initial workspace"
                          : "Earlier value · original source unverified"}
                    </dd>
                  </div>
                )
              })}
            </dl>
            <p>
              Restoring fills this form for review. Saved research columns, existing drafts, limits
              and active terms stay unchanged.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={
                  !defaults.changeRecord || defaults.dirty || defaults.busy || defaults.restoring
                }
                onClick={defaults.recall}
              >
                Review previous defaults
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  const values = (
                    [
                      "appearance",
                      "operations_refresh",
                      "period",
                      "table_spacing",
                      "time_zone",
                    ] as const
                  ).map((key) => ({
                    key,
                    value: defaults.current[key],
                    shipped: initialPreferences[key],
                    meaning: guidance(key).unit,
                    limits: limits(key),
                    applies: guidance(key).timing,
                  }))
                  download(
                    new Blob(
                      [
                        JSON.stringify(
                          {
                            version: 1,
                            scope: "Display and rankings",
                            revision: defaults.current.revision,
                            edit: "Settings > Display & rankings",
                            values,
                          },
                          null,
                          2
                        ),
                      ],
                      { type: "application/json" }
                    ),
                    "polysia-settings.json"
                  )
                }}
              >
                Download display settings
              </Button>
            </div>
          </CollapsibleContent>
        </Collapsible>
      </Card>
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
