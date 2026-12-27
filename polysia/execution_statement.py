"""Bounded read-side projections. Never infer a submission channel from a wallet event."""
from datetime import UTC
from decimal import Decimal
from hashlib import sha256
import json
from typing import Annotated, Literal

from pydantic import Field

from polysia.errors import Failure, WorkspaceError
from polysia.public_sdk import PolymarketError, RequestRejectedError
from polysia.value_types import Asset, Strict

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
    fee_rate_bps: Exact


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
        if not 0 < leg.price < 1 or size <= 0 or leg.fee_rate_bps < 0:
            reject()
        yield TradeLeg(trade=item.id, order=order, transaction=item.transaction_hash, role=item.trader_side,
                       state=item.status, asset=str(leg.asset_id), side=leg.side, price=exact(leg.price),
                       shares=exact(size), matched=stamp(item.matched_at), updated=stamp(item.updated_at),
                       fee_rate_bps=exact(leg.fee_rate_bps))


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
