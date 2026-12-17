"""Calendar projections of the shared Shadow journal. No balances are written by this reader."""

from decimal import Decimal

from polysia import joint_shadow
from polysia.foundation import connect, validate_mode
from polysia.shadow_period import Ledger, bounds, number, period_amount


FLOWS = ("buy_gross_usd", "sale_gross_usd", "fees_usd", "returned_usd")
SUPPRESSED = {"unsent_entry_suppressed", "unsent_buy_suppressed", "unsent_sell_suppressed"}
FINANCIAL_EFFECTS = {
    "activation": "activate",
    "approved": "reserve",
    "matched": "match",
    "modeled resolution": "resolve",
    "capital_return": "return",
    "settlement_disputed": "dispute",
    **dict.fromkeys(SUPPRESSED, "cancel"),
}
ZERO = Decimal(0)


class SharedJournal:
    def __init__(self, request, config, state):
        self.request = request
        self.config = config
        self.events = state["observations"] if config["mode"] == "joint_shadow_forward" else request["events"]
        self.starting_cash = ZERO
        self.members = {key: Ledger() for key in config["members"]}
        self.terminal = {}
        self.approvals = {}

    def event(self, row):
        if "event_index" not in row:
            return None
        index = row["event_index"]
        if type(index) is not int or not 0 <= index < len(self.events):
            raise ValueError("Invalid source event index")
        event = self.events[index]
        member = self.config["members"].get(row["member"])
        if (event["id"] != row["source_id"] or event["received_ms"] != row["received_ms"]
                or (row["member"] is not None and (not member or member["leader"] != event["leader"]))
                or ("asset" in row and row["asset"] != event["asset"])
                or ("side" in row and row["side"] != event["side"])):
            raise ValueError("Journal decision points to a different source event")
        return event

    def cash(self):
        return self.starting_cash + sum((m.cash - m.allocated for m in self.members.values()), ZERO)

    def apply(self, row, event):
        kind = row["kind"]
        effect = row["financial_effect"]
        if effect != FINANCIAL_EFFECTS.get(kind, "none"):
            raise ValueError("Unsupported financial journal entry")
        member_id = row["member"]
        member = self.members[member_id] if member_id is not None else None
        if kind == "activation":
            self.starting_cash = number(self.request["starting_cash_usd"])
            for key, definition in self.config["members"].items():
                self.members[key].post("activated", {"budget":definition.get("allocation_usd",definition["budget_usd"])})
        elif kind == "approved":
            if any(m.pending for m in self.members.values()) or member is None or not event:
                raise ValueError("Reservation overlaps another intent or lacks attribution")
            identity, reserve = row["intent_id"], row["reserve_usd"]
            if (not isinstance(identity, str) or not identity or identity in self.approvals
                    or row["asset"] != event["asset"] or row["side"] != event["side"]
                    or row["side"] not in ("BUY", "SELL")
                    or (number(reserve) <= ZERO if row["side"] == "BUY" else number(reserve) != ZERO)):
                raise ValueError("Invalid shared order approval")
            self.approvals[identity] = row
            member.post(kind, dict(id=identity, reserve=reserve, side=row["side"], asset=row["asset"], size=row["size"]))
            if number(reserve) > min(self.cash(), member.cash):
                raise ValueError("Reservation exceeds shared cash or the strategy allocation")
        elif kind == "matched" or kind in SUPPRESSED:
            order = row["order"]
            approval = self.approvals[order["id"]]
            disposition = (order["asset"], order["side"], number(row["reserve_usd"]), number(order["size"]))
            if (member is None or row["source_id"] != approval["source_id"] or member_id != approval["member"]
                    or member.pending.get(order["id"]) != disposition):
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
        elif event is None:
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
                requested_units=period_amount(units), reserved_usd=period_amount(reserve))
                for identity,(asset,side,reserve,units) in member.pending.items()}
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
            expected = {}
            if pending and pending["member"] == key:
                order = pending["order"]
                approval = self.approvals[order["id"]]
                if approval["source_id"] != pending["source_id"] or approval["member"] != key:
                    raise ValueError("Outstanding approval disagrees with the saved order")
                expected[order["id"]] = (order["asset"], order["side"], number(pending["reserve_usd"]), number(order["size"]))
            if member.pending != expected:
                raise ValueError("Outstanding approval disagrees with the saved reservation")


def activity(opening, closing):
    def delta(a, b):
        return {k:period_amount(Decimal(b[k])-Decimal(a[k])) if a[k] is not None and b[k] is not None else None for k in FLOWS}
    return dict(delta(opening, closing), members={k:delta(a, closing["members"][k]) for k,a in opening["members"].items()})


def period_report(run, request, cfg, state, first, last, captured_ms):
    start, stop = bounds(first, last)
    forward = cfg["mode"] == "joint_shadow_forward"
    as_of = captured_ms if forward else state["clock_ms"]
    notes = []
    period = {"from":first, "through":last, "end_exclusive_ms":stop, "as_of_ms":as_of,
              "exported_ms":captured_ms, "journal_through_seq":len(state["journal"]),
              "time_basis":"Forward journal booking time in UTC" if forward else "Simulated replay clock in UTC",
              "status":"reconciled", "limitations":notes, "opening":None, "closing":None,
              "activity":None, "decisions":[], "valuation":"Shares are unmarked. Purchase cost includes buy fees."}
    result = dict(shared_account_id=str(run), mode=cfg["mode"],
                  member_names={key:m["name"] for key,m in cfg["members"].items()}, period=period,
                  policy=dict(sale_notices_allowed=False if forward else cfg["sale_notices_allowed"],
                              **{k:cfg.get(k) for k in ("engine","evidence_model","fee_model","settlement_model","snapshot_sha256")}),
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
        before_activation = ledger.snapshot()
        ledger.apply(dict(kind="activation", financial_effect="activate", member=None), None)
        opening = closing = None
        if start <= activation:
            opening = before_activation
        if stop <= activation:
            closing = before_activation
        previous = activation
        for seq, row in enumerate(state["journal"], 1):
            if type(row["received_ms"]) is not int or row["received_ms"] <= 0:
                raise ValueError("Invalid journal receipt time")
            booked = row["booked_ms"]
            if type(booked) is not int or not previous <= booked <= as_of:
                raise ValueError("Journal clock contradicts the saved account chronology")
            previous = booked
            if opening is None and booked >= start:
                opening = ledger.snapshot()
            if closing is None and booked >= stop:
                closing = ledger.snapshot()
            event = ledger.event(row)
            if start <= booked < stop:
                order = row.get("order", {})
                period["decisions"].append(dict(sequence=seq, kind=row["kind"], member=row["member"],
                    asset=row.get("asset") or order.get("asset") or (event or {}).get("asset"),
                    source_id=row.get("source_id"), occurred_ms=booked,
                    intent_id=row.get("intent_id") or order.get("id"), evidence=row, observation=event))
            ledger.apply(row, event)
        ledger.check_current(state)
        if opening is None:
            opening = ledger.snapshot()
        if closing is None:
            closing = ledger.snapshot()
        period["opening"], period["closing"] = opening, closing
        period["activity"] = activity(opening, closing)
    except (ValueError, KeyError, TypeError, ArithmeticError, IndexError, AttributeError) as exc:
        period.update(status="incomplete", opening=None, closing=None, activity=None, decisions=[])
        notes.append(f"Could not reconcile the saved shared journal: {exc}")
    return result


def report(run, first, last):
    validate_mode()
    bounds(first, last)
    with connect() as db:
        row = db.execute("SELECT request,config,state,floor(extract(epoch FROM statement_timestamp())*1000)::bigint "
                         "FROM shadow_shared_accounts WHERE id=%s", (run,)).fetchone()
        if row is None:
            raise joint_shadow.SharedAccountMissing("Shared account not found")
        request, config, state, captured = row
        version = joint_shadow.state_version(db, run, state)
    return dict(period_report(run, request, config, state, first, last, captured), version=version)
