"""Stable comparisons for the trade fields supplied by the public wallet activity API."""

from decimal import Decimal
import re


def decimal_text(value):
    """Preserve exact decimal value without expanding unbounded provider exponents."""
    if value is None:
        return None
    text = str(value)
    if len(text) > 80 or not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?(?:[eE][+-]?[0-9]{1,3})?", text):
        return text
    number = Decimal(text)
    if number.is_zero():
        return "0"
    if not -80 <= number.adjusted() <= 80:
        return text
    fixed = format(number, "f")
    return fixed.rstrip("0").rstrip(".") if "." in fixed else fixed


def public_trade_key(event):
    tx = event.get("transaction")
    if event.get("side") not in ("BUY", "SELL") or not isinstance(tx, str) or not re.fullmatch(r"0x[0-9a-fA-F]{64}", tx):
        return None
    return (tx.lower(), event["asset"], event["side"], decimal_text(event.get("shares")), decimal_text(event.get("price")))


def same_source_facts(previous, event, keys):
    for field in keys:
        left, right = previous.get(field), event.get(field)
        if field in ("price", "shares", "payout", "source_lot_size"):
            left, right = decimal_text(left), decimal_text(right)
        elif field in ("transaction", "condition") and isinstance(left, str) and isinstance(right, str):
            left, right = left.lower(), right.lower()
        if left != right:
            return False
    return True
