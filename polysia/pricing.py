"""Exact Shadow pricing and eligibility shared by research, public orders and replay."""

from datetime import UTC, datetime, timedelta
from decimal import Decimal, ROUND_CEILING, ROUND_DOWN
from enum import Enum
from fractions import Fraction
import re

from polysia.strategy_policy import price_bound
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
SETTLEMENT_SECONDS = 60
SETTLEMENT_MS = SETTLEMENT_SECONDS * 1000


def taker_terms(rate, exponent, taker_only, rebate):
    """The maker pool share is provenance, never a discount on an IOC taker fill."""
    if rate is None:
        raise ValueError("Missing taker rate")
    try:
        rate, exponent, rebate = (D(str(v)) for v in (rate, exponent, rebate))
    except ArithmeticError:
        raise ValueError("Missing or invalid fee schedule") from None
    if (taker_only is not True or not all(v.is_finite() for v in (rate, exponent, rebate))
            or exponent != 1 or not 0 <= rate <= 1 or not 0 <= rebate <= 1
            or rate != rate.quantize(MICRO)):
        raise ValueError("Unsupported immediate taker terms")
    return rate, rebate


def immediate_spend(nominal, limit):
    """CLOB immediate buys sign quote cents. Nominal shares are a preview only."""
    if not (0 < nominal <= MAX_AMOUNT and nominal == nominal.quantize(CENT)
            and 0 < limit < 1 and limit == limit.quantize(D("0.0001"))):
        raise ValueError("Unsupported immediate order precision")
    return (nominal * limit).quantize(CENT, rounding=ROUND_DOWN)


def open_cost(lot):
    if not lot or Decimal(lot["shares"]) <= 0:
        return Fraction(0)
    return Fraction(lot["cost_basis_usd"]) * Fraction(lot["shares"]) / Fraction(lot["acquired_shares"])


def resolution_value(shares, payout):
    """Simulated USD receivable for this holding at a stated payout per share."""
    return D(shares) * payout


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


def fill_totals(fills):
    """Ordinary Shadow journals charge once on total gross for this order."""
    shares = gross = D(0)
    for fill in fills:
        size = D(fill["size"])
        shares += size
        gross += size * D(fill["price"])
    return shares, gross, fee(gross)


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


def fresh_evidence(signal_ms, book, received_ms, checked_ms):
    """Both sources must still be fresh, even after a delayed receipt or recovery."""
    return bool(book and signal_ms <= book["received_ms"] <= received_ms <= checked_ms
                and book["source_ms"] <= book["received_ms"]
                and checked_ms - min(signal_ms, book["source_ms"]) <= MAX_DELAY_MS)


def book_prices(book, *, one_sided):
    """Validate depth, tick alignment and spread independently of a decision clock."""
    tick = number(book["tick"], maximum=D(1), places=BOOK_PLACES)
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
    return prices, None


def executable_price(event, book, *, one_sided, rules=None, trigger_bid=None, copied=True, checked_ms=None):
    side, when = event["side"], event["received_ms"]
    if not fresh_evidence(event["source_ms"], book, when, when if checked_ms is None else checked_ms):
        return None, PriceIssue.STALE
    prices, issue = book_prices(book, one_sided=one_sided)
    if issue:
        return None, issue
    executable = "ask" if side == "BUY" else "bid"
    if executable not in prices:
        return None, PriceIssue.ASK if executable == "ask" else PriceIssue.BID
    if rules or event.get("fragments") or "complete" in event:
        rules = rules or {}
        reference = prices[executable]
        if side == "BUY" and not D(rules.get("price_min","0")) <= reference <= D(rules.get("price_max","1")):
            return None, "follower ask outside inclusive entry band"
        try:
            tick = D(book["tick"])
            bound = price_bound(rules, event, reference, tick, trigger_bid=trigger_bid, copied=copied)
        except ValueError as exc:
            return None, str(exc)
        if side == "BUY" and bound < reference or side == "SELL" and bound > reference:
            return None, "executable price outside reviewed guard"
        return (min(bound, 1-tick) if side == "BUY" else max(tick,bound)), None
    leader_px = number(event["price"], maximum=D(1))
    limit = prices[executable]
    if (side == "BUY" and limit > leader_px) or (side == "SELL" and limit < leader_px):
        return None, PriceIssue.ADVERSE
    return limit, None


def fixed_entry(cap, limit, *, rate=FEE_RATE):
    def cost(size):
        gross = size * limit
        return gross + (gross*rate).quantize(MICRO,rounding=ROUND_CEILING)
    size = (cap / (limit * (1 + rate))).quantize(CENT, rounding=ROUND_DOWN)
    reserve = cost(size)
    if reserve > cap:
        size -= CENT
        reserve = cost(size)
    return size, reserve


TARGET_SHORTFALL = "target exceeds remaining spendable cash"


def entry_target(sizing, cap, price, minimum, shares, available, *, rate=FEE_RATE, cash_min=D(0)):
    """Shadow IOC. The modeled venue has a share minimum and no cash minimum."""
    mode = sizing["mode"] if sizing is not None else "fixed"
    if mode == "fixed":
        size, debit = fixed_entry(cap, price, rate=rate)
    else:
        if mode == "minimum":
            size = max(minimum, cash_min/price).quantize(CENT, rounding=ROUND_CEILING)
        elif mode in ("percentage", "mirror"):
            if shares is None:
                return None, None, "missing verified leader quantity"
            size = number(shares)
            if mode == "percentage":
                fraction = number(sizing["percent"], maximum=D(100), places=6)
                if fraction == 100:
                    raise ValueError("Confirm the 1:1 rule explicitly")
                size = (size * fraction / 100).quantize(CENT, rounding=ROUND_DOWN)
            elif size % CENT:
                return None, None, "leader quantity cannot be represented exactly"
            else:
                size = size.quantize(CENT)
        else:
            raise ValueError("Unknown copy size")
        debit = size * price + (size * price * rate).quantize(MICRO,rounding=ROUND_CEILING)
    if size < minimum:
        reason = "rounded size below market minimum"
    elif size * price < cash_min:
        reason = "below venue principal minimum"
    elif mode != "fixed" and size > MAX_AMOUNT:
        reason = "target exceeds supported share quantity"
    elif debit > cap:
        reason = "target exceeds all-in entry ceiling"
    elif (cap if mode == "fixed" else debit) > available:
        reason = TARGET_SHORTFALL
    else:
        reason = None
    return size, debit, reason
