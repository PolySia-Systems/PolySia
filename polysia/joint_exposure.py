"""Read the same open cost as joint admission. Event groups never authorize an order."""

from collections import defaultdict
from decimal import Decimal, localcontext
from fractions import Fraction
import re


def open_cost(lot):
    if not lot or Decimal(lot["shares"]) <= 0:
        return Fraction(0)
    return Fraction(lot["cost_basis_usd"]) * Fraction(lot["shares"]) / Fraction(lot["acquired_shares"])


def _sum(values):
    # Proportional costs have already been rounded once by Decimal. Preserve all their places.
    parts = list(values)
    if not parts:
        return Decimal(0)
    places = min(value.as_tuple().exponent for value in parts)
    with localcontext() as context:
        context.prec = max(value.adjusted() for value in parts) - places + len(str(len(parts))) + 1
        return sum(parts, Decimal(0))


def _positions(state, asset):
    return {key: amount for key, member in state["members"].items()
            if (amount := open_cost(member["lots"].get(asset))) > 0}


def held(state, asset):
    return sum(_positions(state, asset).values(), Fraction(0))


def _reported_cost(member, asset):
    # The wire retains the existing Decimal representation. Admission uses the ratio above.
    lot = member["lots"][asset]
    with localcontext() as context:
        context.prec = 28
        return Decimal(lot["cost_basis_usd"]) * Decimal(lot["shares"]) / Decimal(lot["acquired_shares"])


def exposure(request, config, state):
    """Combine the two members once per token. Only the next buy is a potential entry."""
    events = request.get("events", state.get("observations", []))
    invalid = set(state.get("invalid_observations", []))
    scopes = defaultdict(set)
    tokens = defaultdict(set)
    parents = defaultdict(set)
    assets = set()
    identified = set()
    incomplete = set()
    pending = state.get("pending")
    next_buy = None
    queue = config.get("schedule", state.get("queue", []))
    if not pending and state["cursor"] < len(queue):
        index, member = queue[state["cursor"]]
        event = events[index]
        terms = config["members"].get(member)
        if (index not in invalid and event["side"] == "BUY" and terms
                and event["leader"] == terms["leader"]):
            next_buy = event["asset"], member, terms["entry_usd"]

    def bind(asset, item, event_id=None):
        condition = item.get("condition")
        index = item.get("outcome_index")
        if not (isinstance(condition, str) and re.fullmatch("0x[0-9a-fA-F]{64}", condition)
                and type(index) is int and index in (0, 1)):
            return
        scope = condition.lower(), index
        tokens[scope].add(asset)
        scopes[asset].add(scope)
        if event_id:
            identified.add(asset)
            parents[scope[0]].add(event_id)

    leaders = {m["leader"] for m in config["members"].values()}
    for n, event in enumerate(events):
        if event["side"] not in ("BUY", "SELL"):
            continue
        asset = event["asset"]
        if n in invalid or event["leader"] not in leaders:
            incomplete.add(asset)
            continue
        assets.add(asset)
        bind(asset, event, event.get("event_id"))
    for member in state["members"].values():
        for asset, lot in member["lots"].items():
            if Decimal(lot["shares"]) > 0:
                assets.add(asset)
                bind(asset, lot)
    if pending:
        asset = pending["order"]["asset"]
        assets.add(asset)
        bind(asset, pending)

    groups = defaultdict(list)
    for asset in sorted(assets):
        scope = next(iter(scopes[asset])) if len(scopes[asset]) == 1 else None
        parent = None
        if (scope and len(tokens[scope]) == 1 and len(parents[scope[0]]) == 1
                and asset in identified and asset not in incomplete):
            parent = next(iter(parents[scope[0]]))
        order = pending if pending and pending["order"]["asset"] == asset else None
        proposal = next_buy if next_buy and next_buy[0] == asset else None
        positions = {key:_reported_cost(state["members"][key],asset) for key in _positions(state,asset)}
        groups[parent].append(dict(
            asset=asset, held_usd=format(_sum(positions.values()), "f"),
            held_by_member={key:format(amount, "f") for key, amount in positions.items()},
            reserved_usd=order["reserve_usd"] if order else "0",
            sale_shares=order["order"]["size"] if order and order["order"]["side"] == "SELL" else "0",
            proposed_usd=proposal[2] if proposal else "0", proposed_member=proposal[1] if proposal else None,
        ))
    def total(rows, field):
        return format(_sum(Decimal(r[field]) for r in rows), "f")

    return dict(
        source=("public" if "events" not in request else "recorded" if "recorded" in request else "supplied"),
        events=[dict(event_id=parent, outcomes=rows, held_usd=total(rows, "held_usd"),
                     reserved_usd=total(rows, "reserved_usd"), proposed_usd=total(rows, "proposed_usd"))
                for parent, rows in groups.items() if parent is not None],
        unlinked=groups.get(None, []), excluded=len(invalid),
    )
