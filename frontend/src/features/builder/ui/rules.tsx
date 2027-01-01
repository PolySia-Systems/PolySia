import { Button, Field } from "@/components/controls"
import { guidance, type Rules } from "@/domain/strategy"
import type { BuilderState } from "../state/use-builder"
const lists = [
  "conditions",
  "exclude_conditions",
  "tags",
  "exclude_tags",
  "outcomes",
  "exclude_outcomes",
] as const
const integers = [
  "max_entries",
  "max_markets",
  "first_seconds",
  "last_seconds",
  "age_seconds",
] as const
const amounts = [
  "run_usd",
  "condition_usd",
  "outcome_usd",
  "account_usd",
  "order_min_usd",
  "source_min_usd",
  "price_min",
  "price_max",
  "slippage_cents",
  "adverse_cents",
  "sell_floor",
  "take_profit",
  "stop_loss",
] as const
const label = (key: string) =>
  key
    .replaceAll("_", " ")
    .replace(" usd", "")
    .replace(/^./, (s) => s.toUpperCase())
export function RulesEditor({ builder: b }: { builder: BuilderState }) {
  const r = b.input.rules
  const windows = r?.windows ?? []
  function patch(update: Partial<Rules>) {
    if (!r) return
    const rules = { ...r, ...update }
    for (const k of Object.keys(rules) as (keyof Rules)[])
      if (rules[k] === undefined) delete rules[k]
    b.change({ rules })
  }
  return (
    <details>
      <summary>Entry, timing and exit rules · {r ? "Custom" : "Default"}</summary>
      <p className="notice">
        Only new runs use these rules. Check each amount, price and time source before preview.
      </p>
      <label className="tick">
        <input
          type="checkbox"
          checked={!!r}
          onChange={() =>
            b.change({ rules: r ? undefined : { version: 1, scope: "all", clock: "recorded" } })
          }
        />
        Customize rules
      </label>
      {r && (
        <>
          <div className="wflex">
            <label>
              Market scope{" "}
              <select
                className="wselect"
                value={r.scope}
                onChange={(e) => patch({ scope: e.target.value as Rules["scope"] })}
              >
                <option value="all">All</option>
                <option value="selected">Selected only</option>
              </select>
            </label>
            <label>
              Clock{" "}
              <select
                className="wselect"
                value={r.clock}
                onChange={(e) => patch({ clock: e.target.value as Rules["clock"] })}
              >
                <option value="recorded">Recorded</option>
                <option value="execution">Execution</option>
              </select>
            </label>
          </div>
          <div className="dataGrid">
            {[...integers, ...amounts].map((k) => (
              <Field
                key={k}
                label={label(k)}
                value={r[k] ?? ""}
                unit={guidance[("rules." + k) as `rules.${typeof k}`].unit}
                inputMode="decimal"
                onChange={(e) =>
                  patch({
                    [k]:
                      e.target.value === ""
                        ? undefined
                        : integers.some((i) => i === k)
                          ? Number(e.target.value)
                          : e.target.value,
                  })
                }
              />
            ))}
            {lists.map((k) => (
              <Field
                key={k}
                label={label(k) + " · comma separated"}
                value={r[k]?.join(",") ?? ""}
                {...b.text.field((value) => patch({ [k]: value ? value.split(",") : undefined }))}
              />
            ))}
          </div>
          {(["repeat", "fraction_sold"] as const).map((k) => (
            <label key={k} className="tick">
              <input
                type="checkbox"
                checked={!!r[k]}
                onChange={(e) => patch({ [k]: e.target.checked || undefined })}
              />
              {k === "repeat" ? "Allow repeat entries" : "Follow fraction sold"}
            </label>
          ))}
          {windows.map((w, i) => (
            <div className="wflex" key={i}>
              {(["lower", "upper"] as const).map((k) => (
                <Field
                  key={k}
                  label={label(k) + " bound"}
                  unit="%"
                  value={w[k]}
                  onChange={(e) =>
                    patch({
                      windows: windows.map((p, j) => (i === j ? { ...w, [k]: e.target.value } : p)),
                    })
                  }
                />
              ))}
              <Button
                onClick={() =>
                  patch({
                    windows: windows.length > 1 ? windows.filter((_, j) => i !== j) : undefined,
                  })
                }
              >
                Remove window
              </Button>
            </div>
          ))}
          <Button onClick={() => patch({ windows: [...windows, { lower: "", upper: "" }] })}>
            Add entry window
          </Button>
          {Object.entries(b.issues).map(([k, v]) => (
            <p key={k} role="alert">
              {label(k)} · {v}
            </p>
          ))}
          {b.ranges?.map((row, i) =>
            row.lower || row.upper ? (
              <p key={i} role="alert">
                {row.lower || row.upper}
              </p>
            ) : null
          )}
        </>
      )}
    </details>
  )
}
