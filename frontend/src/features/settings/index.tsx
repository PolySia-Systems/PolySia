import { useState } from "react"
import { Title, Panel, Field, Button, Feedback, Modal } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import {
  initialPreferences,
  modes,
  periods,
  spacingOptions,
  refreshRates,
} from "@/domain/preferences"
import { policies } from "@/domain/strategy"
import { useDefaults } from "./state/use-settings"

export function Settings({
  active,
  resetTheme,
  compact,
  savedSpacing,
}: {
  active: boolean
  resetTheme: () => void
  compact: boolean
  savedSpacing: string
}) {
  const [history, show] = useState(false)
  const d = useDefaults(active, history && active)
  const choices = {
    period: periods,
    appearance: modes,
    table_spacing: spacingOptions,
    operations_refresh: refreshRates,
    policy: policies,
  }
  const input = d.input
  return (
    <>
      <Title
        tools={
          <Button icon="rotate-ccw" onClick={resetTheme}>
            Use workspace theme
          </Button>
        }
      >
        Settings
      </Title>
      <Panel
        title={"Workspace defaults · Revision " + d.current.revision}
        tools={<Button onClick={() => show(!history)}>Change history</Button>}
      >
        <p className="notice">
          These defaults apply to new work. Saved revisions, active runs and permissions keep their
          own terms.
        </p>
        <p>
          Saved spacing · {savedSpacing}. In use · {compact ? "Compact" : "Standard"}. Auto fits
          more rows when space is limited. On narrow tables, higher-priority fields stay visible
          first.
        </p>
        <div className="dataGrid">
          {(Object.keys(choices) as Array<keyof typeof choices>).map((key, i) => (
            <label key={key} className="wstack">
              {
                [
                  "Ranking period",
                  "Appearance",
                  "Table spacing",
                  "Operations refresh",
                  "Exit policy",
                ][i]
              }
              <select
                className="wselect"
                value={input[key]}
                onChange={(e) => d.update({ [key]: e.target.value })}
              >
                {Object.entries(choices[key]).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <Field
            label="Time zone"
            value={input.time_zone}
            onChange={(e) => d.update({ time_zone: e.target.value })}
          />
          <Field
            label="Default budget"
            unit="USD"
            value={input.budget_usd}
            onChange={(e) => d.update({ budget_usd: e.target.value })}
          />
          <Field
            label="Default per entry"
            unit="USD"
            value={input.entry_usd}
            onChange={(e) => d.update({ entry_usd: e.target.value })}
          />
        </div>
        {history && (
          <>
            <Evidence value={d.changeRecord} title="Last saved change" />
            <Button onClick={d.recall} disabled={d.dirty || !d.changeRecord}>
              Review previous values
            </Button>
          </>
        )}
        <Feedback busy={d.busy} error={d.error}>
          {d.readError
            ? "Settings need verification."
            : !d.zone
              ? "Enter a recognized time zone."
              : d.amounts.budget || d.amounts.entry || d.message}
        </Feedback>
        {d.conflict && (
          <div role="alert">
            Newer settings found. Conflicting fields · {d.overlapping.join(", ")}{" "}
            <Button onClick={() => d.rebase(false)}>Use saved conflicts</Button>
            <Button onClick={() => d.rebase(true)}>Keep my conflicts</Button>
          </div>
        )}
        <div className="wflex">
          <Button onClick={() => void d.refresh()}>Refresh</Button>
          <Button
            disabled={d.dirty || d.busy || !!d.pending || d.conflict}
            onClick={() => d.update(initialPreferences)}
          >
            Restore defaults for review
          </Button>
          {d.pending ? (
            <>
              <Button onClick={() => void d.check()}>Check saved settings</Button>
              {d.pending.retry && (
                <Button onClick={() => void d.retry()}>Retry original change</Button>
              )}
            </>
          ) : (
            <>
              <Button disabled={!d.dirty || d.busy} onClick={d.ask}>
                Discard changes
              </Button>
              <Button
                className="btn primary"
                disabled={!d.valid || !d.changed || d.busy || d.conflict}
                onClick={() => void d.submit()}
              >
                Save settings
              </Button>
            </>
          )}
        </div>
      </Panel>
      {active && d.discard && (
        <Modal
          title="Discard settings changes?"
          close={d.keep}
          actions={<Button onClick={d.reset}>Discard changes</Button>}
        >
          The saved workspace settings will remain in effect.
        </Modal>
      )}
    </>
  )
}
