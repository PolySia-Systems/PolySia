"""Bounded input contract and deterministic schedule for a joint Shadow replay."""

from decimal import Decimal
import re
from uuid import UUID

from polysia.strategy_policy import EXIT_ON_LATER_SALE
from polysia.shadow_cycle import number, timestamp

MAX_EVENTS = 64
PRIORITY = ("Earliest receiver timestamp first. At equal receipt time, terminal evidence and clock "
            "precede buys, then ascending saved draft UUID, leader and source ID.")
SALE_PRIORITY = ("Earliest receiver timestamp first. At equal receipt time, settlement precedes sales, "
                 "then entries. Ties use ascending draft UUID, wallet and source ID.")
BOOK_FACTS = ("bid", "ask", "bid_size", "ask_size", "minimum", "tick")


def canonical_revisions(drafts):
    if len(drafts) != 2 or any(type(rev) is not int or rev < 1 for _, rev in drafts):
        raise ValueError("Select exactly two saved draft revisions")
    revisions = {str(UUID(str(key))): rev for key, rev in drafts}
    if len(revisions) != 2:
        raise ValueError("Select two distinct saved drafts")
    return revisions


def canonical_request(drafts, cash, start_ms, events):
    revisions = canonical_revisions(drafts)
    capital = number(cash, maximum=Decimal(1000000), places=2)
    if not isinstance(events, list) or not 1 <= len(events) <= MAX_EVENTS:
        raise ValueError("Supply 1 to 64 recorded observations")
    unique, snapshots = {}, {}
    for event in events:
        if not isinstance(event, dict):
            raise ValueError("Expected a replay observation")
        side = event.get("side")
        if side not in ("BUY", "SELL", "RESOLVE", "TICK"):
            raise ValueError("Unsupported replay action")
        for field, pattern in (("id", r"[a-zA-Z0-9_.:-]{1,220}"), ("asset", r"[a-zA-Z0-9_-]{1,85}"),
                               ("leader", r"0x[0-9a-f]{40}")):
            if not isinstance(event.get(field), str) or not re.fullmatch(pattern, event[field]):
                raise ValueError(f"Invalid observation {field}")
        for field in ("received_ms", "source_ms"):
            timestamp(event[field])
        if side == "RESOLVE":
            number(event["payout"], maximum=Decimal(1), places=6, zero=True)
        if side == "BUY":
            number(event["price"], maximum=Decimal(1))
            number(event["shares"])
        book = event.get("book")
        if book is not None:
            for field in ("received_ms", "source_ms"):
                timestamp(book[field])
            for field in BOOK_FACTS:
                if field in ("bid", "ask", "bid_size", "ask_size") and book.get(field) is None:
                    continue
                if field in ("bid", "ask", "tick"):
                    number(book[field], maximum=Decimal(1), places=4)
                else:
                    number(book[field], places=2, zero=field != "minimum")
            identity = (event["asset"], book["source_ms"])
            facts = tuple(Decimal(book[f]) if book.get(f) is not None else None for f in BOOK_FACTS)
            if any((book.get(f) is None) != (book.get(f + "_size") is None) for f in ("bid", "ask")):
                raise ValueError("Incomplete price and size in book snapshot")
            if snapshots.setdefault(identity, facts) != facts:
                raise ValueError("Conflicting depth or market rules for the same book snapshot")
        identity = (event["leader"], event["id"])
        if unique.setdefault(identity, event) != event:
            raise ValueError("Conflicting source observation identity")
    ordered = sorted(unique.values(), key=lambda e: (e["received_ms"], e["leader"], e["id"]))
    return dict(revisions=revisions, starting_cash_usd=f"{capital:.2f}", start_ms=timestamp(start_ms), events=ordered)


def current_book(events, asset, when):
    """Books have their own receive clock. A later source event may carry an already received quote."""
    arrived = (e["book"] for e in events if e["asset"] == asset and e.get("book")
               and e["book"]["source_ms"] <= e["book"]["received_ms"] <= when)
    # A redelivery of immutable market facts does not refresh their age or replenish depth.
    return max(arrived, key=lambda b: (b["source_ms"], -b["received_ms"]), default=None)


def schedule(request, members):
    claims = []
    sale_model = any(m["policy"] == EXIT_ON_LATER_SALE for m in members.values())
    for index, event in enumerate(request["events"]):
        if event["leader"] not in {m["leader"] for m in members.values()}:
            raise ValueError("Replay observation leader is outside the saved drafts")
        if event["side"] == "BUY" or (sale_model and event["side"] == "SELL"):
            recipients = [key for key, m in members.items() if m["leader"] == event["leader"]]
        else:
            recipients = [""]
        for key in recipients:
            rank = ({"BUY": 2, "SELL": 1}.get(event["side"], 0) if sale_model else bool(key))
            claims.append((event["received_ms"], rank, key, event["leader"], event["id"], index))
    return [[index, key] for _, _, key, _, _, index in sorted(claims)]
