import { Field, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ChoiceMenu } from "@/components/controls"
import { sizes, type Sizing } from "@/domain/strategy"
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableCell,
  TableRow,
} from "@/components/ui/table"
import { MetricValue } from "@/financial/values"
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
  const { example: result, exampleVisible: visible, showExample: show } = s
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
        className="@container bg-muted rounded-xl p-3 grid grid-cols-1 gap-2 text-sm wrap-break-word tabular-nums"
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
              Cannot verify this example. Check the rules and amounts. Your edits are still here.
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
              <span>Shadow · Sizing only</span>
              <span>
                Max <MetricValue value={plan.entry_usd} kind="amount" /> USD per buy
              </span>
            </div>
            <p className="text-caption text-muted-foreground">
              Example at {result.data.price} USD/share · Minimum {result.data.minimum} shares · 1%
              fee
            </p>
            <Table aria-label="Illustrative Shadow buys" className="@max-[31rem]:block">
              <TableHeader className="@max-[31rem]:sr-only">
                <TableRow>
                  <TableHead className="ps-0">Trader</TableHead>
                  <TableHead className="text-end">Your target</TableHead>
                  <TableHead className="pe-0 text-end">Simulated debit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="@max-[31rem]:block">
                {result.data.examples.map((row) => (
                  <TableRow
                    key={row.leader_shares}
                    className="@max-[31rem]:grid @max-[31rem]:grid-cols-2 @max-[18rem]:grid-cols-1 @max-[31rem]:py-2 @max-[31rem]:gap-y-1"
                  >
                    <TableHead
                      scope="row"
                      className="ps-0 text-foreground @min-[31rem]:py-3 align-top @max-[31rem]:px-0"
                    >
                      <span className="block text-caption text-muted-foreground @min-[31rem]:hidden">
                        Trader
                      </span>
                      <MetricValue kind="amount" value={row.leader_shares} /> shares
                      <span className="block font-normal text-muted-foreground">
                        <MetricValue kind="amount" value={row.leader_gross} /> USD
                      </span>
                    </TableHead>
                    <TableCell className="text-end @max-[18rem]:text-start align-top @min-[31rem]:py-3 @max-[31rem]:px-0">
                      <span className="block text-caption text-muted-foreground @min-[31rem]:hidden">
                        Your target
                      </span>
                      <strong>
                        <MetricValue kind="amount" value={row.target} /> shares
                      </strong>
                      {row.skip && (
                        <span className="block text-caption text-muted-foreground">
                          Would cost{" "}
                          <span className="inline-block">
                            <MetricValue kind="amount" value={row.target_cost} /> USD
                          </span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="align-top text-end @min-[31rem]:py-3 pe-0 @max-[31rem]:px-0 @max-[31rem]:col-span-full @max-[31rem]:text-start">
                      <div className="flex flex-wrap gap-x-2 justify-end @max-[31rem]:justify-between items-baseline font-semibold">
                        <span className={row.skip ? "text-warning" : "text-primary"}>
                          {row.skip ? "Would skip" : "Would copy"}
                        </span>
                        <span>
                          <MetricValue kind="amount" value={row.debit} /> USD debit
                        </span>
                      </div>
                      <p className="text-caption">
                        {row.skip ? (
                          row.skip
                        ) : (
                          <>
                            Includes <MetricValue kind="amount" value={row.fee} /> USD fee
                          </>
                        )}
                      </p>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <p className="text-caption">
              Skipped buys cost nothing. Monitoring continues. Other rules can still block a buy.
            </p>
          </>
        )}
      </div>
    </div>
  )
}
