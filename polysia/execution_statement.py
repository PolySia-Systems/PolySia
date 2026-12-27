"""Bounded read-side projections. Never infer a submission channel from a wallet event."""
from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal
from hashlib import sha256
import json
from typing import Annotated, Literal

from pydantic import Field, ValidationError

from polysia.errors import Failure, WorkspaceError
from polysia.public_sdk import PolymarketError, RequestRejectedError, activity_pages
from polysia.lifetime import instance_stamp
from polysia.strategy_terms import terms_id
from polysia.value_types import Address, Asset, Identifier, SavedRevision, Strict

Text = Annotated[str, Field(min_length=1, max_length=512)]
Instant = Annotated[str, Field(json_schema_extra={"format": "date-time"})]
Exact = Annotated[str, Field(pattern=r"^-?[0-9]{1,20}(?:\.[0-9]{1,18})?$")]


class PositionLine(Strict):
    asset: Asset
    condition: Text
    market: Text | None
    outcome: Text | None
    state: Literal["OPEN", "REDEEMABLE", "CLOSED"]
    shares: Exact
    average: Exact
    entry_cost: Exact
    entry_fees: Exact
    current_value: Exact
    mark: Exact
    realized: Exact
    unrealized: Exact
    archived: bool


class Movement(Strict):
    reference: Annotated[str, Field(pattern="^[0-9a-f]{64}$")]
    transaction: Text
    occurred: Instant
    kind: Text
    market: Text | None
    condition: Text | None
    asset: Asset | None
    outcome: Text | None
    side: Literal["BUY", "SELL"] | None
    amount_usdc: Exact | None
    shares: Exact | None
    price: Exact | None


class Revision(Strict):
    observed: Instant
    prior: Movement
    current: Movement


class Coverage(Strict):
    through: Instant
    reason: Literal["terminal", "continuing", "interrupted", "ambiguous", "capacity"]
    changes: Annotated[list[Revision], Field(max_length=32)]


class Checkpoint(Strict):
    """Private projection for one wallet. Never store authorization or the raw provider page."""
    wallet: Address
    start: int
    end: int
    rows: Annotated[list[Movement], Field(max_length=800)]
    changes: Annotated[list[Revision], Field(max_length=32)]
    cursor: Annotated[str, Field(min_length=1, max_length=4096)] | None
    pending: Annotated[list[str], Field(max_length=800)]
    visited: Annotated[list[str], Field(max_length=128)]


def epoch(value):
    instant = datetime.fromisoformat(value)
    if instant.tzinfo is None:
        reject()
    return int(instant.timestamp())


async def catch_up(client, wallet, previous, observed, check):
    """Use a fixed UTC window through every continuation and overlap the next refresh by one day."""
    now = epoch(observed)
    if previous:
        if previous.wallet != wallet or previous.end > now:
            reject()
        state = previous.model_copy(deep=True)
        if not state.cursor:
            state.start, state.end = max(1, state.end - 86400), now
            state.pending, state.visited = [], []
    else:
        state = Checkpoint(wallet=wallet, start=1, end=now, rows=[], changes=[], cursor=None,
                           pending=[], visited=[])
    rows = {r.reference: r for r in state.rows}
    if (len(rows) != len(state.rows) or not 1 <= state.start <= state.end
            or not set(state.pending) <= rows.keys()):
        reject()
    pages = activity_pages(client, wallet, state.start, state.end, state.cursor)
    progress = "interrupted"
    saved = previous
    try:
        async for page in pages:
            check()
            if page.limit_reached:
                progress = "capacity"
                break
            for item in page.items:
                if not item.wallet or item.wallet.lower() != wallet:
                    reject()
                row = movement(item)
                if (not row or row.reference in state.pending
                        or not state.start <= epoch(row.occurred) <= state.end):
                    progress = "ambiguous"
                    break
                prior = rows.get(row.reference)
                if prior and prior != row:
                    if len(state.changes) == 32 or prior.occurred != row.occurred:
                        progress = "ambiguous"
                        break
                    state.changes.append(Revision(observed=observed, prior=prior, current=row))
                if not prior and len(rows) == 800:
                    progress = "capacity"
                    break
                rows[row.reference] = row
                state.pending.append(row.reference)
            if progress != "interrupted":
                break
            state.rows = sorted(rows.values(), key=lambda item: epoch(item.occurred), reverse=True)
            if not page.has_more:
                if page.next_cursor is not None or any(
                        epoch(r.occurred) >= state.start and r.reference not in state.pending for r in state.rows):
                    progress = "ambiguous"
                    break
                state.cursor, state.pending, state.visited = None, [], []
                saved, progress = state, "terminal"
                break
            cursor = page.next_cursor
            if not cursor or len(cursor) > 4096 or not cursor.isprintable():
                progress = "ambiguous"
                break
            key = sha256(cursor.encode()).hexdigest()
            if key in state.visited or len(state.visited) >= 128:
                progress = "ambiguous"
                break
            state.visited.append(key)
            state.cursor = cursor
            saved = state.model_copy(deep=True)
            if len(state.visited) % 4 == 0:
                progress = "continuing"
                break
    except RequestRejectedError as error:
        if error.status in (401,403):
            raise
        if error.status == 400 and previous and previous.cursor:
            # Retain known rows. Discard the invalid cursor and request full coverage again.
            saved = previous.model_copy(update={"cursor": None, "pending": [], "visited": [], "start": 1, "end": 1})
    except (TimeoutError, ConnectionError, PolymarketError):
        pass
    end = saved.end if saved and saved.end > 1 else state.end
    if (progress == "terminal" and previous and not previous.cursor and previous.end > 1
            and now - previous.end < 3600 and saved.rows == previous.rows):
        # A quiet refresh need not rewrite the snapshot. The next overlap starts from durable progress.
        saved = previous
    return saved, Coverage(through=datetime.fromtimestamp(end, UTC).isoformat(),
                           reason=progress, changes=saved.changes if saved else [])


class CopyLink(Strict):
    origin: Literal["copy"]
    intent: Identifier
    draft: Identifier
    revision: SavedRevision
    leader: Address
    occurrence: Text
    run: Identifier
    fee: Exact


class ManualLink(Strict):
    origin: Literal["manual"]
    intent: Identifier
    instruction: Identifier
    fee: Exact


class TradeLeg(Strict):
    trade: Text
    order: Text
    transaction: Text | None
    role: Literal["MAKER", "TAKER"]
    state: Text
    asset: Asset
    side: Literal["BUY", "SELL"]
    price: Exact
    shares: Exact
    matched: Instant
    updated: Instant
    fee_rate_bps: Exact | None
    receipt: CopyLink | ManualLink | None = None


def receipt_for(leg, wallet, lifetime, evidence):
    """Only a unique settled posting and a matching original submission can name an origin."""
    if leg.state != "CONFIRMED" or len(evidence) != 1:
        return None
    identity, approved, events = evidence[0]
    try:
        subject, order = approved["subject"], approved["order"]
        if (approved["environment"] != "provider" or approved["wallet"] != wallet
                or subject["lifetime"] != lifetime or subject["wallet"] != wallet
                or order["id"] != identity or order["asset"] != leg.asset or order["side"] != leg.side):
            return None
        review, dispatch, settlement = events
        if (review["review"] != instance_stamp(lifetime, "provider-entry-v1", wallet, approved)
                or dispatch["client_id"] != identity or dispatch["generation"] != approved["generation"]
                or dispatch["grant_revision"] != approved["grant_revision"]
                or dispatch["signed"] != order["signed"] or dispatch["session"] != subject["session"]
                or settlement["kind"] != "settled" or settlement["side"] != leg.side
                or settlement["venue_order"] != leg.order or settlement["trade"] != leg.trade
                or Decimal(settlement["quantity"]) != Decimal(leg.shares)
                or Decimal(settlement["price"]) != Decimal(leg.price)):
            return None
        fee = Decimal(settlement["fee"])
        gross = Decimal(leg.shares)*Decimal(leg.price)
        if fee < 0 or Decimal(settlement["cost"]) != (gross+fee if leg.side == "BUY" else gross-fee):
            return None
        action = approved["source_action"]
        if approved["origin"] == "manual":
            instruction = approved["instruction"]
            if (instruction["id"] == action and instruction["wallet"] == wallet
                    and "draft" not in approved and "signal" not in approved["venue"]):
                return ManualLink(origin="manual", intent=identity, instruction=action, fee=exact(fee))
        elif approved["origin"] == "copy":
            draft, signal = approved["terms"], approved["venue"]["signal"]
            if (signal["id"] == action and signal["leader"] == draft["address"]
                    and draft["id"] == approved["draft"] and draft["revision"] == approved["revision"]
                    and terms_id(draft) == approved["terms_id"]):
                return CopyLink(origin="copy", intent=identity, draft=draft["id"], revision=draft["revision"],
                                leader=draft["address"], occurrence=action, run=approved["run"], fee=exact(fee))
    except (KeyError, TypeError, ValueError, ArithmeticError, ValidationError, WorkspaceError):
        return None


def trace(db, wallet, lifetime, trades):
    if not trades:
        return
    keys = list({line.order for line in trades})
    # One snapshot. Ignore ambiguous, disputed or superseded legs, including a later void.
    rows = db.execute("""
        SELECT i.id::text, i.approved, a.evidence, d.evidence, f.evidence
        FROM execution_intents i
        JOIN execution_events a ON a.intent=i.id AND a.wallet=i.wallet AND a.reference='approved:'||i.id::text
        JOIN execution_events d ON d.intent=i.id AND d.wallet=i.wallet AND d.reference='dispatch:'||i.id::text
        JOIN execution_events f ON f.intent=i.id AND f.wallet=i.wallet AND f.evidence->>'kind'='settled'
        WHERE i.wallet=%s AND i.approved#>>'{subject,lifetime}'=%s AND i.status='closed'
          AND i.approved->>'environment'='provider' AND f.evidence->>'venue_order'=ANY(%s)
          AND a.seq<d.seq AND d.seq<f.seq
          AND EXISTS (SELECT FROM execution_events o WHERE o.intent=i.id AND o.wallet=i.wallet
            AND o.seq>d.seq AND o.evidence->>'kind'='order' AND o.evidence->>'terminal'='true'
            AND o.evidence->>'venue_order'=f.evidence->>'venue_order')
          AND NOT EXISTS (SELECT FROM execution_events n WHERE n.intent=i.id AND n.seq>f.seq
            AND n.evidence->>'trade'=f.evidence->>'trade'
            AND n.evidence->>'kind' IN ('void','fill','settled'))
    """, (wallet, lifetime, keys))
    indexed = defaultdict(list)
    for identity, approved, review, dispatch, settlement in rows:
        indexed[settlement["venue_order"], settlement["trade"]].append(
            (identity, approved, [review, dispatch, settlement]))
    for line in trades:
        line.receipt = receipt_for(line, wallet, lifetime, indexed[line.order, line.trade])


def reject():
    raise WorkspaceError(Failure.CONFLICT, "The statement could not be tied to the selected wallet.")


def exact(value: Decimal):
    if not value.is_finite() or abs(value) >= 10**20 or value.as_tuple().exponent < -18:
        raise WorkspaceError(Failure.UNAVAILABLE, "Unverified statement units.")
    return format(value, "f")


def stamp(value):
    if value.tzinfo is None:
        reject()
    return value.astimezone(UTC).isoformat()


def position(item):
    if item.current_size < 0:
        reject()
    return PositionLine(asset=str(item.asset_id), condition=str(item.condition_id), market=item.title,
                        outcome=item.outcome, state=item.status, shares=exact(item.current_size),
                        average=exact(item.avg_price), mark=exact(item.current_price),
                        entry_cost=exact(item.entry_cost_usdc), entry_fees=exact(item.entry_fees_usdc),
                        current_value=exact(item.current_value),
                        realized=exact(item.realized_pnl), unrealized=exact(item.unrealized_pnl),
                        archived=item.archived)


def movement(item):
    # The activity feed has no order ID or log index. A collision is a gap,
    # never evidence that two similar legs are one fill.
    def amount(name):
        value = getattr(item, name, None)
        return None if value is None else exact(value)

    if not item.timestamp or not item.transaction_hash or hasattr(item, "raw"):
        return None
    kind = str(item.type)
    asset = getattr(item, "asset_id", None)
    side = getattr(item, "side", None)
    condition = getattr(item, "condition_id", None)
    identity = (item.wallet.lower(), item.transaction_hash.lower(), kind, condition, asset, side)
    return Movement(reference=sha256(json.dumps(identity, default=str).encode()).hexdigest(),
                    occurred=stamp(item.timestamp), transaction=item.transaction_hash, kind=kind,
                    market=getattr(item, "title", None), condition=condition,
                    asset=str(asset) if asset is not None else None, side=side,
                    outcome=getattr(item, "outcome", None), amount_usdc=amount("amount"),
                    shares=amount("shares"), price=amount("price"))


def legs(item, grant):
    if item.trader_side == "TAKER":
        if item.owner != grant.credentials.key or item.maker_address.lower() != grant.wallet:
            reject()
        rows = [(item.taker_order_id, item, item.size)]
    else:
        rows = [(leg.order_id, leg, leg.matched_amount) for leg in item.maker_orders
                if leg.maker_address.lower() == grant.wallet and leg.owner == grant.credentials.key]
        if not rows:
            reject()
    for order, leg, size in rows:
        rate = leg.fee_rate_bps
        if not 0 < leg.price < 1 or size <= 0 or (rate is not None and rate < 0):
            reject()
        yield TradeLeg(trade=item.id, order=order, transaction=item.transaction_hash, role=item.trader_side,
                       state=item.status, asset=str(leg.asset_id), side=leg.side, price=exact(leg.price),
                       shares=exact(size), matched=stamp(item.matched_at), updated=stamp(item.updated_at),
                       fee_rate_bps=exact(rate) if rate is not None else None)


async def collect(pages, check, project, identity, limit):
    rows, seen, gaps = {}, set(), False
    try:
        async for page in pages:
            check()
            if page.limit_reached:
                return list(rows.values()), False
            for item in page.items:
                for line in project(item):
                    if line is None or identity(line) in rows:
                        gaps = True
                        continue
                    if len(rows) == limit:
                        return list(rows.values()), False
                    rows[identity(line)] = line
            if not page.has_more:
                return list(rows.values()), not gaps and page.next_cursor is None
            if not page.next_cursor or page.next_cursor in seen or len(seen) >= 7:
                break
            seen.add(page.next_cursor)
    except RequestRejectedError as error:
        if error.status in (401, 403):
            raise
    except (TimeoutError, ConnectionError, PolymarketError):
        pass
    return list(rows.values()), False


async def wallet_pages(pages, check, wallet, *, positions=False):
    def checked(item):
        if not item.wallet or item.wallet.lower() != wallet:
            reject()
        yield position(item) if positions else movement(item)

    return await collect(pages, check, checked,
                         lambda row: row.asset if positions else row.reference, 100 if positions else 800)
