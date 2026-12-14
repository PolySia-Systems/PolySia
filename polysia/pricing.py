"""Exact Shadow pricing and eligibility shared by research, public orders and replay."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal, ROUND_CEILING, ROUND_DOWN
from enum import Enum
import re

from polysia.public_identity import decimal_text

D = Decimal
FEE_RATE = D("0.01")
MAX_AMOUNT = D("1000000000")
TRADE_PLACES = 8
BOOK_PLACES = 4
SIZE_PLACES = 2
CENT = D(1).scaleb(-SIZE_PLACES)
MICRO = D("0.000001")
MAX_DELAY_MS = 30_000
MAX_INTENTS = 64


class PriceIssue(str, Enum):
    STALE = "missing or stale follower book timing"
    INCOMPLETE = "incomplete follower book level"
    INVALID = "invalid spread or price increment"
    DEPTH = "book has no executable two-sided depth"
    ASK = "no executable ask depth"
    BID = "no executable bid depth"
    ADVERSE = "price exceeds zero adverse deviation from leader"

    def __str__(self):
        return self.value


def milliseconds(instant):
    """Floor a timezone-aware source instant to the supported millisecond precision."""
    return (instant - datetime(1970, 1, 1, tzinfo=UTC)) // timedelta(milliseconds=1)


def fee(notional):
    return (notional * FEE_RATE).quantize(MICRO, rounding=ROUND_CEILING)


def number(value, *, maximum=MAX_AMOUNT, places=TRADE_PLACES, zero=False):
    if isinstance(value, str) and len(value) <= 80 and re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", value):
        value = decimal_text(value)
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{1,10}(?:\.[0-9]{1,8})?", value):
        raise ValueError("Expected bounded decimal strings")
    n = D(value)
    if n > maximum or (not zero and n == 0) or n != n.quantize(D(1).scaleb(-places)):
        raise ValueError("Number outside supported range or precision")
    return n


def timestamp(value):
    if type(value) is not int or not 1 <= value < 3_900_000_000_000:
        raise ValueError("Expected a positive epoch timestamp in milliseconds")
    return value


def executable_price(event, book, *, one_sided):
    side, when = event["side"], event["received_ms"]
    if not book or not (
        event["source_ms"] <= book["received_ms"] <= when
        and 0 <= when - book["received_ms"] <= MAX_DELAY_MS
        and 0 <= book["received_ms"] - book["source_ms"] <= MAX_DELAY_MS
    ):
        return None, PriceIssue.STALE
    tick = number(book["tick"], maximum=D(1), places=BOOK_PLACES)
    executable = "ask" if side == "BUY" else "bid"
    prices = {}
    for field in ("bid", "ask"):
        px, size = book.get(field), book.get(field + "_size")
        if one_sided and px is None and size is None:
            continue
        if px is None or size is None:
            return None, PriceIssue.INCOMPLETE
        value = number(px, maximum=D(1), places=BOOK_PLACES)
        if value >= 1 or value % tick != 0:
            return None, PriceIssue.INVALID
        if number(size, places=SIZE_PLACES, zero=True) == 0:
            if not one_sided:
                return None, PriceIssue.DEPTH
            continue
        prices[field] = value
    if "bid" in prices and "ask" in prices and prices["bid"] >= prices["ask"]:
        return None, PriceIssue.INVALID
    if executable not in prices:
        return None, PriceIssue.ASK if executable == "ask" else PriceIssue.BID
    if one_sided and when - book["source_ms"] > MAX_DELAY_MS:
        return None, PriceIssue.STALE
    leader_px = number(event["price"], maximum=D(1))
    limit = prices[executable]
    if (side == "BUY" and limit > leader_px) or (side == "SELL" and limit < leader_px):
        return None, PriceIssue.ADVERSE
    return limit, None


def fixed_entry(cap, limit):
    size = (cap / (limit * (1 + FEE_RATE))).quantize(CENT, rounding=ROUND_DOWN)
    reserve = size * limit + fee(size * limit)
    if reserve > cap:
        size -= CENT
        reserve = size * limit + fee(size * limit)
    return size, reserve
