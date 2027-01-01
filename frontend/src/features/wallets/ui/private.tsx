import { useState } from "react"
import { Button, Field, Feedback, Pair, Panel } from "@/components/controls"
import { Evidence } from "@/components/evidence"
import { isWalletAddress } from "@/domain/wallet"
import { buyCeiling } from "@/domain/capacity"
import { useAccount, useLocalName, type useConnections } from "../state/use-connections"
import { useStatementSelection, useStatementPeriod } from "../state/use-statement"
import { Statement } from "./statement"
import { Orders } from "./orders"
type Access = ReturnType<typeof useConnections>
export function Private({
  access: a,
  row,
  lifetime,
  receipt,
}: {
  access: Access
  row: NonNullable<Access["row"]>
  lifetime: string
  receipt?: { intent: string }
}) {
  const data = useAccount(lifetime, row, true, a)
  const scope = data.past?.activity_window
  const selection = useStatementSelection(scope?.through)
  const edit = selection.editor
  const text = useLocalName()
  const s = useStatementPeriod(edit, scope?.through, scope?.snapshot, data.period, true)
  const cash = data.cash
  const allowed =
    a.scope?.order_reviews?.includes(row.wallet) || a.scope?.receipt_only?.includes(row.wallet)
  if (data.blocked)
    return (
      <div role="alert">
        Account access changed. Private evidence hidden.{" "}
        <Button onClick={data.retryAccess}>Check access</Button>
      </div>
    )
  return (
    <>
      <Panel title="Wallet statement">
        <code>{row.wallet}</code>
        <p className="notice">
          Read access grants no trading authority. Pausing access does not cancel orders.
        </p>
        <Pair label="Balance">{cash?.balance != null ? cash.balance + " pUSD" : "Unverified"}</Pair>
        <Pair label="Cash after commitments">
          {cash?.available != null && !cash.coverage_hold
            ? (cash.order_limits?.available ?? cash.available) + " pUSD"
            : "Unverified"}
        </Pair>
        <Pair label="Next buy ceiling">
          {buyCeiling(cash?.order_limits, !!cash?.coverage_hold)}
        </Pair>
        {cash?.order_limits && (
          <>
            <Pair label="After open orders">
              {cash.available == null ? "Unknown" : cash.available + " pUSD"}
            </Pair>
            <Pair label="Unposted commitments">{cash.order_limits.unposted} pUSD</Pair>
            <Pair label="Execution">
              {cash.order_limits.execution ?? "Unverified"} · {cash.order_limits.restriction}
            </Pair>
          </>
        )}
        <Pair label="Signer">{row.signer}</Pair>
        <Pair label="Observed">{cash?.observed ?? "Unavailable"}</Pair>
        {cash?.coverage_hold && <p role="alert">{cash.coverage_hold}</p>}
        <Button disabled={data.refreshingFunds} onClick={() => void data.retryFunds()}>
          Refresh funds
        </Button>
        {!data.waiting && !cash && <p role="alert">No current cash evidence. Refresh funds.</p>}
        {cash && (
          <>
            <Evidence title="Allowances and coverage" value={cash.allowances} />
            <Evidence title="BUY commitments" value={cash.orders} />
            <Evidence title="SELL commitments per asset" value={cash.sell_commitments} />
          </>
        )}
        <Statement data={data} selection={selection} />
        {scope && (
          <>
            <Pair label="Activity through">{scope.through}</Pair>
            <Field
              label="Filter the UTC period"
              value={s.query ?? ""}
              maxLength={64}
              {...text.field(s.filter)}
            />
            {text.warning && <p role="alert">{text.warning}</p>}
            <p>Up to 31 days. The period filter applies to both downloads.</p>
            {edit.dates && (
              <div className="wflex">
                {(["start", "end"] as const).map((k) => (
                  <Field
                    key={k}
                    label={k === "start" ? "Start UTC" : "End UTC · exclusive"}
                    type="datetime-local"
                    step="1"
                    value={edit.dates![k]}
                    onChange={(event) => edit.setDates({ ...edit.dates!, [k]: event.target.value })}
                  />
                ))}
              </div>
            )}
            <Button
              disabled={!data.period || s.busy || !s.valid || !!text.warning}
              onClick={() => void s.fetchPeriod()}
            >
              Review activity
            </Button>
            <Feedback busy={s.busy}>{s.message}</Feedback>
            {s.review && !text.warning && (
              <>
                {s.review.data.signer_evidence.subtotals.map((row) => (
                  <Pair key={row.execution} label={row.execution + " · signer postings"}>
                    {row.settled_cash_pusd} pUSD · includes {row.fee_pusd} pUSD fees
                  </Pair>
                ))}
                <p>
                  {s.review.data.signer_evidence.unmatched} unmatched · Separate from wallet
                  activity.{" "}
                  {s.review.data.report.complete ? "" : "Partial activity. Totals unavailable."}
                </p>
                <Evidence title="Verified statement" value={s.review.data} />
                <Button disabled={s.busy} onClick={() => void s.fetchPeriod("csv")}>
                  Download CSV
                </Button>
                <Button disabled={s.busy} onClick={() => void s.fetchPeriod("json")}>
                  Download JSON
                </Button>
              </>
            )}
          </>
        )}
      </Panel>
      {allowed && (
        <Orders
          receipt={receipt}
          subject={{ wallet: row.wallet, session: row.session, revision: row.revision, lifetime }}
        />
      )}
    </>
  )
}
export function Launcher({ access: a }: { access: Access }) {
  const text = useLocalName()
  const [fixed, mode] = useState(true),
    [reductions, allow] = useState(false),
    [automatic, monitor] = useState(false),
    [manual, enable] = useState(false)
  const [data, edit] = useState({
    wallet: a.row?.wallet ?? "",
    slug: "",
    asset: "",
    fees: "",
    maximum: "",
    per_order: "",
    entries: "",
    minutes: "",
  })
  const [outcome, set] = useState<0 | 1>(0)
  const { wallet, slug, asset, fees, maximum, per_order } = data
  const limits = {
    fees,
    maximum,
    per_order,
    entries: Number(data.entries),
    minutes: Number(data.minutes),
    reductions,
  }
  const valid =
    isWalletAddress(wallet) &&
    [fees, maximum, per_order].every((n) => /^[0-9]{1,14}(?:\.[0-9]{1,6})?$/.test(n)) &&
    [limits.entries, limits.minutes].every((n) => Number.isSafeInteger(n) && n > 0) &&
    limits.entries <= 128 &&
    limits.minutes <= 1440 &&
    (!fixed || (!!slug && /^\d{1,78}$/.test(asset) && (automatic || manual)))
  return (
    <Panel title="Connect for Live">
      <p>
        Verify the Polygon Deposit Wallet, signer and requested scope in the private launcher. Keep
        the key there. Connection grants no spending permission.
      </p>
      {a.ticket ? (
        <>
          <Pair label="Launcher request">{a.ticket.request}</Pair>
          <Pair label="Expires">{new Date(a.ticket.expires_ms).toISOString()}</Pair>
          <p>Choose Connect wallet in the verified launcher, then finish this request here.</p>
          <Button disabled={!a.canFinish || a.busy} onClick={() => void a.resolveSigner(false)}>
            Finish connection
          </Button>
          <Button disabled={a.busy} onClick={() => void a.resolveSigner(true)}>
            Cancel request
          </Button>
        </>
      ) : (
        <>
          <label className="tick">
            <input type="checkbox" checked={!fixed} onChange={() => mode(!fixed)} />
            Eligible future markets · automatic copy only
          </label>
          {(Object.keys(data) as Array<keyof typeof data>).map((key, i) =>
            !fixed && (key === "slug" || key === "asset") ? null : (
              <Field
                key={key}
                label={
                  [
                    "Expected trading wallet",
                    "Market slug",
                    "Asset ID",
                    "Fee ceiling",
                    "Shared ceiling",
                    "Per-order ceiling",
                    "Instructions",
                    "Duration",
                  ][i]
                }
                unit={["", "", "", "pUSD", "pUSD", "pUSD", "orders", "minutes"][i]}
                value={data[key]}
                disabled={key === "wallet" && !!a.row}
                {...(key === "asset"
                  ? {
                      inputMode: "numeric",
                      onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
                        if (/^[0-9]{0,78}$/.test(event.target.value))
                          edit({ ...data, asset: event.target.value })
                      },
                    }
                  : text.field((value) => edit({ ...data, [key]: value })))}
              />
            )
          )}
          {fixed && (
            <>
              <label>
                Outcome index{" "}
                <select
                  className="wselect"
                  value={outcome}
                  onChange={(e) => set(e.target.value === "0" ? 0 : 1)}
                >
                  <option>0</option>
                  <option>1</option>
                </select>
              </label>
              <label className="tick">
                <input type="checkbox" checked={automatic} onChange={() => monitor(!automatic)} />
                Automatic copy
              </label>
              <label className="tick">
                <input type="checkbox" checked={manual} onChange={() => enable(!manual)} />
                Manual instructions
              </label>
            </>
          )}
          <label className="tick">
            <input type="checkbox" checked={reductions} onChange={() => allow(!reductions)} />
            Allow sales within these limits
          </label>
          <Feedback>{a.signerIssue || text.warning}</Feedback>
          <Button
            disabled={a.busy || !!a.signerIssue || !valid || !!text.warning}
            onClick={() =>
              void a.requestSigner(
                fixed
                  ? { ...limits, wallet, slug, asset, outcome, automatic, manual }
                  : { ...limits, wallet, future: true, automatic: true, manual: false }
              )
            }
          >
            Request launcher connection
          </Button>
        </>
      )}
      {a.prepared && (
        <>
          <Pair label="Account">{a.prepared.wallet}</Pair>
          <Pair label="Writer">{a.prepared.writer}</Pair>
          <Pair label="Scope expires">{new Date(a.prepared.expires_ms).toISOString()}</Pair>
          <Evidence title="Effective limits" value={a.prepared} />
        </>
      )}
    </Panel>
  )
}
