import { GettingStarted } from "@/workspace/getting-started"
import { OwnerSettings, type SettingsSection } from "@/workspace/owner-settings"
import type { VisitLink } from "@/workspace/navigation"
import { useRef, useState } from "react"
import { WorkspaceNotice } from "@/workspace/shell"
import { Alert } from "@/components/ui/alert"
import { PageHeading } from "@/workspace/page-tools"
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
  const [historyOpen, setHistoryOpen] = useState(false)
  const defaults = useDefaults(active, historyOpen)
  const Icon = theme.shown === "dark" ? Moon : Sun
  const form = useRef<HTMLDivElement>(null)
  const [section, select] = useState<SettingsSection>("profile")
  const recovery =
    defaults.pending || defaults.busy ? (
      <Alert>
        Settings has an unconfirmed save.{" "}
        <Button
          variant="outline"
          onClick={() => {
            select("preferences")
            if (!active) resume()
            requestAnimationFrame(() =>
              form.current?.querySelector<HTMLButtonElement>("button[data-reconcile]")?.focus()
            )
          }}
        >
          Review pending defaults
        </Button>
      </Alert>
    ) : null
  if (!active) return recovery ? <WorkspaceNotice>{recovery}</WorkspaceNotice> : null
  return (
    <section ref={form} className="@container/preferences grid gap-4 wrap-anywhere">
      <div className="wtop">
        <PageHeading title="Settings" />
        <GettingStarted />
      </div>
      <OwnerSettings
        section={section}
        select={select}
        recovery={recovery}
        review={
          <div className="grid gap-1">
            <h2 className="text-caption tracking-normal font-medium text-muted-foreground tabular-nums">
              Workspace defaults · {defaults.readError ? "Last verified" : "Confirmed"} · revision{" "}
              {defaults.current.revision}
            </h2>
            {!!defaults.changedFields.length && (
              <Button
                variant="plain"
                size="plain"
                className="text-primary text-sm min-h-target justify-self-start underline underline-offset-4 @min-[49rem]/preferences:not-focus:hidden"
                onClick={() => document.getElementById("settings-review")?.focus()}
              >
                View proposed changes ({defaults.changedFields.length})
              </Button>
            )}
          </div>
        }
        appearance={
          <section
            aria-label="Tab appearance"
            className="flex max-w-full items-center gap-x-4 gap-y-2 flex-wrap @max-[35rem]:w-full bg-surface px-3 py-2 rounded-control"
          >
            <div>
              <h2 className="text-sm font-semibold tracking-tight">Appearance for this tab</h2>
              <p className="text-caption text-muted-foreground">
                {theme.override
                  ? "Tab override · Other tabs keep their settings."
                  : "Follows the saved workspace appearance."}
              </p>
            </div>
            <ChoiceMenu
              label="Appearance for this tab"
              className="min-w-[min(100%,13rem)] bg-card @max-[35rem]:w-full"
              icon={<Icon aria-hidden />}
              value={theme.override ?? "workspace"}
              options={{ workspace: "Default · " + modes[defaults.current.appearance], ...modes }}
              onChange={theme.change}
            />
          </section>
        }
      >
        {defaults.readError && (
          <Alert>
            Current settings could not be verified. Your changes are still here.
            <Button variant="outline" onClick={defaults.refresh}>
              Check current settings
            </Button>
          </Alert>
        )}
        <Preferences state={defaults} />
        <section className="border-y py-1 text-sm">
          <Collapsible open={historyOpen} onOpenChange={setHistoryOpen}>
            <CollapsibleTrigger className="w-full">
              Advanced · Saved settings and recovery
            </CollapsibleTrigger>
            <CollapsibleContent className="grid gap-3 text-sm wrap-anywhere pb-3">
              <p>
                {defaults.readError ? "Last verified workspace" : "Workspace"} revision{" "}
                {defaults.current.revision}. Saved workspace defaults apply at the time shown for
                each setting. Existing drafts and active runs keep their reviewed values. This tab
                uses {theme.shown}
                {theme.override
                  ? " from a tab override"
                  : defaults.current.appearance === "system"
                    ? " from the operating system"
                    : " from the workspace"}
                . Operations refreshes every {refreshRates[defaults.current.operations_refresh]}{" "}
                while open.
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
                  const prior = defaults.changeRecord?.earlier?.[key]
                  return (
                    <div
                      key={key}
                      className="border-t py-2 grid gap-2 @min-[49rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(0,1fr)] tabular-nums"
                    >
                      <dt className="font-medium">{meta.unit}</dt>
                      <dd>
                        Saved {defaults.current[key]} · Shipped {initialPreferences[key]} ·{" "}
                        {meta.timing}
                      </dd>
                      <dd className="@min-[49rem]:text-end">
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
                      <dd className="text-caption text-muted-foreground @min-[49rem]:col-start-2 @min-[49rem]:row-start-2">
                        {limits(key)}
                      </dd>
                      <dd className="@min-[49rem]:col-start-1 @min-[49rem]:row-start-2">
                        <Button
                          variant="outline"
                          disabled={defaults.busy || !!defaults.pending || defaults.discard}
                          onClick={() => form.current && focusSetting(form.current, key)}
                        >
                          Edit {meta.unit}
                        </Button>
                      </dd>
                      <dd className="text-caption text-muted-foreground @min-[49rem]:text-end">
                        {defaults.changeRecord?.keys.includes(key)
                          ? "Changed in this revision · " + utc(defaults.changeRecord.changed_at)
                          : defaults.current.revision === 0 || prior?.revision === 0
                            ? "Initial workspace"
                            : prior?.changed_at && prior.revision < defaults.current.revision
                              ? "Saved in revision " +
                                prior.revision +
                                " · " +
                                utc(prior.changed_at)
                              : "Earlier value · original source unverified"}
                      </dd>
                    </div>
                  )
                })}
              </dl>
              <p>
                Restoring fills this form for review. Saved research columns, existing drafts,
                limits and active terms stay unchanged.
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
        </section>
        <section className="grid gap-1 text-sm">
          <h2 className="text-base">Reviewed choices</h2>
          <p className="text-muted-foreground">
            Changes apply to new runs after review. Active strategies keep their original terms.
          </p>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <a {...inspect("builder")}> Edit strategy rules in Builder</a>
            <a {...inspect("shared")}> Review shared allocations</a>
            <a {...inspect("operations")}> Inspect public read limits in Operations</a>
          </div>
        </section>
      </OwnerSettings>
    </section>
  )
}
