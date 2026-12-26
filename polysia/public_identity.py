"""Stable comparisons for the trade fields supplied by the public wallet activity API."""

from decimal import Decimal
import re


EVENT_ID_PATTERN = r"^[1-9][0-9]{0,30}$"


def binary_payouts(values):
    """Only exact complementary, representable per-share amounts are usable."""
    return (values is not None and len(values) == 2 and
            all(v.is_finite() and 0 <= v <= 1 and v == v.quantize(Decimal(".000001")) for v in values)
            and sum(values) == 1)


def valid_event_id(value):
    return isinstance(value, str) and re.fullmatch(EVENT_ID_PATTERN, value) is not None


def condition_key(value):
    """Only provider bytes32 conditions are case-insensitive. Keep the receipt untouched."""
    if isinstance(value,str) and re.fullmatch("0x[0-9a-fA-F]{64}",value):
        return value.lower()


def same_condition(left,right):
    key = condition_key(left)
    return key is not None and key == condition_key(right)


def market_facts(event):
    """For equality only. Never replace the raw event or normalize unrelated identifiers."""
    def keyed(row):
        key = condition_key(row.get("condition"))
        return dict(row,condition=key) if key else row
    facts = keyed(event)
    return dict(facts,market=keyed(facts["market"])) if facts.get("market") else facts


def outcome_key(item):
    key = condition_key(item.get("condition"))
    if item.get("market") is not None and not same_condition(key,item["market"].get("condition")):
        return None
    index = item.get("outcome_index")
    return (key,index) if key and type(index) is int and index in (0,1) else None


def compatible_outcome(event, holdings):
    """An outcome is one-to-one with its token, including opposite held positions."""
    key = outcome_key(event)
    if not key:
        return False
    for asset, prior in holdings:
        other = outcome_key(prior)
        if not other or (event["asset"]==asset) != (key==other):
            return False
    return True


def token_id(value):
    return isinstance(value,str) and bool(re.fullmatch("0|[1-9][0-9]{0,77}",value)) and int(value)<2**256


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


def trade_facts(row, quantity):
    """The trade feed calls share quantity size. Activity calls it shares."""
    return dict(transaction=str(row.transaction_hash).lower(), asset=str(row.asset_id),
                side=str(row.side), shares=decimal_text(quantity), price=decimal_text(row.price))


def public_trade_key(event):
    tx = event.get("transaction")
    if event.get("side") not in ("BUY", "SELL") or not isinstance(tx, str) or not re.fullmatch(r"0x[0-9a-fA-F]{64}", tx):
        return None
    return (tx.lower(), event["asset"], event["side"], decimal_text(event.get("shares")), decimal_text(event.get("price")))


def same_source_facts(previous, event, keys):
    for field in keys:
        left, right = previous.get(field), event.get(field)
        if field in ("price", "shares", "payout"):
            left, right = decimal_text(left), decimal_text(right)
        elif field=="condition" and left != right:
            if not same_condition(left,right):
                return False
            continue
        elif field=="transaction" and isinstance(left,str) and isinstance(right,str):
            if re.fullmatch("0x[0-9a-fA-F]{64}",left) and re.fullmatch("0x[0-9a-fA-F]{64}",right):
                left,right = left.lower(),right.lower()
        if left != right:
            return False
    return True


def sale_policy_identity(event, *, public):
    if not outcome_key(event):
        return "missing or invalid trade outcome identity"
    if public and (not token_id(event["asset"])
                   or not re.fullmatch(r"0x[0-9a-fA-F]{64}", str(event.get("transaction") or ""))):
        return "missing or invalid public trade identity"
    return None


def ambiguous_sale(event, lot):
    return event["source_ms"] <= lot["source_entry_ms"]
