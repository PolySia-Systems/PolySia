import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible"
import { RuleSummary } from "./rules"
import { formatDecimal } from "@/financial/decimal"
import { policies, reviewRules, sizeLabel } from "@/domain/strategy"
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
}: {
  draft: Draft
  mode?: "draft" | "live" | "shadow"
}) {
  return (
    <>
      <div className="@container">
        <dl className="grid grid-cols-1 @min-[18rem]:grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5 border-y py-3 [&>dt]:text-muted-foreground [&>dd]:font-medium @min-[18rem]:[&>dd]:text-end tabular-nums">
          <dt>{mode === "live" ? "Draft budget" : "Budget"}</dt>
          <dd>
            <strong className={mode === "draft" ? "text-xl font-semibold tracking-tight" : ""}>
              {draft.budget_usd || "—"} {mode === "shadow" ? "simulated USD" : "USD"}
            </strong>
          </dd>
          <dt>Max per buy</dt>
          <dd>{draft.entry_usd || "—"} USD</dd>
          <dt>Copy size</dt>
          <dd>{sizeLabel(draft.sizing)}</dd>
          <dt>Exit</dt>
          <dd>{draft.rules?.fraction_sold ? "Follow fraction sold" : policies[draft.policy]}</dd>
        </dl>
      </div>
      <RuleSummary value={draft.rules} />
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
        Fee {Number(rule.fee_rate) * 100}% of gross value rounded up to{" "}
        {formatDecimal(rule.fee_increment)} USD.{" "}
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
            ? "Request an exit on a strictly later, fresh sale by this trader in the same outcome. Ties cannot trigger a fill. Unfilled shares stay exposed."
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
