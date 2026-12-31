import { NativeStages } from "@/components/native-stages"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { InputField } from "@/components/ui/field"
import { Alert } from "@/components/ui/alert"
import { ChoiceMenu } from "@/components/controls"
import { useOrders, type Subject, type OrderTerms } from "../state/use-orders"

import { decimal, exact, scaled, unit } from "@/domain/amounts"
import { observationTime } from "@/platform/format/time"
import { download } from "@/platform/format/download"

const time = (ms: number) => observationTime(ms, "UTC", true)
const id = () => crypto.randomUUID()

function Terms({ order }: { order: OrderTerms }) {
  return (
    <div className="grid gap-1">
      <strong>
        {order.origin === "copy" ? "Copy" : "Manual"} · {order.unit === "shares" ? "Sell" : "Buy"}{" "}
        outcome {order.outcome + 1} · Asset {order.asset}
      </strong>
      <p>
        {order.nominal} nominal shares · Limit {order.limit} pUSD per share
      </p>
      <p>
        {order.unit === "shares" ? (
          <>
            Signed sale {order.signed} shares · Fee up to {order.fee} pUSD · {order.exit_reason} ·
            Opening <code>{order.opening}</code>
            {order.handover && (
              <>
                {" "}
                · Handed over {order.handover.shares} shares from run{" "}
                <bdi>{order.handover.run}</bdi>
              </>
            )}
          </>
        ) : (
          <>
            Signed spend {order.signed} pUSD · Fee up to {order.fee} · Maximum debit {order.maximum}{" "}
            pUSD
          </>
        )}
      </p>
      <p>
        {order.leader && (
          <>
            Leader {order.leader} · {order.source_ms && time(order.source_ms)} ·{" "}
          </>
        )}
        Action <code>{order.action}</code>
      </p>
      {order.quote_fees && (
        <p className="text-muted-foreground tabular-nums">
          At the reviewed top of book · {order.quote_fees.shares} shares at {order.quote_fees.price}{" "}
          · Estimated taker fee {order.quote_fees.estimated} pUSD · Shadow model{" "}
          {order.quote_fees.simulated} simulated USD. Neither estimate is a settled charge.
        </p>
      )}
      <p className="text-muted-foreground">
        Market <code>{order.condition}</code> · Quote {time(order.quote_ms)}
      </p>
    </div>
  )
}

function Progress({ order }: { order: Extract<OrderTerms, { status: string }> }) {
  const sale = order.unit === "shares"
  const terminal = order.status === "closed" || order.status === "settling"
  const matched = order.fills.reduce((sum, fill) => sum + exact(fill.quantity), 0n)
  const settled = order.fills.reduce(
    (sum, fill) => sum + (fill.kind === "settled" ? exact(fill.quantity) : 0n),
    0n
  )
  return (
    <div role="status" className="grid gap-1 tabular-nums">
      <h3>
        {order.status === "uncertain" ? "Order status unknown. It may still fill." : order.status}
        {!sale && <> · Reserved {order.reserve} pUSD</>}
      </h3>
      {sale && terminal && (
        <p>
          Matched {decimal(matched)} of {order.signed} shares · Cancelled{" "}
          {decimal(exact(order.signed) - matched)} · Sold {decimal(settled)}.
          {order.status === "closed" && settled < exact(order.signed) && (
            <> {decimal(exact(order.signed) - settled)} shares remained in inventory at closure.</>
          )}
        </p>
      )}
      {sale && !terminal && order.status !== "withheld" && (
        <p>Keep {order.signed} shares set aside until the sale is verified.</p>
      )}
      {order.status === "closed" && !order.fills.length && <p>Cancelled without a fill.</p>}
      {order.status === "settling" && <p>Order ended. Settlement pending.</p>}
      {["uncertain", "partial", "settling"].includes(order.status) && (
        <p>
          Do not resend. The connected worker rechecks automatically while authorized. Check this
          order again after reconnecting.
        </p>
      )}
    </div>
  )
}

function Timing({ order }: { order: Extract<OrderTerms, { status: string }> }) {
  const cue = order.timing
  if (!cue) return <p>Receipt timings unavailable for this instruction.</p>
  const observed = cue.observed_ms
  const source = order.source_ms
  const age = observed !== null && source !== null && observed >= source ? observed - source : null
  const lower =
    observed === null || cue.admitted_from_ms === null ? null : cue.admitted_from_ms - observed
  const upper =
    observed === null || cue.admitted_to_ms === null ? null : cue.admitted_to_ms - observed
  const comparable = lower !== null && upper !== null && lower >= 0 && upper >= lower
  const maximum = Math.max(1, age ?? 0, comparable ? upper : 0)
  const basis = cue.basis
  function priceChange() {
    if (basis?.source_kind === "TICK") return "Exit trigger · No leader execution to compare."
    if (
      !basis?.source_gross ||
      !basis.source_shares ||
      basis.source_kind !== (order.unit === "shares" ? "SELL" : "BUY")
    )
      return "Leader price comparison unavailable."
    const shares = scaled(basis.source_shares)
    const gap =
      (exact(basis.reference) * shares - scaled(basis.source_gross) * unit) *
      (order.unit === "shares" ? -1n : 1n)
    const amount = gap < 0n ? -gap : gap
    return (
      <>
        Leader {basis.source_kind} · {basis.source_shares} shares for {basis.source_gross} pUSD.
        Quote{" "}
        {gap === 0n
          ? "unchanged"
          : (gap > 0n ? "worse" : "better") +
            " by " +
            (amount % shares ? "≈ " : "") +
            decimal(amount / shares) +
            " pUSD per share"}
        .
      </>
    )
  }
  const fills = order.fills.filter((f) => f.kind !== "void")
  const quantity = fills.reduce((n, f) => n + exact(f.quantity), 0n)
  const paid = fills.reduce((n, f) => n + exact(f.quantity) * exact(f.price), 0n)
  const fees = fills.reduce((n, f) => n + exact(f.fee), 0n)
  const drift = (paid - quantity * exact(cue.bid_or_ask)) * (order.unit === "shares" ? -1n : 1n)
  const magnitude = drift < 0n ? -drift : drift
  return (
    <Collapsible>
      <CollapsibleTrigger>Decision timing and price</CollapsibleTrigger>
      <CollapsibleContent className="grid gap-2 text-sm tabular-nums">
        {order.origin === "copy" && (
          <>
            <p>{priceChange()}</p>
            <p>Leader to observation · {age === null ? "Timing unverified" : age + " ms"}</p>
            {age !== null && (
              <meter aria-label="Leader to observation in milliseconds" max={maximum} value={age} />
            )}
            <p>
              Observation to admission ·{" "}
              {comparable ? lower + "–" + upper + " ms" : "No comparable interval"}
            </p>
            {comparable && (
              <meter
                aria-label="Upper bound to admission in milliseconds"
                max={maximum}
                value={upper}
              />
            )}
          </>
        )}
        <p>
          Review window {time(cue.reviewed_from_ms)} – {time(cue.reviewed_to_ms)}
        </p>
        <p>Reservation recorded {observationTime(cue.reserved_at, "UTC", true)}</p>
        <p>
          {cue.admitted_from_ms !== null && cue.admitted_to_ms !== null
            ? "Admitted " +
              time(cue.admitted_from_ms) +
              " – " +
              time(cue.admitted_to_ms) +
              ". The exact outbound time is unknown."
            : "No dispatch receipt."}
        </p>
        <p>
          Acceptance recorded{" "}
          {cue.acknowledged_at ? observationTime(cue.acknowledged_at, "UTC", true) : "· unknown"}
        </p>
        <p>
          First fill recorded{" "}
          {cue.first_fill_recorded_at
            ? observationTime(cue.first_fill_recorded_at, "UTC", true)
            : "· unknown"}{" "}
          · Latest fill recorded{" "}
          {cue.last_fill_recorded_at
            ? observationTime(cue.last_fill_recorded_at, "UTC", true)
            : "· unknown"}{" "}
          · Last settlement posting{" "}
          {cue.last_settlement_recorded_at
            ? observationTime(cue.last_settlement_recorded_at, "UTC", true)
            : "· unknown"}
        </p>
        {cue.native && <NativeStages timing={cue.native} />}
        <p>
          Journal times show when evidence arrived here. Venue and network delays cannot be
          separated.
        </p>
        <p>
          Reviewed {order.unit === "shares" ? "bid" : "ask"} {cue.bid_or_ask} pUSD per share
        </p>
        {quantity > 0n && (
          <p>
            Posted {decimal(quantity)} shares · Weighted price {paid % quantity ? "≈ " : ""}
            {decimal(paid / quantity)} pUSD ·{" "}
            {drift === 0n
              ? "At quote"
              : (drift > 0n ? "Worse" : "Better") +
                " by " +
                (magnitude % quantity ? "≈ " : "") +
                decimal(magnitude / quantity) +
                " pUSD per share"}{" "}
            · Fees {decimal(fees)} pUSD{" "}
            {fills.some((f) => f.kind === "fill") ? "including pending charges" : "settled"}
          </p>
        )}
        <p>
          Release <bdi>{cue.release}</bdi>
        </p>
      </CollapsibleContent>
    </Collapsible>
  )
}

export const receiptId = (wallet: string, intent: string) => `receipt-${wallet}-${intent}`

export function Orders({ subject }: { subject: Subject }) {
  const {
    read,
    size,
    setSize,
    price,
    setPrice,
    maximum,
    setMaximum,
    opening,
    setOpening,
    asset,
    setAsset,
    proposal,
    discard,
    unknown,
    retired,
    denied,
    hold,
    book,
    review,
    commit,
  } = useOrders(subject)
  if (!book || read.error)
    return (
      <Alert>
        Order evidence unavailable. Check this account before continuing.
        <Button variant="outline" onClick={() => void read.refetch()}>
          Check order evidence
        </Button>
      </Alert>
    )
  const busy = commit.isPending
  const allHeld = book.members.every((member) => member.held)
  const halted = book.restriction === "halted"
  const increasesHeld =
    book.paused ||
    book.restriction === "entries_paused" ||
    !!book.exit_turnover ||
    !!book.exit_coverage?.holds.length
  const copyStatus = book.stopped
    ? "Automatic copy stopped. No new entries or exits. Check earlier orders for late fills."
    : halted
      ? "Installation halted. All sends including exits are blocked. Review in Operations."
      : !book.ready
        ? "Automatic copy unavailable. Check the original worker and permission."
        : allHeld
          ? "All leaders held. No new copy entries or exits."
          : increasesHeld
            ? "Entries paused. Only eligible exits under the original rules may run."
            : book.observed && book.monitoring?.status === "current"
              ? "This worker can process eligible signals with the browser closed."
              : "Automatic copy requires a current wallet and signal snapshot."
  const waiting = unknown && !book.records.some((r) => r.intent === unknown)
  const incomplete = !!waiting || unknown === null
  const wallet = (
    <strong>
      Wallet <bdi>{subject.wallet}</bdi>
    </strong>
  )
  const unavailable =
    busy ||
    unknown === null ||
    !book.ready ||
    halted ||
    book.stopped ||
    review.isPending ||
    !!waiting ||
    book.records.some((r) => !["closed", "withheld"].includes(r.status))
  const selected = asset || book.assets[0]
  const blocked = unavailable || increasesHeld
  const remaining = new Map<string, bigint>()
  for (const row of book.records) {
    const key = row.opening ?? row.intent
    for (const fill of row.fills) {
      if (fill.kind === "settled") {
        const change = exact(fill.quantity) * (row.opening ? -1n : 1n)
        remaining.set(key, (remaining.get(key) ?? 0n) + change)
      }
    }
  }
  const purchases = book.records.filter(
    (row) =>
      (row.mandate === book.mandate || book.lots?.[row.intent]?.mandate === row.mandate) &&
      row.origin === "manual" &&
      row.asset === selected &&
      row.unit === "pUSD" &&
      row.status === "closed" &&
      (remaining.get(row.intent) ?? 0n) > 0n
  )
  const saleAllowed = book.manual_sales && purchases.some((row) => row.intent === opening)
  const stop = (
    scope: "account" | "strategy" | "member",
    action: "pause" | "stop",
    member: string | null = null,
    strategy?: string | null
  ) =>
    commit.run({
      subject,
      mandate: book.mandate,
      revision: book.revision,
      operation: id(),
      scope,
      action,
      member,
      ...(strategy ? { strategy } : {}),
    })
  return (
    <section
      id="account-orders"
      aria-label="Account orders"
      className="grid gap-4 p-4 border-t wrap-anywhere tabular-nums min-w-0 @min-[56rem]:col-span-2"
    >
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <h2>
          Account orders · {book.execution === "live" ? "Live · Real funds" : "No real funds"}
        </h2>
        <span className="text-warning font-semibold" role="status">
          {book.receipt_only
            ? "Previous session · Receipts only"
            : book.stopped
              ? "Account stopped"
              : book.paused
                ? "Account increases paused"
                : book.ready
                  ? book.execution === "live"
                    ? "Live · Permission active"
                    : "Isolated execution · Live off"
                  : "Writer unavailable · Increases held"}
        </span>
      </div>
      <div>
        {wallet}
        <p>
          Account cap {book.maximum} pUSD ·{" "}
          {incomplete ? (
            <strong className="text-warning">Committed amount unknown</strong>
          ) : (
            <>Committed {book.committed} pUSD</>
          )}{" "}
          · Per order {book.per_order} · Fee limit {book.fee_limit}
        </p>
      </div>
      {book.exit_turnover && (
        <strong>Exits only · {book.exit_turnover} pUSD cumulative turnover. No new buys.</strong>
      )}
      {book.exit_coverage && (
        <section aria-label="Exit coverage" className="grid gap-2 wrap-anywhere">
          <h3>Exit coverage</h3>
          {Object.entries(book.exit_coverage.lots).map(([id, shares]) => (
            <p key={id}>
              {shares} shares remaining · Purchase {id}
            </p>
          ))}
          <p>
            For one full sale per purchase at recorded fee rates, allow at least{" "}
            {book.exit_coverage.per_order} pUSD per order, {book.exit_coverage.turnover} pUSD
            cumulative turnover, {book.exit_coverage.fees} pUSD in fees and{" "}
            {book.exit_coverage.entries} orders including earlier usage. Prices and liquidity can
            change.
          </p>
          {!!book.exit_coverage.holds.length && (
            <Alert>
              Increases held. {book.exit_coverage.holds.join(" ")}{" "}
              {!book.stopped &&
                "Pause entries and renew in Accounts. Review exits only in Builder with the original strategy and enough room for the remaining shares. No skipped signal will replay."}
            </Alert>
          )}
        </section>
      )}
      {book.receipt_only && (
        <Alert>
          Check pending orders here. A missing venue order ID keeps the reservation on hold. Do not
          resubmit. Review a new permission in Builder after settlement.
        </Alert>
      )}
      {book.host_intervention && !book.stopped && !book.receipt_only && (
        <Collapsible>
          <CollapsibleTrigger>Pause from the host if this page is unavailable</CollapsibleTrigger>
          <CollapsibleContent>
            <p>
              Keep this target with your host recovery instructions. A pause blocks new entries. It
              leaves positions and uncertain orders open for reconciliation.
            </p>
            <p>
              Target <bdi>{book.mandate}</bdi> · Control {book.revision} · Installation{" "}
              <bdi>{subject.lifetime}</bdi>
            </p>
          </CollapsibleContent>
        </Collapsible>
      )}
      {book.records.length > 0 && (
        <Button
          variant="outline"
          className="w-fit"
          onClick={() => {
            const report = {
              environment: book.execution,
              currency: "pUSD",
              wallet: subject.wallet,
              installation: subject.lifetime,
              mandate: book.mandate,
              run: book.run,
              revision: book.revision,
              maximum: book.maximum,
              feeLimit: book.fee_limit,
              perOrder: book.per_order,
              exitCoverage: book.exit_coverage ?? null,
              exitTurnover: book.exit_turnover ?? null,
              restriction: book.restriction ?? null,
              lastSkipped: book.skipped ?? null,
              observed: book.observed ?? null,
              workerReady: book.ready,
              monitoring: book.monitoring ?? null,
              paused: book.paused,
              stopped: book.stopped,
              committed: incomplete ? null : book.committed,
              pendingApproval: waiting ? unknown : null,
              members: book.members,
              records: book.records,
            }
            download(
              new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
              "polysia-account-orders.json"
            )
          }}
        >
          Download orders
        </Button>
      )}
      <p>
        Permission expiry · {time(book.expires_ms)}.{" "}
        {!book.stopped &&
          !book.receipt_only &&
          "An account entry pause allows previously authorized exits. A leader or strategy pause also suspends its exits. A stop blocks all new decisions in scope. "}
        An order already committed for dispatch can still fill. No automatic close or restart.
      </p>
      <div className="flex gap-2 flex-wrap">
        <Button
          variant="outline"
          disabled={busy || book.paused || book.stopped || book.receipt_only}
          onClick={() => stop("account", "pause")}
        >
          Pause account increases
        </Button>
        <Button
          variant="outline"
          disabled={busy || book.stopped || book.receipt_only}
          onClick={() => stop("account", "stop")}
        >
          Stop account
        </Button>
      </div>
      {book.members.length > 0 && (
        <>
          <h3>
            Copy strategy · {book.members.length} {book.members.length === 1 ? "leader" : "leaders"}
          </h3>
          <p>
            Fixed entries share the account cap. No unused allocation transfers.{" "}
            {book.allocation_residue} pUSD unassigned by rounding. Check the original exit rules in
            Builder.
          </p>
          {book.automatic && <p role="status">{copyStatus}</p>}
          {book.automatic && !book.stopped && (
            <div>
              <p>
                {book.observed
                  ? "Wallet checked · " + book.observed
                  : "Current wallet snapshot unavailable."}
              </p>
              {book.monitoring?.through_ms && (
                <p>
                  All leaders checked from {time(book.monitoring.since_ms)} through{" "}
                  {time(book.monitoring.through_ms)}.
                </p>
              )}
              {book.monitoring?.last_signal_ms && (
                <p>Last eligible signal · {time(book.monitoring.last_signal_ms)}</p>
              )}
              {book.monitoring?.status === "gap" ? (
                <p role="alert">
                  Monitoring gap since{" "}
                  {time(book.monitoring.through_ms ?? book.monitoring.since_ms)}. Affected leaders
                  require a new review. Check outstanding orders before replacing the permission.
                </p>
              ) : book.monitoring?.status === "interrupted" ? (
                <p role="status">
                  Leader check incomplete. Affected leaders are held pending a continuous reading.
                  Other leaders still share the same wallet limits.
                </p>
              ) : (
                !book.monitoring?.through_ms && (
                  <p>
                    Leader coverage unverified. Check the worker and feed. A new permission only
                    covers signals after its approval. Check earlier activity separately.
                  </p>
                )
              )}
              {Object.entries(book.monitoring?.held_members ?? {}).map(([key, status]) => (
                <p key={key}>
                  {book.members.find((m) => m.draft === key)?.name} · {status}
                </p>
              ))}
              {book.monitoring?.sale_unknown?.map((asset) => (
                <p key={asset}>
                  Asset {asset} · Sale approval unknown. Wait for a fresh observation.
                </p>
              ))}
              {book.monitoring?.missing_assets?.map((asset) => (
                <p key={asset}>Asset {asset} · No current executable quote</p>
              ))}
              {book.monitoring?.waiting?.map((item) => (
                <p key={item.member + item.action} className="wrap-anywhere">
                  {book.members.find((m) => m.draft === item.member)?.name} ·{" "}
                  {item.side === "TICK" ? "Protective exit" : item.side} · Asset {item.asset} ·{" "}
                  {time(item.source_ms)} · Held for{" "}
                  {
                    {
                      market: "market eligibility or capacity",
                      sale: "fresh sale approval for this token",
                      wallet: "a verified wallet",
                      price: "a current quote",
                      settlement: "settlement",
                      reprice: "a fresh wallet and quote",
                    }[item.reason]
                  }{" "}
                  · Action {item.action}
                </p>
              ))}
            </div>
          )}
          {book.skipped && (
            <p>
              Last skip · {book.members.find((m) => m.draft === book.skipped?.member)?.name} ·{" "}
              {time(book.skipped.source_ms)} · {book.skipped.reason}
            </p>
          )}
          {book.members.map((m) => (
            <div key={m.draft} className="grid gap-2 border-l-2 pl-3">
              {m.strategy_run && (
                <p>
                  Strategy run · <bdi>{m.strategy_run}</bdi>
                </p>
              )}
              <p>
                <strong>
                  {m.name} · r{m.revision}
                </strong>{" "}
                · {m.weight}% · {m.budget} pUSD · Entry cap {m.entry}
              </p>
              <p>{m.leader}</p>
              <div className="flex gap-2 flex-wrap">
                <Button
                  disabled={blocked || m.held || !!book.automatic}
                  onClick={() => review.run({ draft: m.draft, terms: m.terms })}
                >
                  Review copy · {m.name}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || book.stopped || book.receipt_only || m.held}
                  onClick={() => stop("member", "pause", m.draft)}
                >
                  {m.held ? "Leader held" : "Pause leader"} · {m.name}
                </Button>
                {m.strategy_run &&
                  book.members.find((x) => x.strategy_run === m.strategy_run) === m && (
                    <>
                      <Button
                        variant="outline"
                        disabled={
                          busy ||
                          book.stopped ||
                          book.receipt_only ||
                          book.members.every((x) => x.strategy_run !== m.strategy_run || x.held)
                        }
                        onClick={() => stop("strategy", "pause", null, m.strategy_run)}
                      >
                        Pause strategy · {m.name}
                      </Button>
                      <Button
                        variant="outline"
                        disabled={busy || book.stopped || book.receipt_only}
                        onClick={() => stop("strategy", "stop", null, m.strategy_run)}
                      >
                        Stop strategy · {m.name}
                      </Button>
                    </>
                  )}
              </div>
            </div>
          ))}
          <div className="flex gap-2 flex-wrap">
            <Button
              variant="outline"
              disabled={busy || book.stopped || book.receipt_only || allHeld}
              onClick={() => stop("strategy", "pause")}
            >
              {book.members.some((m) => m.strategy_run) ? "Pause all strategies" : "Pause strategy"}
            </Button>
            <Button
              variant="outline"
              disabled={busy || book.stopped || book.receipt_only}
              onClick={() => stop("strategy", "stop")}
            >
              {book.members.some((m) => m.strategy_run) ? "Stop all strategies" : "Stop strategy"}
            </Button>
          </div>
        </>
      )}
      {book.manual && (
        <div className="grid gap-2">
          <h3>Manual {opening ? "sale" : "buy"} · Immediate or cancel</h3>
          {book.manual_sales && purchases.length > 0 && (
            <ChoiceMenu
              label="Manual instruction"
              value={opening || "buy"}
              options={{
                buy: "Buy",
                ...Object.fromEntries(
                  purchases.map((row) => [row.intent, "Sell from purchase " + row.intent])
                ),
              }}
              onChange={(v) => {
                setOpening(v === "buy" ? "" : v)
                setSize("")
                setPrice("")
                setMaximum("")
                discard()
              }}
            />
          )}
          <div className="grid gap-3 items-end @min-[42rem]:grid-cols-2 @min-[56rem]:grid-cols-4">
            <ChoiceMenu
              label="Outcome asset"
              value={selected}
              options={Object.fromEntries(book.assets.map((a) => [a, a]))}
              onChange={(v) => {
                setAsset(v)
                setOpening("")
                setMaximum("")
                discard()
              }}
            />
            <InputField
              name="nominal"
              label="Nominal shares"
              inputMode="decimal"
              value={size}
              onChange={(e) => {
                setSize(e.target.value)
                discard()
              }}
            />
            <InputField
              name="limit"
              label="Limit per share"
              inputMode="decimal"
              value={price}
              onChange={(e) => {
                setPrice(e.target.value)
                discard()
              }}
            />
            <InputField
              name="maximum"
              label={opening ? "Maximum sale fee in pUSD" : "Maximum debit in pUSD"}
              inputMode="decimal"
              value={maximum}
              onChange={(e) => {
                setMaximum(e.target.value)
                discard()
              }}
            />
            <Button
              disabled={
                unavailable ||
                (opening ? !saleAllowed : increasesHeld) ||
                !size ||
                !price ||
                !maximum
              }
              onClick={() =>
                review.run({
                  id: id(),
                  wallet: subject.wallet,
                  asset: selected,
                  limit: price,
                  nominal: size,
                  ...(opening ? { opening, maximum_fee: maximum } : { maximum }),
                })
              }
            >
              Review manual {opening ? "sale" : "buy"}
            </Button>
          </div>
        </div>
      )}
      {review.isPending && (
        <p role="status">Checking current funds, fees and order limits. No order sent.</p>
      )}
      {review.error && (
        <Alert>
          Review refused.{" "}
          {hold ??
            "Check the current signal, price and minimum size. The full debit including fees must fit both available funds and remaining limits."}{" "}
          No order sent.
        </Alert>
      )}
      {proposal && proposal.body.mandate === book.mandate && (
        <section aria-label="Final order review" className="grid gap-3 border rounded-lg p-4">
          <h3>Review one order</h3>
          {wallet}
          <Terms order={proposal.result} />
          <p>
            Wallet cash after commitments at review {proposal.result.available} pUSD · Per-order
            limit {book.per_order} pUSD · Expires {time(proposal.result.expires_ms)}.{" "}
            {proposal.result.unit === "shares"
              ? "The sale cannot exceed the signed shares."
              : "A better price can deliver more shares."}{" "}
            The unfilled remainder cancels.
          </p>
          <p>
            Closing this page does not withdraw approval. A stop can release an unsent reservation
            only before dispatch is committed.{" "}
            {book.execution === "live"
              ? "Approval can spend real funds."
              : "No real money is used."}
          </p>
          <div className="flex gap-2 flex-wrap">
            <Button
              disabled={
                (proposal.result.unit === "shares" ? unavailable || !saleAllowed : blocked) ||
                !!book.members.find((m) => m.draft === proposal.result.member && m.held)
              }
              onClick={() => commit.run(proposal)}
            >
              {book.execution === "live" ? "Approve Live order" : "Approve order"}
            </Button>
            <Button variant="outline" onClick={() => discard()}>
              Discard review
            </Button>
          </div>
        </section>
      )}
      {unknown === null && (
        <Alert>Order recovery storage is unavailable. New approvals are blocked.</Alert>
      )}
      {waiting && unknown && !busy && (
        <div className="grid gap-2 justify-items-start">
          <Alert>
            {wallet} Approval outcome unknown. Total commitment unverified. Check intent {unknown}{" "}
            before another decision.
          </Alert>
          <p>
            Recheck the original intent and block it if it never arrived. This leaves an existing
            order unchanged.
          </p>
          <Button
            variant="outline"
            onClick={() =>
              commit.run({ subject, mandate: book.mandate, action: "retire", intent: unknown })
            }
          >
            Resolve missing approval
          </Button>
          {commit.error && <p>Keep this reference until the account confirms the result.</p>}
        </div>
      )}
      {retired && (
        <p role="status">
          No order was accepted for {retired}. This approval is now blocked. Review a new decision
          when ready.
        </p>
      )}
      {denied ? (
        <Alert>Command refused. Check current limits and review again.</Alert>
      ) : (
        commit.error &&
        !unknown && (
          <Alert>
            Command not confirmed. Check this account and the original instruction before retrying.
          </Alert>
        )
      )}
      {book.records.map((r) => (
        <article
          key={r.intent}
          id={receiptId(subject.wallet, r.intent)}
          tabIndex={-1}
          className="border-t pt-3 grid gap-2 wrap-anywhere scroll-mt-20 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Progress order={r} />
          <p>
            {book.execution === "live" ? "Live · Real funds" : "No real funds"} · Wallet{" "}
            <code>{subject.wallet}</code>
          </p>
          <Terms order={r} />
          <Timing order={r} />
          {r.strategy_run && (
            <p>
              Strategy run · <bdi>{r.strategy_run}</bdi>
            </p>
          )}
          {r.run !== book.run && (
            <p>
              Earlier run · <bdi>{r.run}</bdi> · Included in account limits
            </p>
          )}
          <p>
            Wallet cash after commitments at review {r.available} pUSD. Check funds and current
            limits before a new order.
          </p>
          {r.status === "reserved" && (
            <p>
              Awaiting dispatch. A replacement writer cannot send an earlier reservation.{" "}
              {r.unit === "shares"
                ? "Stop the strategy or account to withhold an unsent sale."
                : "Pause account increases to withhold unsent buys."}{" "}
              Then check this intent again.
            </p>
          )}
          {!book.receipt_only && r.status === "reserved" && r.unit === "pUSD" && (
            <Button
              className="w-fit"
              variant="outline"
              disabled={busy}
              onClick={() =>
                commit.run({
                  action: "cancel",
                  subject,
                  mandate: book.mandate,
                  intent: r.intent,
                  control: book.revision,
                  operation: id(),
                })
              }
            >
              Cancel unsent buy
            </Button>
          )}
          {r.status === "withheld" && (
            <p>Withheld before dispatch. No venue cancellation was needed.</p>
          )}
          {r.status === "disputed" && (
            <Alert>
              <p>
                Unresolved report. Increases are held. Committed funds exclude unverified changes.
                Check the original order before acting.
              </p>
              {r.disputed_report && (
                <>
                  <p>
                    Reported order {r.disputed_report.venue_order} · Dispute{" "}
                    {r.disputed_report.reference}
                  </p>
                  <p>
                    Recheck this dispute to apply a verified correction. The original receipt stays
                    on file. No new order will be sent.
                  </p>
                  {r.disputed_report.fills.map((fill, i) => (
                    <p key={i}>
                      Reported {fill.size} shares at {fill.price} pUSD ·{" "}
                      {fill.balance_verified ? `Fee ${fill.fee} pUSD` : "Fee unverified"} · Trade{" "}
                      {fill.trade} · {fill.state}
                    </p>
                  ))}
                </>
              )}
            </Alert>
          )}
          <p>
            Intent <code>{r.intent}</code>
          </p>
          {r.fills.map((f) => (
            <p key={f.trade}>
              {f.kind === "fill" ? "Pending settlement" : f.kind} · {f.quantity} shares at {f.price}{" "}
              pUSD · Fee {f.fee} pUSD · {f.side === "SELL" ? "Net proceeds" : "Cost"} {f.cost} pUSD
              · Order <code>{f.venue_order}</code> · Trade <code>{f.trade}</code>
            </p>
          ))}
          {!["reserved", "withheld"].includes(r.status) && (
            <Button
              variant="outline"
              disabled={busy}
              focusableWhenDisabled
              onClick={() =>
                commit.run({
                  subject,
                  mandate: book.mandate,
                  operation: id(),
                  intent: r.intent,
                  action: "reconcile",
                  ...(r.disputed_report && { resolves: r.disputed_report.reference }),
                })
              }
            >
              {r.disputed_report
                ? "Recheck dispute and apply verified correction"
                : "Check order status"}
            </Button>
          )}
        </article>
      ))}
    </section>
  )
}
