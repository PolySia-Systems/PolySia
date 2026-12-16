import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { CircleMinus, ArrowUpRight } from "lucide-react"
import { Field, InputField, FieldDescription } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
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
import { Skeleton } from "@/components/ui/skeleton"
import type { BuilderState } from "../state/use-builder"

import { utc } from "@/platform/format/time"

export function ExampleDecision({ state: s }: { state: BuilderState }) {
  const result = s.example.data?.decision
  if (s.reviewing) return null
  if (!result)
    return s.example.isFetching ||
      (s.exampleVisible && s.plan && s.validRules && s.validSize && !s.example.isError) ? (
      <div aria-hidden className="grid gap-1 border-t pt-2 min-h-24 content-start">
        <Skeleton className="w-full h-5" />
        <Skeleton className="w-3/4 h-5" />
        <Skeleton className="w-full h-5" />
      </div>
    ) : null
  return (
    <section
      aria-label="Strategy example"
      className="grid gap-1 border-t pt-2 tabular-nums text-sm min-h-24 content-start"
    >
      <div className="flex items-baseline gap-2 justify-between flex-wrap">
        <strong className={result.status === "copy" ? "text-primary" : "text-warning"}>
          {result.status === "copy"
            ? "Would copy"
            : result.status === "skip"
              ? "Would skip"
              : "Cannot verify"}
        </strong>
        {result.debit !== null && (
          <strong>
            <MetricValue kind="amount" value={result.debit} /> USD debit
          </strong>
        )}
      </div>
      <p>{result.reason}</p>
      <p className="text-caption text-muted-foreground">
        All entry rules · First 11-share example · Signal and dispatch at{" "}
        {utc(result.source_ms, "clock").replace(/\.000$/, "")} UTC
      </p>
    </section>
  )
}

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
        <Field className="flex-1 min-w-[min(100%,12.75rem)]">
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
          <InputField
            label="Share %"
            containerClass="w-24 @max-[21rem]:w-20"
            id="copy-ratio"
            value={percent ?? ""}
            inputMode="decimal"
            issue={
              s.validSize
                ? undefined
                : "Use more than 0% and less than 100%, up to six decimals. For 100%, choose 1:1."
            }
            disabled={s.locked}
            onChange={(e) => s.change({ sizing: { mode, percent: e.target.value } })}
          />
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
        {s.reviewing ? (
          <p>Editor example hidden during saved review. Your edits are preserved.</p>
        ) : !visible ? (
          <Button type="button" variant="outline" onClick={() => show(true)}>
            Compare two example buys
          </Button>
        ) : !s.validSize ? (
          <p>Correct the share percentage to compare costs.</p>
        ) : !s.validRules ? (
          <p>Correct the entry rules to compare costs.</p>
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
        ) : (
          <>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <h3 className="text-base font-semibold">Shadow example</h3>
              <span className="text-caption text-muted-foreground">Sizing · No real funds</span>
            </div>
            <p className="text-caption text-muted-foreground">
              {result.data ? (
                <>
                  {result.data.limit === result.data.price ? (
                    <>{result.data.price} USD/share</>
                  ) : (
                    <>
                      Ask {result.data.price} ·{" "}
                      {result.data.limit
                        ? `Limit ${result.data.limit} USD/share`
                        : "Quote ineligible"}
                    </>
                  )}{" "}
                  · Min. {result.data.minimum} shares · 1% fee
                </>
              ) : (
                <>Checking simulated costs…</>
              )}
            </p>
            <Table aria-label="Illustrative Shadow buys" className="@max-[20rem]:block">
              <TableHeader className="@max-[20rem]:sr-only @max-[20rem]:[&_th]:sr-only @max-[20rem]:[&_tr]:sr-only">
                <TableRow>
                  <TableHead className="ps-0 py-2">Trader</TableHead>
                  <TableHead className="text-end px-1">Your target</TableHead>
                  <TableHead className="pe-0 text-end">Size-only debit</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="@max-[20rem]:block">
                {(result.data?.examples ?? [null, null]).map((row, i) => (
                  <TableRow
                    key={row?.leader_shares ?? i}
                    aria-hidden={!row || undefined}
                    className="@max-[20rem]:grid @max-[20rem]:py-3 @max-[20rem]:gap-y-3"
                  >
                    <TableHead scope="row" className="ps-0 pe-1 text-foreground @min-[20rem]:py-2">
                      <span className="block text-caption text-muted-foreground @min-[20rem]:hidden">
                        Trader
                      </span>
                      {row ? (
                        <>
                          <MetricValue kind="amount" value={row.leader_shares} /> shares
                          <span className="block text-caption font-normal text-muted-foreground">
                            <MetricValue kind="amount" value={row.leader_gross} /> USD
                          </span>
                        </>
                      ) : (
                        <div aria-hidden className="grid gap-1">
                          <Skeleton className="max-w-full w-14 text-sm h-[1lh]" />
                          <Skeleton className="max-w-full w-14 text-sm text-caption h-[calc(1lh-0.25rem)]" />
                        </div>
                      )}
                    </TableHead>
                    <TableCell className="text-end px-1 @max-[20rem]:text-start @max-[20rem]:px-0">
                      <span className="block text-caption text-muted-foreground @min-[20rem]:hidden">
                        Your target
                      </span>
                      {row ? (
                        <>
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
                            {row.skip ? "Size fails" : "Size fits"}
                          </span>
                        </>
                      ) : (
                        <div aria-hidden className="grid gap-1">
                          <Skeleton className="max-w-full w-20 ms-auto text-sm h-[1lh]" />
                          <Skeleton className="max-w-full w-20 ms-auto text-sm text-caption h-[calc(1lh-0.25rem)]" />
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-end pe-0 ps-1 @max-[20rem]:text-start @max-[20rem]:ps-0">
                      <span className="block text-caption text-muted-foreground @min-[20rem]:hidden">
                        Size-only debit
                      </span>
                      {row ? (
                        <>
                          <strong className="block text-lg @max-[24rem]:text-base font-semibold tracking-tight">
                            <MetricValue kind="amount" value={row.debit} /> USD
                          </strong>
                          <span className="block text-caption text-muted-foreground">
                            {row.skip === "rounded size below market minimum"
                              ? "Below " + result.data?.minimum + " shares"
                              : row.skip === "target exceeds all-in entry ceiling"
                                ? "Over per-buy limit"
                                : (row.skip ?? (
                                    <>
                                      Incl. <MetricValue kind="amount" value={row.fee} /> USD fee
                                    </>
                                  ))}
                          </span>
                        </>
                      ) : (
                        <div aria-hidden className="grid gap-1">
                          <Skeleton className="max-w-full w-28 ms-auto text-lg @max-[24rem]:text-base h-[1lh]" />
                          <Skeleton className="max-w-full w-28 ms-auto text-lg @max-[24rem]:text-base text-caption h-[calc(1lh-0.25rem)]" />
                        </div>
                      )}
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
                <CollapsibleTrigger disabled={!result.data}>Cost details</CollapsibleTrigger>
              </div>
              <CollapsibleContent className="grid gap-2 pb-2">
                <p>
                  Maximum per buy · <MetricValue value={plan.entry_usd} kind="amount" /> USD
                  including fees
                </p>
                {result.data?.limit && (
                  <p>
                    Trader and ask {result.data.price} USD/share. Costs assume a full fill at the{" "}
                    {result.data.limit} USD limit. Actual fills may cost less.
                  </p>
                )}
                {result.data?.examples.map((row) => (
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
          </>
        )}
      </div>
    </div>
  )
}
