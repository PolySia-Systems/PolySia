"""Bounded input contract and deterministic schedule for a joint Shadow replay."""

from decimal import Decimal
from uuid import UUID

from polysia.strategy_policy import EXIT_ON_LATER_SALE, HOLD_TO_RESOLUTION, protective, fragment_ids, source_terms
from polysia.public_identity import market_facts
from polysia.pricing import number, timestamp
from polysia.shadow_evidence import RecordedTape, SaleNoticeObservation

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
    deliveries = events if type(events) is RecordedTape else RecordedTape(events)
    unique, snapshots = {}, {}
    for delivery in deliveries:
        event = delivery.wire()
        # A partial notice is never an actionable sale. Freeze its only possible
        # policy in the digest and verify it against the actual members at creation.
        if isinstance(delivery, SaleNoticeObservation):
            event["sale_policy"] = HOLD_TO_RESOLUTION
        book = event.get("book")
        if book is not None:
            identity = (event["asset"], book["source_ms"])
            facts = tuple(Decimal(book[f]) if book.get(f) is not None else None for f in BOOK_FACTS)
            if snapshots.setdefault(identity, facts) != facts:
                raise ValueError("Conflicting depth or market rules for the same book snapshot")
        identity = (event["leader"], event["id"])
        if market_facts(unique.setdefault(identity, event)) != market_facts(event):
            raise ValueError("Conflicting source observation identity")
    ordered = sorted(unique.values(), key=lambda e: (e["received_ms"], e["leader"], e["id"]))
    # A transport redelivery cannot grant new liquidity or choose a more convenient clock.
    actions, fragments = [], {}
    for event in ordered:
        ids = fragment_ids(event)
        if ids:
            source_terms(event)
            terms = {key:value for key,value in market_facts(event).items()
                     if key not in ("id","received_ms","activity_arrival_ms","book","fragments")}
            terms["fragments"] = {f["id"]:(f["source_ms"], Decimal(f["price"]), Decimal(f["shares"]))
                                  for f in event["fragments"]}
            keys = [(event["leader"], key) for key in ids]
            if any(key in fragments for key in keys):
                if not all(fragments.get(key)==terms for key in keys):
                    raise ValueError("Overlapping or conflicting source fragments")
                continue
            fragments.update(dict.fromkeys(keys,terms))
        actions.append(event)
    return dict(revisions=revisions, starting_cash_usd=f"{capital:.2f}", start_ms=timestamp(start_ms), events=actions)


def current_book(events, asset, when):
    """Books have their own receive clock. A later source event may carry an already received quote."""
    arrived = (e["book"] for e in events if e["asset"] == asset and e.get("book")
               and e["book"]["source_ms"] <= e["book"]["received_ms"] <= when)
    # A redelivery of immutable market facts does not refresh their age or replenish depth.
    return max(arrived, key=lambda b: (b["source_ms"], -b["received_ms"]), default=None)


def schedule(request, members):
    claims = []
    sale_model = any(m["policy"] == EXIT_ON_LATER_SALE or protective(m.get("rules")) for m in members.values())
    for index, event in enumerate(request["events"]):
        if event["leader"] not in {m["leader"] for m in members.values()}:
            raise ValueError("Replay observation leader is outside the saved drafts")
        watchers = [k for k,m in members.items() if m["leader"] == event["leader"] and protective(m.get("rules"))]
        if event["side"] == "TICK" and watchers:
            recipients = watchers
        elif event["side"] == "BUY" or (sale_model and event["side"] == "SELL"):
            recipients = [key for key, m in members.items() if m["leader"] == event["leader"]]
        else:
            recipients = [""]
        for key in recipients:
            rank = ({"BUY": 2, "SELL": 1}.get(event["side"], 0) if sale_model else bool(key))
            claims.append((event["received_ms"], rank, key, event["leader"], event["id"], index))
    return [[index, key] for _, _, key, _, _, index in sorted(claims)]
