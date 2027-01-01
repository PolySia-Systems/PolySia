import { PrivateDetails } from "@/components/private"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { InputField } from "@/components/ui/field"
import { ChoiceMenu } from "@/components/controls"
import { Alert } from "@/components/ui/alert"
import { MetricValue } from "@/financial/values"
import { WalletAddress } from "@/financial/identity"
import { observationTime, utc } from "@/platform/format/time"
import { buyCeiling } from "@/domain/capacity"
import { exact } from "@/domain/amounts"
import { useAllocation, type Saved } from "../state/use-allocation"

type Props = {
  saved?: Saved
  suggested?: string
  selectFunding?: (wallet: string) => void
  drafts: Saved[]
  reviewAccount: (wallet: string, anchor: string) => void
}

export function FundingReview(props: Props) {
  return (
    <PrivateDetails label="Funding plans and manual orders">
      <Funding {...props} />
    </PrivateDetails>
  )
}
function Funding(props: Props) {
  const [opened, open] = useState(!!props.suggested)
  return (
    <section
      className="grid gap-3 border-t pt-3"
      aria-label={props.saved ? "Funding plan" : "Manual orders"}
    >
      {props.saved && (
        <>
          <h3>One account · One spending limit</h3>
          <p>
            Review fixed entries and saved exit rules for one or more leaders. Real trading requires
            a qualified writer, verified funding, regional eligibility and a separate mandate.
            Shared Forward uses simulated cash and requires later-sale strategies.
          </p>
        </>
      )}
      <Button
        className="w-fit"
        variant="outline"
        aria-expanded={opened}
        onClick={() => open(!opened)}
      >
        {props.saved
          ? opened
            ? "Close funding plan"
            : "Check funding accounts"
          : opened
            ? "Close manual plan"
            : "Review manual orders without a leader"}
      </Button>
      {opened && !props.saved && (
        <p>Manual orders require a separate review. No leader or saved draft required.</p>
      )}
      {opened && <Plan {...props} />}
    </section>
  )
}

function Plan({ saved, drafts, reviewAccount, suggested, selectFunding }: Props) {
  const s = useAllocation(saved, drafts, suggested)
  const { directory, choices, row, picks, evidence } = s
  const offer = evidence?.receipt.permission
  const accepted = s.receipt?.accepted?.review
  const original = accepted?.permission
  const others = drafts.filter((d) => !picks.some((pick) => pick.saved.id === d.id))
  if (directory.isPending && !directory.isPaused) return <p role="status">Checking access…</p>
  if (!choices.length)
    return (
      <div className="grid gap-2 justify-items-start">
        <p>
          {directory.error || directory.isPaused
            ? "Funding accounts could not be verified."
            : "Connect an existing account or resume private reading to review its limits."}
        </p>
        <Button
          id="connect-funding-account"
          variant="outline"
          onClick={(event) => reviewAccount("", event.currentTarget.id)}
        >
          Open Accounts
        </Button>
      </div>
    )
  return (
    <div className="grid gap-3">
      <ChoiceMenu
        label="Funding account"
        value={s.wallet}
        placeholder="Choose a wallet"
        options={Object.fromEntries(choices.map((a) => [a.wallet, a.label + " · " + a.wallet]))}
        onChange={(wallet) => {
          selectFunding?.(wallet)
          s.choose(wallet)
        }}
      />
      {s.wallet && !row && (
        <Alert>Access changed or expired. Check Accounts before continuing.</Alert>
      )}
      {row && s.capable && (
        <div className="grid gap-2 rounded-lg border p-3">
          <Label className="min-h-target">
            <Checkbox checked={s.live} onCheckedChange={s.selectLive} />
            Review Live permission for this wallet
          </Label>
          <p>
            Owner signer <bdi>{row.signer}</bdi>
          </p>
          <p>
            {s.live
              ? "Live orders use real funds. Only the exact limits you confirm can apply."
              : "Planning only. No new permission. Use Shadow to simulate with virtual funds."}
          </p>
          {s.signing ? (
            <p>
              Signer prepared until {observationTime(s.signing.expires_ms, "UTC", true)} ·{" "}
              {s.signing.maximum} pUSD including up to {s.signing.fees} in fees ·{" "}
              {s.signing.per_order} per order · {s.signing.entries} entries.
            </p>
          ) : (
            <p>
              In Accounts, choose Connect for Live. Enter the key only in your private launcher.
            </p>
          )}
          {s.restriction && s.restriction !== "open" && (
            <Alert>
              {s.restriction === "halted"
                ? "All sends are halted, including exits."
                : "Entries paused. Approved exits can still run."}{" "}
              Confirmation leaves this hold in place. Review all affected wallets separately in
              Operations.
            </Alert>
          )}
        </div>
      )}
      {row && (
        <>
          <div className="flex flex-wrap gap-3 items-center">
            <WalletAddress address={row.wallet} />
            <Button
              id="inspect-account-funds"
              variant="outline"
              onClick={(event) => reviewAccount(row.wallet, event.currentTarget.id)}
            >
              Inspect funds and orders
            </Button>
          </div>
          <div className="grid gap-3 @min-[40rem]:grid-cols-2">
            <InputField
              name="joint-limit"
              label="Joint cap including fees · pUSD"
              inputMode="decimal"
              value={s.cap}
              onChange={(e) => s.limit(e.target.value)}
            />
            <InputField
              name="fee-limit"
              label="Total fee limit · pUSD"
              inputMode="decimal"
              value={s.fees}
              onChange={(e) => s.charge(e.target.value)}
            />
          </div>
          {s.canReduce && (
            <div className="grid gap-2">
              <Label className="min-h-target">
                <Checkbox checked={s.corrective} onCheckedChange={s.exitOnly} />
                Review exits only
              </Label>
              {s.corrective && (
                <>
                  <p>
                    Keep the original spending cap. Include earlier usage and the remaining shares
                    in the new turnover limit. Only listed purchases can be reduced. No new buys.
                  </p>
                  <InputField
                    name="exit-turnover"
                    label="Cumulative turnover including exits · pUSD"
                    inputMode="decimal"
                    value={s.turnover}
                    onChange={(e) => s.changeTurnover(e.target.value)}
                  />
                </>
              )}
            </div>
          )}
          {picks.map(({ saved: d, weight }, i) => (
            <div key={d.id} className="grid gap-2 border-l-2 pl-3">
              <strong>
                {d.name} · Revision {d.revision}
              </strong>
              <WalletAddress address={d.address} />
              <p>
                Price {d.rules?.price_min ?? "0"}–{d.rules?.price_max ?? "1"} pUSD · Up to{" "}
                {d.rules?.adverse_cents ?? "0"}¢ above trader and {d.rules?.slippage_cents ?? "0"}¢
                above quote per share.
              </p>
              {s.automatic && i > 0 && (
                <Label className="min-h-target">
                  <Checkbox
                    checked={!!picks[i].separate}
                    onCheckedChange={(separate) =>
                      s.update(picks.map((p, j) => (i === j ? { ...p, separate } : p)))
                    }
                  />
                  Start a separate strategy with {d.name}
                </Label>
              )}
              <p>
                Saved budget <MetricValue kind="amount" value={d.budget_usd} /> · Entry cap{" "}
                <MetricValue kind="amount" value={d.entry_usd} /> including fees
              </p>
              <p>
                {d.policy === "hold_to_resolution"
                  ? "Hold to resolution"
                  : d.rules?.fraction_sold
                    ? "Follow proportional sales"
                    : "Exit on a later sale"}
                {d.rules?.stop_loss && " · Stop loss " + d.rules.stop_loss + "%"}
                {d.rules?.take_profit && " · Take profit " + d.rules.take_profit + "%"}
                {d.rules?.sell_floor && " · Sell floor " + d.rules.sell_floor + " pUSD"}
              </p>
              <div className="flex gap-2 flex-wrap items-end">
                <InputField
                  name={"weight-" + d.id}
                  label={"Leader " + (i + 1) + " weight · %"}
                  inputMode="decimal"
                  value={weight}
                  onChange={(e) =>
                    s.update(picks.map((p, j) => (i === j ? { ...p, weight: e.target.value } : p)))
                  }
                />
                {i > 0 && (
                  <Button
                    variant="outline"
                    onClick={() => s.update(picks.filter((p) => p.saved.id !== d.id))}
                  >
                    Remove {d.name}
                  </Button>
                )}
              </div>
            </div>
          ))}
          {!!others.length && picks.length < 16 && (
            <ChoiceMenu<string>
              label="Add saved leader"
              placeholder="Choose another draft"
              value=""
              options={Object.fromEntries(
                others.map((d) => [d.id, d.name + " · r" + d.revision + " · " + d.address])
              )}
              onChange={(key) => {
                const other = others.find((d) => d.id === key)
                if (other) s.update([...picks, { saved: other, weight: "" }])
              }}
            />
          )}
          {saved && (
            <p>
              Unused allocations stay with each leader. Skip entries below market minimums. Common
              markets and correlated events can compound losses. Overlap remains unverified until
              the actual signals, positions and markets can be matched.
            </p>
          )}
          {saved && (
            <Label className="min-h-target">
              <Checkbox checked={s.automatic} onCheckedChange={s.monitor} />
              {s.live && s.signing?.future
                ? "Copy new signals automatically in eligible future markets"
                : "Copy new signals automatically"}{" "}
              · {s.live ? "Live" : s.capable ? "Plan only" : "Isolated execution only"}
            </Label>
          )}
          {!saved && (
            <Label className="min-h-target">
              <Checkbox checked={s.manualSales} onCheckedChange={s.allowSales} />
              Allow separately reviewed sales of settled purchases and listed transfers
            </Label>
          )}
          {s.reason && (
            <p role="status" className="text-warning">
              {s.reason}
            </p>
          )}
          <Button
            className="w-fit"
            disabled={!s.plan || s.reading || s.confirm.isPending}
            onClick={s.check}
          >
            {s.reading
              ? "Checking allocations…"
              : saved
                ? "Review combined allocation"
                : "Review manual limit"}
          </Button>
          {s.failed && (
            <Alert>
              Could not verify the plan. Check current access, saved terms and funds before
              reviewing again.
            </Alert>
          )}
          {s.stale && (
            <p role="status">Funding evidence expired. Review again for current readings.</p>
          )}
          {evidence && (
            <div className="grid gap-2 rounded-lg border p-3" role="status">
              <strong>
                {s.live ? "Live review" : s.capable ? "Plan only" : "Live disabled"} ·{" "}
                {evidence.receipt.plan.maximum} pUSD proposed · {evidence.receipt.plan.fees} maximum
                fees
              </strong>
              {picks.map(({ saved: d, weight }) => (
                <p key={d.id}>
                  {evidence.receipt.plan.groups && (
                    <>
                      Strategy starting with{" "}
                      {picks.find((p) => p.saved.id === s.groups[d.id])?.saved.name} ·{" "}
                    </>
                  )}
                  {d.name} · r{d.revision} · {weight}% · {evidence.receipt.budgets[d.id]} pUSD
                  {exact(evidence.receipt.budgets[d.id]) < exact(d.entry_usd) &&
                    " · Below the full saved entry"}
                </p>
              ))}
              {saved && <p>{evidence.receipt.residue} pUSD unassigned by rounding.</p>}
              {offer?.automatic && (
                <p>
                  All strategies share one wallet limit. Simultaneous signals are considered by
                  source time, then saved draft ID. No second claim on the same leader action.
                </p>
              )}
              <p>
                Cash {evidence.cash.balance ?? "unknown"} · Reported reserve{" "}
                {evidence.cash.source?.reserved ?? "unknown"} · After open buys{" "}
                {evidence.cash.available ?? "unknown"} pUSD · {utc(evidence.cash.observed)}
              </p>
              {evidence.cash.closed_only && <p>Account limited to closing positions.</p>}
              <p>
                {evidence.cash.order_limits && (
                  <>Cash after commitments {evidence.cash.order_limits.available} pUSD · </>
                )}
                Next buy ceiling · {buyCeiling(evidence.cash.order_limits)}
              </p>
              {!offer && !s.book && !accepted && !s.unresolved && (
                <p>
                  No allocation reserved. No mandate or order created. Check the prepared scope,
                  available order worker and remaining limits.
                  {s.live &&
                    " Check Connect for Live in Accounts and verify the worker in Operations."}
                </p>
              )}
              <p>
                Plan reference <code>{evidence.receipt.reference}</code>
              </p>
            </div>
          )}
          {accepted && original && (
            <section aria-label="Accepted mandate" className="grid gap-2 wrap-anywhere">
              <strong>Order mandate accepted · {original.live ? "Live" : "Live off"}</strong>
              <WalletAddress address={row.wallet} />
              <p>
                {accepted.plan.exit_turnover && (
                  <strong>
                    Exits only · {accepted.plan.exit_turnover} pUSD cumulative turnover ·{" "}
                  </strong>
                )}
                Original decision · {accepted.plan.maximum} pUSD total · {accepted.plan.fees} pUSD
                maximum fees · {original.per_order} pUSD per order · {original.entries} entries
              </p>
              <p>
                {original.future ? "Eligible new leader markets" : "Asset " + original.asset} ·{" "}
                {original.automatic && "Automatic copy · "}
                {accepted.plan.members.length
                  ? original.manual
                    ? "Manual and copy"
                    : "Copy only"
                  : "Manual only"}{" "}
                · Expires {observationTime(original.expires_ms, "UTC", true)}
              </p>
              {original.additional?.map((item) => (
                <p key={item.asset}>
                  {item.slug} · Outcome {item.outcome + 1} · Asset {item.asset}
                </p>
              ))}
              <p>
                Version {original.generation} · Route {original.route} · Worker {original.writer} ·
                Host pause {original.host_intervention ? "available" : "unavailable"}
              </p>
              {accepted.plan.members.map((m) => (
                <p key={m.draft}>
                  {m.leader} · r{m.revision} · {m.weight}% · {accepted.budgets[m.draft]} pUSD
                </p>
              ))}
              <p>
                Plan reference <code>{accepted.reference}</code>
              </p>
              <p>
                Mandate <code>{original.mandate}</code> · Run <code>{original.run}</code>
              </p>
              <p role="status">
                {s.receipt?.control === "stopped"
                  ? "Stopped."
                  : s.receipt?.control === "paused"
                    ? "Account increases paused. Authorized exits may still run."
                    : s.receipt?.control === "expired"
                      ? "Expired."
                      : "Check current authority in Accounts."}{" "}
                This receipt cannot start or resume orders.
              </p>
              {evidence && evidence.receipt.reference !== accepted.reference && (
                <p>This proposal differs from the accepted decision. Changes need a new review.</p>
              )}
              {evidence &&
                !offer &&
                (s.receipt?.control === "paused" || s.receipt?.control === "expired") && (
                  <p>
                    No eligible replacement. Settle earlier orders and check holds. A new review
                    requires a newer host permission within the previous limits.
                  </p>
                )}
            </section>
          )}
          {s.book && (
            <Button
              id="inspect-account-mandate"
              onClick={(event) => reviewAccount(row.wallet, event.currentTarget.id)}
            >
              Inspect orders
            </Button>
          )}
          {s.outcome && !s.unresolved && (
            <p role="status" className="wrap-anywhere">
              {s.outcome.status === "withdrawn"
                ? "No mandate was created by this request. Late confirmation is blocked. Review again to make a new decision."
                : "Original mandate confirmed · " + s.outcome.accepted?.review.reference}
            </p>
          )}
          {s.receiptOnly && (
            <Alert>
              Previous orders are available for reconciliation only. Resolve any pending fills, then
              review a new host permission for this wallet. Reconnecting cannot restart orders.
            </Alert>
          )}
          {(s.unresolved || (s.book && !s.receiptOnly && !accepted) || s.result.isError) && (
            <div className="grid gap-2 justify-items-start">
              <Alert>
                {s.confirm.isPending && s.attempted
                  ? "Checking mandate…"
                  : "Mandate outcome unknown. Check the original decision before confirming again."}
              </Alert>
              <Button
                variant="outline"
                disabled={s.result.isFetching || s.resolve.isPending || s.confirm.isPending}
                onClick={() =>
                  s.unresolved ? void s.resolve.run(undefined) : void s.result.refetch()
                }
              >
                {s.unresolved ? "Check and block any late confirmation" : "Check original mandate"}
              </Button>
              {s.resolve.error && (
                <Alert>Could not verify the request. Confirmation stays on hold.</Alert>
              )}
            </div>
          )}
          {s.eligible && !s.unresolved && offer && evidence ? (
            <section
              aria-label="Order mandate"
              className="grid gap-2 border-l-2 pl-3 wrap-anywhere"
            >
              <h4>
                {offer.live
                  ? "Live permission · Real funds at risk"
                  : "Isolated execution · No real funds"}
              </h4>
              {offer.reductions && !offer.automatic && (
                <p>
                  Each manual sale requires a separate approval. Only settled shares from a selected
                  purchase in this run or a listed transfer qualify. Sales count at up to 1 pUSD per
                  share toward the limits and do not restore the spending budget.
                </p>
              )}
              {offer.reductions && offer.automatic && (
                <p>
                  Allow automatic sales of settled shares from this run and listed transfers under
                  the saved rules. The per-order and total limits also bound sales at up to 1 pUSD
                  per share. A trigger cannot guarantee a fill. Stopping ends monitoring.
                </p>
              )}
              {evidence.receipt.replaces && (
                <Alert>
                  Confirming retires the previous permission and starts a new run. Earlier purchases
                  and fees still count toward the same limits. Only the earlier shares listed here
                  can be sold under the new permission.
                  {Object.entries(evidence.receipt.replaces.lots ?? {}).map(([opening, lot]) => (
                    <p className="wrap-anywhere" key={opening}>
                      {lot.shares} shares · Asset {lot.asset} · Purchase {opening} · Original run{" "}
                      {lot.run}
                    </p>
                  ))}
                </Alert>
              )}
              <strong>
                Wallet <bdi>{row.wallet}</bdi>
              </strong>
              {picks.map(({ saved: d }) => (
                <p key={d.id}>
                  {d.name} · r{d.revision} · <bdi>{d.address}</bdi>
                </p>
              ))}
              {s.restriction === "halted" && (
                <Alert>
                  All sends remain halted, including exits. Review resume separately in Operations
                  for all wallets.
                </Alert>
              )}
              {s.restriction === "entries_paused" && (
                <Alert>Entries remain paused. Eligible exits may run.</Alert>
              )}
              <p>
                {offer.market && (
                  <span>
                    Market {offer.market.slug} · Outcome {offer.market.outcome + 1}.{" "}
                  </span>
                )}
                {s.corrective
                  ? "Only reduce the listed purchases. No buys. Total turnover including earlier usage up to " +
                    evidence.receipt.plan.exit_turnover +
                    " pUSD"
                  : offer.future
                    ? "Allow copy buys in up to 16 new eligible outcomes under these saved rules"
                    : "Allow " +
                      (saved ? (offer.manual ? "manual and copy" : "copy") : "manual") +
                      " buys of asset " +
                      offer.asset}{" "}
                until {observationTime(offer.expires_ms, "UTC", true)}.
              </p>
              {offer.additional?.map((item) => (
                <p key={item.asset}>
                  Same shared limits and expiry · {item.slug} · Outcome {item.outcome + 1} · Asset{" "}
                  {item.asset}
                  {item.when_open && " · Eligible only when open with a fresh verified book."}
                </p>
              ))}
              <p>
                Version {offer.generation} · Route {offer.route} · Worker {offer.writer} · Host
                pause {offer.host_intervention ? "available" : "unavailable"}
              </p>
              <p>
                Up to {offer.entries} entries · {offer.per_order} pUSD maximum per order ·{" "}
                {evidence.receipt.plan.maximum} pUSD total, including up to{" "}
                {evidence.receipt.plan.fees} pUSD in fees.
              </p>
              <p>
                {offer.automatic && s.corrective
                  ? "Only fresh eligible exit signals can trigger a sale while you are away."
                  : offer.automatic
                    ? "After confirmation, this worker can copy new signals without asking again, even with the browser closed. A new worker cannot continue this permission."
                    : "Each order needs your approval in Accounts. An approved order can run after you leave."}{" "}
                Stop new entries in Accounts. Filled positions stay open.
              </p>
              {s.attempted ? (
                <Alert>
                  {s.confirm.isPending
                    ? "Checking mandate…"
                    : s.rejected
                      ? "Mandate refused. Check current access and review again."
                      : "Check this wallet in Accounts before making another decision."}
                </Alert>
              ) : evidence.cash.closed_only === false &&
                evidence.cash.source &&
                (!evidence.cash.coverage_hold ||
                  (evidence.cash.coverage_hold === "approvals" &&
                    evidence.receipt.replaces?.lots)) ? (
                <Button
                  className="w-fit"
                  disabled={s.confirm.isPending || !s.canConfirm}
                  onClick={() => void s.confirm.run(evidence.receipt)}
                >
                  {s.corrective
                    ? offer.live
                      ? "Confirm Live exits only"
                      : "Confirm exits only"
                    : offer.live
                      ? offer.automatic
                        ? "Confirm Live copy"
                        : "Confirm Live order mandate"
                      : offer.automatic
                        ? "Confirm automatic copy"
                        : evidence.receipt.replaces
                          ? "Replace previous mandate"
                          : "Confirm order mandate"}
                </Button>
              ) : (
                <Alert>
                  {evidence.cash.coverage_hold === "multiple_keys"
                    ? "Multiple API keys prevent full coverage of open orders. Authority held."
                    : "New buys held. Check restrictions, approvals and open orders in Accounts."}
                </Alert>
              )}
            </section>
          ) : null}
        </>
      )}
    </div>
  )
}
