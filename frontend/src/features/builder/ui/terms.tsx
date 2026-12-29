import { Fragment } from "react"
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { RuleSummary } from "./rules"
import { formatDecimal } from "@/financial/decimal"
import { exitLabel, reviewRules, sizeLabel } from "@/domain/strategy"
import { WalletReference } from "@/financial/identity"
import type { WalletSet } from "@/domain/wallet"
import type { Draft } from "@/domain/strategy"

export function DraftReference({ id }: { id: string }) {
  return (
    <p className="text-caption text-muted-foreground">
      Draft <code className="select-all">{id}</code>
    </p>
  )
}

export function DraftSummary({
  draft,
  mode = "draft",
  compact = false,
}: {
  draft: Draft
  mode?: "draft" | "live" | "shadow"
  compact?: boolean
}) {
  const metrics = [
    [
      mode === "live" ? "Draft budget" : "Budget",
      <strong
        key="budget"
        className={
          mode === "draft"
            ? compact
              ? "text-base font-semibold"
              : "text-xl font-semibold tracking-tight"
            : ""
        }
      >
        {draft.budget_usd || "—"} {mode === "shadow" ? "simulated USD" : "USD"}
      </strong>,
    ],
    ["Max per buy", (draft.entry_usd || "—") + " USD"],
    ["Copy size", sizeLabel(draft.sizing)],
    ["Exit", exitLabel(draft)],
  ] as const
  return (
    <>
      <div className="@container">
        {compact ? (
          <dl className="grid grid-cols-1 @min-[25rem]:grid-cols-2 gap-x-4 gap-y-1.5 border-y py-1.5 tabular-nums">
            {metrics.map(([label, value]) => (
              <div
                key={label}
                className="flex items-baseline flex-wrap justify-between gap-x-2 gap-y-0.5 min-w-0"
              >
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-medium text-end min-w-0">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <dl className="grid grid-cols-1 @min-[18rem]:grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5 border-y py-3 [&>dt]:text-muted-foreground [&>dd]:font-medium @min-[18rem]:[&>dd]:text-end tabular-nums">
            {metrics.map(([label, value]) => (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </Fragment>
            ))}
          </dl>
        )}
      </div>
      <RuleSummary value={draft.rules} compact={compact} />
    </>
  )
}

export function Terms({
  draft,
  identified = false,
  wallets,
}: {
  draft: Draft
  identified?: boolean
  wallets?: WalletSet
}) {
  const rule = reviewRules[draft.policy]
  const limits = rule.sale_limits
  return (
    <div className="grid gap-2 wrap-anywhere">
      {!identified && (
        <p>
          {draft.name} · Predictions <br />
          <WalletReference address={draft.address} wallets={wallets} />
        </p>
      )}
      <p>
        {sizeLabel(draft.sizing)} · Up to {formatDecimal(draft.entry_usd)} simulated USD per{" "}
        {draft.rules?.repeat ? "eligible" : "first eligible"} buy in each outcome, within{" "}
        {formatDecimal(draft.budget_usd)} simulated USD including costs. The full stake is at risk.
      </p>
      <p>
        Shadow uses the observed top of book. Fee {Number(rule.fee_rate) * 100}% of gross value
        rounded up to {formatDecimal(rule.fee_increment)} simulated USD.{" "}
        {draft.rules?.adverse_cents
          ? "Adverse movement capped separately."
          : "No worse price than the trader."}{" "}
        Maximum delay {draft.rules?.age_seconds ?? rule.max_delay_ms / 1000} seconds. Skip buys
        below the market minimum or above available cash.
      </p>
      <p>
        {draft.rules?.fraction_sold
          ? "Follow the verified fraction sold. Unknown prior inventory blocks a sale."
          : limits
            ? "Request an exit of all remaining shares on a strictly later, fresh sale by this trader in the same outcome. Ties cannot trigger a fill. Unfilled shares stay exposed."
            : "Hold positions through resolution."}
      </p>
      {!identified && <RuleSummary value={draft.rules} />}
      <Collapsible>
        <CollapsibleTrigger>Simulation limits</CollapsibleTrigger>
        <CollapsibleContent>
          <p>
            {rule.max_intents} entry approvals · {rule.share_increment} share increments ·{" "}
            {rule.rule}
          </p>
          {limits && (
            <p>
              Per {limits.window_ms / 60000} minutes, up to {limits.sales_per_outcome_per_window}{" "}
              sale approvals per holding and {limits.observations_per_window} ordinary receipts.
              Total ordinary storage {limits.ordinary_receipt_bytes / 1048576} MiB. The first
              omitted ordinary receipt closes entries. Exits and settlement continue.
            </p>
          )}
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
