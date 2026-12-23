"""Translate a bounded local recording into existing custody and Independent Replay inputs.

The recorder supplies raw SDK activity, observed books and exchange receipts.
Public samples can contradict those facts. They never certify missing coverage.
"""

from collections import Counter, defaultdict
from datetime import datetime
from decimal import Decimal
from functools import cached_property
import json
import os
from pathlib import Path
from typing import Annotated, Literal

from polymarket.models.data.activity import TradeActivity
from pydantic import Field

from polysia import discovery_measures as amounts, discovery_sample as sample
from polysia.discovery_copy import micro
from polysia.discovery_cost import Timing
from polysia.errors import WorkspaceError, decode
from polysia.pricing import MAX_DELAY_MS, milliseconds
from polysia.public_identity import (
    EVENT_ID_PATTERN,
    binary_payouts,
    condition_key,
    decimal_text,
    public_trade_key,
    token_id,
)
from polysia.research import Address, Asset, Strict
from polysia.shadow_evidence import MarketInterval, MAX_EVENTS, Payout, ShadowBook, validate_replay
from polysia.shadow_period import DAY
from polysia.shadow_store import SETTLEMENT_MS

DELAY_MS = 1000
MAX_INPUT = 1048576
MAX_TAPE = 262144
type Hash = Annotated[str, Field(pattern=r"^0x[0-9a-f]{64}$")]


class Receipt(Strict):
    transaction: Hash
    order: Hash
    ordinal: amounts.Count
    wallet: Address
    asset: Asset
    side: Literal["BUY", "SELL"]
    role: Literal["maker", "taker"]
    quantity: amounts.Units
    principal: amounts.Units
    fee: amounts.Units
    rebate: amounts.Units
    transfers: Annotated[list[amounts.Micro], Field(min_length=1, max_length=16)]

    @property
    def log(self):
        return self.transaction, self.ordinal


class Trade(Strict):
    activity: dict
    received_ms: amounts.Millis
    order: Hash
    receipt: amounts.Evidence[Receipt] = None
    before: amounts.Evidence[ShadowBook] = None
    execution: amounts.Evidence[ShadowBook] = None
    delayed: amounts.Evidence[ShadowBook] = None


class Resolution(Strict):
    source_ms: amounts.Millis
    received_ms: amounts.Millis
    payouts: amounts.Pair[Payout]
    status: Literal["resolved"]
    disputed: Literal[False]


class Instrument(Strict):
    condition: amounts.Condition
    outcomes: amounts.Pair[Asset]
    opening: amounts.Pair[amounts.Units] | None
    closing: amounts.Pair[amounts.Units] | None
    event_id: Annotated[str, Field(pattern=EVENT_ID_PATTERN)]
    tags: Annotated[list[amounts.Key], Field(max_length=32)]
    market: amounts.Evidence[MarketInterval] = None
    resolution: amounts.Evidence[Resolution] = None
    trades: Annotated[list[Trade], Field(min_length=1, max_length=64)]


class Recording(Strict):
    address: Address
    complete: bool
    markets: Annotated[list[Instrument], Field(min_length=1, max_length=64)]


class Batch(Strict):
    method: Literal["predictions-recording.v1"]
    start_ms: amounts.Millis
    end_ms: amounts.Millis
    known_ms: amounts.Millis
    timing: amounts.Evidence[Timing] = None
    wallets: Annotated[list[dict], Field(min_length=1, max_length=24)]

    @cached_property
    def sources(self):
        sources = {}
        for wallet in self.wallets:
            if not isinstance(wallet.get("address"), str):
                continue
            address = wallet["address"].lower()
            try:
                sources[address] = None if address in sources else Recording.model_validate(wallet)
            except ValueError:
                sources[address] = None
        return sources

    @cached_property
    def conflicts(self):
        """Orders can have partial fills. A transaction log can fund only one fill in the entire batch."""
        bindings, seen = {}, set()
        orders, logs = set(), set()
        for source in self.sources.values():
            if not source:
                continue
            for market in source.markets:
                for trade in market.trades:
                    r = trade.receipt
                    if not r or r.order != trade.order or r.wallet != source.address:
                        continue
                    key = (source.address, r.asset, r.side)
                    if bindings.setdefault(r.order, key) != key:
                        orders.add(r.order)
                    if r.log in seen:
                        logs.add(r.log)
                    seen.add(r.log)
        return orders, logs


def read_batch(cutoff):
    path = os.environ.get("POLYSIA_DISCOVERY_RECORDING")
    if not path:
        return None, "missing", 0
    size = 0
    try:
        path = Path(path)
        if not path.is_absolute() or not path.is_file():
            raise ValueError()
        with path.open("rb") as stream:
            raw = stream.read(MAX_INPUT + 1)
        size = len(raw)
        if size > MAX_INPUT:
            raise ValueError()
        batch = Batch.model_validate(decode(raw.decode("utf-8")))
        if not batch.start_ms < batch.end_ms <= batch.known_ms <= cutoff:
            return None, "clock", size
        return batch, "observed", size
    except OSError, ValueError, WorkspaceError:
        return None, "invalid", size


def require(condition):
    if not condition:
        raise ValueError("Inconsistent source recording")


def settlement(row, trade, when):
    """Match one independently issued order and log. Activity amount already includes costs."""
    r = trade.receipt
    if (
        not r
        or r.order != trade.order
        or r.transaction != row.transaction_hash.lower()
        or r.side != row.side
        or r.asset != str(row.asset_id)
        or r.wallet != row.wallet.lower()
        or r.quantity != micro(row.shares)
    ):
        return None, False
    sign = -1 if r.side == "BUY" else 1
    # Compare against the actual printed price interval without rounding any cash leg.
    precision = Decimal(1).scaleb(row.price.as_tuple().exponent)
    reconciled = (
        0 < r.principal <= r.quantity
        and sign * micro(row.amount) == sum(r.transfers)
        and 2 * abs(r.quantity * row.price - r.principal) <= r.quantity * precision
    )
    return amounts.Fill(
        id=sample.digest(r.log),
        asset=r.asset,
        side=r.side,
        at_ms=when,
        order=r.ordinal,
        quantity=r.quantity,
        principal=r.principal,
        fee=r.fee,
        rebate=r.rebate,
        transfers=r.transfers,
    ), reconciled


def quote(book, when, cutoff):
    if book and when <= book.received_ms <= cutoff and book.source_ms <= book.received_ms:
        return book.model_dump(exclude_none=True)


def settlement_clocks(events, end):
    """Advance the existing model before a UTC boundary only within an attested continuous interval."""
    # Preserve every market event first. Missing clock capacity leaves affected boundaries unknown.
    remaining = MAX_EVENTS - len(events)
    if remaining <= 0:
        return []
    last, due = {}, {}
    for event in events:
        when = event["received_ms"]
        last[when // DAY] = max(last.get(when // DAY, 0), when)
        if event["side"] == "RESOLVE":
            at = when + SETTLEMENT_MS
            due[at // DAY] = max(due.get(at // DAY, 0), at)
    required = sorted(at for day, at in due.items() if last.get(day, 0) < at < end)
    return [
        dict(
            id=f"clock:{at}",
            side="TICK",
            leader=events[0]["leader"],
            asset=events[0]["asset"],
            source_ms=at,
            received_ms=at,
        )
        for at in required[-remaining:]
    ]


def recording(batch, address, public):
    """Return all supported observations for one wallet. A missing receipt never creates zero costs."""
    source = batch.sources.get(address)
    require(source)
    events, inventories = [], []
    delayed, leads = {}, defaultdict(int)
    stamps, terms, seen = {}, set(), {}
    settlements = public.get("settlements", {})
    claims = defaultdict(Counter)
    supported = source.complete
    replayable = source.complete
    orders, logs = batch.conflicts
    cash_known = True
    bought, purchased = 0, set()
    for instrument in source.markets:
        condition, assets = instrument.condition, instrument.outcomes
        require(condition not in seen and len(set(assets)) == 2 and all(map(token_id, assets)))
        require(all(asset not in seen for asset in assets))
        seen[condition] = True
        seen.update(dict.fromkeys(assets))
        resolved = instrument.resolution
        if resolved:
            # A disputed terminal value cannot price a copy. Closed transfers
            # before resolution are independently reconciled by inventory().
            replayable &= (
                batch.start_ms < resolved.source_ms <= resolved.received_ms <= batch.end_ms
                and binary_payouts(list(map(Decimal, resolved.payouts)))
                and not sample.disputed(settlements, condition, 0, resolved.source_ms, resolved.payouts[0])
            )
        fills = []
        buys = {}
        for trade in instrument.trades:
            row = TradeActivity.model_validate(trade.activity)
            when = milliseconds(row.timestamp)
            asset, index = str(row.asset_id), row.outcome_index
            require(
                row.wallet.lower() == address
                and condition_key(row.condition_id) == condition
                and index in (0, 1)
                and assets[index] == asset
                and batch.start_ms < when <= trade.received_ms <= batch.end_ms
                and 0 < row.price <= 1
                and 0 < row.shares <= 10**9
                and 0 <= row.amount <= 10**12
                and all(-18 <= v.as_tuple().exponent <= 12 for v in (row.price, row.shares, row.amount))
                and (not resolved or when < resolved.source_ms)
            )
            tx, side = row.transaction_hash.lower(), str(row.side)
            leg = dict(
                asset=asset,
                condition=condition,
                outcome_index=index,
                transaction=tx,
                side=side,
                shares=decimal_text(row.shares),
                price=decimal_text(row.price),
            )
            require(public_trade_key(leg))
            key = (tx, asset, side)
            claims[key][when, condition, index, leg["shares"], leg["price"], row.event_slug] += 1
            if row.event_slug:
                if stamps.setdefault(row.event_slug, instrument.event_id) != instrument.event_id:
                    supported = replayable = False
            else:
                supported = False
            fill, reconciled = settlement(row, trade, when)
            valid = fill is not None and trade.order not in orders and trade.receipt.log not in logs
            cash_known &= reconciled and valid
            if fill:
                fills.append(fill)
                leads[instrument.event_id] += sum(fill.transfers) - fill.rebate
                if side == "BUY":
                    bought += fill.principal
                    purchased.add(condition)
            # All trades reach the hold policy, including sale notices and skipped opportunities.
            ident = sample.digest([public_trade_key(leg), trade.order, when])
            event = dict(
                leg,
                id=ident,
                leader=address,
                source_ms=when,
                received_ms=trade.received_ms,
                activity_arrival_ms=trade.received_ms,
                clock="recorded",
            )
            if side == "BUY":
                terms.add((tuple(sorted(instrument.tags)), index, trade.receipt.role if valid else None))
                if valid:
                    event["role"] = trade.receipt.role
                buys[asset] = index
                event.update(
                    event_id=instrument.event_id,
                    tags=instrument.tags,
                    tags_complete=bool(instrument.tags),
                    complete=source.complete,
                )
                if instrument.market:
                    replayable &= condition_key(instrument.market.condition) == condition
                    event["market"] = instrument.market.model_dump()
                if (
                    trade.before
                    and trade.before.source_ms <= trade.before.received_ms <= when
                    and when - trade.before.source_ms <= MAX_DELAY_MS
                ):
                    event["prior_book"] = trade.before.model_dump(exclude_none=True)
                book = quote(trade.execution, trade.received_ms, batch.end_ms)
                if book:
                    event.update(book=book, received_ms=book["received_ms"])
                    later = quote(trade.delayed, event["received_ms"] + DELAY_MS, batch.end_ms)
                    if later and later["source_ms"] >= event["received_ms"] + DELAY_MS:
                        delayed[ident] = later
                else:
                    supported = False
            events.append(event)
        if fills:
            inventories.append(
                amounts.Market(
                    condition=condition,
                    outcomes=assets,
                    opening=instrument.opening,
                    closing=instrument.closing,
                    fills=sorted(fills, key=lambda x: (x.at_ms, x.order)),
                    complete=source.complete and len(fills) == len(instrument.trades),
                )
            )
        if resolved:
            for asset, index in buys.items():
                events.append(
                    dict(
                        id="resolve:" + asset,
                        side="RESOLVE",
                        leader=address,
                        asset=asset,
                        condition=condition,
                        outcome_index=index,
                        source_ms=resolved.source_ms,
                        received_ms=resolved.received_ms,
                        payout=resolved.payouts[index],
                    )
                )
    # A sampled page may be incomplete. Every observed in-window leg must agree with the recording.
    observed = defaultdict(Counter)
    for r in public["rows"]:
        at = milliseconds(datetime.fromisoformat(r["at"]))
        if r["address"] == address and batch.start_ms < at <= batch.end_ms:
            observed[r["transaction"].lower(), r["asset"], r["side"]][
                at,
                r["condition"],
                r.get("outcome_index"),
                decimal_text(r["shares"]),
                decimal_text(r["price"]),
                r.get("event"),
            ] += 1
    require(all(v == claims[k] for k, v in observed.items()))
    if any(v.total() > 1 for v in claims.values()):
        supported = False
    result = amounts.inventory(
        inventories, batch, cash_known=cash_known, unobserved=len(source.markets) - len(inventories)
    )
    fingerprint = sample.digest([batch.start_ms, batch.end_ms, source.model_dump(exclude_none=True)])
    wallet = amounts.WalletInventory(
        address=address,
        source=fingerprint,
        start_ms=batch.start_ms,
        end_ms=batch.end_ms,
        known_ms=batch.known_ms,
        result=result,
        rebates=str(sum(f.rebate for m in inventories for f in m.fills)) if result.net is not None else None,
        gross_buys=str(bought) if result.turnover is not None else None,
        purchased_markets=len(purchased) if result.turnover is not None else None,
    )
    if result.net is None or len(terms) != 1 or any(m.opening != [0, 0] for m in inventories):
        supported = False
    facts = dict(
        wallet_inventory=wallet.model_dump(),
        context=sample.digest(sorted(terms, key=str)),
        leader_after_best=str(sum(leads.values()) - max([0, *leads.values()])) if supported else None,
        links=[["slug:" + slug, "event:" + event] for slug, event in sorted(stamps.items())],
    )
    if not replayable or not any(e["side"] == "BUY" for e in events):
        return facts, {}
    events.append(
        dict(
            id="close",
            side="TICK",
            leader=address,
            asset=events[0]["asset"],
            source_ms=batch.end_ms,
            received_ms=batch.end_ms,
            covered_from_ms=batch.start_ms,
        )
    )

    def tape(items):
        items = sorted(items + settlement_clocks(items, batch.end_ms), key=lambda e: e["received_ms"])
        require(len({e["id"] for e in items}) == len(items))
        require(len(json.dumps(items, separators=(",", ":")).encode()) <= MAX_TAPE)
        validate_replay(items)
        return items

    try:
        ordinary = tape(events)
        tapes = {"mirror": ordinary, "follower": ordinary}
        if len(delayed) == sum(e["side"] == "BUY" for e in events):
            tapes["delayed"] = tape(
                [
                    dict(e, book=delayed[e["id"]], received_ms=delayed[e["id"]]["received_ms"])
                    if e["side"] == "BUY"
                    else e
                    for e in events
                ]
            )
        return facts, tapes
    except ValueError, ArithmeticError:
        return facts, {}
