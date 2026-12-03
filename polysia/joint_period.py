"""Calendar projections of the shared Shadow journal. No balances are written by this reader."""

from decimal import Decimal

from polysia import joint_shadow
from polysia.foundation import connect, validate_mode
from polysia.shadow_period import Ledger, bounds, number


FLOWS = ("buy_gross_usd", "sale_gross_usd", "fees_usd", "returned_usd")
SUPPRESSED = {"unsent_entry_suppressed", "unsent_buy_suppressed", "unsent_sell_suppressed"}
ZERO = Decimal(0)


class SharedJournal:
    def __init__(self, request, config, state):
        self.request = request
        self.config = config
        self.events = state["observations"] if config["mode"] == "joint_shadow_forward" else request["events"]
        self.starting_cash = ZERO
        self.members = {key: Ledger() for key in config["members"]}
        # Older approvals saved the intent details on the disposition or the outstanding reservation.
        self.intents = {(row["member"], row["source_id"]):row for row in [*state["journal"], state["pending"]]
                        if row and row.get("order")}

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
            for account in self.members.values():
                asset = event["asset"]
                if asset in account.holdings:
                    value = account.holdings[asset].units * number(event["payout"])
                    account.post("modeled_resolution", dict(asset=asset, value=value, payout=event["payout"]))
        elif kind == "capital_return":
            member.post("modeled_capital_return", dict(asset=row["asset"], amount=row["returned_usd"]))
        elif kind == "settlement_disputed":
            for account in self.members.values():
                account.post(kind, row)
        elif event is None or row.get("financial_effect") not in (None, "none"):
            raise ValueError("Unsupported financial journal entry")

    def snapshot(self):
        allocations = {}
        totals = {key: ZERO for key in (*FLOWS, "reserved_usd", "receivable_usd")}
        pending = 0
        for key, member in self.members.items():
            saved = member.snapshot()
            allocations[key] = dict(available_usd=saved["cash_usd"], **{k:saved[k] for k in (
                "reserved_usd", "receivable_usd", "pending_intents", "assets", *FLOWS)})
            for field in totals:
                totals[field] += Decimal(saved[field])
            pending += saved["pending_intents"]
        cash = self.cash()
        held = any(m.disputes for m in self.members.values())
        return dict(cash_usd=str(cash), spendable_usd="0" if held else str(cash-totals["reserved_usd"]),
                    pending_intents=pending, members=allocations, **{k:str(v) for k,v in totals.items()})

    def check_current(self, state):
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
                        or holding.receivable != number(lot.get("receivable_usd", 0))):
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
        return {k:str(Decimal(b[k])-Decimal(a[k])) if a[k] is not None and b[k] is not None else None for k in FLOWS}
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
    result = dict(joint_replay=str(run), version=joint_shadow.state_version(state), mode=cfg["mode"],
                  member_names={key:m["name"] for key,m in cfg["members"].items()}, period=period)
    if start > as_of:
        period["status"] = "incomplete"
        notes.append("The selected period begins after the available account clock.")
        return result
    if stop > as_of + 1:
        notes.append("The closing balance is as of the available account clock within the selected period.")
    try:
        if cfg.get("snapshot_sha256") != joint_shadow.snapshot_digest(request,cfg):
            raise ValueError("Frozen strategy inputs disagree with their recorded digest")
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
            ledger.apply(row, event)
            low, high = intervals[seq]
            if high >= start and low < stop:
                order = row.get("order", {})
                saved = ledger.intents.get((row.get("member"),row.get("source_id")), {}) if row["kind"] == "approved" else {}
                period["decisions"].append(dict(sequence=seq, kind=row["kind"], member=row.get("member"),
                    asset=row.get("asset") or order.get("asset") or (event or {}).get("asset"),
                    source_id=row.get("source_id"), occurred_ms=low if low == high else None,
                    earliest_ms=low, latest_ms=high, intent_id=row.get("intent_id") or order.get("id") or saved.get("order",{}).get("id"),
                    evidence=row, observation=event))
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
        row = db.execute("SELECT request,config,state,(extract(epoch FROM statement_timestamp())*1000)::bigint "
                         "FROM shadow_joint_replays WHERE id=%s", (run,)).fetchone()
    if row is None:
        raise ValueError("Shared account not found")
    request, config, state, captured = row
    return period_report(run, request, config, state, first, last, captured)
