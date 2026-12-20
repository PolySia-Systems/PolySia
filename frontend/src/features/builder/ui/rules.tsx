import { RangeSlider } from "@/components/ui/slider"
import { intervalTime, observationTime, utc } from "@/platform/format/time"
import { Button } from "@/components/ui/button"
import { InputField, FieldSet, FieldLegend, Field, FieldDescription } from "@/components/ui/field"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { useRef, useState } from "react"
import { DecisionLabel } from "./copy-size"
import { ChoiceMenu } from "@/components/controls"
import { guidance, saleQuantities, type Rules } from "@/domain/strategy"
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
export const defaults: Rules = { version: 1, scope: "all", clock: "recorded" }
const entries = <T extends object>(record: T) =>
  Object.entries(record) as [keyof T & string, T[keyof T]][]

export function RuleSummary({ value: r }: { value?: Rules }) {
  if (!r) return null
  const timed = r.windows?.length || r.first_seconds || r.last_seconds
  return (
    <div
      className="grid gap-1.5 text-sm wrap-anywhere tabular-nums"
      aria-label="Entry and protection terms"
      role="group"
    >
      <div className="grid gap-1 rounded-control bg-picked px-3 py-2">
        <div className="flex items-baseline gap-2 justify-between text-primary">
          <strong>Entry window</strong>
          <strong className="text-end">
            {r.windows?.map((w) => w.lower + "–" + w.upper + "%").join(" or ") ??
              (timed ? "Duration only" : "Anytime")}
          </strong>
        </div>
        <p className="text-caption text-muted-foreground">
          {clocks[r.clock]}
          {timed ? " · Start included · End excluded" : ""}
        </p>
      </div>
      <div className="flex justify-between gap-2">
        <span className="text-muted-foreground shrink-0">Buy</span>
        <span className="font-medium text-end">
          {r.repeat ? "Repeat buys" : "First eligible per outcome"} · {scope[r.scope]}
        </span>
      </div>
      {entries(groups).map(
        ([k, label]) =>
          r[k] && (
            <p key={k}>
              {label} · {r[k].join(", ")}
            </p>
          )
      )}
      {entries(numeric).map(
        ([k, label]) =>
          r[k] !== undefined && (
            <p key={k}>
              {label} · {r[k]}
            </p>
          )
      )}
      {!r.stop_loss && !r.take_profit && (
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">Stop loss / Take profit</span>
          <strong>Off</strong>
        </div>
      )}
      {timed ? (
        <p className="text-caption text-muted-foreground">
          Signal and dispatch in one window · Fill may follow
        </p>
      ) : null}
    </div>
  )
}

function WindowExample({ state: s }: { state: BuilderState }) {
  const result = s.example
  return (
    <section
      aria-label="Timing example"
      className="grid content-start gap-2 border-y py-3 tabular-nums text-sm min-h-44"
      aria-live="polite"
    >
      <h3>Example · 5-minute price interval</h3>
      {!s.validRules || !s.plan || !s.validSize ? (
        <p>Correct the highlighted fields to see the interval.</p>
      ) : !result.data ? (
        result.isError ? (
          "Timing unavailable. Check the example above."
        ) : (
          "Checking timing…"
        )
      ) : !result.data.windows.length ? (
        "Would skip · No time left after combining restrictions."
      ) : (
        result.data.windows.map((w) => (
          <div key={w.start} className="flex flex-wrap gap-2 items-baseline justify-between">
            <strong className="text-xl font-semibold tracking-tight">
              {utc(w.start, "clock")}–{utc(w.end, "clock")}
            </strong>
            <p>
              {w.seconds} seconds · {observationTime(w.start, "UTC").split(",")[0]} UTC
            </p>
          </div>
        ))
      )}
      {result.data &&
        s.preferences.time_zone !== "UTC" &&
        result.data.windows.map((w) => (
          <p key={w.start} className="text-primary font-semibold">
            {intervalTime(w.start, w.end, s.preferences.time_zone)}
          </p>
        ))}
      <p>
        Start included, end excluded. Both signal and dispatch must fit the same interval. Fills may
        come later.
      </p>
      <p className="text-caption text-muted-foreground">
        A block second cannot prove execution time. Skip unverified or variable intervals. Exit
        rules still apply.
      </p>
    </section>
  )
}

export function StrategyRules({ state: s }: { state: BuilderState }) {
  const r = s.input.rules
  const opened = useRef(r)
  const [recap, showRecap] = useState(false)
  const timing = useRef<HTMLElement>(null)
  const editing = useRef<HTMLInputElement | null>(null)
  const caret = useRef<[number, number]>([0, 0])
  function change(update: Partial<Rules>) {
    const next = { ...(r ?? defaults), ...update }
    for (const key of Object.keys(next) as (keyof Rules)[])
      if (next[key] === undefined) delete next[key]
    if ((next.windows?.length ?? 0) < (r?.windows?.length ?? 0)) {
      // Removing a row can also give its index to a different range. Leave
      // the disappearing control before React reuses its DOM node.
      editing.current = null
      timing.current?.focus()
    }
    s.change({ rules: next })
  }
  function fields(labels: Partial<typeof numeric>) {
    return (
      <div className="grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))]">
        {entries(labels).map(([key, label]) => {
          const definition = guidance[`rules.${key}`]
          const count = "minimum" in definition
          return (
            <InputField
              key={key}
              id={"rule-" + key}
              label={label ?? numeric[key]}
              issue={s.issues[key]}
              inputMode={count ? "numeric" : undefined}
              onDecimalChange={count ? undefined : (value) => change({ [key]: value || undefined })}
              value={r?.[key] ?? ""}
              placeholder={definition.default}
              title={definition.unit + " · " + definition.timing}
              description={
                count
                  ? `${definition.minimum}–${definition.maximum} ${definition.unit} · Default ${definition.default}`
                  : undefined
              }
              onChange={(e) => {
                const v = e.target.value
                change({ [key]: v ? (count && /^\d{1,8}$/.test(v) ? Number(v) : v) : undefined })
              }}
            />
          )
        })}
      </div>
    )
  }
  return (
    <Collapsible
      open={s.rulesOpen}
      onOpenChange={(open) => {
        if (open) opened.current = r
        const result = document.getElementById("example-result")?.getBoundingClientRect()
        showRecap(
          !open &&
            r !== opened.current &&
            (!result || result.top < 0 || result.bottom > window.innerHeight)
        )
        s.editRules(open)
      }}
    >
      <CollapsibleTrigger id="entry-rules" data-visit-anchor="">
        Advanced · Entry rules and protection
      </CollapsibleTrigger>
      {!s.validRules && (
        <p className="text-sm text-destructive">
          Check the entry rules before preview.{" "}
          {Object.values(s.issues)[0] ?? "Correct the percentage range."}
        </p>
      )}
      {!s.rulesOpen && recap && s.exampleVisible && s.validRules && s.validSize && s.plan && (
        <div className="flex items-center flex-wrap gap-2 text-sm tabular-nums">
          <span>Simulation · {s.selectedBuy} shares</span>
          <DecisionLabel state={s} compact />
          {s.example.data && (
            <Button
              variant="secondary"
              type="button"
              onClick={() => {
                const result = document.getElementById("example-result")
                result?.focus({ preventScroll: true })
                result?.scrollIntoView({ block: "center" })
              }}
            >
              Review effect
            </Button>
          )}
        </div>
      )}
      {!s.rulesOpen && <RuleSummary value={r} />}
      <CollapsibleContent>
        <FieldSet disabled={s.locked} className="grid gap-4 pt-3 min-w-0">
          <FieldLegend className="sr-only">Entry rules and protection</FieldLegend>
          <FieldDescription>
            {guidance.rules.timing} Custom rules require supplied Replay evidence. Public activity
            cannot verify every trade, market clock or protective bid. Live stays off.
          </FieldDescription>
          {!r ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                change({})
                requestAnimationFrame(() => document.getElementById("entry-timing")?.focus())
              }}
            >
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
                    Choose a named outcome from Wallets → Public positions → Inspect market rules,
                    or use comma-separated provider IDs. Match every included group. Any exclusion
                    blocks a buy. Choose at least one group for selected markets.
                  </FieldDescription>
                  {entries(groups).map(
                    ([key, label]) =>
                      (r.scope === "selected" || key.startsWith("exclude_")) && (
                        <InputField
                          name={"rule-" + key}
                          key={key}
                          label={label}
                          issue={s.issues[key]}
                          value={r[key]?.join(",") ?? ""}
                          onChange={(e) =>
                            change({
                              [key]: e.target.value
                                ? e.target.value.split(",").map((v) => v.trim())
                                : undefined,
                            })
                          }
                        />
                      )
                  )}
                </CollapsibleContent>
              </Collapsible>{" "}
              <section
                ref={timing}
                id="entry-timing"
                data-visit-anchor=""
                tabIndex={-1}
                aria-label="Entry timing"
                onBlurCapture={(e) => {
                  if (e.target instanceof HTMLInputElement && e.target.type === "text") {
                    editing.current = e.target
                    caret.current = [e.target.selectionStart ?? 0, e.target.selectionEnd ?? 0]
                  }
                }}
                className="grid gap-2 scroll-mt-4 @min-[49rem]/workbench:scroll-mt-12"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-lg font-semibold">Entry timing</h3>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      change({
                        windows: undefined,
                        first_seconds: undefined,
                        last_seconds: undefined,
                      })
                    }
                  >
                    Reset timing to Anytime
                  </Button>
                </div>
                <div className="flex items-start gap-2 flex-wrap justify-between">
                  <Field className="w-auto gap-1">
                    <span className="text-caption text-muted-foreground">Buy window</span>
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
                        requestAnimationFrame(() => {
                          const panel = timing.current
                          const box = panel?.getBoundingClientRect()
                          if (
                            box &&
                            box.height <= window.innerHeight &&
                            (box.top < 0 || box.bottom > window.innerHeight)
                          ) {
                            panel?.scrollIntoView({ block: "start" })
                          }
                        })
                      }}
                    />
                  </Field>
                  <Field className="w-auto gap-1">
                    <span className="text-caption text-muted-foreground">Signal clock</span>
                    <ChoiceMenu
                      label="Signal clock"
                      value={r.clock}
                      options={clocks}
                      onChange={(clock) => change({ clock })}
                    />
                  </Field>
                </div>
                {r.windows?.map((row, i) => (
                  <div key={i} className="grid gap-1">
                    {!s.ranges?.[i].lower && !s.ranges?.[i].upper && (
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
                        <InputField
                          name={"timing-" + i + "-" + k}
                          key={k}
                          containerClass="flex-1 min-w-24"
                          label={k === "lower" ? "From %" : "Until %"}
                          issue={s.ranges?.[i][k]}
                          value={row[k]}
                          onDecimalChange={(value) =>
                            change({
                              windows: r.windows?.map((w, n) =>
                                n === i ? { ...w, [k]: value } : w
                              ),
                            })
                          }
                        />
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
                  disabled={(r.windows?.length ?? 0) >= guidance["rules.windows"].maxItems}
                  variant="outline"
                  onClick={() =>
                    change({ windows: [...(r.windows ?? []), { lower: "", upper: "" }] })
                  }
                >
                  Add percentage range
                </Button>
                {!s.reviewing && <WindowExample state={s} />}
                <div className="flex flex-wrap gap-2 @min-[57rem]/workbench:hidden">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      const target = editing.current
                      const selection = caret.current
                      s.inspectTiming(() => {
                        if (!target?.isConnected) document.getElementById("entry-timing")?.focus()
                        else {
                          target.focus()
                          target.setSelectionRange(...selection)
                        }
                      })
                      document.getElementById("draft-name")?.focus()
                    }}
                  >
                    Inspect inactive draft
                  </Button>
                </div>
              </section>
              <Collapsible>
                <CollapsibleTrigger>Duration and signal age</CollapsibleTrigger>
                <CollapsibleContent className="grid gap-3 pt-2">
                  {fields(duration)}
                </CollapsibleContent>
              </Collapsible>
              <Collapsible open={s.pricesOpen} onOpenChange={s.setPricesOpen}>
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
              <Collapsible open={s.riskOpen} onOpenChange={s.setRiskOpen}>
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
                      options={saleQuantities}
                      value={r.fraction_sold ? "fraction" : "all"}
                      onChange={(v) => change({ fraction_sold: v === "fraction" })}
                    />
                  )}
                  {fields(exits)}
                  {!s.reviewing && (r.stop_loss || r.take_profit) && (
                    <div
                      className="grid gap-1 border-s-2 border-primary ps-3 text-sm tabular-nums"
                      role="group"
                      aria-label="Illustrative exit levels"
                    >
                      <strong>Bid triggers · 11-share example</strong>
                      {s.example.data?.examples[1].decision.stop_bid ||
                      s.example.data?.examples[1].decision.profit_bid ? (
                        <>
                          {s.example.data.examples[1].decision.stop_bid && (
                            <p>
                              Stop loss at or below {s.example.data.examples[1].decision.stop_bid}{" "}
                              USD/share
                            </p>
                          )}
                          {s.example.data.examples[1].decision.profit_bid && (
                            <p>
                              Take profit at or above{" "}
                              {s.example.data.examples[1].decision.profit_bid} USD/share
                            </p>
                          )}
                          <p className="text-caption text-muted-foreground">
                            Assumes a full fill at {s.example.data.limit} USD plus the entry fee.
                            Bid step 0.01 USD. Exit fees reduce proceeds.
                          </p>
                        </>
                      ) : (
                        <p>
                          {s.example.isFetching
                            ? "Checking bid levels…"
                            : "No verified entry cost for these inputs."}
                        </p>
                      )}
                    </div>
                  )}
                  <FieldDescription>
                    Use a positive percentage below 100 and a sell floor for either trigger. Compare
                    the fresh bid to your cost including entry fees. A trigger requests the
                    remaining shares. Depth, fees and monitoring gaps can change or prevent a fill.
                    A partial fill retains the first trigger’s price guard. Simultaneous exits never
                    add together.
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
        </FieldSet>
      </CollapsibleContent>
    </Collapsible>
  )
}
