import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { CircleMinus, ArrowUpRight } from "lucide-react"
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
  percentage: "Round down to 0.01 share. Skip below minimum.",
  mirror: "Target the same number of shares. A partial fill can leave you with fewer shares.",
}

export function CopySize({ state: s }: { state: BuilderState }) {
  const sizing: Sizing = s.input.sizing ?? { mode: "fixed" }
  const { mode, percent } = sizing
  const plan = s.plan && s.validSize ? { ...s.plan, sizing } : undefined
  const { example: result, exampleVisible: visible, showExample: show } = s
  return (
    <div className="grid gap-2">
      <div className="flex items-start gap-3 flex-wrap">
        <Field className="flex-1 min-w-[min(100%,13rem)]">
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
          <Field className="w-24">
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
          " Supplied Replay only. Public data can miss buys."}
      </FieldDescription>
      <div
        aria-live="polite"
        aria-label="Copy size example"
        role="region"
        className="@container border-t mt-1 pt-3 grid grid-cols-1 gap-1 text-sm wrap-break-word tabular-nums"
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
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <h3 className="text-base font-semibold">Shadow example</h3>
              <span className="text-caption text-muted-foreground">
                Sizing only · No real funds
              </span>
            </div>
            <p className="text-caption text-muted-foreground">
              {result.data.price} USD/share · Min. {result.data.minimum} shares · 1% fee
            </p>
            <Table aria-label="Illustrative Shadow buys" className="@max-[20rem]:block">
              <TableHeader className="@max-[20rem]:sr-only">
                <TableRow>
                  <TableHead className="ps-0 py-2">Trader</TableHead>
                  <TableHead className="text-end px-1">Your target</TableHead>
                  <TableHead className="pe-0 text-end">Simulated debit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="@max-[20rem]:block">
                {result.data.examples.map((row) => (
                  <TableRow
                    key={row.leader_shares}
                    className="@max-[20rem]:grid @max-[20rem]:py-3 @max-[20rem]:gap-y-3"
                  >
                    <TableHead scope="row" className="ps-0 pe-1 text-foreground @min-[20rem]:py-2">
                      <span className="block text-caption text-muted-foreground @min-[20rem]:hidden">
                        Trader
                      </span>
                      <MetricValue kind="amount" value={row.leader_shares} /> shares
                      <span className="block text-caption font-normal text-muted-foreground">
                        <MetricValue kind="amount" value={row.leader_gross} /> USD
                      </span>
                    </TableHead>
                    <TableCell className="text-end px-1 @max-[20rem]:text-start @max-[20rem]:px-0">
                      <span className="block text-caption text-muted-foreground @min-[20rem]:hidden">
                        Your target
                      </span>
                      <span className="font-medium">
                        <MetricValue kind="amount" value={row.target} /> shares
                      </span>
                      <span
                        className={
                          "flex items-center gap-1 justify-end @max-[20rem]:justify-start text-caption font-medium " +
                          (row.skip ? "text-warning" : "text-primary")
                        }
                      >
                        {row.skip ? (
                          <CircleMinus aria-hidden className="size-3.5" />
                        ) : (
                          <ArrowUpRight aria-hidden className="size-3.5" />
                        )}
                        {row.skip ? "Would skip" : "Would copy"}
                      </span>
                    </TableCell>
                    <TableCell className="text-end pe-0 ps-1 @max-[20rem]:text-start @max-[20rem]:ps-0">
                      <span className="block text-caption text-muted-foreground @min-[20rem]:hidden">
                        Simulated debit
                      </span>
                      <strong className="block text-lg @max-[24rem]:text-base font-semibold tracking-tight">
                        <MetricValue kind="amount" value={row.debit} /> USD
                      </strong>
                      <span className="block text-caption text-muted-foreground">
                        {row.skip === "rounded size below market minimum"
                          ? "Below " + result.data.minimum + " shares"
                          : row.skip === "target exceeds all-in entry ceiling"
                            ? "Over per-buy limit"
                            : (row.skip ?? (
                                <>
                                  Incl. <MetricValue kind="amount" value={row.fee} /> USD fee
                                </>
                              ))}
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Collapsible className="border-t">
              <div className="flex items-center flex-wrap justify-between gap-x-2">
                <p className="text-caption text-muted-foreground">
                  Monitoring continues after a skip.
                </p>
                <CollapsibleTrigger>Cost details</CollapsibleTrigger>
              </div>
              <CollapsibleContent className="grid gap-2 pb-2">
                <p>
                  Maximum per buy · <MetricValue value={plan.entry_usd} kind="amount" /> USD
                  including fees
                </p>
                {result.data.examples.map((row) => (
                  <p key={row.leader_shares}>
                    Trader · {row.leader_shares} shares.{" "}
                    {row.skip ? "Hypothetical cost" : "Modeled debit"}{" "}
                    <MetricValue kind="amount" value={row.target_cost} /> USD including{" "}
                    <MetricValue kind="amount" value={row.fee} /> USD fee.
                    {row.skip && <> No debit · {row.skip}.</>}
                  </p>
                ))}
              </CollapsibleContent>
            </Collapsible>
            <p className="text-caption text-muted-foreground">Other rules can still block a buy.</p>
          </>
        )}
      </div>
    </div>
  )
}
