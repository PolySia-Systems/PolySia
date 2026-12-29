import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Field, InputField, FieldDescription } from "@/components/ui/field"
import { Button } from "@/components/ui/button"
import { ChoiceMenu, ReadingSection, Segments } from "@/components/controls"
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

const meaning = {
  fixed: "The full amount must be available. You could spend more than the trader.",
  minimum: "Buy the smallest allowed quantity only if the total fits your maximum.",
  percentage: "Round down to 0.01 share. Skip below minimum.",
  mirror: "Target the same number of shares. A partial fill can leave you with fewer shares.",
}

export type EffectPlacement = {
  state: BuilderState
  recap: "size" | "amount" | "rules" | null
  showRecap: (at: EffectPlacement["recap"]) => void
}

function RetryExample({ state: s }: { state: BuilderState }) {
  return (
    <Button
      type="button"
      variant="secondary"
      className="justify-self-start"
      aria-describedby="example-error"
      disabled={s.example.isFetching}
      onClick={() => {
        document.getElementById("example-error")?.focus()
        void s.example.refetch()
      }}
    >
      Retry example
    </Button>
  )
}

export function EffectRecap({ state: s }: { state: BuilderState }) {
  if (
    s.reviewing ||
    s.different ||
    s.readError ||
    !s.exampleVisible ||
    !s.validRules ||
    !s.validSize ||
    !s.plan
  )
    return null
  return (
    <div className="flex content-start items-center flex-wrap gap-2 text-sm tabular-nums min-h-[calc(1lh+--spacing(2)+var(--spacing-target))]">
      <span>Simulation · {s.selectedBuy} shares</span>
      <DecisionLabel state={s} compact />
      {s.example.isError ? (
        <RetryExample state={s} />
      ) : (
        s.example.data && (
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
        )
      )}
    </div>
  )
}

export function CopySize({ state: s, recap, showRecap }: EffectPlacement) {
  function update(sizing: Sizing) {
    showRecap("size")
    s.change({ sizing })
  }
  const sizing: Sizing = s.input.sizing ?? { mode: "fixed" }
  const { mode, percent } = sizing
  return (
    <ReadingSection className="grid gap-2">
      <div className="flex items-start gap-2 flex-wrap">
        <Field className="flex-1 min-w-[min(100%,12.75rem)]">
          <span className="font-medium">Copy size</span>
          <ChoiceMenu
            label="Copy size"
            options={sizes}
            value={mode}
            disabled={s.locked}
            className="w-full justify-between whitespace-normal"
            onChange={(next) =>
              update(next === "percentage" ? { mode: next, percent: s.percentage } : { mode: next })
            }
          />
        </Field>
        {mode === "percentage" && (
          <InputField
            label="Share %"
            containerClass="w-24 @max-[21rem]:w-20"
            id="copy-ratio"
            value={percent ?? ""}
            issue={
              s.validSize
                ? undefined
                : "Use more than 0% and less than 100%, up to six decimals. For 100%, choose 1:1."
            }
            disabled={s.locked}
            onDecimalChange={(percent) => update({ mode, percent })}
          />
        )}
      </div>
      {mode === "percentage" && (
        <div
          role="group"
          aria-label="Percent of trader shares"
          className="flex items-center flex-wrap gap-1"
        >
          {[25, 50, 75, 100].map((value) => (
            <Button
              key={value}
              type="button"
              className="px-1 flex-1 whitespace-nowrap min-w-14"
              variant="outline"
              disabled={s.locked || value === 100}
              aria-describedby={value === 100 ? "mirror-basis" : undefined}
              onClick={() => update({ mode, percent: String(value) })}
            >
              {value}%
            </Button>
          ))}
          <span id="mirror-basis" className="text-caption text-muted-foreground">
            For 100%, choose 1:1.
          </span>
        </div>
      )}
      {recap === "size" && <EffectRecap state={s} />}
      <FieldDescription className="text-pretty">
        {meaning[mode]}
        {(mode === "percentage" || mode === "mirror") &&
          " Supplied Replay only. Public data can miss buys."}
      </FieldDescription>
    </ReadingSection>
  )
}

const corrections = {
  condition_usd: ["condition_usd", "Edit per-market limit"],
  outcome_usd: ["outcome_usd", "Edit outcome limit"],
  run_usd: ["run_usd", "Edit total buy limit"],
  account_usd: ["account_usd", "Edit account limit"],
  entry_cap: ["entry", "Edit per-buy limit"],
  below_minimum: ["copy-ratio", "Review share percentage"],
  above_limit: ["price_max", "Edit price ceiling"],
  below_limit: ["price_min", "Edit price floor"],
  source_floor: ["source_min_usd", "Edit trader minimum"],
  order_floor: ["order_min_usd", "Edit order minimum"],
} as const
const reasons = {
  condition_usd: "Over market limit",
  outcome_usd: "Over outcome limit",
  run_usd: "Over total buy limit",
  account_usd: "Over account limit",
  source_floor: "Trader below minimum",
  order_floor: "Below your order minimum",
  above_limit: "Price above limit",
  below_limit: "Price below limit",
  below_minimum: "Below minimum",
  entry_cap: "Over per-buy limit",
}

function DecisionLabel({ state: s, compact = false }: { state: BuilderState; compact?: boolean }) {
  if (s.example.isError) return "Cannot verify · Debit unknown"
  const data = s.example.data
  const decision = data?.examples.find((row) => row.leader_shares === s.selectedBuy)?.decision
  const cause = decision?.cause
  if (!decision) return "Checking simulated costs…"
  return (
    <>
      <strong className={decision.status === "copy" ? "text-foreground" : "text-warning"}>
        {decision.status === "copy"
          ? data?.plan.address
            ? "Would copy"
            : "Illustrative buy"
          : decision.status === "skip"
            ? "Skip"
            : "Cannot verify"}
        {cause && cause !== "rule" && <> · {reasons[cause]}</>}
      </strong>
      <strong className={compact ? "" : "text-2xl tracking-tight @min-[26rem]:text-3xl"}>
        {decision.debit === null ? (
          "Debit unknown"
        ) : (
          <>
            <MetricValue kind="amount" value={decision.debit} /> USD debit
          </>
        )}
      </strong>
    </>
  )
}

export function CopyPreview({ state: s, recap }: Pick<EffectPlacement, "state" | "recap">) {
  const sizing = s.input.sizing ?? { mode: "fixed" as const }
  const plan = s.plan && s.validSize ? { ...s.plan, sizing } : undefined
  const { example: result, exampleVisible: visible, showExample: show } = s
  const { selectedBuy: selected, selectBuy: select } = s
  const data = result.data
  const picked = data?.examples.find((row) => row.leader_shares === selected)
  const decision = picked?.decision
  const cause = decision?.cause
  const cap =
    cause === "condition_usd" ||
    cause === "outcome_usd" ||
    cause === "run_usd" ||
    cause === "account_usd"
      ? data?.plan.rules?.[cause]
      : cause === "entry_cap"
        ? plan?.entry_usd
        : undefined
  const correction =
    cause && cause !== "rule" && (cause !== "below_minimum" || sizing.mode === "percentage")
      ? corrections[cause]
      : null
  return (
    <div
      aria-label="Copy size example"
      role="region"
      className="@container min-w-0 grid gap-1 content-start text-sm wrap-break-word tabular-nums"
    >
      {s.reviewing ? (
        <p>Editor example hidden during saved review. Your edits are preserved.</p>
      ) : s.different || s.readError ? (
        <p className="text-warning">
          Cannot verify · Debit unknown. The saved version needs review. Your edits are still here.
          {s.current && !s.readError && (
            <Button
              type="button"
              variant="outline"
              disabled={s.locked}
              onClick={() => document.getElementById("review-current-draft")?.focus()}
            >
              Compare saved draft
            </Button>
          )}
        </p>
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
      ) : (
        <>
          {!result.isError && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <h2 className="text-base">Copy preview</h2>
                <Segments
                  label="Inspect simulated buy"
                  options={{ "9": "9 shares", "11": "11 shares" }}
                  value={selected}
                  onChange={select}
                  itemClassName="px-2"
                />
              </div>
              <p className="text-caption text-muted-foreground">
                {data ? (
                  <>
                    Ask {data.price} USD/share ·{" "}
                    {data.limit && data.limit !== data.price && (
                      <>Limit {data.limit} USD/share · </>
                    )}
                    Min. {data.minimum} shares
                  </>
                ) : (
                  "Checking simulated costs…"
                )}
                <br />
                Cap <MetricValue kind="amount" value={plan.entry_usd} /> simulated USD · 1% fee on
                gross at the observed top of book
              </p>
              {s.input.address && !s.addresses.includes(s.input.address) && (
                <p className="text-caption">
                  Draft wallet <code className="wrap-anywhere">{s.input.address}</code>
                </p>
              )}
            </>
          )}
          <section
            aria-label={result.isError ? undefined : "Strategy example"}
            className="grid gap-1 content-start py-1"
          >
            <div
              id={result.isError ? "example-error" : "example-result"}
              tabIndex={-1}
              role="status"
              aria-atomic="true"
              aria-busy={!result.isError && !decision}
              className={
                "grid gap-0.5 min-h-20 content-start border-s-2 px-3 py-2 " +
                (!decision && !result.isError
                  ? "border-border bg-surface"
                  : decision?.status === "copy"
                    ? "border-primary bg-picked"
                    : "border-warning bg-surface")
              }
            >
              {result.isError ? (
                <p className="text-warning">
                  Cannot verify · Debit unknown. Check the rules and amounts. Your edits are still
                  here.
                </p>
              ) : decision ? (
                <>
                  <DecisionLabel state={s} />
                  <p className="text-caption">
                    {cap ? (
                      <>
                        With fees, <MetricValue kind="amount" value={picked!.target_cost} /> USD
                        would exceed your <MetricValue kind="amount" value={cap} /> USD limit.
                      </>
                    ) : cause === "below_minimum" ? (
                      <>
                        <MetricValue kind="amount" value={picked!.target} /> shares is below the{" "}
                        <MetricValue kind="amount" value={data!.minimum} />
                        -share minimum.
                      </>
                    ) : cause === "source_floor" ? (
                      <>
                        Trader spent <MetricValue kind="amount" value={picked!.leader_gross} /> USD.
                        Minimum{" "}
                        <MetricValue kind="amount" value={data!.plan.rules!.source_min_usd!} /> USD.
                      </>
                    ) : cause === "order_floor" ? (
                      <>
                        With fees, <MetricValue kind="amount" value={picked!.target_cost} /> USD is
                        below your{" "}
                        <MetricValue kind="amount" value={data!.plan.rules!.order_min_usd!} /> USD
                        minimum.
                      </>
                    ) : (
                      decision.reason
                    )}
                  </p>
                </>
              ) : (
                <Skeleton aria-hidden className="w-full h-20" />
              )}
            </div>
            {result.isError ? (
              !recap && <RetryExample state={s} />
            ) : (
              <>
                <p className="text-caption text-muted-foreground">
                  Simulation · {selected} shares · Draft inactive. Skipping a buy keeps monitoring
                  on during a run.
                </p>
                {correction && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={s.locked}
                    onClick={() => s.correctLimit(correction[0])}
                  >
                    {correction[1]}
                  </Button>
                )}
              </>
            )}
          </section>
          {!result.isError && (
            <>
              <Table aria-label="Illustrative Shadow buys" className="@max-[18rem]:block">
                <TableHeader className="bg-muted text-caption @max-[18rem]:sr-only @max-[18rem]:[&_th]:sr-only @max-[18rem]:[&_tr]:sr-only">
                  <TableRow>
                    <TableHead className="ps-1.5 py-2">Trader</TableHead>
                    <TableHead className="text-end px-1">Your target</TableHead>
                    <TableHead className="pe-1.5 text-end">Debit · USD</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="@max-[18rem]:block">
                  {(result.data?.examples ?? [null, null]).map((row, i) => (
                    <TableRow
                      key={i}
                      data-current={row?.leader_shares === selected}
                      aria-hidden={!row || undefined}
                      className="@max-[18rem]:grid @max-[18rem]:py-3 @max-[18rem]:gap-y-3"
                    >
                      <TableHead
                        scope="row"
                        className="ps-1.5 pe-1 text-foreground @min-[18rem]:py-1.5"
                      >
                        <span className="block text-caption text-muted-foreground @min-[18rem]:hidden">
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
                      <TableCell className="text-end px-1 @max-[18rem]:text-start @max-[18rem]:px-0">
                        <span className="block text-caption text-muted-foreground @min-[18rem]:hidden">
                          Your target
                        </span>
                        {row ? (
                          <>
                            <span className="font-medium">
                              <MetricValue kind="amount" value={row.target} /> shares
                            </span>
                            <span
                              className={
                                "flex items-center gap-1 justify-end @max-[18rem]:justify-start text-caption font-medium " +
                                (row.skip ? "text-warning" : "text-primary")
                              }
                            >
                              {row.skip
                                ? "Size fails"
                                : row.decision.status === "copy"
                                  ? "Size fits"
                                  : "Size fits only"}
                            </span>
                          </>
                        ) : (
                          <div aria-hidden className="grid gap-1">
                            <Skeleton className="max-w-full w-20 ms-auto text-sm h-[1lh]" />
                            <Skeleton className="max-w-full w-20 ms-auto text-sm text-caption h-[calc(1lh-0.25rem)]" />
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-end pe-1.5 ps-1 @max-[18rem]:text-start @max-[18rem]:ps-0">
                        <span className="block text-caption text-muted-foreground @min-[18rem]:hidden">
                          Debit · USD
                        </span>
                        {row ? (
                          <>
                            <strong className="block font-semibold">
                              {row.decision.debit === null ? (
                                "Unknown"
                              ) : (
                                <>
                                  <MetricValue kind="amount" value={row.decision.debit} /> USD
                                </>
                              )}
                            </strong>
                            <span className="block text-caption text-muted-foreground">
                              <MetricValue kind="amount" value={row.fee} /> USD fee
                              {row.decision.status !== "copy" && " if filled"}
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
                  <p className="text-caption text-muted-foreground flex-1 text-balance">
                    Simulation · Other rules still apply.
                  </p>
                  <CollapsibleTrigger disabled={!result.data}>Cost details</CollapsibleTrigger>
                </div>
                <CollapsibleContent className="grid gap-2 pb-2">
                  {decision && (
                    <p>
                      Signal and dispatch at{" "}
                      {utc(decision.source_ms, "clock").replace(/\.000$/, "")} UTC. Each example
                      starts with an empty account.
                    </p>
                  )}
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
                      {row.decision.status !== "copy" ? "Hypothetical cost" : "Modeled debit"}{" "}
                      <MetricValue kind="amount" value={row.target_cost} /> USD including{" "}
                      <MetricValue kind="amount" value={row.fee} /> USD fee.
                      {row.decision.status === "skip" && <> No debit · {row.decision.reason}.</>}
                    </p>
                  ))}
                </CollapsibleContent>
              </Collapsible>
            </>
          )}
        </>
      )}
    </div>
  )
}
