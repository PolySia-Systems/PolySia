"""Coalesce concurrent public reads without retaining quotes for execution."""

import asyncio
from concurrent.futures import Future
from decimal import Decimal, DecimalException, ROUND_DOWN
from threading import Lock

from polymarket import PolymarketError

from polysia.pricing import BOOK_PLACES, CENT, MAX_AMOUNT, SIZE_PLACES, milliseconds, number
from polysia.public_identity import decimal_text, same_condition, valid_event_id
from polysia.clock import now_ms


_in_flight = {}
_read_lock = Lock()


async def public_read(client, method, **query):
    """Share one in-flight SDK response and its arrival time across polling loops."""
    key = (type(client), id(client.environment), method, tuple(sorted(query.items())))
    while True:
        with _read_lock:
            shared = _in_flight.get(key)
            if shared is None:
                shared = Future()
                # Cancelling one asyncio waiter cannot cancel this running producer.
                shared.set_running_or_notify_cancel()
                _in_flight[key] = shared
                break
        receipt = await asyncio.wrap_future(shared)
        if receipt is not None:
            return receipt
        # The producer's poll was cancelled. A remaining caller still has its
        # own SDK client and deadline, and can take over the abandoned read.

    receipt = error = None
    try:
        request = getattr(client, method)(**query)
        if method == "list_activity":
            request = request.first_page()
        receipt = await request, now_ms()
        return receipt
    except Exception as exc:
        error = exc
        raise
    finally:
        with _read_lock:
            del _in_flight[key]
        if error is not None:
            shared.set_exception(error)
        else:
            shared.set_result(receipt)


def market_event(market, row):
    """Only use an explicit parent of this matched market. No slug or title inference."""
    parents = getattr(market, "events", ())
    if len(parents) != 1 or getattr(market, "slug", None) != row.slug:
        return None
    parent = parents[0]
    if getattr(row, "event_slug", None) and row.event_slug != parent.slug:
        return None
    key = str(parent.id)
    return key if valid_event_id(key) else None


async def immediate_market(client, slug, outcome, asset):
    """Qualify the actual outcome against the market, fee schedule and current CLOB book."""
    market, _ = await public_read(client,"get_market",slug=slug)
    leg = (market.outcomes.yes,market.outcomes.no)[outcome]
    state, terms = market.state,market.trading
    fees = terms.fee_schedule
    if (str(market.version)!="v2" or market.slug!=slug or str(leg.position_id)!=asset
            or state.active is not True or state.closed is not False or state.archived is not False
            or state.accepting_orders is not True or state.enable_order_book is not True
            or not isinstance(state.neg_risk,bool) or terms.fees_enabled is not True
            or not fees or fees.exponent!=1 or fees.taker_only is not True or fees.rebate_rate!=0
            or terms.taker_delay_ms not in (0,None) or not 0<=fees.rate<=1):
        raise ValueError("Current immediate market unavailable")
    book, received = await public_read(client,"get_order_book",asset_id=asset)
    if (str(book.asset_id)!=asset or not same_condition(book.condition_id,market.condition_id)
            or book.neg_risk is not state.neg_risk or not book.timestamp or not book.asks or not book.bids
            or terms.minimum_order_size!=book.min_order_size or terms.minimum_tick_size!=book.tick_size):
        raise ValueError("Market and book disagree")
    prices, issue = public_book_values(book,received)
    if issue:
        raise ValueError(issue)
    return dict(asset=asset,condition=str(book.condition_id),outcome_index=outcome,protocol="v2",
                neg_risk=book.neg_risk,book=prices,fee_rate=decimal_text(fees.rate))


async def executable_book(client, row, *, allow_one_sided):
    """Return matched liquidity, issue and optional event identity from the same market."""
    try:
        async with asyncio.timeout(4):
            market, _ = await public_read(client, "get_market", slug=row.slug)
            if (
                str(market.version) != "v2"
                or not same_condition(market.condition_id,row.condition_id)
                or market.state.accepting_orders is not True
                or market.state.closed is not False
                or row.outcome_index not in (0, 1)
            ):
                return None, None, None
            outcome = (market.outcomes.yes, market.outcomes.no)[row.outcome_index]
            if outcome.position_id != row.asset_id or outcome.label != row.outcome:
                return None, None, None
            book, received = await public_read(client, "get_order_book", asset_id=row.asset_id)
    except (TimeoutError, PolymarketError) as exc:
        return None, "market evidence unavailable: " + type(exc).__name__, None

    if book.asset_id != row.asset_id or not same_condition(book.condition_id,row.condition_id) or not book.timestamp:
        return None, None, None
    if not allow_one_sided:
        if not (book.asks or book.bids):
            return None, "book has no executable two-sided depth", None
        if not book.asks:
            return None, "no executable ask depth", None
        if not book.bids:
            return None, "no executable bid depth", None
    levels, issue = public_book_values(book, received)
    return levels, issue, market_event(market, row) if levels else None


def public_book_values(book, received):
    # The SDK decodes wire decimals. The matcher supports a narrower price,
    # tick and size domain. Reject one unsupported quote before it reaches a run.
    try:
        tick = number(decimal_text(book.tick_size), maximum=Decimal(1), places=BOOK_PLACES)
        number(decimal_text(book.min_order_size), places=SIZE_PLACES)
        evidence = dict(
            minimum=decimal_text(book.min_order_size),
            tick=decimal_text(book.tick_size),
            received_ms=received,
            source_ms=milliseconds(book.timestamp),
            hash=book.hash,
        )
        prices = {}
        for name, levels in (("bid", book.bids), ("ask", book.asks)):
            if not levels:
                continue
            level = levels[-1]
            price = number(decimal_text(level.price), maximum=Decimal(1), places=BOOK_PLACES)
            if price >= 1 or price % tick:
                raise ValueError("price increment")
            size = level.size
            if (
                not isinstance(size, Decimal)
                or not size.is_finite()
                or not 0 <= size <= MAX_AMOUNT
            ):
                raise ValueError("level size")
            prices[name] = price
            evidence[name] = format(price, "f")
            evidence[name + "_size"] = format(size.quantize(CENT, rounding=ROUND_DOWN), "f")
        if "bid" in prices and "ask" in prices and prices["ask"] <= prices["bid"]:
            raise ValueError("crossed book")
    except ValueError, DecimalException, OverflowError:
        return None, "market evidence unavailable: unsupported book price, increment or size"
    return evidence, None
