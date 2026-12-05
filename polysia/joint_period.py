"""Calendar projections of the shared Shadow journal. No balances are written by this reader."""

from decimal import Decimal

from polysia import joint_shadow
from polysia.foundation import connect, validate_mode
from polysia.shadow_period import Ledger, bounds, number, period_amount


FLOWS = ("buy_gross_usd", "sale_gross_usd", "fees_usd", "returned_usd")
SUPPRESSED = {"unsent_entry_suppressed", "unsent_buy_suppressed", "unsent_sell_suppressed"}
# Pre-booking-schema decisions used their operator-facing reason as the only discriminator.
# A new/unknown reason cannot be classified from its event index or final cash alone.
LEGACY_NON_POSTINGS = {
    "already resolved", "settlement clock", "outside replay window", "v1 holds through resolution",
    "unsupported source evidence", "paused or outside entry window", "no unresolved copied exposure",
    "sale precedes copied entry or source ordering is ambiguous", "sale outcome identity differs from copied holding",
    "resolved or already attempted outcome", "a later or concurrent sale supersedes this entry",
    "leader observation exceeded 30-second delay", "new snapshot predates or coincides with prior simulated consumption",
    "snapshot already allocated; wait for fresh follower liquidity", "shared ask depth exhausted", "shared bid depth exhausted",
    "fixed entry exceeds remaining strategy budget or shared cash", "fixed entry exceeds shared outcome exposure limit",
    "rounded IOC below market minimum", "missing or invalid trade outcome identity", "missing or invalid public trade identity",
    "missing or stale follower book timing", "incomplete follower book level", "invalid spread or price increment",
    "book has no executable two-sided depth", "no executable ask depth", "no executable bid depth",
    "price exceeds zero adverse deviation from leader", "settlement disputed; shared entries and affected outcome held",
    "conflicting public evidence", "future source evidence", "invalid or conflicting terminal evidence; inspect the shared holding",
    "unsupported action", "receipt predates committed shared decisions", "expired, incomplete or terminal public evidence",
    "trade no longer verified by this public observation poll", "invalid or missing public execution evidence",
}
ZERO = Decimal(0)


def nonposting(row, event):
    if not event:
        return False
    if "financial_effect" in row:
        return row["financial_effect"] == "none"
    kind = row["kind"]
    if kind in LEGACY_NON_POSTINGS:
        return True
    return (event["side"] == "UNSUPPORTED" and kind == event.get("reason")
            and kind.startswith("unsupported participant activity "))


class SharedJournal:
    def __init__(self, request, config, state):
        self.request = request
        self.config = config
        self.events = state["observations"] if config["mode"] == "joint_shadow_forward" else request["events"]
        self.starting_cash = ZERO
        self.members = {key: Ledger() for key in config["members"]}
        self.terminal = {}
        # Older approvals saved the intent details on the disposition or the outstanding reservation.
        self.intents = {(row["member"], row["source_id"]):row for row in [*state["journal"], state["pending"]]
                        if row and row.get("order")}
        self.orders = {row["order"]["id"]:row["order"] for row in self.intents.values()}

    def event(self, row):
        if "event_index" not in row:
            return None
        index = row["event_index"]
        if type(index) is not int or not 0 <= index < len(self.events):
            raise ValueError("Invalid source event index")
        event = self.events[index]
        if event["id"] != row["source_id"]:
            raise ValueError("Journal decision points to a different source event")
        return event

    def cash(self):
        return self.starting_cash + sum((m.cash - m.allocated for m in self.members.values()), ZERO)

    def apply(self, row, event):
        kind = row["kind"]
        member_id = row.get("member")
        member = self.members[member_id] if member_id is not None else None
        if kind == "activation":
            self.starting_cash = number(self.request["starting_cash_usd"])
            for key, definition in self.config["members"].items():
                self.members[key].post("activated", {"budget":definition["budget_usd"]})
        elif kind == "approved":
            if any(m.pending for m in self.members.values()) or member is None or not event:
                raise ValueError("Reservation overlaps another intent or lacks attribution")
            if row.get("intent_id"):
                identity, reserve = row["intent_id"], row["reserve_usd"]
            else:
                saved = self.intents[(member_id,row["source_id"])]
                identity, reserve = saved["order"]["id"], saved["reserve_usd"]
            member.post(kind, dict(id=identity, reserve=reserve, side=event["side"], asset=event["asset"]))
            if number(reserve) > min(self.cash(), member.cash):
                raise ValueError("Reservation exceeds shared cash or the strategy allocation")
        elif kind == "matched" or kind in SUPPRESSED:
            order = row["order"]
            if member is None or member.pending.get(order["id"]) != (order["asset"],order["side"],number(row["reserve_usd"])):
                raise ValueError("Disposition does not match the attributed approved intent")
            if kind in SUPPRESSED:
                member.post("unsent_entry_suppressed", dict(intent_id=order["id"]))
            else:
                if self.cash() != number(row["cash_before_usd"]):
                    raise ValueError("Shared opening cash disagrees with the matched receipt")
                member.post(kind, dict(row, intent_id=order["id"]))
                if self.cash() != number(row["cash_after_usd"]):
                    raise ValueError("Shared closing cash disagrees with the matched receipt")
        elif kind == "modeled resolution":
            asset = event["asset"]
            payout = number(event["payout"])
            if asset in self.terminal or payout > 1:
                raise ValueError("Invalid terminal payout or duplicate resolution")
            self.terminal[asset] = payout
            for account in self.members.values():
                if asset in account.holdings:
                    value = account.holdings[asset].units * payout
                    account.post("modeled_resolution", dict(asset=asset, value=value, payout=event["payout"]))
        elif kind == "capital_return":
            member.post("modeled_capital_return", dict(asset=row["asset"], amount=row["returned_usd"]))
        elif kind == "settlement_disputed":
            returned = sum((m.holdings[row["asset"]].returned for m in self.members.values()
                            if row["asset"] in m.holdings), ZERO)
            if returned != number(row["restricted_return_usd"]):
                raise ValueError("Disputed capital does not match the attributed returns")
            for account in self.members.values():
                account.post(kind, row)
        elif not nonposting(row, event):
            raise ValueError("Unsupported financial journal entry")

    def snapshot(self):
        allocations = {}
        totals = {key: ZERO for key in (*FLOWS, "reserved_usd", "receivable_usd")}
        pending = 0
        for key, member in self.members.items():
            saved = member.snapshot()
            allocations[key] = dict(available_usd=saved["cash_usd"], **{k:saved[k] for k in (
                "reserved_usd", "receivable_usd", "pending_intents", "assets", *FLOWS)})
            allocations[key]["commitments"] = {identity:dict(asset=asset, side=side,
                requested_units=period_amount(number(self.orders[identity]["size"])), reserved_usd=period_amount(reserve))
                for identity,(asset,side,reserve) in member.pending.items()}
            for field in totals:
                totals[field] += Decimal(saved[field])
            pending += saved["pending_intents"]
        cash = self.cash()
        held = any(m.disputes for m in self.members.values())
        return dict(cash_usd=period_amount(cash), spendable_usd="0" if held else period_amount(cash-totals["reserved_usd"]),
                    pending_intents=pending, members=allocations, **{k:period_amount(v) for k,v in totals.items()})

    def check_current(self, state):
        if self.terminal != {asset:number(row["payout"]) for asset,row in state["terminal"].items()}:
            raise ValueError("Terminal payouts disagree with the saved account")
        if self.cash() != number(state["cash_usd"]) or sum(m.fees for m in self.members.values()) != number(state["fees_usd"]):
            raise ValueError("Shared cash or fees disagree with the saved account")
        for key, member in self.members.items():
            saved = state["members"][key]
            if (member.cash != number(saved["available_usd"]) or member.fees != number(saved["fees_usd"])
                    or member.holdings.keys() != saved["lots"].keys() or member.disputes != set(state.get("disputes", {}))):
                raise ValueError("Attributed balances disagree with the saved strategy")
            for asset, holding in member.holdings.items():
                lot = saved["lots"][asset]
                if (holding.units != number(lot["shares"]) or holding.purchase_cost != number(lot["cost_basis_usd"])
                        or holding.receivable != number(lot.get("receivable_usd", 0))
                        or bool(lot.get("settlement_disputed")) != (asset in member.disputes)
                        or (lot.get("returned_ms") is not None and
                            holding.returned != number(lot["settlement_shares"])*number(lot["payout"]))):
                    raise ValueError("Attributed holding disagrees with the saved lot")
            pending = state["pending"]
            expected = {} if not pending or pending["member"] != key else {
                pending["order"]["id"]:(pending["order"]["asset"],pending["order"]["side"],number(pending["reserve_usd"]))}
            if member.pending != expected:
                raise ValueError("Outstanding approval disagrees with the saved reservation")


def common(left, right):
    """Keep the values identical at every possible posting prefix of a historical boundary."""
    if isinstance(left, dict) and isinstance(right, dict):
        return {key:common(left.get(key), right.get(key)) for key in left.keys() | right.keys()}
    if isinstance(left,str) and isinstance(right,str) and left != right:
        try:
            if Decimal(left) == Decimal(right):
                return left
        except ArithmeticError:
            pass
    return left if left == right else None


def activity(opening, closing):
    def delta(a, b):
        return {k:period_amount(Decimal(b[k])-Decimal(a[k])) if a[k] is not None and b[k] is not None else None for k in FLOWS}
    return dict(delta(opening, closing), members={k:delta(a, closing["members"][k]) for k,a in opening["members"].items()})


def time_ranges(rows, start, as_of, forward):
    # Source receipt gives a lower bound for legacy forward actions. A subsequent dated
    # booking or this frozen read bounds them above. Never date a recovery at its original quote.
    ranges = []
    lower = start
    for row in rows:
        stamp = row.get("booked_ms")
        if stamp is None and not forward:
            stamp = max(lower, row["received_ms"])
        floor = stamp if stamp is not None else row["received_ms"]
        if type(floor) is not int or (stamp is not None and (floor < lower or floor > as_of)):
            raise ValueError("Journal clock contradicts the saved account chronology")
        lower = max(lower, floor)
        ranges.append([lower, stamp])
    upper = as_of
    for interval in reversed(ranges):
        if interval[1] is not None:
            upper = interval[1]
        interval[1] = upper
        if interval[0] > upper:
            raise ValueError("Journal time bounds contradict the recorded posting order")
    return ranges


def period_report(run, request, cfg, state, first, last, captured_ms):
    start, stop = bounds(first, last)
    forward = cfg["mode"] == "joint_shadow_forward"
    as_of = captured_ms if forward else state["clock_ms"]
    notes = []
    period = {"from":first, "through":last, "end_exclusive_ms":stop, "as_of_ms":as_of,
              "time_basis":"Forward journal booking time in UTC" if forward else "Simulated replay clock in UTC",
              "status":"reconciled", "limitations":notes, "opening":None, "closing":None,
              "activity":None, "decisions":[], "valuation":"Shares are unmarked. Purchase cost includes buy fees."}
    result = dict(shared_account_id=str(run), version=joint_shadow.state_version(state), mode=cfg["mode"],
                  member_names={key:m["name"] for key,m in cfg["members"].items()}, period=period,
                  policy={k:cfg.get(k) for k in ("engine","model_version","fee_model","settlement_model","snapshot_sha256")},
                  revisions=request["revisions"])
    if start > as_of:
        period["status"] = "incomplete"
        notes.append("The selected period begins after the available account clock.")
        return result
    if stop > as_of + 1:
        notes.append("The closing balance is as of the available account clock within the selected period.")
    try:
        if cfg.get("snapshot_sha256") != joint_shadow.snapshot_digest(request,cfg):
            raise ValueError("Frozen strategy inputs disagree with their recorded digest")
        revisions = request["revisions"]
        members = cfg["members"]
        if (len(revisions) != 2 or revisions.keys() != members.keys() or members.keys() != state["members"].keys()
                or any(type(rev) is not int or rev < 1 or members[key]["revision"] != rev
                       for key, rev in revisions.items())):
            raise ValueError("Strategy allocations disagree with the frozen revisions")
        ledger = SharedJournal(request, cfg, state)
        activation = request["start_ms"]
        rows = [dict(kind="activation", booked_ms=activation, received_ms=activation), *state["journal"]]
        intervals = time_ranges(rows, activation, as_of, forward)
        boundaries = (start, min(stop, as_of+1))
        projected = [None, None]
        ambiguous = False
        for seq in range(len(rows)+1):
            # Sequence is authoritative even when multiple actions share a millisecond.
            earliest = intervals[seq-1][0] if seq else -1
            latest_next = intervals[seq][1] if seq < len(rows) else as_of+1
            for i, boundary in enumerate(boundaries):
                if earliest < boundary <= latest_next:
                    snap = ledger.snapshot()
                    if projected[i] is None:
                        projected[i] = snap
                    else:
                        ambiguous = True
                        projected[i] = common(projected[i], snap)
            if seq == len(rows):
                break
            row = rows[seq]
            event = ledger.event(row)
            low, high = intervals[seq]
            if high >= start and low < stop:
                order = row.get("order", {})
                saved = ledger.intents.get((row.get("member"),row.get("source_id")), {}) if row["kind"] == "approved" else {}
                period["decisions"].append(dict(sequence=seq, kind=row["kind"], member=row.get("member"),
                    asset=row.get("asset") or order.get("asset") or (event or {}).get("asset"),
                    source_id=row.get("source_id"), occurred_ms=low if low == high else None,
                    earliest_ms=low, latest_ms=high, intent_id=row.get("intent_id") or order.get("id") or saved.get("order",{}).get("id"),
                    evidence=row, observation=event))
            ledger.apply(row, event)
        ledger.check_current(state)
        period["opening"], period["closing"] = projected
        period["activity"] = activity(*projected)
        if ambiguous:
            period["status"] = "incomplete"
            notes.append("A legacy forward record lacks its booking time. Boundary values that vary across possible postings are unknown.")
        elif any(row["occurred_ms"] is None for row in period["decisions"]):
            notes.append("Legacy forward decisions have bounded booking times. The recorded bounds place them within this period.")
    except (ValueError, KeyError, TypeError, ArithmeticError, IndexError, AttributeError) as exc:
        period.update(status="incomplete", opening=None, closing=None, activity=None)
        notes.append(f"Could not reconcile the saved shared journal: {exc}")
    return result


def report(run, first, last):
    validate_mode()
    bounds(first, last)
    with connect() as db:
        row = db.execute("SELECT request,config,state,floor(extract(epoch FROM statement_timestamp())*1000)::bigint "
                         "FROM shadow_shared_accounts WHERE id=%s", (run,)).fetchone()
    if row is None:
        raise ValueError("Shared account not found")
    request, config, state, captured = row
    return period_report(run, request, config, state, first, last, captured)
