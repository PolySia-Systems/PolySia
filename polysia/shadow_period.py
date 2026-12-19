"""UTC-calendar evidence reconstructed from a single simulated run's immutable journal."""

from dataclasses import dataclass, field
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal
import re


def bounds(first, last):
    if not all(isinstance(s, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", s) for s in (first, last)):
        raise ValueError("Choose both UTC dates in YYYY-MM-DD format.")
    try:
        start, end = date.fromisoformat(first), date.fromisoformat(last)
        if end < start or not (1970 <= start.year <= end.year <= 2099):
            raise ValueError

        def millis(day):
            return int(datetime.combine(day, time.min, UTC).timestamp()) * 1000

        return millis(start), millis(end + timedelta(days=1))
    except ValueError as exc:
        raise ValueError("Choose valid UTC dates in chronological order between 1970 and 2099.") from exc


# Explicit non-postings. An unfamiliar journal kind might change the account and
# must remain visible as an unsupported reconciliation, including a future correction.
NON_POSTINGS = (
    "observed", "skipped", "public_poll", "public_continuity", "pause", "resume", "gap", "conflicting_identity",
    "subscription_started", "subscription_stopped", "restored_paused", "observation_capacity", "copy_result_truncated",
)


def number(value):
    amount = Decimal(value)
    if not amount.is_finite() or amount < 0:
        raise ValueError("Invalid recorded amount")
    return amount


def period_amount(amount):
    """Emit the recorded precision, including trailing zeros, in fixed-point notation."""
    return format(amount, "f")


@dataclass
class Holding:
    units: Decimal = Decimal(0)
    acquired: Decimal = Decimal(0)
    purchase_cost: Decimal = Decimal(0)
    fees: Decimal = Decimal(0)
    receivable: Decimal = Decimal(0)
    returned: Decimal = Decimal(0)
    settlement: str = "unresolved"

    def snapshot(self):
        return dict(open_units=period_amount(self.units), purchase_cost_usd=period_amount(self.purchase_cost),
                    fees_usd=period_amount(self.fees), receivable_usd=period_amount(self.receivable),
                    returned_usd=period_amount(self.returned), settlement=self.settlement)


@dataclass
class Ledger:
    allocated: Decimal = Decimal(0)
    buys: Decimal = Decimal(0)
    sales: Decimal = Decimal(0)
    fees: Decimal = Decimal(0)
    returned: Decimal = Decimal(0)
    holdings: dict = field(default_factory=dict)
    pending: dict = field(default_factory=dict)
    disputes: set = field(default_factory=set)

    def post(self, kind, entry):
        if kind == "settlement_disputed":
            self.disputes.add(entry["asset"])
            if entry["asset"] in self.holdings:
                self.holdings[entry["asset"]].settlement = "disputed"
        elif kind == "activated":
            self.allocated += number(entry["budget"])
        elif kind == "approved":
            identity = entry["id"]
            approved_units = number(entry["size"])
            if self.pending or entry["side"] not in ("BUY", "SELL") or not entry["asset"] or approved_units <= 0:
                raise ValueError("Invalid approval")
            self.pending[identity] = (entry["asset"], entry["side"], number(entry["reserve"]), approved_units)
        elif kind in ("unsent_entry_suppressed", "unsent_sale_suppressed"):
            del self.pending[entry["intent_id"]]
        elif kind == "matched":
            identity = entry["intent_id"]
            asset, side, reserve, approved_units = self.pending[identity]
            fills = entry["result"]["fills"]
            if not isinstance(fills, list):
                raise ValueError("Missing fills")
            units = sum((number(fill["size"]) for fill in fills), Decimal(0))
            if units > approved_units:
                raise ValueError("Filled quantity exceeds approved quantity")
            gross = sum((number(fill["size"]) * number(fill["price"]) for fill in fills), Decimal(0))
            fee = number(entry["fee_usd"])
            if gross != number(entry["gross_usd"]):
                raise ValueError("Gross and fills differ")
            holding = self.holdings.setdefault(asset, Holding())
            if side == "BUY":
                if gross + fee > reserve:
                    raise ValueError("Purchase exceeds reservation")
                if holding.settlement != "unresolved":
                    raise ValueError("Purchase after terminal settlement")
                if not holding.units:
                    # Reopening starts a new lot. Cumulative flows and fees remain on the ledger.
                    holding.purchase_cost = holding.acquired = Decimal(0)
                self.buys += gross
                holding.acquired += units
                holding.purchase_cost += gross + fee
                holding.units += units
            else:
                if units > holding.units:
                    raise ValueError("Sale exceeds units")
                self.sales += gross
                holding.units -= units
            self.fees += fee
            holding.fees += fee
            del self.pending[identity]
        elif kind == "modeled_resolution":
            holding = self.holdings[entry["asset"]]
            amount = number(entry["value"])
            if holding.settlement != "unresolved" or amount != holding.units * number(entry["payout"]):
                raise ValueError("Resolution does not reconcile")
            holding.units = Decimal(0)
            holding.receivable = amount
            holding.settlement = "awaiting_return"
        elif kind == "modeled_capital_return":
            holding = self.holdings[entry["asset"]]
            amount = number(entry["amount"])
            if holding.settlement != "awaiting_return" or amount != holding.receivable:
                raise ValueError("Return does not reconcile")
            holding.receivable = Decimal(0)
            holding.returned += amount
            holding.settlement = "returned"
            self.returned += amount
        else:
            raise ValueError("Unsupported journal event")

    @property
    def cash(self):
        return self.allocated - self.buys + self.sales - self.fees + self.returned

    def snapshot(self):
        cash = self.cash
        reserved = sum((amount for _, _, amount, _ in self.pending.values()), Decimal(0))
        receivable = sum((h.receivable for h in self.holdings.values()), Decimal(0))
        return dict(disputed=bool(self.disputes), cash_usd=period_amount(cash), reserved_usd=period_amount(reserved), spendable_usd="0" if self.disputes else period_amount(cash - reserved),
                    receivable_usd=period_amount(receivable), pending_intents=len(self.pending),
                    allocated_usd=period_amount(self.allocated), buy_gross_usd=period_amount(self.buys),
                    sale_gross_usd=period_amount(self.sales), fees_usd=period_amount(self.fees), returned_usd=period_amount(self.returned),
                    assets={asset: h.snapshot() for asset, h in sorted(self.holdings.items())})


def check_cash_receipts(rows, stop):
    """Match post-transaction attestations against booking order, even for backdated fills."""
    booked = Ledger()
    issues = {}
    checked = missing = 0
    for seq, kind, when, details in rows:
        if booked is not None:
            try:
                booked.post(kind, details)
            except (KeyError, ArithmeticError, TypeError, ValueError):
                # Later receipts cannot be compared to an incomplete booking history.
                booked = None
        if kind != "matched" or when >= stop:
            continue
        if "settled_cash_usd" not in details:
            missing += 1
            continue
        if booked is None:
            issues[seq] = "An incomplete posting sequence prevents checking the recorded cash receipt."
            continue
        try:
            recorded = number(details["settled_cash_usd"])
        except (ArithmeticError, TypeError, ValueError):
            issues[seq] = "The posted cash receipt is unreadable."
            continue
        checked += 1
        if recorded != booked.cash:
            issues[seq] = "The posted cash receipt disagrees with cash reconstructed in journal posting order."
    return issues, dict(compared=checked, missing=missing)


def interval_decisions(db, run_id, start, stop, opening, closing, flows, checks, activated_ms):
    groups = db.execute("""
        SELECT kind,
               CASE WHEN kind='skipped' THEN COALESCE(evidence->>'reason','Reason unavailable')
                    WHEN jsonb_typeof(evidence->'result'->'fills')='array'
                    THEN CASE WHEN jsonb_array_length(evidence->'result'->'fills')>0 THEN 'filled' ELSE 'unfilled' END
               END AS reason, count(*)
        FROM shadow_journal WHERE run_id=%s AND occurred_ms >= %s AND occurred_ms < %s
          AND kind IN ('matched','skipped')
        GROUP BY 1,2 ORDER BY count(*) DESC,2
    """,(run_id,start,stop)).fetchall()
    counts = {reason:count for kind,reason,count in groups if kind=="matched"}
    skips = [dict(reason=reason,count=count) for kind,reason,count in groups if kind=="skipped"]
    net = None
    if activated_ms >= stop:
        basis = "The run had not started during this UTC interval."
    elif not flows or checks["missing"] or None in counts:
        basis = "The period journal or its expected cash receipts are incomplete."
    elif any(boundary["pending_intents"] or Decimal(boundary["receivable_usd"]) or boundary["disputed"]
             or any(Decimal(asset["open_units"]) for asset in boundary["assets"].values())
             for boundary in (opening,closing)):
        basis = "Unmarked holdings, unsettled proceeds, a dispute or a pending intent prevent a complete interval result."
    else:
        net = period_amount(Decimal(flows["cash_usd"]) - Decimal(flows["allocated_usd"]))
        basis = "Recorded simulated cash change after fees, excluding allocated capital. Both boundaries are clear."
    return dict(filled_orders=counts.get("filled",0),unfilled_orders=counts.get("unfilled",0),skipped=skips,
                follower_result_usd=net,result_basis=basis)


DAY = 86400000


def equity_boundaries(ledger, points, start, stop, activated, observed, issue, missing):
    """Emit change points only. Each applies until the next listed UTC midnight."""
    for at in sorted({start,stop,((activated//DAY)+1)*DAY,((observed//DAY)+1)*DAY,*points}):
        if not start<=at<=stop:
            continue
        if at in points:
            ledger = points[at]
        if at<activated:
            status = "before activation"
        elif (issue is not None and at>=issue) or (missing is not None and at>missing):
            status = "incomplete receipts"
        elif ledger["disputed"]:
            status = "disputed"
        elif ledger["pending_intents"] or Decimal(ledger["receivable_usd"]):
            status = "unsettled"
        elif any(Decimal(asset["open_units"]) for asset in ledger["assets"].values()):
            status = "unmarked"
        elif at>observed:
            status = "not observed"
        else:
            status = "verified flat"
        yield dict(at_ms=at,status=status,allocation_usd=ledger["allocated_usd"],
                   equity_usd=ledger["cash_usd"] if status=="verified flat" else None)


def period_evidence(db, run_id, first, last, *, activated_ms):
    start, stop = bounds(first, last)
    cutoff, exported, recorded_activation, observed = db.execute(
        "SELECT max(seq),transaction_timestamp(),min(occurred_ms) FILTER (WHERE kind='activated'), "
        "max(occurred_ms) FILTER (WHERE kind IN ('observed','public_poll','matched','modeled_capital_return')) "
        "FROM shadow_journal WHERE run_id=%s", (run_id,)
    ).fetchone()
    ledger = Ledger()
    opening = issue = None
    points = {}
    missing = None
    issue_at = None
    next_boundary = None
    # A match dated inside the window may be booked after a later-dated return.
    # Include every earlier posting up to the last sequence relevant to the window.
    rows = db.execute(
        "SELECT seq,kind,occurred_ms,evidence FROM shadow_journal WHERE run_id=%s AND NOT (kind=ANY(%s)) "
        "AND seq <= (SELECT max(seq) FROM shadow_journal WHERE run_id=%s AND occurred_ms < %s "
        "AND NOT (kind=ANY(%s))) ORDER BY seq",
        (run_id, list(NON_POSTINGS), run_id, stop, list(NON_POSTINGS))
    ).fetchall()
    receipt_errors, checks = check_cash_receipts(rows, stop)
    if activated_ms < stop and recorded_activation != activated_ms:
        issue = dict(seq=None, kind="activated", message="The recorded activation is missing or inconsistent.")
        if start <= activated_ms and recorded_activation is None:
            opening = ledger.snapshot()
        issue_at = start
    for seq, kind, when, details in sorted(rows, key=lambda row: (row[2], row[0])):
        if issue or when >= stop:
            break
        if when >= start and opening is None:
            opening = ledger.snapshot()
        if next_boundary and when>=next_boundary:
            points[next_boundary] = ledger.snapshot()
        next_boundary = (when//DAY+1)*DAY
        if kind=="matched" and "settled_cash_usd" not in details and missing is None:
            missing = when
        try:
            ledger.post(kind, details)
        except (KeyError, ArithmeticError, TypeError, ValueError):
            issue = dict(seq=seq, kind=kind, message="Missing, inconsistent or unsupported journal evidence.")
            break
        if seq in receipt_errors:
            issue = dict(seq=seq, kind=kind, message=receipt_errors[seq])
            break
    if next_boundary:
        points[next_boundary] = ledger.snapshot()
    if issue and issue_at is None:
        issue_at = max(start,next_boundary or start)
    closing = None if issue else ledger.snapshot()
    if opening is None:
        opening = closing
    flows = None if issue else {
        key: period_amount(Decimal(closing[key]) - Decimal(opening[key]))
        for key in ("allocated_usd", "buy_gross_usd", "sale_gross_usd", "fees_usd", "returned_usd", "cash_usd")
    }
    daily = list(equity_boundaries(opening or Ledger().snapshot(),points,start,stop,activated_ms,
                                   observed or activated_ms,issue_at,missing))
    decisions = interval_decisions(db,run_id,start,stop,opening,closing,flows,checks,activated_ms)
    return dict(equity=dict(version=1,currency="simulated USD",basis="UTC midnight",boundaries=daily),
                first_utc=first, last_utc=last, start_ms=start, end_exclusive_ms=stop,decision_summary=decisions,
                opening=opening, closing=closing, activity=flows, evidence_issue=issue, cash_receipts=checks,
                opening_cash_usd=opening["cash_usd"] if opening else None,
                closing_cash_usd=closing["cash_usd"] if closing else None,
                cash_change_usd=flows["cash_usd"] if flows else None,
                modeled_fees_usd=flows["fees_usd"] if flows else None,
                journal_through_seq=cutoff, exported_at_utc=exported.astimezone(UTC).isoformat(),
                basis="Economic event time in UTC, reconstructed from entries present at export. "
                      "Later recovery can restate an earlier date. Shares are unmarked. Purchase cost includes buy fees.",
                corrections="This Shadow model does not post financial corrections. Unsupported postings make the affected balance unavailable.")
