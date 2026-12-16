import { RangeSlider } from "@/components/ui/slider"
import { observationTime } from "@/platform/format/time"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { ChoiceMenu } from "@/components/controls"
import { guidance, type Rules } from "@/domain/strategy"
import type { BuilderState } from "../state/use-builder"

const bounds = {
  early: { lower: "0", upper: "20" },
  middle: { lower: "20", upper: "80" },
  late: { lower: "80", upper: "100" },
}
const presets = {
  anytime: "Anytime",
  early: "Early · first 20%",
  middle: "Middle · 20–80%",
  late: "Late · last 20%",
  custom: "Custom",
}
function currentPreset(r: Rules) {
  if (!r.windows) return r.first_seconds || r.last_seconds ? "custom" : "anytime"
  return (
    entries(bounds).find(
      ([, w]) =>
        r.windows?.length === 1 && r.windows[0].lower === w.lower && r.windows[0].upper === w.upper
    )?.[0] ?? "custom"
  )
}
const clocks = {
  recorded: "Recorded buy time · block second",
  execution: "Verified execution time",
}
const scope = { all: "All markets", selected: "Only selected markets" }
const groups = {
  tags: "Include tag IDs",
  exclude_tags: "Exclude tag IDs",
  conditions: "Include condition IDs",
  exclude_conditions: "Exclude condition IDs",
  outcomes: "Include outcome tokens",
  exclude_outcomes: "Exclude outcome tokens",
}
const prices = {
  source_min_usd: "Trader minimum · USD gross",
  order_min_usd: "My minimum · USD with fee",
  price_min: "Minimum · USD/share",
  price_max: "Maximum · USD/share",
  adverse_cents: "Against trader · ¢/share",
  slippage_cents: "From my quote · ¢/share",
}
const risk = {
  max_markets: "Active markets",
  max_entries: "Run entries",
  outcome_usd: "Per outcome · USD",
  condition_usd: "Per market · USD",
  run_usd: "Total buys · USD",
  account_usd: "Account exposure · USD",
}
const duration = {
  first_seconds: "First seconds",
  last_seconds: "Last seconds",
  age_seconds: "Signal age · seconds",
}
const exits = {
  stop_loss: "Stop loss · %",
  take_profit: "Take profit · %",
  sell_floor: "Sell floor · USD/share",
}
const numeric = { ...prices, ...risk, ...duration, ...exits }
const defaults: Rules = { version: 1, scope: "all", clock: "recorded" }
const entries = <T extends object>(record: T) =>
  Object.entries(record) as [keyof T & string, T[keyof T]][]

export function RuleSummary({ value: r }: { value?: Rules }) {
  if (!r) return null
  return (
    <div className="grid gap-1 text-sm wrap-anywhere">
      <strong>
        {scope[r.scope]} · {r.repeat ? "Repeat buys" : "First eligible buy"} ·{" "}
        {r.fraction_sold ? "Follow fraction sold" : "Base exit rule"}
      </strong>
      {entries(groups).map(
        ([k, label]) =>
          r[k] && (
            <p key={k}>
              {label} · {r[k].join(", ")}
            </p>
          )
      )}
      <p>
        {clocks[r.clock]} ·{" "}
        {r.windows?.map((w) => w.lower + "–" + w.upper + "%").join(" or ") ??
          "No percentage window"}
      </p>
      {entries(numeric).map(
        ([k, label]) =>
          r[k] !== undefined && (
            <p key={k}>
              {label} · {r[k]}
            </p>
          )
      )}
    </div>
  )
}

export function StrategyRules({ state: s }: { state: BuilderState }) {
  const r = s.input.rules
  function change(update: Partial<Rules>) {
    const next = { ...(r ?? defaults), ...update }
    for (const key of Object.keys(next) as (keyof Rules)[])
      if (next[key] === undefined) delete next[key]
    s.change({ rules: next })
  }
  function fields(labels: Partial<typeof numeric>) {
    return (
      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
        {entries(labels).map(([key, label]) => {
          const definition = guidance[`rules.${key}`]
          const count = "minimum" in definition
          return (
            <Field key={key}>
              <FieldLabel stacked>
                {label}
                <Input
                  inputMode={count ? "numeric" : "decimal"}
                  value={r?.[key] ?? ""}
                  placeholder={definition.default}
                  title={definition.unit + " · " + definition.timing}
                  pattern={count ? "[0-9]+" : definition.pattern}
                  aria-invalid={
                    count &&
                    r?.[key] !== undefined &&
                    (Number(r[key]) < definition.minimum || Number(r[key]) > definition.maximum)
                  }
                  onChange={(e) => {
                    const v = e.target.value
                    if (count && !/^\d{0,8}$/.test(v)) return
                    change({ [key]: v ? (count ? Number(v) : v) : undefined })
                  }}
                />
              </FieldLabel>
              {count && (
                <FieldDescription>
                  {definition.minimum}–{definition.maximum} {definition.unit} · Default{" "}
                  {definition.default}
                </FieldDescription>
              )}
            </Field>
          )
        })}
      </div>
    )
  }
  return (
    <Collapsible>
      <CollapsibleTrigger>Entry rules and protection{r ? " · Custom" : ""}</CollapsibleTrigger>
      <CollapsibleContent>
        <fieldset disabled={s.locked} className="grid gap-4 pt-3 min-w-0">
          <FieldDescription>
            {guidance.rules.timing} Custom rules require supplied Replay evidence. Public activity
            cannot verify every trade, market clock or protective bid. Live stays off.
          </FieldDescription>
          {!r ? (
            <Button type="button" variant="outline" onClick={() => change({})}>
              Customize this draft
            </Button>
          ) : (
            <>
              <Collapsible>
                <CollapsibleTrigger>Markets and exclusions</CollapsibleTrigger>
                <CollapsibleContent className="grid gap-3 pt-2">
                  {" "}
                  <ChoiceMenu
                    label="Market scope"
                    value={r.scope}
                    options={scope}
                    onChange={(value) =>
                      change(
                        value === "all"
                          ? {
                              scope: value,
                              tags: undefined,
                              conditions: undefined,
                              outcomes: undefined,
                            }
                          : { scope: value }
                      )
                    }
                  />
                  <FieldDescription>
                    Use comma-separated provider IDs. Match every included group. Any exclusion
                    blocks a buy. Choose at least one group for selected markets.
                  </FieldDescription>
                  {entries(groups).map(
                    ([key, label]) =>
                      (r.scope === "selected" || key.startsWith("exclude_")) && (
                        <Field key={key}>
                          <FieldLabel stacked>
                            {label}
                            <Input
                              value={r[key]?.join(",") ?? ""}
                              onChange={(e) =>
                                change({
                                  [key]: e.target.value
                                    ? e.target.value.split(",").map((v) => v.trim())
                                    : undefined,
                                })
                              }
                            />
                          </FieldLabel>
                        </Field>
                      )
                  )}
                </CollapsibleContent>
              </Collapsible>{" "}
              <h3>Entry timing</h3>
              <ChoiceMenu
                label="Entry timing"
                options={presets}
                value={currentPreset(r)}
                onChange={(v) => {
                  if (v === "anytime")
                    change({
                      windows: undefined,
                      first_seconds: undefined,
                      last_seconds: undefined,
                    })
                  else if (v === "custom")
                    change({ windows: r.windows ?? [{ lower: "0", upper: "100" }] })
                  else change({ windows: [bounds[v]] })
                }}
              />
              <Button
                type="button"
                variant="ghost"
                onClick={() =>
                  change({ windows: undefined, first_seconds: undefined, last_seconds: undefined })
                }
              >
                Reset timing to Anytime
              </Button>
              <ChoiceMenu
                label="Signal clock"
                value={r.clock}
                options={clocks}
                onChange={(clock) => change({ clock })}
              />
              <FieldDescription>
                Anytime until a range or duration is set. Both signal and dispatch must fit the same
                verified interval. Start included, end excluded. Fills may come later. A block
                second cannot prove execution time.
              </FieldDescription>
              {r.windows?.map((row, i) => (
                <div key={i} className="grid gap-1">
                  {Number(row.lower) >= 0 &&
                    Number(row.upper) <= 100 &&
                    row.lower &&
                    Number(row.lower) < Number(row.upper) && (
                      <RangeSlider
                        disabled={s.locked}
                        label={"Range " + (i + 1) + " · " + row.lower + "–" + row.upper + "%"}
                        value={[Number(row.lower), Number(row.upper)]}
                        onChange={([lower, upper]) =>
                          change({
                            windows: r.windows?.map((w, n) =>
                              n === i ? { lower: String(lower), upper: String(upper) } : w
                            ),
                          })
                        }
                      />
                    )}
                  <div className="flex flex-wrap gap-2 items-end">
                    {(["lower", "upper"] as const).map((k) => (
                      <Field key={k} className="flex-1 min-w-24">
                        <FieldLabel stacked>
                          {k === "lower" ? "From %" : "Until %"}
                          <Input
                            inputMode="decimal"
                            value={row[k]}
                            onChange={(e) =>
                              change({
                                windows: r.windows?.map((w, n) =>
                                  n === i ? { ...w, [k]: e.target.value } : w
                                ),
                              })
                            }
                          />
                        </FieldLabel>
                      </Field>
                    ))}
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() =>
                        change({
                          windows:
                            r.windows?.length === 1
                              ? undefined
                              : r.windows?.filter((_, n) => n !== i),
                        })
                      }
                    >
                      Remove range {i + 1}
                    </Button>
                  </div>
                </div>
              ))}
              <Button
                type="button"
                disabled={(r.windows?.length ?? 0) >= 8}
                variant="outline"
                onClick={() =>
                  change({ windows: [...(r.windows ?? []), { lower: "", upper: "" }] })
                }
              >
                Add percentage range
              </Button>
              <div
                className="bg-muted rounded-xl p-3 grid gap-1 text-sm tabular-nums"
                aria-live="polite"
              >
                <strong>Example · 5-minute price interval</strong>
                {!s.example.data
                  ? s.example.isError
                    ? "Check bounds, scope and amounts."
                    : "Checking timing…"
                  : !s.example.data.windows.length
                    ? "Would skip · No time left after combining restrictions."
                    : s.example.data.windows.map((w) => (
                        <p key={w.start}>
                          {w.seconds} seconds ·{" "}
                          {observationTime(w.start, s.preferences.time_zone, true)} to{" "}
                          {observationTime(w.end, s.preferences.time_zone, true)} (exclusive)
                        </p>
                      ))}
                <p>
                  At the end, even an earlier signal is too late to send. Other markets can differ.
                  Timed entries skip unverified intervals and variable events. Exits still follow
                  their own rules.
                </p>
              </div>
              <Collapsible>
                <CollapsibleTrigger>Duration and signal age</CollapsibleTrigger>
                <CollapsibleContent className="grid gap-3 pt-2">
                  {fields(duration)}
                </CollapsibleContent>
              </Collapsible>
              <Collapsible>
                <CollapsibleTrigger>Which buys to copy</CollapsibleTrigger>
                <CollapsibleContent className="grid gap-3 pt-2">
                  <ChoiceMenu
                    label="Repeat buys"
                    options={{
                      first: "First eligible buy per outcome",
                      repeat: "Allow repeat buys",
                    }}
                    value={r.repeat ? "repeat" : "first"}
                    onChange={(v) => change({ repeat: v === "repeat" })}
                  />
                  {fields(prices)}
                  <FieldDescription>
                    Check both the trader and executable ask. A better fill can fall below the
                    minimum. Both price allowances default to zero.
                  </FieldDescription>
                </CollapsibleContent>
              </Collapsible>
              <Collapsible>
                <CollapsibleTrigger>Risk limits</CollapsibleTrigger>
                <CollapsibleContent className="grid gap-3 pt-2">
                  {fields(risk)}
                  <FieldDescription>
                    Open exposure and outstanding orders count together. Submitted buys use their
                    slots even if unfilled. No new buy can exceed the remaining budget.
                  </FieldDescription>
                </CollapsibleContent>
              </Collapsible>
              <Collapsible>
                <CollapsibleTrigger>Reduce exposure</CollapsibleTrigger>
                <CollapsibleContent className="grid gap-3 pt-2">
                  {s.input.policy === "exit_on_later_sale" && (
                    <ChoiceMenu
                      label="Sale quantity"
                      options={{ all: "Exit remaining shares", fraction: "Follow fraction sold" }}
                      value={r.fraction_sold ? "fraction" : "all"}
                      onChange={(v) => change({ fraction_sold: v === "fraction" })}
                    />
                  )}
                  {fields(exits)}
                  <FieldDescription>
                    Use a positive percentage below 100 and a sell floor for either trigger. Compare
                    the fresh bid to your cost including entry fees. A trigger requests the
                    remaining shares. Depth, fees and monitoring gaps can change or prevent a fill.
                    Simultaneous exits never add together.
                  </FieldDescription>
                </CollapsibleContent>
              </Collapsible>{" "}
              <Button
                type="button"
                variant="outline"
                onClick={() => s.change({ rules: undefined })}
              >
                Return to simple rules
              </Button>
            </>
          )}
        </fieldset>
      </CollapsibleContent>
    </Collapsible>
  )
}
