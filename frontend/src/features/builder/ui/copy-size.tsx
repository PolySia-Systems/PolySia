import { useState } from "react"
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ChoiceMenu } from "@/components/controls"
import { sizes, type Sizing } from "@/domain/strategy"
import { formatDecimal } from "@/financial/decimal"
import { useExample } from "../state/use-example"
import type { BuilderState } from "../state/use-builder"

const meaning = {
  fixed: "The full allowance must be available. You could spend more than the trader.",
  minimum: "Buy the smallest allowed quantity only if the total fits your maximum.",
  percentage: "Round down to 0.01 share. Skip smaller buys without increasing the target.",
  mirror: "Target the same number of shares. A partial fill can leave you with fewer shares.",
}

export function CopySize({ state: s }: { state: BuilderState }) {
  const sizing: Sizing = s.input.sizing ?? { mode: "fixed" }
  const { mode, percent } = sizing
  const plan = s.plan && s.validSize ? { ...s.plan, sizing } : undefined
  const [requested, show] = useState(false)
  const visible = requested || !!s.input.sizing
  const result = useExample(visible ? plan : undefined)
  return (
    <div className="grid gap-3">
      <div className="flex items-start gap-3 flex-wrap">
        <Field className="flex-1 min-w-[min(100%,14rem)]">
          <span className="font-medium">Copy size</span>
          <ChoiceMenu
            label="Copy size"
            options={sizes}
            value={mode}
            disabled={s.locked}
            className="w-full justify-between whitespace-normal"
            onChange={(next) =>
              s.change({
                sizing:
                  next === "percentage" ? { mode: next, percent: s.percentage } : { mode: next },
              })
            }
          />
        </Field>
        {mode === "percentage" && (
          <Field className="w-32">
            <FieldLabel htmlFor="copy-ratio">Share %</FieldLabel>
            <Input
              id="copy-ratio"
              value={percent ?? ""}
              inputMode="decimal"
              aria-invalid={!s.validSize}
              disabled={s.locked}
              onChange={(e) => s.change({ sizing: { mode, percent: e.target.value } })}
            />
          </Field>
        )}
      </div>
      <FieldDescription>
        {meaning[mode]}
        {(mode === "percentage" || mode === "mirror") &&
          " Supplied Replay only. Public activity may omit part of a buy."}
      </FieldDescription>
      <div
        aria-live="polite"
        aria-label="Copy size example"
        role="region"
        className="bg-muted rounded-xl p-3 grid gap-2 text-sm wrap-anywhere tabular-nums"
      >
        {!visible ? (
          <Button type="button" variant="outline" onClick={() => show(true)}>
            Compare two example buys
          </Button>
        ) : !s.validSize ? (
          <p className="text-warning">
            Enter a positive percentage below 100 with up to six decimal places. For 100%, choose
            1:1.
          </p>
        ) : !plan ? (
          <p>Correct the budget to see the example.</p>
        ) : result.isError ? (
          <div>
            <p className="text-warning">
              Cannot verify this example. Your unsaved edits are still here.
            </p>
            <Button
              type="button"
              variant="outline"
              disabled={result.isFetching}
              onClick={() => result.refetch()}
            >
              Retry example
            </Button>
          </div>
        ) : !result.data ? (
          <p>Checking simulated costs…</p>
        ) : (
          <>
            <div className="flex flex-wrap justify-between font-semibold gap-x-3">
              <span>Shadow example</span>
              <span>Max {formatDecimal(plan.entry_usd)} USD per buy</span>
            </div>
            <p className="text-caption text-muted-foreground">
              Illustrative · {result.data.price} USD/share · Minimum {result.data.minimum} shares ·
              1% fee
            </p>
            {result.data.examples.map((row) => (
              <div key={row.leader_shares} className="grid gap-1 border-t pt-2">
                <div className="flex flex-wrap justify-between gap-x-2">
                  <span>
                    Trader · {row.leader_shares} shares · {formatDecimal(row.leader_gross)} USD
                  </span>
                  <strong className={row.skip ? "text-warning" : "text-primary"}>
                    {row.skip ? "Would skip" : "Would copy"}
                  </strong>
                </div>
                <p>
                  Your target · {formatDecimal(row.target)} shares · {formatDecimal(row.debit)} USD
                  including {formatDecimal(row.fee)} fee
                </p>
                {row.skip && (
                  <p className="text-caption">Skip · {row.skip}. No debit. Monitoring continues.</p>
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  )
}
