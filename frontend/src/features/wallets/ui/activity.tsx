import { entryStatus } from "@/domain/run"
import { useLayoutEffect, useRef } from "react"
import { useActivity } from "../state/use-activity"
import type { useAccount } from "../state/use-connections"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Alert } from "@/components/ui/alert"
import { Segments, useReviewFocus } from "@/components/controls"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { formatDecimal, formatProportion } from "@/financial/decimal"
import { WalletAddress, WalletReference } from "@/financial/identity"
import { ExportReport } from "@/financial/report"
import type { ComparisonCode, useActivityRead } from "../state/use-activity"
import { utc } from "@/platform/format/time"

const labels = {
  reserved: "Queued · funds reserved",
  uncertain: "Delivery unknown · do not repeat",
  partial: "Partially matched",
  settling: "Order closed · Settlement unverified",
  closed: "Order closed",
  disputed: "Conflicting evidence · increases blocked",
  withheld: "Not sent",
}
const states = {
  fill: "Awaiting settlement",
  settled: "Balance verified",
  void: "Voided · debit reversed",
}

type AccountActivity = NonNullable<ReturnType<typeof useActivityRead>["data"]>
function PositionCost({
  basis,
}: {
  basis: NonNullable<AccountActivity["orders"][number]["holding"]>
}) {
  const { acquired, cost, remaining } = basis
  return (
    <p>
      Remaining cost basis {formatProportion(cost, remaining, acquired, "pUSD")} · Bought {acquired}{" "}
      shares for {cost} pUSD including fees
    </p>
  )
}

function PriceEvidence({
  order,
}: {
  order: Pick<AccountActivity["orders"][number], "basis" | "side" | "source_ms">
}) {
  const { basis: b } = order
  return (
    <div className="grid gap-1 text-sm tabular-nums">
      {b.source_kind === "TICK" ? (
        <p>Protective bid observation · {utc(order.source_ms)}</p>
      ) : (
        <p>
          Trader {b.source_kind === "BUY" ? "buy" : "sale"} · {b.source_gross} pUSD before fees for{" "}
          {b.source_shares} shares · {utc(order.source_ms)}
        </p>
      )}
      <p>
        Executable {order.side === "BUY" ? "ask" : "bid"} {b.reference} pUSD/share ·{" "}
        {utc(b.book_ms)}
      </p>
      {b.trigger_bid && <p>Original trigger bid {b.trigger_bid} pUSD/share</p>}
      <p>
        {b.adverse_cents !== null && <>Adverse price limit {b.adverse_cents}¢ per share · </>}
        Slippage {b.slippage_cents}¢ per share
      </p>
      <p>
        Tick {b.tick} pUSD · Taker rate {b.taker_rate} × price × (1 − price) per share
      </p>
    </div>
  )
}
const comparisonLabels: Record<ComparisonCode, string> = {
  capital: "Separate capital",
  currency: "Different units",
  fees: "Different fee models",
  timing: "Different timing",
  reference_identity: "Reference identity not distinct",
  unverified_result: "Settlement unverified",
  depth_differs: "Executable depth differs",
  book_differs: "Order book records differ",
  target_differs: "Requested sizes differ",
}

function Comparison({ order }: { order: AccountActivity["orders"][number] }) {
  const { comparison: shadow, reference_missing, depth } = order.trace
  if (reference_missing)
    return (
      <p className="text-warning">Shadow reference unavailable. No comparison for this decision.</p>
    )
  if (!shadow) return null
  return (
    <section
      aria-label="Same observed action"
      className="grid gap-2 rounded-control border p-3 text-sm"
    >
      <strong>Same observed action · Different execution conditions</strong>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        <dt>Shadow</dt>
        <dd>
          {shadow.matched} of {shadow.quantity} shares · Depth {shadow.depth}
        </dd>
        <dt>Isolated</dt>
        <dd>
          {order.quantity} requested · Depth {depth} · {order.trace.attempts} sent
        </dd>
      </dl>
      <p>
        Shadow gross {shadow.gross} simulated USD · Fee {shadow.fee} · {utc(shadow.at_ms)}
      </p>
      <p className="text-warning">
        {shadow.difference_codes
          .map((code) => comparisonLabels[code as ComparisonCode])
          .join(" · ")}
        . No profit comparison.
      </p>
      <p className="text-muted-foreground">
        One simulated decision under its recorded assumptions. Unmatched opportunities and future
        error are unknown.
      </p>
    </section>
  )
}

export function Activity({
  facts,
  proposalFailed,
}: {
  facts: ReturnType<typeof useAccount>
  proposalFailed: (error: unknown) => void
}) {
  const view = useActivity(facts.activity, proposalFailed)
  const { data, review, pending, busy, receipt, filter } = view
  const focus = useReviewFocus(view.prepare, view.close, "activity-title", view.expired)
  const { actions } = focus
  const recovery = useRef<HTMLButtonElement>(null)
  const protection = useRef<HTMLDivElement>(null)
  const interrupted = view.controls.findLast((item) => item.phase === "unconfirmed")?.operation
  // Only scoped readback can expose this action. Leave deliberate focus elsewhere alone.
  useLayoutEffect(() => {
    const target = recovery.current
    const active = document.activeElement
    if (interrupted && target && (active === document.body || active?.id === "workspace")) {
      target.focus({ preventScroll: true })
      const heading = document.getElementById("activity-title")
      const span =
        heading && target.getBoundingClientRect().bottom - heading.getBoundingClientRect().top
      if (heading && span && span <= window.innerHeight - 32)
        heading.scrollIntoView({ block: "start" })
      else target.scrollIntoView({ block: "center" })
    }
  }, [interrupted])
  useLayoutEffect(() => {
    const panel = actions.current
    if (!review || !panel) return
    // The trigger unmounts on arrival. Respect a user who has since moved to Stop or another control.
    if (document.activeElement === document.body) panel.focus({ preventScroll: true })
    // Frame the decision from the first protective action through Cancel.
    // When it cannot fit, keep the review readable from its beginning.
    const viewport = window.visualViewport
    const frame = () => {
      if (!panel.contains(document.activeElement)) return
      const { top, bottom } = panel.getBoundingClientRect()
      const start = protection.current?.getBoundingClientRect().top ?? top
      const height = viewport?.height ?? window.innerHeight
      const offset = viewport?.offsetTop ?? 0
      const first = bottom - start <= height ? start : top
      if (first >= offset && bottom <= offset + height) return
      if (bottom - first > height) {
        const active = document.activeElement
        active?.scrollIntoView({ block: active === panel ? "start" : "nearest" })
        return
      }
      window.scrollBy({ top: (first + bottom - height) / 2 - offset, behavior: "instant" })
    }
    // The navigation rail can finish reflowing after the viewport resize.
    const layout = new ResizeObserver(frame)
    layout.observe(panel)
    viewport?.addEventListener("resize", frame)
    return () => {
      layout.disconnect()
      viewport?.removeEventListener("resize", frame)
    }
  }, [review, actions])
  if (!data)
    return (
      <p className="p-4">
        Isolated activity unverified. Checking this account again automatically.
      </p>
    )
  return (
    <section
      aria-label="Strategy activity"
      className="col-span-full grid gap-3 border-t p-4 @min-[42rem]:p-7 wrap-anywhere"
    >
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <div>
          <h2 id="activity-title" tabIndex={-1} className="scroll-mt-3">
            Strategy activity
          </h2>
          <p>Isolated exercise · No real funds or orders</p>
        </div>
        <Segments
          label="Activity mode"
          value={filter}
          options={{ all: "All", shadow: "Shadow", live: "Live" }}
          onChange={view.choose}
        />
      </div>
      <div className="grid gap-x-6 gap-y-1 border-y py-3 @min-[48rem]:grid-cols-[minmax(0,1fr)_auto] items-center">
        <div className="grid min-w-0 gap-1">
          <h3>
            Live exercise ·{" "}
            {data.stopped
              ? "Stopped"
              : data.paused
                ? "Paused"
                : data.can_increase
                  ? "Separate test permission"
                  : "No new entry permission"}
          </h3>
          {!review && <WalletAddress address={data.wallet} />}
        </div>
        {data.can_control && !data.stopped && (
          <div ref={protection} className="flex gap-2 flex-wrap">
            {!data.paused && (
              <Button
                variant="outline"
                disabled={view.protecting}
                onClick={() => view.control("pause")}
              >
                Pause new entries
              </Button>
            )}
            <Button
              variant="outline"
              disabled={view.protecting}
              onClick={() => view.control("stop")}
            >
              Stop this exercise
            </Button>
          </div>
        )}
        <p className="text-caption text-muted-foreground col-span-full">
          Pause blocks new entries. Stop also ends this worker’s trading rights. Neither closes
          positions or cancels open orders.
        </p>
        {view.controls.map((item) =>
          item.phase === "verified" ? (
            <p key={item.operation} className="col-span-full" role="status">
              Verified by account readback · {item.action} · <bdi>{item.operation}</bdi>
            </p>
          ) : item.phase === "sending" ? (
            <p key={item.operation} className="col-span-full" role="status">
              Checking {item.action}…
            </p>
          ) : (
            <Alert key={item.operation} className="col-span-full">
              <strong>
                {item.action === "pause" ? "Pause" : "Stop"}{" "}
                {item.phase === "refused" ? "refused" : "unconfirmed"}
              </strong>
              {item.phase === "refused"
                ? "Check current permission."
                : "Open orders may still fill. If still unconfirmed, give the host operator this ID."}
              <bdi>{item.operation}</bdi>
            </Alert>
          )
        )}
        <Button
          ref={recovery}
          className="justify-self-start"
          variant="ghost"
          focusableWhenDisabled
          disabled={busy}
          onClick={view.refresh}
        >
          Check activity
        </Button>
      </div>
      <section aria-label="Live account risk" className={review ? "order-last" : "grid gap-2"}>
        <div className="grid gap-2 bg-muted px-4 py-3 @min-[42rem]:grid-cols-[1fr_auto] items-center tabular-nums">
          <div>
            <h3>
              Live · {data.progress.outstanding} unresolved{" "}
              {data.progress.outstanding === 1 ? "order" : "orders"}
            </h3>
            <strong className="text-xl">{formatDecimal(data.committed)} pUSD committed</strong>
            <p>
              Cumulative limit {formatDecimal(data.maximum)} pUSD · Remaining allowance{" "}
              {formatDecimal(data.remaining)} pUSD
            </p>
            {data.account_usd !== null && (
              <p>Open exposure limit {formatDecimal(data.account_usd)} pUSD</p>
            )}
            <p className="text-caption text-muted-foreground">
              Includes unsettled matches and reserves. Check available cash separately.
            </p>
          </div>
          {data.original && !review && (
            <Button
              variant="outline"
              onClick={() => {
                const id = "order-" + data.original
                view.choose("live")
                requestAnimationFrame(() => document.getElementById(id)?.focus())
              }}
            >
              Go to original order
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-x-4 text-caption text-muted-foreground">
          <p>{data.engine_loaded ? "Isolated engine loaded" : "Engine unavailable"}</p>
          <p>
            {data.writer ? "Writer verified" : "Writer withheld"} · Generation {data.generation}
          </p>
          {data.progress.oldest && <p>Oldest unresolved request {utc(data.progress.oldest)}</p>}
          <p>
            {data.progress.latest
              ? "Last verified order check " + utc(data.progress.latest)
              : "No verified order check yet"}
          </p>
          {!data.can_reconcile && <p>Reconciliation requires separate permission.</p>}
        </div>
        <div className="flex items-center flex-wrap gap-x-4 gap-y-1">
          <strong>{view.blocker ?? "Review each new entry separately"}</strong>
          {data.host_target && (
            <Collapsible>
              <CollapsibleTrigger>Operator recovery</CollapsibleTrigger>
              <CollapsibleContent className="grid gap-1">
                <p>The authorized host operator can check a lost reply and pause new entries.</p>
                <p>
                  Exercise <bdi>{data.host_target}</bdi> · Control {data.control}
                </p>
                {data.last_control && (
                  <p>
                    Latest control <bdi>{data.last_control}</bdi>
                  </p>
                )}
                <p>
                  If unreachable, contact the host operator. A disconnected screen cannot confirm a
                  pause.
                </p>
              </CollapsibleContent>
            </Collapsible>
          )}
        </div>
        {view.earlier.map((item) => (
          <Alert key={item.operation}>
            Earlier {item.action} unconfirmed. Give this ID to the host operator.{" "}
            <bdi>{item.operation}</bdi>
          </Alert>
        ))}
        {pending &&
          !receipt &&
          (busy ? (
            <p role="status">Checking {pending.action}…</p>
          ) : (
            <Alert>
              {view.rejected
                ? pending.action === "reconcile"
                  ? "Reconciliation refused. The last verified amounts remain below. Check the original order again."
                  : "Request refused. Check the current account and permission."
                : "Reply unconfirmed. Check the original request before acting again."}{" "}
              <bdi>{pending.operation}</bdi>
            </Alert>
          ))}
        {pending && receipt && (
          <p role="status">
            {view.outcome
              ? (view.outcome.trace.admitted ? "Dispatch recorded · " : "No dispatch recorded · ") +
                (view.outcome.status === "uncertain"
                  ? "Check the original order"
                  : labels[view.outcome.status])
              : "Verified by account readback · " + pending.action}
          </p>
        )}
      </section>
      <div className="grid gap-5 @min-[56rem]:grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))]">
        {filter !== "shadow" && (
          <div className="grid content-start gap-3">
            {view.expired && (
              <Alert>Review expired. Check the saved revision and current permission.</Alert>
            )}
            {view.error && <Alert>{view.error.message}</Alert>}
            {review ? (
              <div
                className="[&_button]:scroll-my-2"
                role="region"
                tabIndex={-1}
                ref={focus.actions}
                aria-label="Isolated order review"
              >
                <Card className="grid gap-2 p-3 border-primary">
                  <div className="grid gap-1">
                    <h3>
                      Live exercise · {review.name} r{review.revision}
                    </h3>
                    <p className="text-caption">
                      Draft <bdi>{review.draft}</bdi>
                    </p>
                    <p>
                      Leader <WalletReference address={review.leader} />
                    </p>
                    <p>
                      Recipient <WalletReference address={review.subject.wallet} />
                    </p>
                    <p>
                      Asset <bdi>{review.asset}</bdi>
                    </p>
                  </div>
                  <div className="grid gap-1 rounded-control bg-muted p-3 tabular-nums">
                    <strong className="text-xl">
                      {review.side === "SELL" ? (
                        "Sell " + review.quantity + " shares"
                      ) : (
                        <>Maximum {review.amount} pUSD</>
                      )}
                    </strong>
                    {review.side === "SELL" && <p>{review.exit_reason}</p>}
                    <p>
                      {review.side === "SELL" ? (
                        "At least"
                      ) : (
                        <>Buy {review.quantity} shares at up to</>
                      )}{" "}
                      {review.limit} pUSD/share · Minimum {review.minimum} shares
                    </p>
                    <p>
                      <span className="inline-block">Fee up to {review.fee_ceiling} pUSD</span>
                      {" · "}
                      <span className="inline-block">Available {review.available} pUSD</span>
                    </p>
                  </div>
                  {review.position_before && (
                    <div>
                      <p>
                        {review.position_before.remaining} shares held before this{" "}
                        {review.side === "BUY" ? "addition" : "sale"}
                      </p>
                      <PositionCost basis={review.position_before} />
                    </div>
                  )}
                  <p>Simulated cutoff {utc(review.expires_ms)}</p>
                  <Collapsible>
                    <CollapsibleTrigger>Price and fee basis</CollapsibleTrigger>
                    <CollapsibleContent>
                      <PriceEvidence order={review} />
                    </CollapsibleContent>
                  </Collapsible>
                  <p>
                    One immediate order. Partial fills are possible. Real trading stays disabled.
                  </p>
                  <div className="grid gap-1 @min-[48rem]:grid-cols-[1fr_auto]">
                    <Button onKeyDown={focus.onKeyDown} disabled={busy} onClick={view.submit}>
                      {review.side === "SELL"
                        ? "Confirm one isolated reduction"
                        : "Confirm one isolated buy"}
                    </Button>
                    <Button onKeyDown={focus.onKeyDown} variant="ghost" onClick={focus.cancel}>
                      Cancel review
                    </Button>
                  </div>
                </Card>
              </div>
            ) : (
              !view.blocker &&
              !view.unresolved &&
              view.drafts.map((d) => (
                <Button
                  key={d.id}
                  variant="outline"
                  className="grid gap-1 whitespace-normal h-auto text-start wrap-anywhere"
                  disabled={busy}
                  onClick={(e) => focus.review(e.currentTarget, d)}
                >
                  <span>
                    Review isolated buy · {d.name} r{d.revision}
                  </span>
                  <span>
                    Live exercise · Draft <bdi>{d.id}</bdi>
                  </span>
                  <span>
                    Leader <WalletReference address={d.address} />
                  </span>
                  <span>
                    Recipient <WalletReference address={data.wallet} />
                  </span>
                  <span>
                    {data.assets.length === 1 ? "Asset" : "Eligible assets"}{" "}
                    {data.assets.join(", ")}
                  </span>
                </Button>
              ))
            )}
            {data.orders.map((order) => (
              <article
                key={order.operation}
                id={"order-" + order.operation}
                tabIndex={-1}
                className="scroll-mt-24 grid gap-2 pt-3 border-t tabular-nums"
              >
                <h4 className="font-semibold">
                  {order.name} · Revision {order.revision}
                </h4>
                <strong className={order.status === "closed" ? "text-operation" : "text-warning"}>
                  {labels[order.status]}
                </strong>
                {order.reason && <p>{order.reason}</p>}
                {order.conflict && (
                  <p>
                    Hold <bdi>{order.conflict}</bdi> · Only verified order and trade evidence can
                    clear this hold.
                  </p>
                )}
                <p>
                  {order.side === "SELL" ? (
                    <>
                      Sell {order.quantity} shares at least {order.limit} pUSD each ·{" "}
                      {order.exit_reason}
                    </>
                  ) : (
                    <>
                      Requested {order.quantity} shares at most {order.limit} pUSD each ·{" "}
                      {order.reserve} pUSD still reserved
                    </>
                  )}
                </p>
                {order.holding && (
                  <div>
                    <p>
                      {formatDecimal(order.holding.remaining)} shares still held · Verified
                      settlements
                    </p>
                    <PositionCost basis={order.holding} />
                  </div>
                )}
                {order.trace.skipped_sales.map((row) => (
                  <p key={row.posting}>
                    No order · Trader sold {row.sold} of {row.before} shares at {utc(row.source_ms)}
                    . {row.reason}. Counted toward the next authorized sale.
                  </p>
                ))}
                {order.ioc_cancelled && (
                  <p>
                    Engine cancelled the immediate order’s remainder.{" "}
                    {order.status === "closed" || order.status === "settling"
                      ? "Terminal readback received."
                      : "Check the account for late fills before releasing it."}
                  </p>
                )}
                {order.status === "reserved" && order.side === "BUY" && data.can_cancel && (
                  <Button
                    variant="outline"
                    disabled={busy || view.unresolved}
                    onClick={() => view.cancelEntry(order.operation)}
                  >
                    Cancel queued entry
                  </Button>
                )}
                {!review && !view.unresolved && view.reducible(order) && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={(e) =>
                      focus.review(
                        e.currentTarget,
                        { id: order.draft, revision: order.revision, terms_id: order.terms_id },
                        order.operation
                      )
                    }
                  >
                    Review isolated reduction
                  </Button>
                )}
                {order.fills.map((fill) => (
                  <div key={fill.trade}>
                    <p>
                      {fill.quantity} shares matched at {fill.price} · {states[fill.kind]}
                    </p>
                    <p>
                      {order.side === "SELL" ? "Net proceeds" : "Original debit"} {fill.cost} pUSD{" "}
                      {order.side === "SELL" ? "after" : "including"} {fill.fee} fee
                    </p>
                  </div>
                ))}
                <Comparison order={order} />
                <Collapsible>
                  <CollapsibleTrigger>Order evidence</CollapsibleTrigger>
                  <CollapsibleContent className="grid gap-1 text-sm">
                    <p>
                      Draft {order.draft} · Asset {order.asset}
                    </p>
                    <p>
                      Intent {order.operation} · Position {order.position_id}
                    </p>
                    <PriceEvidence order={order} />
                    <p>
                      Condition {order.trace.condition} · Outcome {order.trace.outcome_index}
                    </p>
                    <p>
                      {order.trace.clock} · Received {utc(order.trace.received_ms)}
                    </p>
                    <p>
                      Decision {utc(order.trace.earliest_ms)} – {utc(order.trace.latest_ms)}
                    </p>
                    {order.trace.admitted ? (
                      <p>
                        Dispatch {utc(order.trace.admitted.earliest_ms)} –{" "}
                        {utc(order.trace.admitted.latest_ms)} · Generation{" "}
                        {order.trace.admitted.generation}
                      </p>
                    ) : (
                      <p>No dispatch recorded.</p>
                    )}
                    {order.trace.checked_at && <p>Order checked {utc(order.trace.checked_at)}</p>}
                    {order.trace.corrections.map((change) => (
                      <p key={change.posting}>
                        Posting {change.posting} ·{" "}
                        {change.change === "void" ? "Voided trade" : "Resolved hold"}{" "}
                        {change.reference}
                      </p>
                    ))}
                    {order.trace.comparison && (
                      <p>
                        Shadow account {order.trace.comparison.account} · Order{" "}
                        {order.trace.comparison.intent} · {order.trace.comparison.engine} ·{" "}
                        {order.trace.comparison.fee_model}
                      </p>
                    )}
                    <p>
                      Terms {order.terms_id} · Control {order.control}
                    </p>
                    {order.fills.map((f) => (
                      <p key={f.trade}>
                        Venue order {f.venue_order} · Trade {f.trade}
                      </p>
                    ))}
                  </CollapsibleContent>
                </Collapsible>
                {data.can_reconcile &&
                  order.status !== "withheld" &&
                  order.status !== "reserved" && (
                    <Button
                      variant="outline"
                      disabled={busy || !view.canCheck(order.operation)}
                      onClick={() => view.reconcile(order.operation)}
                    >
                      Reconcile original order
                    </Button>
                  )}
              </article>
            ))}
            <ExportReport
              label="isolated-decisions"
              title="Download isolated decisions"
              value={{
                version: data.report_version,
                mode: data.mode,
                environment: data.environment,
                currency: data.currency,
                through: data.through,
                control: data.control,
                paused: data.paused,
                stopped: data.stopped,
                maximum: data.maximum,
                account_usd: data.account_usd,
                committed: data.committed,
                remaining: data.remaining,
                orders: data.orders.map(
                  ({
                    operation,
                    basis,
                    draft,
                    revision,
                    terms_id,
                    asset,
                    side,
                    quantity,
                    limit,
                    amount,
                    reserve,
                    fee_ceiling,
                    source_ms,
                    status,
                    opening,
                    position_id,
                    position_before,
                    holding,
                    fills,
                    trace,
                  }) => ({
                    operation,
                    basis,
                    draft,
                    revision,
                    terms_id,
                    asset,
                    side,
                    quantity,
                    limit,
                    amount,
                    reserve,
                    fee_ceiling,
                    source_ms,
                    status,
                    opening,
                    position_id,
                    position_before,
                    holding,
                    fills,
                    trace,
                  })
                ),
              }}
            />
          </div>
        )}
        {filter !== "live" && (
          <div className="grid gap-3 content-start">
            <h3>Shadow · Separate simulations</h3>
            <p>Test account controls leave these simulations unchanged.</p>
            <h4 className="font-semibold">Recent shared accounts</h4>
            {!view.shared ? (
              <p>Shared activity unverified.</p>
            ) : (
              view.shared.accounts.map((run) => (
                <div key={run.id} className="grid gap-1 border-t pt-3">
                  <p className="text-caption text-muted-foreground">
                    {run.mode === "joint_shadow_forward" ? "Forward" : "Replay"} ·{" "}
                    {utc(run.start_ms)}
                  </p>
                  {Object.entries(run.members).map(([id, m]) => (
                    <p key={id}>
                      <strong>
                        {m.name} · Revision {m.revision}
                      </strong>{" "}
                      ·{" "}
                      {entryStatus(
                        run.paused[id],
                        run.restore_hold || run.interrupted?.[id] !== undefined
                      )}
                      {run.interrupted?.[id] !== undefined && " · Read interrupted"} · …
                      {id.slice(-6)}
                    </p>
                  ))}
                  <p className="text-caption">{run.id}</p>
                </div>
              ))
            )}
            {view.shared?.next_cursor && <p>Find older accounts under Forward & Replay.</p>}
            <h4 className="font-semibold">Independent runs</h4>
            {view.shadow?.map((run) => (
              <div key={run.run_id} className="grid gap-1 border-t pt-3">
                <strong>
                  {run.name} · Revision {run.draft_revision}
                </strong>
                <p>
                  {run.source === "public" ? "Public observation" : "Replay"} · Started{" "}
                  {utc(run.start_ms)}
                </p>
                <p className="text-caption">{run.run_id}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
