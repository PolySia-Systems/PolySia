import { useState, useEffect } from "react"
import { Button, Field, Feedback, Pair, Panel, Modal } from "@/components/controls"
import { decimal, exact } from "@/domain/amounts"
import { Evidence } from "@/components/evidence"
import { useOrders, type Subject } from "../state/use-orders"
type Control = Exclude<
  Parameters<ReturnType<typeof useOrders>["commit"]["run"]>[0],
  { body: unknown }
>
export function Orders({ subject }: { subject: Subject }) {
  const o = useOrders(subject)
  const { book: b, eligibility: e, proposal: p } = o
  const [command, review] = useState<Control>()
  const proposal = p?.result
  const [elapsed, expire] = useState<typeof proposal>()
  const expired = elapsed === proposal
  useEffect(() => {
    if (!proposal) return
    const timer = setTimeout(() => expire(proposal), Math.max(0, proposal.expires_ms - Date.now()))
    return () => clearTimeout(timer)
  }, [proposal])
  if (!b || o.read.error || o.read.isPaused)
    return (
      <Panel title="Orders">
        <Feedback error={o.read.error} busy={o.read.isFetching} retry={() => void o.read.refetch()}>
          Order authority unavailable. No action permitted.
        </Feedback>
      </Panel>
    )
  const busy = o.review.isPending || o.commit.isPending
  const wallet = subject.wallet,
    mandate = b.mandate
  const held = !!o.unknown || o.unknown === null
  const asset = e?.selected ?? ""
  const manual = { asset, wallet, limit: o.price, nominal: o.size }
  const canReview =
    !busy &&
    !held &&
    !!e &&
    !!asset &&
    (o.opening ? e.canSell : e.canIncrease) &&
    [o.size, o.price, o.maximum].every((value) => /^[0-9]{1,14}(?:\.[0-9]{1,6})?$/.test(value))
  const restrict = (action: "pause" | "stop", member: string | null = null) =>
    review({
      subject,
      mandate,
      action,
      operation: crypto.randomUUID(),
      member,
      revision: b.revision,
      scope: member ? "member" : "account",
    })
  return (
    <Panel
      title="Orders and commitments"
      tools={<Button onClick={() => void o.read.refetch()}>Refresh orders</Button>}
    >
      <code>{wallet}</code>
      <Pair label="Execution">
        {b.execution} · {b.restriction}
      </Pair>
      <Pair label="Mandate">{mandate}</Pair>
      <Pair label="Control">
        {b.stopped ? "Stopped" : b.paused ? "Paused" : b.ready ? "Ready" : "Held"}
      </Pair>
      <Pair label="Committed">{b.committed} pUSD</Pair>
      <Pair label="Maximum debit">{b.maximum} pUSD</Pair>
      <Pair label="Fee limit">{b.fee_limit} pUSD</Pair>
      <Pair label="Pending or unresolved">
        {b.records.filter((row) => !["closed", "withheld"].includes(row.status)).length}
      </Pair>
      {b.exit_coverage && (
        <Evidence title="Exit coverage and missing capacity" value={b.exit_coverage} />
      )}
      {b.host_intervention && (
        <p role="alert">
          Host intervention required. Reconcile unresolved orders before continuing.
        </p>
      )}
      {o.unknown === null && (
        <p role="alert">Cannot retain the approval reference. Approval is blocked.</p>
      )}
      {o.unknown && (
        <div role="alert">
          Unknown commitment · {o.unknown}. Check the original request. A missing row does not
          establish refusal.
          <Button
            disabled={busy}
            onClick={() => review({ subject, mandate, action: "retire", intent: o.unknown! })}
          >
            Resolve original approval
          </Button>
        </div>
      )}
      {o.retired && <p>Verified refusal · {o.retired}</p>}
      {!b.receipt_only && !b.stopped && (
        <div className="wflex">
          <Button disabled={busy || b.paused} onClick={() => restrict("pause")}>
            Pause entries
          </Button>
          <Button disabled={busy} onClick={() => restrict("stop")}>
            Stop mandate
          </Button>
        </div>
      )}
      <p className="notice">
        Stopping does not close positions or prove settlement. Verify fills and fees before further
        action.
      </p>
      {b.members.map((m) => (
        <div key={m.draft} className="wrow">
          <div className="wstack">
            <b>
              {m.name} · Revision {m.revision}
            </b>
            <code>{m.leader}</code>
            <small>
              {m.weight}% · {m.budget} pUSD · {m.held ? "Held" : "Check permission"}
            </small>
          </div>
          {!b.automatic && (
            <Button
              disabled={!e?.canIncrease || m.held || busy || held}
              onClick={() => void o.review.run({ draft: m.draft, terms: m.terms })}
            >
              Review copy
            </Button>
          )}
          {!m.held && !b.stopped && !b.receipt_only && (
            <Button disabled={busy} onClick={() => restrict("pause", m.draft)}>
              Pause member
            </Button>
          )}
        </div>
      ))}
      {b.manual && !b.receipt_only && (
        <>
          <label className="wstack">
            Asset ID
            <select
              className="wselect"
              value={asset}
              onChange={(event) => {
                o.discard()
                o.setAsset(event.target.value)
                o.setOpening("")
              }}
            >
              {b.assets.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </label>
          <code>{asset}</code>
          {b.manual_sales && (
            <label className="wstack">
              Action
              <select
                className="wselect"
                value={o.opening}
                onChange={(event) => {
                  o.discard()
                  o.setOpening(event.target.value)
                  o.setMaximum("")
                  o.setSize("")
                }}
              >
                <option value="">Buy</option>
                {e?.purchases.map((row) => (
                  <option key={row.intent} value={row.intent}>
                    Sell from {row.intent}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="wflex">
            {(
              [
                ["Nominal shares", o.size, o.setSize, "shares"],
                ["Limit price", o.price, o.setPrice, "pUSD/share"],
                [o.opening ? "Maximum fee" : "Maximum debit", o.maximum, o.setMaximum, "pUSD"],
              ] as const
            ).map(([label, value, set, unit]) => (
              <Field
                key={label}
                inputMode="decimal"
                label={label}
                value={value}
                unit={unit}
                onChange={(event) => {
                  o.discard()
                  set(event.target.value)
                }}
              />
            ))}
          </div>
          <Button
            disabled={!canReview}
            onClick={() =>
              void o.review.run(
                o.opening
                  ? {
                      ...manual,
                      id: crypto.randomUUID(),
                      opening: o.opening,
                      maximum_fee: o.maximum,
                    }
                  : { ...manual, id: crypto.randomUUID(), maximum: o.maximum }
              )
            }
          >
            Review {o.opening ? "sale" : "purchase"}
          </Button>
        </>
      )}
      <Feedback error={o.review.error || o.commit.error} busy={busy}>
        {o.hold || (o.denied && "Request refused.")}
      </Feedback>
      {p && proposal && (
        <Modal
          title={"Review " + b.execution + " order"}
          close={o.discard}
          wide
          actions={
            <>
              <Button onClick={o.discard}>Discard review</Button>
              <Button
                className="btn primary"
                disabled={expired || held || busy || !e}
                onClick={() => {
                  if (Date.now() < proposal.expires_ms) void o.commit.run(p)
                }}
              >
                Approve {proposal.unit === "shares" ? "sale" : "purchase"} · {b.execution}
              </Button>
            </>
          }
        >
          <Pair label="Wallet">{wallet}</Pair>
          <Pair label="Intent">{proposal.intent}</Pair>
          <Pair label="Outcome">
            {proposal.condition} · {proposal.outcome}
          </Pair>
          <Pair label="Asset">{proposal.asset}</Pair>
          <Pair label="Nominal size">{proposal.nominal} shares</Pair>
          <Pair label={proposal.unit === "shares" ? "Signed sale" : "Signed spend"}>
            {proposal.signed} {proposal.unit}
          </Pair>
          <Pair label="Limit">{proposal.limit} pUSD/share</Pair>
          <Pair label="Fee">{proposal.fee} pUSD</Pair>
          {proposal.unit === "pUSD" && <Pair label="Maximum debit">{proposal.maximum} pUSD</Pair>}
          <Pair label="Origin">
            {proposal.origin} · {proposal.member ?? "No leader"}
          </Pair>
          <Pair label="Mandate">{mandate}</Pair>
          <Pair label="Expires">{new Date(proposal.expires_ms).toISOString()}</Pair>
          <p>
            {expired
              ? "Review expired. Discard and review again."
              : "Approval can authorize a send. Acknowledgement does not prove a fill."}
          </p>
        </Modal>
      )}
      {b.records.map((row) => (
        <article className="wpanel" key={row.intent} id={"receipt-" + row.intent} tabIndex={-1}>
          <h3>
            {row.unit === "shares" ? "Sell" : "Buy"} · {row.status}
          </h3>
          <code>{row.intent}</code>
          <Pair label="Wallet">{wallet}</Pair>
          <Pair label="Execution">
            {b.execution === "isolated" ? "Isolated · No real funds" : "Live"}
          </Pair>
          <Pair label="Outcome">{row.outcome}</Pair>
          {row.exit_reason && <Pair label="Exit reason">{row.exit_reason}</Pair>}
          {row.opening && <Pair label="Opening intent">{row.opening}</Pair>}
          <Pair label="Origin">
            {row.origin} · {row.member ?? "No leader"}
          </Pair>
          {["uncertain", "disputed", "partial", "settling"].includes(row.status) && (
            <p role="alert">
              Order status unresolved. Do not resend. Reconcile this receipt and check remaining
              exposure.
            </p>
          )}
          <Pair label="Asset">{row.asset}</Pair>
          <Pair label="Nominal size">{row.nominal} shares</Pair>
          <Pair label={row.unit === "shares" ? "Signed sale" : "Signed spend"}>
            {row.signed} {row.unit}
          </Pair>
          <Pair label="Limit">{row.limit} pUSD/share</Pair>
          <Pair label="Fee limit">{row.fee} pUSD</Pair>
          {row.quote_fees && (
            <>
              <Pair label="Estimated taker fee">{row.quote_fees.estimated} pUSD</Pair>
              <Pair label="Simulation fee">{row.quote_fees.simulated} simulated USD</Pair>
            </>
          )}
          {row.disputed_report && (
            <>
              <p role="alert">
                Unresolved report. Amounts below retain the original posting until the correction is
                verified.
              </p>
              <Evidence title="Conflicting venue evidence" value={row.disputed_report} />
            </>
          )}
          {row.unit === "shares" && row.status === "closed" && (
            <Sale
              signed={row.signed}
              settled={row.fills.filter((f) => f.kind === "settled").map((f) => f.quantity)}
            />
          )}
          {row.unit === "pUSD" ? (
            <Pair label="Reserved">{row.reserve} pUSD</Pair>
          ) : (
            !["closed", "withheld"].includes(row.status) && (
              <p role="alert">
                Keep up to {row.signed} shares set aside until the sale is reconciled.
              </p>
            )
          )}
          {row.fills.map((fill) => (
            <div className="wstack" key={fill.venue_order + "/" + fill.trade}>
              <b>
                {fill.kind === "settled"
                  ? "Settled"
                  : fill.kind === "fill"
                    ? "Pending settlement"
                    : "Voided"}{" "}
                · {fill.quantity} shares
              </b>
              <Pair label="Price">{fill.price} pUSD/share</Pair>
              <Pair label="Fee">{fill.fee} pUSD</Pair>
              <Pair label={fill.side === "BUY" ? "Cost" : "Net proceeds"}>{fill.cost} pUSD</Pair>
              <Evidence title="Venue and trade references" value={fill} />
            </div>
          ))}
          {row.timing && !row.timing.admitted_from_ms && (
            <p>Exact outbound time unknown. Check the recorded receipt times.</p>
          )}
          <Evidence title="Execution, limit and fee evidence" value={row} />
          {row.status === "reserved" && row.unit === "pUSD" && !b.receipt_only ? (
            <Button
              disabled={busy}
              onClick={() =>
                review({
                  subject,
                  mandate,
                  action: "cancel",
                  control: b.revision,
                  intent: row.intent,
                  operation: crypto.randomUUID(),
                })
              }
            >
              Cancel unsent reservation
            </Button>
          ) : (
            !["reserved", "withheld"].includes(row.status) && (
              <Button
                disabled={busy}
                onClick={() =>
                  review({
                    subject,
                    mandate,
                    action: "reconcile",
                    intent: row.intent,
                    operation: crypto.randomUUID(),
                    resolves: row.disputed_report?.reference,
                  })
                }
              >
                {row.disputed_report
                  ? "Recheck and apply verified correction"
                  : "Reconcile receipt"}
              </Button>
            )
          )}
        </article>
      ))}
      {command && (
        <Modal
          title={"Review " + command.action}
          close={() => review(undefined)}
          actions={
            <Button
              disabled={busy || command.mandate !== mandate}
              onClick={() => {
                review(undefined)
                void o.commit.run(command)
              }}
            >
              Confirm {command.action}
            </Button>
          }
        >
          <Pair label="Wallet">{wallet}</Pair>
          <Pair label="Mandate">{command.mandate}</Pair>
          {command.action === "reconcile" && command.resolves && (
            <p role="alert">
              Recheck the disputed report. Only a matching correction will change the posting. No
              new order will be sent.
            </p>
          )}
          {"intent" in command && <Pair label="Intent">{command.intent}</Pair>}
          {"member" in command && <Pair label="Scope">{command.member ?? "Entire account"}</Pair>}
          <p>
            Existing fills and commitments remain. Verify the resulting state before another
            decision.
          </p>
        </Modal>
      )}
    </Panel>
  )
}

function Sale({ signed, settled }: { signed: string; settled: string[] }) {
  const sold = settled.reduce((n, value) => n + exact(value), 0n)
  const remaining = exact(signed) - sold
  return (
    <Pair label="Sale at closure">
      {decimal(sold)} of {signed} shares settled
      {remaining > 0n && " · " + decimal(remaining) + " shares unsold"}
    </Pair>
  )
}
